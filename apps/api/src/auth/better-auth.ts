/**
 * Sign-in for learners: GitHub, Google, or a link sent by email, through
 * better-auth on the tables in ../db/schema.ts. Sessions reach the browser as
 * an HttpOnly cookie on the api's own host (learn-api.asklog.ai). The web
 * (learn.asklog.ai) is the same site, so the browser sends that cookie on its
 * credentialed requests to the api.
 */
import { createHash, randomUUID } from "node:crypto";
import { AUTH_BASE_PATH, SIGN_IN_LINK_MINUTES, USER_ROLES } from "@asklog-lms/contracts";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { magicLink } from "better-auth/plugins/magic-link";
import { and, eq, inArray, not, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { accounts, rateLimits, sessions, users, verifications } from "../db/schema.js";
import type { AuthConfig } from "./config.js";
import type { SendSignInEmail } from "./email.js";

const MAGIC_LINK_PATH = "/sign-in/magic-link";
// Sign-in emails, per client address and per recipient: enough to retry a
// typo or a slow inbox, too few to use the api to flood someone's mailbox.
const MAGIC_LINK_WINDOW_SECONDS = 10 * 60;
const MAGIC_LINKS_PER_IP = 5;
const MAGIC_LINKS_PER_EMAIL = 3;

/**
 * Counts one sign-in email to `email` in the shared `rate_limits` table and
 * says whether it is allowed. One statement, so concurrent requests on any api
 * replica cannot both pass. The key holds a hash, never the address itself.
 */
async function consumeEmailQuota(db: Db, email: string): Promise<boolean> {
  const key = `magic-link-email:${createHash("sha256").update(email.trim().toLowerCase()).digest("hex")}`;
  const now = Date.now();
  const windowStart = now - MAGIC_LINK_WINDOW_SECONDS * 1000;
  // last_request holds when the window began; better-auth prunes rows older
  // than its longest window, which includes this one (customRules below).
  const [row] = await db
    .insert(rateLimits)
    .values({ id: randomUUID(), key, count: 1, lastRequest: now })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${rateLimits.lastRequest} < ${windowStart} then 1 else ${rateLimits.count} + 1 end`,
        lastRequest: sql`case when ${rateLimits.lastRequest} < ${windowStart} then ${now} else ${rateLimits.lastRequest} end`,
      },
    })
    .returning({ count: rateLimits.count });
  return (row?.count ?? Infinity) <= MAGIC_LINKS_PER_EMAIL;
}

/**
 * Whether an account is an admin: its address is in ADMIN_EMAILS and proven
 * to be the account's own. Session lookups decide with this on every request
 * (./session.ts), so the stored role never grants anything by itself.
 */
export function isAdmin(user: { email: string; emailVerified: boolean }, adminEmails: string[]): boolean {
  return user.emailVerified && adminEmails.includes(user.email.toLowerCase());
}

/**
 * Brings the stored `users.role` in line with ADMIN_EMAILS, for anything that
 * reads the table directly: listed, verified addresses are admins, every other
 * admin a learner again.
 */
export async function syncAdmins(db: Db, adminEmails: string[]): Promise<void> {
  const listed = and(eq(users.emailVerified, true), inArray(users.email, adminEmails));
  await db
    .update(users)
    .set({ role: "learner" })
    .where(adminEmails.length ? and(eq(users.role, "admin"), not(listed!)) : eq(users.role, "admin"));
  if (adminEmails.length) {
    await db.update(users).set({ role: "admin" }).where(and(eq(users.role, "learner"), listed));
  }
}

export function createAuth(config: AuthConfig & { authSecret: string }, db: Db, sendSignInEmail: SendSignInEmail | null) {
  const socialProviders = {
    ...(config.github && { github: config.github }),
    ...(config.google && { google: config.google }),
  };

  return betterAuth({
    appName: "asklog learn",
    baseURL: config.apiUrl,
    basePath: AUTH_BASE_PATH,
    secret: config.authSecret,
    trustedOrigins: [config.webUrl],
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: users, session: sessions, account: accounts, verification: verifications, rateLimit: rateLimits },
    }),
    user: {
      // Set from ADMIN_EMAILS only (syncAdmins and the hook below), never from a request.
      additionalFields: {
        role: { type: [...USER_ROLES], required: false, defaultValue: "learner", input: false },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            // An emailed link proves the address before the account exists;
            // GitHub and Google may report one they have not verified. An
            // account under someone else's address would be theirs to take
            // over later, so it is never made. better-auth sends the code to
            // the sign-in page as ?error=email_not_verified.
            if (!user.emailVerified) {
              throw new APIError("FORBIDDEN", {
                code: "email_not_verified",
                message: "Verify this email address with the provider, or sign in with an emailed link.",
              });
            }
            return { data: { ...user, role: isAdmin(user, config.adminEmails) ? "admin" : "learner" } };
          },
        },
      },
      // The api never uses a provider's ID token after sign-in, so none is kept.
      account: {
        create: { before: async (account) => ({ data: { ...account, idToken: null } }) },
        update: { before: async (account) => ({ data: { ...account, idToken: null } }) },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
    },
    account: {
      // The api never calls GitHub or Google on a learner's behalf; access and
      // refresh tokens are kept only because the library stores them, and
      // encrypted at rest.
      encryptOAuthTokens: true,
      // Signing in with GitHub, Google or an emailed link lands on the same
      // account only when the provider has verified the address (no trusted
      // providers: those would skip that check) and the account's own address
      // is verified.
      accountLinking: { enabled: true, requireLocalEmailVerified: true },
    },
    socialProviders,
    plugins: sendSignInEmail
      ? [
          magicLink({
            expiresIn: SIGN_IN_LINK_MINUTES * 60,
            storeToken: "hashed",
            sendMagicLink: ({ email, url }) => sendSignInEmail({ to: email, url }),
          }),
        ]
      : [],
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: {
        [MAGIC_LINK_PATH]: { window: MAGIC_LINK_WINDOW_SECONDS, max: MAGIC_LINKS_PER_IP },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== MAGIC_LINK_PATH || typeof ctx.body?.email !== "string") return;
        if (!(await consumeEmailQuota(db, ctx.body.email))) {
          throw new APIError("TOO_MANY_REQUESTS", {
            message: "Too many sign-in emails for this address. Try again in a few minutes.",
          });
        }
      }),
    },
    // OAuth failures without their own errorCallbackURL land on the web's
    // sign-in page, which explains them.
    onAPIError: { errorURL: `${config.webUrl}/sign-in` },
    advanced: {
      // Traefik sets X-Real-Ip to the address it received the request from and
      // overwrites any value the client sent.
      ipAddress: { ipAddressHeaders: ["x-real-ip"] },
      // better-auth skips its origin and callback URL checks under
      // NODE_ENV=test; keep them on everywhere, so tests see production.
      disableOriginCheck: false,
      useSecureCookies: config.apiUrl.startsWith("https://"),
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax" },
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
