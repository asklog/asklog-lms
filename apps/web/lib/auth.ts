import { AUTH_ERRORS, AUTH_METHODS_PATH, signInMethodsSchema, type SignInMethods } from "@asklog-lms/contracts";
import { magicLinkClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { API_URL } from "./site";

const API_ROOT = API_URL.replace(/\/$/, "");

// The session is an HttpOnly cookie on the api's host; the browser sends it
// because the site and the api are the same site and every call includes
// credentials.
export const authClient = createAuthClient({
  baseURL: `${API_ROOT}/auth`,
  fetchOptions: { credentials: "include" },
  plugins: [magicLinkClient()],
});

export type SessionUser = typeof authClient.$Infer.Session.user;

/**
 * Who is signed in. `unknown` means the api could not be asked (offline, or
 * sign-in is down): the learner may well be signed in, so nothing should act
 * as if they were signed out.
 */
export type Session =
  | { status: "loading" }
  | { status: "signed-in"; user: SessionUser }
  | { status: "signed-out" }
  | { status: "unknown"; retry: () => void };

export function useSession(): Session {
  const { data, isPending, error, refetch } = authClient.useSession();
  if (data) return { status: "signed-in", user: data.user };
  if (isPending) return { status: "loading" };
  // better-auth answers a missing or expired session with no data and no
  // error (or a 401); any other error leaves the answer unknown.
  if (error && error.status !== 401) return { status: "unknown", retry: () => void refetch() };
  return { status: "signed-out" };
}

// Any origin works: only whether a path stays on it matters.
const SAME_SITE = "https://same-site.invalid";

/**
 * Where to go after signing in, from a `next` parameter. It is resolved as the
 * browser would resolve it, and only a path on this site counts, so a crafted
 * link (`//host`, `/\host`, `/.//host`, a tab inside `//`) cannot send the learner
 * elsewhere. Returns the normalized path, query and fragment.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/")) return "/";
  let url: URL;
  try {
    url = new URL(next, SAME_SITE);
  } catch {
    return "/";
  }
  if (url.origin !== SAME_SITE) return "/";
  // `/.//host` normalizes to the path `//host`, which on its own means another site.
  if (url.pathname.startsWith("//")) return "/";
  const path = url.pathname + url.search + url.hash;
  // What the router is given must itself stay on this site.
  return new URL(path, SAME_SITE).origin === SAME_SITE ? path : "/";
}

/** The sign-in page, returning to `next` afterwards. */
export function signInHref(next: string, intent?: SignInIntent): string {
  const params = new URLSearchParams({ next: safeNext(next) });
  if (intent) params.set("intent", intent);
  return `/sign-in?${params}`;
}

/** What the learner was doing when sign-in was asked for; it sets the page's heading. */
export type SignInIntent = "start-course" | "mark-done";

/** How long the sign-in page waits to hear which ways of signing in are on. */
export const SIGN_IN_METHODS_DEADLINE_MS = 3000;

/** What the api said about the ways of signing in. */
export type SignInMethodsAnswer =
  | { status: "known"; methods: SignInMethods }
  /** An api from before /auth/methods with sign-in on: every way is offered. */
  | { status: "unknown" }
  /** No answer within the deadline, no connection, or an error worth trying again. */
  | { status: "unreachable" };

const EVERY_WAY_OFF: SignInMethods = { github: false, google: false, email: false };

/** What an api from before /auth/methods answers: better-auth's 404 with sign-in on, the 503 with it off. */
async function legacyAnswer(response: Response): Promise<SignInMethodsAnswer> {
  if (response.status === 404) return { status: "unknown" };
  if (response.status === 503) {
    const body: unknown = await response.json().catch(() => null);
    const off = typeof body === "object" && body !== null && "error" in body;
    if (off && body.error === AUTH_ERRORS.signInUnavailable) return { status: "known", methods: EVERY_WAY_OFF };
  }
  return { status: "unreachable" };
}

/** Which ways of signing in the api has on, asked with a deadline so a stalled answer cannot hold the page. */
export async function signInMethods(): Promise<SignInMethodsAnswer> {
  const abort = new AbortController();
  const deadline = setTimeout(() => abort.abort(), SIGN_IN_METHODS_DEADLINE_MS);
  try {
    const response = await fetch(API_ROOT + AUTH_METHODS_PATH, { credentials: "omit", signal: abort.signal });
    if (!response.ok) return await legacyAnswer(response);
    const methods = signInMethodsSchema.safeParse(await response.json());
    return methods.success ? { status: "known", methods: methods.data } : { status: "unreachable" };
  } catch {
    return { status: "unreachable" };
  } finally {
    clearTimeout(deadline);
  }
}

/** Signs out; false when the api could not be reached or refused, so the session may still be live. */
export async function signOut(): Promise<boolean> {
  let signedOut: boolean;
  try {
    const { error } = await authClient.signOut();
    signedOut = !error;
  } catch {
    signedOut = false;
  }
  // Once signed out, from any page, nothing queued for the learner is sent.
  // If sign-out failed they are still signed in, and their writes go on.
  // (Loaded on demand: the writer reads the api, which reads this module.)
  if (signedOut) (await import("./progressWriter")).retireProgressWriter();
  return signedOut;
}
