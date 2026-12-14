/**
 * Sign-in (`/auth/*` on the api, served by better-auth) as the web and the
 * api's own routes see it. The session is an HttpOnly cookie on the api's
 * host; the web sends it with every credentialed request.
 */

import { z } from "zod";
import { USER_ROLES } from "./catalog.js";

/** Where the api serves sign-in. */
export const AUTH_BASE_PATH = "/auth";

/** Where the api says which ways of signing in are on; it answers even when sign-in is off. */
export const AUTH_METHODS_PATH = `${AUTH_BASE_PATH}/methods`;

export const AUTH_PROVIDERS = ["github", "google"] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

/**
 * The signed-in account as the api's routes and functions see it. `role` is
 * decided on every request from ADMIN_EMAILS, never read from a client.
 */
export const sessionUserSchema = z.object({
  id: z.string().min(1),
  email: z.string().min(1),
  /** Empty for an account made from an emailed link. */
  name: z.string(),
  image: z.string().nullish(),
  role: z.enum(USER_ROLES),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

/** The ways of signing in the api has on: each needs its own keys, and none works without AUTH_SECRET. */
export const signInMethodsSchema = z.object({
  github: z.boolean(),
  google: z.boolean(),
  email: z.boolean(),
});
export type SignInMethods = z.infer<typeof signInMethodsSchema>;

/** How long an emailed sign-in link works. */
export const SIGN_IN_LINK_MINUTES = 15;

/** What a learner was doing when sign-in was asked for; the sign-in page's heading follows it. */
export const SIGN_IN_INTENTS = ["start-course", "mark-done"] as const;
export type SignInIntent = (typeof SIGN_IN_INTENTS)[number];

/** The api's answer when a route needs a signed-in account (401) or an admin (403). */
export const AUTH_ERRORS = {
  signInRequired: "sign_in_required",
  forbidden: "forbidden",
  signInUnavailable: "sign_in_unavailable",
} as const;
