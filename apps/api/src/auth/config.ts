/**
 * Sign-in settings, read from the environment. Secrets come from the
 * `asklog-lms-auth` Kubernetes Secret in production (deployment/SETUP.md,
 * "Sign-in") and from the shell in development; every one is optional.
 */

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

export interface AuthConfig {
  production: boolean;
  /** Where the browser reaches this api, e.g. https://learn-api.asklog.ai */
  apiUrl: string;
  /** The web app, the only origin that may call the api with cookies. */
  webUrl: string;
  /** Signs session cookies and encrypts OAuth tokens. Null: sign-in is off. */
  authSecret: string | null;
  github: OAuthClient | null;
  google: OAuthClient | null;
  /** Resend API key for sign-in emails. Null: links are only logged (outside production). */
  resendApiKey: string | null;
  emailFrom: string;
  /** Accounts with these addresses are admins; every other account is a learner. */
  adminEmails: string[];
}

// Outside production only, so `pnpm dev:api` signs in without any setup.
const DEV_AUTH_SECRET = "asklog-lms-development-secret-not-for-production";

function read(env: NodeJS.ProcessEnv, name: string): string | null {
  const value = env[name]?.trim();
  return value ? value : null;
}

function oauthClient(env: NodeJS.ProcessEnv, prefix: string): OAuthClient | null {
  const clientId = read(env, `${prefix}_CLIENT_ID`);
  const clientSecret = read(env, `${prefix}_CLIENT_SECRET`);
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function loadAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const production = env.NODE_ENV === "production";
  const authSecret = read(env, "AUTH_SECRET") ?? (production ? null : DEV_AUTH_SECRET);
  if (authSecret !== null && authSecret.length < 32) {
    throw new Error("AUTH_SECRET must be at least 32 characters");
  }
  return {
    production,
    apiUrl: read(env, "API_URL") ?? "http://localhost:5021",
    webUrl: read(env, "WEB_URL") ?? "http://localhost:5020",
    authSecret,
    github: oauthClient(env, "GITHUB"),
    google: oauthClient(env, "GOOGLE"),
    resendApiKey: read(env, "RESEND_API_KEY"),
    emailFrom: read(env, "EMAIL_FROM") ?? "asklog learn <sign-in@learn.asklog.ai>",
    adminEmails: (read(env, "ADMIN_EMAILS") ?? "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  };
}
