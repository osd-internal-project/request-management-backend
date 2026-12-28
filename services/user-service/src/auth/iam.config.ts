import { registerAs } from '@nestjs/config';

export type LoginProvider = 'keycloak' | 'iam';

function loginProviderFromEnv(): LoginProvider {
  const value = process.env.AUTH_PROVIDER?.trim() || 'keycloak';
  if (value === 'keycloak' || value === 'iam') return value;
  throw new Error(`AUTH_PROVIDER must be "keycloak" or "iam", got "${value}"`);
}

/** Without a default these would fail as a 400 on somebody's login; fail the boot instead. */
function required(name: string, enabled: boolean): string {
  const value = process.env[name]?.trim() ?? '';
  if (enabled && !value) {
    throw new Error(`${name} is required when AUTH_PROVIDER=iam`);
  }
  return value;
}

/**
 * Platform IAM — where **people** log in when `AUTH_PROVIDER=iam`.
 *
 * Login only: IAM Roles and Scopes are not read, permissions still come from
 * this database. Machine tokens (`rfk_` API keys, MCP) stay on Keycloak either
 * way, so `keycloak.config.ts` is needed in both modes.
 */
export default registerAs('iam', () => {
  const provider = loginProviderFromEnv();
  const enabled = provider === 'iam';
  const baseUrl = required('IAM_BASE_URL', enabled).replace(/\/+$/, '');
  const orgSlug = required('IAM_ORG_SLUG', enabled);
  const orgUrl = `${baseUrl}/auth/v1/${orgSlug}`;

  return {
    enabled,
    clientId: required('IAM_LOGIN_CLIENT_ID', enabled),
    clientSecret: required('IAM_LOGIN_CLIENT_SECRET', enabled),

    /**
     * The Resource the access token is issued for. Not optional: IAM answers a
     * request without `resource` with an opaque token, which no service here
     * can verify. Asking for the Resource asks for none of its Scopes.
     */
    resource: required('IAM_LOGIN_RESOURCE', enabled),

    /**
     * The `iss` IAM really signs with. On the beta it is an internal Azure host
     * rather than `IAM_BASE_URL` — copy it from the discovery document.
     */
    issuer: required('IAM_ISSUER', enabled),

    /** Both must be registered on the Application, character for character. */
    redirectUri:
      process.env.IAM_REDIRECT_URI ?? 'http://localhost:3000/api/auth/callback',
    postLogoutRedirectUri:
      process.env.IAM_POST_LOGOUT_REDIRECT_URI ?? 'http://localhost:3000/',

    authorizeUrl: `${orgUrl}/oauth2/authorize`,
    tokenUrl: `${orgUrl}/oauth2/token`,
    userInfoUrl: `${orgUrl}/oauth2/userinfo`,
    revokeUrl: `${orgUrl}/oauth2/revoke`,
    endSessionUrl: `${orgUrl}/oauth2/end-session`,
    jwksUri: `${orgUrl}/jwks`,
  };
});
