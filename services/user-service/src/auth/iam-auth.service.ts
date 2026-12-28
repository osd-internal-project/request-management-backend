import { HttpService } from '@nestjs/axios';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppError } from '@request-management/share';
import { AxiosError } from 'axios';
import { createHash } from 'node:crypto';
import { firstValueFrom } from 'rxjs';
import { decodeJwtPayload } from './jwt-payload';

/** `offline_access` is what makes IAM issue a refresh token. */
const LOGIN_SCOPE = 'openid profile email offline_access';

/** How long a spent refresh token still answers with the tokens it bought. */
const REPLAY_WINDOW_MS = 60_000;

/**
 * IAM does not say how long its refresh token lives. The BFF caps the cookie at
 * the idle timeout (AUTH-02), so this only has to be longer than that.
 */
const REFRESH_EXPIRES_IN_SECONDS = 30 * 24 * 60 * 60;

export interface IamTokens {
  access_token: string;
  refresh_token: string;
  id_token?: string;
  expires_in: number;
  refresh_expires_in: number;
  token_type: string;
  scope?: string;
}

/** Who logged in, off the tokens of a login that just completed. */
export interface IamIdentity {
  sub: string;
  email: string;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
}

interface RenewalEntry {
  tokens: Promise<IamTokens>;
  expiresAt: number;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Every conversation with Platform IAM about a person's login (AUTH-01…03). */
@Injectable()
export class IamAuthService {
  private readonly logger = new Logger(IamAuthService.name);
  private readonly renewals = new Map<string, RenewalEntry>();

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  get enabled(): boolean {
    return this.config.get<boolean>('iam.enabled') === true;
  }

  private setting(key: string): string {
    return this.config.get<string>(`iam.${key}`)!;
  }

  authorizeUrl(input: {
    redirectUri?: string;
    state: string;
    codeChallenge: string;
  }): string {
    const params = new URLSearchParams({
      client_id: this.setting('clientId'),
      response_type: 'code',
      scope: LOGIN_SCOPE,
      resource: this.setting('resource'),
      redirect_uri: input.redirectUri ?? this.setting('redirectUri'),
      state: input.state,
      code_challenge: input.codeChallenge,
      code_challenge_method: 'S256',
    });
    return `${this.setting('authorizeUrl')}?${params.toString()}`;
  }

  exchangeCode(input: {
    code: string;
    codeVerifier: string;
    redirectUri?: string;
  }): Promise<IamTokens> {
    return this.requestTokens({
      grant_type: 'authorization_code',
      code: input.code,
      code_verifier: input.codeVerifier,
      redirect_uri: input.redirectUri ?? this.setting('redirectUri'),
      resource: this.setting('resource'),
    });
  }

  /**
   * IAM rotates the refresh token, and spending one twice deletes every token
   * the person holds for this Application. Two tabs renewing at once do exactly
   * that, so repeats inside the window share the first answer.
   *
   * In memory, so it covers one replica (UAT runs one). With more, two tabs
   * landing on different pods can still collide.
   */
  refresh(refreshToken: string): Promise<IamTokens> {
    const now = Date.now();
    for (const [key, entry] of this.renewals) {
      if (entry.expiresAt <= now) this.renewals.delete(key);
    }

    const key = createHash('sha256').update(refreshToken).digest('hex');
    const known = this.renewals.get(key);
    if (known) return known.tokens;

    const tokens = this.requestTokens({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      resource: this.setting('resource'),
    });
    this.renewals.set(key, { tokens, expiresAt: now + REPLAY_WINDOW_MS });
    // A failure is not worth remembering: the next attempt may well succeed.
    tokens.catch(() => this.renewals.delete(key));

    return tokens;
  }

  /**
   * Ends the IAM session itself, not only our copy of it, so the next login
   * asks for a password. Best effort: whatever IAM answers, the BFF still
   * clears its cookies and sends the browser through `endSessionUrl`.
   */
  async logout(refreshToken: string, idToken?: string): Promise<void> {
    try {
      if (idToken) {
        const params = new URLSearchParams({
          id_token_hint: idToken,
          client_id: this.setting('clientId'),
        });
        await firstValueFrom(
          this.http.post(this.setting('endSessionUrl'), params),
        );
        return;
      }
      await firstValueFrom(
        this.http.post(
          this.setting('revokeUrl'),
          this.withClient({
            token: refreshToken,
            token_type_hint: 'refresh_token',
          }),
        ),
      );
    } catch (error) {
      const status = (error as AxiosError).response?.status ?? 'no response';
      this.logger.warn(`IAM logout did not complete: ${status}`);
    }
  }

