import { HttpModule } from '@nestjs/axios';
import type { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { AppErrorExceptionFilter } from '@request-management/share';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { OrgService } from '../org/org.service';
import { PolicyService } from '../policy/policy.service';
import { PrincipalGuard } from '../principal/principal.guard';
import { PrincipalService } from '../principal/principal.service';
import { RolesService } from '../roles/roles.service';
import { UsersRepository } from '../users/users.repository';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { IamAuthService } from './iam-auth.service';
import iamConfig from './iam.config';
import keycloakConfig from './keycloak.config';
import { JwtStrategy } from './strategies/jwt.strategy';

/**
 * The login path over real HTTP, against a stand-in for Platform IAM that signs
 * ES256, issues opaque tokens without `resource`, names nobody in the ID token,
 * and kills the session when a refresh token is spent twice — the behaviours
 * that differ from Keycloak.
 */
const CLIENT = 'ctd-web';
const RESOURCE = 'urn:osd:ctd:request';
const ISSUER = 'https://internal-host.example/auth/v1/ctd';
const REDIRECT = 'http://localhost:3000/api/auth/callback';

const iamKeys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const keycloakKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });

function jwt(
  payload: Record<string, unknown>,
  alg: 'ES256' | 'RS256' = 'ES256',
  key: KeyObject = alg === 'ES256'
    ? iamKeys.privateKey
    : keycloakKeys.privateKey,
): string {
  const now = Math.floor(Date.now() / 1000);
  const part = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const head = `${part({ alg, kid: alg })}.${part({ iat: now, exp: now + 600, ...payload })}`;
  const signature = sign('sha256', Buffer.from(head), {
    key,
    dsaEncoding: 'ieee-p1363',
  });
  return `${head}.${signature.toString('base64url')}`;
}

const accessClaims = {
  sub: 'member-1',
  iss: ISSUER,
  azp: CLIENT,
  client_id: CLIENT,
  aud: [RESOURCE, `${ISSUER}/oauth2/userinfo`],
};

