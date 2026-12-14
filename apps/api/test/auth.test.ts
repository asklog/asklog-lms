import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq, like, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app.js";
import { applyAdminEmails, authRouter, authRuntime, webCors } from "../src/auth/index.js";
import { getSessionUser, requireAdmin, requireUser } from "../src/auth/session.js";
import type { AnyApiFunction } from "../src/core/types.js";
import { unsentSignInEmails } from "../src/auth/email.js";
import { db } from "../src/db/client.js";
import { accounts, users, verifications } from "../src/db/schema.js";
import { useTestDatabase } from "./helpers/database.js";

const WEB = "http://localhost:5020";

process.env.GITHUB_CLIENT_ID = "gh-id";
process.env.GITHUB_CLIENT_SECRET = "gh-secret";
process.env.ADMIN_EMAILS = "Streamer@Example.com";

useTestDatabase();

let server: Server;
let base: string;

/** Functions that answer who they ran for, to check the function routes see the session. */
const callerSchema = z.object({ id: z.string(), role: z.string() });
const testFunctions: AnyApiFunction[] = [
  {
    name: "test/caller",
    inputSchema: z.object({}),
    outputSchema: callerSchema,
    run: async (_input, { caller }) => ({ id: caller.id, role: caller.role }),
  },
  {
    name: "test/admin-only",
    auth: "admin",
    inputSchema: z.object({}),
    outputSchema: callerSchema,
    run: async (_input, { caller }) => ({ id: caller.id, role: caller.role }),
  },
];

beforeAll(async () => {
  // Composed as server.ts composes it.
  const app = createApp({ functions: testFunctions, resolveCaller: getSessionUser, before: [webCors(), authRouter()] });
  app.get("/me", requireUser, (_req, res) => {
    res.json(res.locals.user);
  });
  app.get("/admin-only", requireAdmin, (_req, res) => {
    res.json({ ok: true });
  });
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

/**
 * GitHub, as the api's GitHub sign-in sees it: the token exchange and the
 * profile and email lookups answer for `githubUser`; every other request
 * (the tests' own, to the api) goes out as usual.
 */
let githubUser: { id: number; email: string; verified: boolean } | undefined;
const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://github.com/login/oauth/access_token")) {
      return Response.json({ access_token: "gh-access-token", token_type: "bearer", scope: "read:user,user:email" });
    }
    if (url === "https://api.github.com/user") {
      return Response.json({ id: githubUser!.id, login: "learner", name: "GitHub Learner", email: null, avatar_url: null });
    }
    if (url === "https://api.github.com/user/emails") {
      return Response.json([{ email: githubUser!.email, primary: true, verified: githubUser!.verified }]);
    }
    return realFetch(input, init);
  };
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

// Each request comes from its own address unless it names one, so the
// per-address limit only applies where a test means it to.
let nextIp = 1;
function call(path: string, init: RequestInit & { ip?: string } = {}) {
  return fetch(base + path, {
    redirect: "manual",
    ...init,
    headers: { origin: WEB, "x-real-ip": init.ip ?? `10.0.${Math.floor(nextIp / 250)}.${nextIp++ % 250}`, ...init.headers },
  });
}

function requestLink(email: string, { ip, callbackURL = `${WEB}/courses/postgres` }: { ip?: string; callbackURL?: string } = {}) {
  return call("/auth/sign-in/magic-link", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, callbackURL, errorCallbackURL: `${WEB}/sign-in` }),
    ip,
  });
}

function linkFor(email: string): URL {
  const sent = unsentSignInEmails.filter((m) => m.to.toLowerCase() === email.toLowerCase()).at(-1);
  if (!sent) throw new Error(`no sign-in email to ${email}`);
  return new URL(sent.url);
}