  /** Without `id_token_hint` IAM stops the browser on a confirmation page. */
  endSessionUrl(idToken?: string): string {
    const params = new URLSearchParams({
      post_logout_redirect_uri: this.setting('postLogoutRedirectUri'),
      client_id: this.setting('clientId'),
    });
    if (idToken) params.set('id_token_hint', idToken);
    return `${this.setting('endSessionUrl')}?${params.toString()}`;
  }

  /**
   * The person behind a token set that came straight from IAM's token endpoint
   * — which is why the ID token's signature is not checked again (OIDC Core
   * §3.1.3.7). Never call this with an ID token a client sent.
   *
   * IAM's ID token says only who (`sub`): email and name come from UserInfo.
   */
  async identityOf(tokens: IamTokens): Promise<IamIdentity> {
    const access = decodeJwtPayload(tokens.access_token);
    const id = decodeJwtPayload(tokens.id_token ?? '');
    const sub = text(id?.sub);

    if (!id || !sub || access?.sub !== sub) {
      throw this.unusable(
        `id_token sub=${!!sub}, access token is ${
          access ? 'a JWT' : 'opaque — check IAM_LOGIN_RESOURCE'
        }`,
      );
    }

    const claims = text(id.email)
      ? id
      : await this.userInfo(tokens.access_token);
    // OIDC Core §5.3.2: an answer about anybody else must not be used.
    if (claims.sub !== sub) {
      throw this.unusable('userinfo describes a different sub');
    }
    const email = text(claims.email);
    if (!email) throw this.unusable('no email in id_token or userinfo');

    return {
      sub,
      email,
      name: text(claims.name),
      firstName: text(claims.given_name),
      lastName: text(claims.family_name),
    };
  }

  private async userInfo(
    accessToken: string,
  ): Promise<Record<string, unknown>> {
    try {
      const { data } = await firstValueFrom(
        this.http.get<Record<string, unknown> | null>(
          this.setting('userInfoUrl'),
          { headers: { Authorization: `Bearer ${accessToken}` } },
        ),
      );
      return data ?? {};
    } catch (error) {
      const status = (error as AxiosError).response?.status ?? 'unreachable';
      this.logger.error(`IAM login unusable: userinfo answered ${status}`);
      throw new AppError('UNKNOWN', 'IAM is unavailable');
    }
  }

  private unusable(reason: string): AppError {
    this.logger.error(`IAM login unusable: ${reason}`);
    return new AppError('UNAUTHORIZED', 'IAM ไม่ได้ส่งข้อมูลบัญชีที่ใช้ได้');
  }

  private withClient(fields: Record<string, string>): URLSearchParams {
    return new URLSearchParams({
      ...fields,
      client_id: this.setting('clientId'),
      client_secret: this.setting('clientSecret'),
    });
  }

  private async requestTokens(
    fields: Record<string, string>,
  ): Promise<IamTokens> {
    let data: Partial<IamTokens>;
    try {
      ({ data } = await firstValueFrom(
        this.http.post<Partial<IamTokens>>(
          this.setting('tokenUrl'),
          this.withClient(fields),
        ),
      ));
    } catch (error) {
      throw this.tokenError(error as AxiosError<Record<string, unknown>>);
    }

    if (!data.access_token || !data.refresh_token || !data.expires_in) {
      this.logger.error(
        'IAM answered without an access or refresh token — does the Application allow offline_access?',
      );
      throw new AppError('UNKNOWN', 'IAM ออก token ไม่ครบ');
    }

    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      id_token: data.id_token,
      expires_in: data.expires_in,
      refresh_expires_in: REFRESH_EXPIRES_IN_SECONDS,
      token_type: data.token_type ?? 'Bearer',
      scope: data.scope,
    };
  }

  /**
   * UNAUTHORIZED signs the person out (AUTH-02), so only a verdict on the grant
   * earns it. IAM being down, rate limiting us, or refusing our own client
   * credentials says nothing about their session.
   */
  private tokenError(error: AxiosError<Record<string, unknown>>): AppError {
    const status = error.response?.status;
    const code = text(error.response?.data?.error) ?? '';
    const detail = text(error.response?.data?.error_description) ?? code;
    this.logger.warn(
      `IAM token endpoint: ${status ?? 'unreachable'} ${code} ${detail}`,
    );

    return code === 'invalid_grant'
      ? new AppError('UNAUTHORIZED', detail)
      : new AppError('UNKNOWN', 'IAM is unavailable');
  }
}