describe('login through Platform IAM', () => {
  let idp: Server;
  let app: INestApplication;
  let base: string;
  let calls: { path: string; form: URLSearchParams }[];
  let spent: Set<string>;
  let issued: number;
  let tokenFailure: { status: number; body: unknown } | null;
  let idClaims: Record<string, unknown>;
  let userInfo: { status: number; body: Record<string, unknown> };
  let row: Record<string, unknown> | null;
  const created: Record<string, unknown>[] = [];
  const audited: Record<string, unknown>[] = [];
  const saved = { ...process.env };

  const post = (path: string, body: unknown = {}) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const me = (token: string) =>
    fetch(`${base}/auth/me`, { headers: { authorization: `Bearer ${token}` } });
  const login = () =>
    post('/auth/callback', {
      code: 'c',
      codeVerifier: 'v',
      redirectUri: REDIRECT,
    });

  beforeAll(async () => {
    idp = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://idp');
      let raw = '';
      request.on('data', (chunk) => (raw += String(chunk)));
      request.on('end', () => {
        const json = (status: number, body: unknown) => {
          response.writeHead(status, { 'content-type': 'application/json' });
          response.end(JSON.stringify(body));
        };
        if (url.pathname.endsWith('/jwks') || url.pathname.endsWith('/certs')) {
          const iam = url.pathname.endsWith('/jwks');
          const key = (iam ? iamKeys : keycloakKeys).publicKey.export({
            format: 'jwk',
          });
          const alg = iam ? 'ES256' : 'RS256';
          return json(200, { keys: [{ ...key, kid: alg, alg, use: 'sig' }] });
        }
        const form = new URLSearchParams(raw);
        calls.push({ path: url.pathname, form });
        if (url.pathname.endsWith('/oauth2/userinfo')) {
          return request.headers.authorization?.startsWith('Bearer ey')
            ? json(userInfo.status, userInfo.body)
            : json(401, { error: 'invalid_token' });
        }
        if (!url.pathname.endsWith('/oauth2/token')) return json(200, {});
        if (tokenFailure) return json(tokenFailure.status, tokenFailure.body);

        const old = form.get('refresh_token');
        if (old && spent.has(old)) {
          return json(400, { error: 'invalid_grant' });
        }
        if (old) spent.add(old);
        issued += 1;
        return json(200, {
          access_token: form.get('resource')
            ? jwt({ ...accessClaims, jti: issued })
            : 'opaque',
          refresh_token: `rt-${issued}`,
          id_token: jwt({
            sub: 'member-1',
            iss: ISSUER,
            aud: CLIENT,
            ...idClaims,
          }),
          expires_in: 600,
          token_type: 'Bearer',
        });
      });
    });
    await new Promise<void>((done) => idp.listen(0, '127.0.0.1', done));
    const host = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`;

    Object.assign(process.env, {
      AUTH_PROVIDER: 'iam',
      IAM_BASE_URL: host,
      IAM_ORG_SLUG: 'ctd',
      IAM_ISSUER: ISSUER,
      IAM_LOGIN_CLIENT_ID: CLIENT,
      IAM_LOGIN_CLIENT_SECRET: 's',
      IAM_LOGIN_RESOURCE: RESOURCE,
      IAM_POST_LOGOUT_REDIRECT_URI: 'http://localhost:3000/',
      KEYCLOAK_BASE_URL: host,
      KEYCLOAK_REALM: 'r',
      KEYCLOAK_CLIENT_ID: 'request-form',
    });

    // The real repository methods over an in-memory row.
    const users = new UsersRepository({} as never);
    jest.spyOn(users, 'findUnique').mockImplementation(((args: unknown) => {
      const where = (args as { where: Record<string, unknown> }).where;
      const [field, value] = Object.entries(where)[0];
      return Promise.resolve((row?.[field] === value ? row : null) as never);
    }) as never);
    jest.spyOn(users, 'findMany').mockImplementation(((args: unknown) => {
      const { where } = args as { where: { email: { equals: string } } };
      const same =
        String(row?.email).toLowerCase() === where.email.equals.toLowerCase();
      return Promise.resolve((row && same ? [row] : []) as never);
    }) as never);
    jest.spyOn(users, 'update').mockImplementation(((args: unknown) => {
      row = { ...row, ...(args as { data: object }).data };
      return Promise.resolve(row as never);
    }) as never);
    jest.spyOn(users, 'create').mockImplementation(((args: unknown) => {
      row = { id: 'new', ...(args as { data: object }).data };
      created.push(row);
      return Promise.resolve(row as never);
    }) as never);

    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [keycloakConfig, iamConfig],
        }),
        HttpModule,
        PassportModule.register({ defaultStrategy: 'jwt' }),
      ],
      controllers: [AuthController],
      providers: [
        AuthService,
        IamAuthService,
        JwtStrategy,
        PrincipalService,
        { provide: UsersRepository, useValue: users },
        {
          provide: OrgService,
          useValue: { companiesForUser: () => Promise.resolve([]) },
        },
        {
          provide: RolesService,
          useValue: { systemPermissionsOf: () => Promise.resolve([]) },
        },
        {
          provide: PolicyService,
          useValue: {
            resolveVisibleSensitiveFields: () => Promise.resolve([]),
            listAllSensitiveFieldKeys: () => Promise.resolve([]),
          },
        },
        {
          provide: AuditService,
          useValue: {
            record: (entry: Record<string, unknown>) => {
              audited.push(entry);
              return Promise.resolve();
            },
          },
        },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PrincipalGuard },
      ],
    }).compile();

    app = module.createNestApplication();
    app.useGlobalFilters(new AppErrorExceptionFilter());
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  });

  beforeEach(() => {
    calls = [];
    spent = new Set();
    issued = 0;
    tokenFailure = null;
    idClaims = {};
    userInfo = {
      status: 200,
      body: {
        sub: 'member-1',
        email: 'Somchai@osd.co.th',
        name: 'Somchai',
      },
    };
    created.length = 0;
    audited.length = 0;
    row = {
      id: 'u-1',
      keycloakId: 'kc-1',
      iamUserId: null,
      username: 'somchai',
      email: 'somchai@osd.co.th',
      displayName: 'สมชาย',
      status: 'ACTIVE',
      primaryCompanyId: 'osd',
      firstLoginAt: null,
    };
  });

  afterAll(async () => {
    await app.close();
    await new Promise((done) => idp.close(done));
    process.env = saved;
  });

  it('sends the browser to IAM asking for the Resource and a refresh token', async () => {
    const body = (await (
      await post(`/auth/authorize?redirect_uri=${encodeURIComponent(REDIRECT)}`)
    ).json()) as { authorize_url: string; state: string };
    const url = new URL(body.authorize_url);

    expect(url.pathname).toBe('/auth/v1/ctd/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT,
      resource: RESOURCE,
      redirect_uri: REDIRECT,
      scope: 'openid profile email offline_access',
      code_challenge_method: 'S256',
      state: body.state,
    });
  });

  it('uses an email the ID token does carry without asking UserInfo', async () => {
    idClaims = { email: 'Somchai@osd.co.th', name: 'Somchai' };

    expect((await login()).status).toBe(200);
    expect(row?.iamUserId).toBe('member-1');
    expect(calls.map((call) => call.path)).not.toContain(
      '/auth/v1/ctd/oauth2/userinfo',
    );
  });

  it.each([
    [
      'describes somebody else',
      200,
      { sub: 'member-2', email: 'somchai@osd.co.th' },
      401,
    ],
    ['has no email', 200, { sub: 'member-1' }, 401],
    ['is down', 503, {}, 500],
  ])('links nobody when UserInfo %s', async (_case, status, body, expected) => {
    userInfo = { status, body };

    expect((await login()).status).toBe(expected);
    expect(row?.iamUserId).toBeNull();
    expect(created).toHaveLength(0);
  });

  it('links the user holding the same email and leaves the rest of the row alone', async () => {
    const response = await login();
    const tokens = (await response.json()) as Record<string, string | number>;

    expect(response.status).toBe(200);
    expect(tokens.refresh_expires_in).toBeGreaterThan(3600);
    expect(row).toMatchObject({
      id: 'u-1',
      iamUserId: 'member-1',
      keycloakId: 'kc-1',
      username: 'somchai',
      displayName: 'สมชาย',
    });
    expect(created).toEqual([]);
    expect(audited.map((entry) => entry.eventType)).toEqual([
      'identity.relinked',
      expect.stringContaining('login'),
    ]);

    // A person, although IAM puts `client_id` on the token.
    const mine = await me(String(tokens.access_token));
    expect(mine.status).toBe(200);
    expect(await mine.json()).toMatchObject({
      user: { id: 'u-1', username: 'somchai' },
    });
  });

  it('creates an unknown Member to wait for an org unit', async () => {
    row = null;
    expect((await login()).status).toBe(200);
    expect(created[0]).toMatchObject({
      iamUserId: 'member-1',
      keycloakId: 'iam:member-1',
      username: 'somchai@osd.co.th',
    });
  });

  it('refuses a suspended user', async () => {
    row = { ...row, status: 'SUSPENDED' };
    const tokens = (await (await login()).json()) as { access_token: string };
    const response = await me(tokens.access_token);
    expect(await response.json()).toMatchObject({ code: 'USER_SUSPENDED' });
  });

  it.each([
    ['another Application', { azp: 'pdpa-platform' }],
    ['another Resource', { aud: 'urn:platform:iam' }],
    ['an expired token', { exp: 1 }],
    ['an unknown issuer', { iss: 'https://evil.example' }],
    ['a Member never linked', { sub: 'member-9' }],
  ])('refuses a token of %s', async (_name, claims) => {
    row = { ...row, iamUserId: 'member-1' };
    expect((await me(jwt({ ...accessClaims, ...claims }))).status).toBe(401);
  });

  it('never lets one issuer’s key sign for the other', async () => {
    row = { ...row, iamUserId: 'member-1' };
    const keycloakIssuer = `${process.env.KEYCLOAK_BASE_URL}/realms/r`;

    expect((await me(jwt(accessClaims, 'RS256'))).status).toBe(401);
    expect(
      (
        await me(
          jwt({
            sub: 'kc-1',
            iss: keycloakIssuer,
            preferred_username: 'somchai',
          }),
        )
      ).status,
    ).toBe(401);
  });

  it('still accepts a Keycloak machine token', async () => {
    const response = await me(
      jwt(
        {
          sub: 'svc',
          iss: `${process.env.KEYCLOAK_BASE_URL}/realms/r`,
          preferred_username: 'service-account-request-form',
          client_id: 'request-form',
        },
        'RS256',
      ),
    );
    expect(response.status).toBe(200);
  });

  it('two tabs renewing at once spend the refresh token once', async () => {
    await login();
    const renew = () => post('/auth/refresh', { refreshToken: 'rt-1' });
    const [a, b] = await Promise.all([renew(), renew()]);
    const late = await renew();

    const bodies = (await Promise.all(
      [a, b, late].map((response) => response.json()),
    )) as { refresh_token: string }[];
    expect([a.status, b.status, late.status]).toEqual([200, 200, 200]);
    expect(new Set(bodies.map((body) => body.refresh_token)).size).toBe(1);
  });

  it.each([
    [400, { error: 'invalid_grant' }, 401],
    [429, { message: 'slow down' }, 500],
    [503, {}, 500],
    [401, { error: 'invalid_client' }, 500],
  ])('IAM %s %j answers a renewal with %s', async (status, body, expected) => {
    tokenFailure = { status, body };
    const response = await post('/auth/refresh', {
      refreshToken: `x-${status}`,
    });
    expect(response.status).toBe(expected);
  });

  it('ends the IAM session at logout and names it for the browser', async () => {
    const response = await post('/auth/logout', {
      refreshToken: 'rt-1',
      idToken: 'the-id-token',
    });
    const { end_session_url } = (await response.json()) as {
      end_session_url: string;
    };

    expect(calls[0].path).toBe('/auth/v1/ctd/oauth2/end-session');
    expect(calls[0].form.get('id_token_hint')).toBe('the-id-token');
    expect(new URL(end_session_url).searchParams.get('id_token_hint')).toBe(
      'the-id-token',
    );
  });
});

describe('iam.config', () => {
  const saved = { ...process.env };
  afterEach(() => (process.env = { ...saved }));

  it('stays on Keycloak and asks for nothing when AUTH_PROVIDER is unset', () => {
    delete process.env.AUTH_PROVIDER;
    delete process.env.IAM_BASE_URL;
    expect(iamConfig().enabled).toBe(false);
  });

  it('refuses to boot half-configured or with a misspelt provider', () => {
    process.env.AUTH_PROVIDER = 'iam';
    delete process.env.IAM_BASE_URL;
    expect(() => iamConfig()).toThrow('IAM_BASE_URL');
    process.env.AUTH_PROVIDER = 'IAM2';
    expect(() => iamConfig()).toThrow('AUTH_PROVIDER');
  });
});