function cookieHeader(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

/** Signs in with an emailed link and returns the session cookie. */
async function signIn(email: string): Promise<string> {
  expect((await requestLink(email)).status).toBe(200);
  const link = linkFor(email);
  return cookieHeader(await call(link.pathname + link.search));
}

/** The ADMIN_EMAILS account's session, signed in once: each sign-in spends one of the address's emails. */
let streamer: Promise<string> | undefined;
function streamerCookie(): Promise<string> {
  return (streamer ??= signIn("streamer@example.com"));
}

describe("sign-in by email", () => {
  it("signs in and returns to where the learner started", async () => {
    expect((await requestLink("Learner@Example.com")).status).toBe(200);
    const link = linkFor("learner@example.com");
    expect(link.pathname).toBe("/auth/magic-link/verify");

    const verified = await call(link.pathname + link.search);
    expect(verified.status).toBe(302);
    expect(verified.headers.get("location")).toBe(`${WEB}/courses/postgres`);
    const setCookie = verified.headers.getSetCookie().join("\n");
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);

    const cookie = cookieHeader(verified);
    const session = (await (await call("/auth/get-session", { headers: { cookie } })).json()) as {
      user: { email: string; emailVerified: boolean };
    };
    expect(session.user.email).toBe("learner@example.com");
    expect(session.user.emailVerified).toBe(true);

    const me = await call("/me", { headers: { cookie } });
    expect(await me.json()).toMatchObject({ email: "learner@example.com", role: "learner" });
  });

  it("lets each link work once", async () => {
    await signIn("once@example.com");
    const link = linkFor("once@example.com");
    const again = await call(link.pathname + link.search);
    expect(again.status).toBe(302);
    expect(again.headers.get("location")).toMatch(/^http:\/\/localhost:5020\/sign-in\?error=/);
  });

  it("stores only a hash of the token", async () => {
    await requestLink("hash@example.com");
    const token = linkFor("hash@example.com").searchParams.get("token")!;
    const rows = await db()
      .select()
      .from(verifications)
      .where(or(eq(verifications.identifier, token), like(verifications.value, `%${token}%`)));
    expect(rows).toHaveLength(0);
  });

  it("refuses to send the learner back to another site", async () => {
    const sent = await requestLink("phish@example.com", { callbackURL: "https://evil.example/steal" });
    expect(sent.status).toBe(403);
    expect(unsentSignInEmails.some((m) => m.to === "phish@example.com")).toBe(false);
  });

  it("refuses requests from another origin", async () => {
    const sent = await call("/auth/sign-in/magic-link", {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      body: JSON.stringify({ email: "x@example.com", callbackURL: WEB }),
    });
    expect(sent.status).toBe(403);
  });

  it("limits sign-in emails per address", async () => {
    for (let i = 0; i < 3; i++) expect((await requestLink("flood@example.com")).status).toBe(200);
    expect((await requestLink("FLOOD@example.com")).status).toBe(429);
    expect(unsentSignInEmails.filter((m) => m.to === "flood@example.com")).toHaveLength(3);
  });

  it("limits sign-in emails per client", async () => {
    for (let i = 0; i < 5; i++) expect((await requestLink(`ip${i}@example.com`, { ip: "10.9.9.9" })).status).toBe(200);
    const blocked = await requestLink("ip5@example.com", { ip: "10.9.9.9" });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("x-retry-after")).toBeTruthy();
  });
});

