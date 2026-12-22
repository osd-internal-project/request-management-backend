import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import * as jwksRsa from 'jwks-rsa';
import { decodeJwtPayload } from '../jwt-payload';

export interface KeycloakJwtPayload {
  sub: string;
  iss?: string;
  preferred_username: string;
  email?: string;
  realm_access?: { roles: string[] };
  resource_access?: Record<string, { roles: string[] }>;
  [key: string]: unknown;
}

/** True for a token Platform IAM issued — a person, never a machine. */
export function isIamPayload(
  payload: Pick<KeycloakJwtPayload, 'iss'>,
  config: ConfigService,
): boolean {
  return (
    config.get<boolean>('iam.enabled') === true &&
    payload.iss === config.get<string>('iam.issuer')
  );
}

/** One issuer's public keys. */
function keysAt(jwksUri: string) {
  return jwksRsa.passportJwtSecret({
    cache: true,
    rateLimit: true,
    jwksRequestsPerMinute: 5,
    jwksUri,
  });
}

/**
 * Validates access tokens issued by the `enterprise-crm-uat` realm using its
 * public JWKS. Any service (in this project or Osd-service-d) pointed at the
 * same KEYCLOAK_BASE_URL/KEYCLOAK_REALM validates the same token — this is
 * what enables single sign-on across projects.
 *
 * With `AUTH_PROVIDER=iam` it accepts Platform IAM as a second issuer. Keycloak
 * stays accepted because machine tokens still come from there. The issuer a
 * token claims picks the keys it is checked against, so neither can sign for
 * the other.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly config: ConfigService) {
    const issuer = config.get<string>('keycloak.issuer')!;
    const iamIssuer = config.get<boolean>('iam.enabled')
      ? config.get<string>('iam.issuer')!
      : null;
    const keycloakKeys = keysAt(config.get<string>('keycloak.jwksUri')!);
    const iamKeys = iamIssuer
      ? keysAt(config.get<string>('iam.jwksUri')!)
      : null;

    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKeyProvider: (request, rawToken: string, done) => {
        const keys =
          iamKeys && decodeJwtPayload(rawToken)?.iss === iamIssuer
            ? iamKeys
            : keycloakKeys;
        void keys(request, rawToken, done);
      },
      issuer: iamIssuer ? [issuer, iamIssuer] : issuer,
      algorithms: iamIssuer ? ['RS256', 'ES256'] : ['RS256'],
    });
  }

  validate(payload: KeycloakJwtPayload): KeycloakJwtPayload | null {
    if (!isIamPayload(payload, this.config)) return payload;

    // The org's other Applications get tokens from the same issuer and keys;
    // only one issued to ours, for our Resource, is a login to this system.
    const audience = [payload['aud']].flat();
    return payload['azp'] === this.config.get<string>('iam.clientId') &&
      audience.includes(this.config.get<string>('iam.resource'))
      ? payload
      : null;
  }

  /**
   * Reads the claims out of a token **without** verifying the signature.
   *
   * Only safe for a token this service just received directly from the
   * token endpoint over a server-to-server call — its provenance is already
   * established. Never use this on a token that arrived from a client; those
   * go through the JWKS verification above.
   */
  static decodeClaims(accessToken: string): KeycloakJwtPayload | null {
    const claims = decodeJwtPayload(accessToken) as KeycloakJwtPayload | null;

    return claims?.sub && claims.preferred_username ? claims : null;
  }
}