describe("sessions and guards", () => {
  it("says which ways of signing in are on", async () => {
    // Google has no keys here; emailed links are logged outside production.
    expect(await (await call("/auth/methods")).json()).toEqual({ github: true, google: false, email: true });
  });

  it("answers 401 without a session", async () => {
    expect(await (await call("/me")).json()).toEqual({ error: "sign_in_required" });
    expect((await call("/admin-only")).status).toBe(401);
  });

  it("signs out", async () => {
    const cookie = await signIn("leaving@example.com");
    const out = await call("/auth/sign-out", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    });
    expect(out.status).toBe(200);
    expect((await call("/me", { headers: { cookie } })).status).toBe(401);
  });

  it("never takes the role from the learner", async () => {
    await call("/auth/sign-in/magic-link", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "sneaky@example.com", callbackURL: WEB, role: "admin" }),
    });
    const link = linkFor("sneaky@example.com");
    const cookie = cookieHeader(await call(link.pathname + link.search));
    expect(await (await call("/me", { headers: { cookie } })).json()).toMatchObject({ role: "learner" });
    expect(await (await call("/admin-only", { headers: { cookie } })).json()).toEqual({ error: "forbidden" });
  });

  it("makes ADMIN_EMAILS admins when they sign up", async () => {
    const cookie = await streamerCookie();
    expect(await (await call("/me", { headers: { cookie } })).json()).toMatchObject({ role: "admin" });
    expect((await call("/admin-only", { headers: { cookie } })).status).toBe(200);
  });

  it("takes ADMIN_EMAILS out of effect at once, before the stored role changes", async () => {
    const cookie = await streamerCookie();
    const { config } = authRuntime();
    const listed = config.adminEmails;
    config.adminEmails = [];
    try {
      expect((await call("/admin-only", { headers: { cookie } })).status).toBe(403);
    } finally {
      config.adminEmails = listed;
    }
    expect((await call("/admin-only", { headers: { cookie } })).status).toBe(200);
  });

  it("makes no one an admin by an address that is not verified", async () => {
    const cookie = await streamerCookie();
    await db().update(users).set({ emailVerified: false }).where(eq(users.email, "streamer@example.com"));
    try {
      expect(await (await call("/me", { headers: { cookie } })).json()).toMatchObject({ role: "learner" });
      await applyAdminEmails();
      const [row] = await db().select({ role: users.role }).from(users).where(eq(users.email, "streamer@example.com"));
      expect(row!.role).toBe("learner");
    } finally {
      await db().update(users).set({ emailVerified: true, role: "admin" }).where(eq(users.email, "streamer@example.com"));
    }
  });

  it("applies ADMIN_EMAILS to existing accounts at start-up", async () => {
    await signIn("former@example.com");
    await db().update(users).set({ role: "admin" }).where(eq(users.email, "former@example.com"));
    await db().update(users).set({ role: "learner" }).where(eq(users.email, "streamer@example.com"));
    await applyAdminEmails();
    const roles = Object.fromEntries(
      (await db().select({ email: users.email, role: users.role }).from(users)).map((u) => [u.email, u.role]),
    );
    expect(roles["former@example.com"]).toBe("learner");
    expect(roles["streamer@example.com"]).toBe("admin");
  });
});

describe("api functions", () => {
  function callFunction(name: string, cookie?: string) {
    return call(`/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: "{}",
    });
  }

  it("run for the signed-in account", async () => {
    expect(await (await callFunction("test/caller")).json()).toMatchObject({ errorCode: "UNAUTHENTICATED" });
    const cookie = await signIn("caller@example.com");
    const [user] = await db().select({ id: users.id }).from(users).where(eq(users.email, "caller@example.com"));
    expect(await (await callFunction("test/caller", cookie)).json()).toEqual({
      status: "ok",
      output: { id: user!.id, role: "learner" },
    });
    expect(await (await callFunction("test/admin-only", cookie)).json()).toMatchObject({ errorCode: "FORBIDDEN" });
  });

  it("run as admin for ADMIN_EMAILS", async () => {
    const cookie = await streamerCookie();
    expect(await (await callFunction("test/admin-only", cookie)).json()).toMatchObject({
      status: "ok",
      output: { role: "admin" },
    });
  });

  it("take credentialed calls from the web app", async () => {
    const preflight = await call("/test/caller", {
      method: "OPTIONS",
      headers: { "access-control-request-method": "POST", "access-control-request-headers": "content-type" },
    });
    expect(preflight.headers.get("access-control-allow-origin")).toBe(WEB);
    expect(preflight.headers.get("access-control-allow-credentials")).toBe("true");
  });
});

/** Signs in with GitHub as `user`, through the api's real callback, and returns the callback's answer. */
async function signInWithGitHub(user: { id: number; email: string; verified: boolean }): Promise<Response> {
  githubUser = user;
  const start = await call("/auth/sign-in/social", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ provider: "github", callbackURL: `${WEB}/courses`, errorCallbackURL: `${WEB}/sign-in` }),
  });
  expect(start.status).toBe(200);
  const state = new URL(((await start.json()) as { url: string }).url).searchParams.get("state");
  return call(`/auth/callback/github?code=one-time-code&state=${state}`, { headers: { cookie: cookieHeader(start) } });
}

async function accountsOf(email: string) {
  return db()
    .select({ providerId: accounts.providerId, accessToken: accounts.accessToken, idToken: accounts.idToken })
    .from(accounts)
    .innerJoin(users, eq(users.id, accounts.userId))
    .where(eq(users.email, email));
}

describe("GitHub sign-in", () => {
  it("makes an account for an address GitHub has verified", async () => {
    const callback = await signInWithGitHub({ id: 101, email: "new-gh@example.com", verified: true });
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe(`${WEB}/courses`);
    const me = await call("/me", { headers: { cookie: cookieHeader(callback) } });
    expect(await me.json()).toMatchObject({ email: "new-gh@example.com", role: "learner" });
  });

  it("makes no account for an address GitHub has not verified", async () => {
    const callback = await signInWithGitHub({ id: 102, email: "unverified-gh@example.com", verified: false });
    expect(callback.headers.get("location")).toMatch(/^http:\/\/localhost:5020\/sign-in\?error=email_not_verified/);
    expect(await db().select().from(users).where(eq(users.email, "unverified-gh@example.com"))).toEqual([]);
  });

  it("does not join an unverified GitHub address to the account that owns it", async () => {
    await signIn("owner@example.com");
    const callback = await signInWithGitHub({ id: 103, email: "owner@example.com", verified: false });
    expect(callback.headers.get("location")).toMatch(/error=account_not_linked/);
    expect((await accountsOf("owner@example.com")).map((a) => a.providerId)).not.toContain("github");
  });

  it("joins a verified GitHub address to the same account, keeping its tokens encrypted and no ID token", async () => {
    await signIn("both@example.com");
    const callback = await signInWithGitHub({ id: 104, email: "both@example.com", verified: true });
    expect(callback.headers.get("location")).toBe(`${WEB}/courses`);
    const github = (await accountsOf("both@example.com")).find((a) => a.providerId === "github");
    expect(github).toBeDefined();
    expect(github!.accessToken).not.toContain("gh-access-token");
    expect(github!.idToken).toBeNull();
  });

  it("stores no provider ID token", async () => {
    const context = await authRuntime().auth!.$context;
    const [user] = await db().select({ id: users.id }).from(users).where(eq(users.email, "both@example.com"));
    const created = await context.internalAdapter.createAccount({
      userId: user!.id,
      providerId: "google",
      accountId: "google-1",
      idToken: "header.payload.signature",
    });
    const updated = await context.internalAdapter.updateAccount(created.id, { idToken: "header.payload.signature" });
    expect(created.idToken ?? null).toBeNull();
    expect(updated?.idToken ?? null).toBeNull();
    const [stored] = await db().select({ idToken: accounts.idToken }).from(accounts).where(eq(accounts.id, created.id));
    expect(stored!.idToken).toBeNull();
  });
});

describe("GitHub and CORS", () => {
  it("starts GitHub sign-in with the api's callback URL", async () => {
    const response = await call("/auth/sign-in/social", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "github", callbackURL: `${WEB}/courses/postgres` }),
    });
    expect(response.status).toBe(200);
    const authorize = new URL(((await response.json()) as { url: string }).url);
    expect(authorize.origin + authorize.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(authorize.searchParams.get("redirect_uri")).toBe("http://localhost:5021/auth/callback/github");
    expect(authorize.searchParams.get("client_id")).toBe("gh-id");
  });

  it("lets the web app, and only it, call with credentials", async () => {
    const allowed = await call("/auth/get-session", {
      method: "OPTIONS",
      headers: { "access-control-request-method": "GET" },
    });
    expect(allowed.headers.get("access-control-allow-origin")).toBe(WEB);
    expect(allowed.headers.get("access-control-allow-credentials")).toBe("true");

    const other = await call("/auth/get-session", {
      method: "OPTIONS",
      headers: { origin: "https://evil.example", "access-control-request-method": "GET" },
    });
    expect(other.headers.get("access-control-allow-origin")).not.toBe("https://evil.example");
  });
});
