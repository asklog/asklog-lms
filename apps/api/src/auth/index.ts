/**
 * Sign-in for the api: the `/auth/*` routes, CORS for the web, and the
 * session guards in ./session.ts. Everything is built on first use from the
 * environment and the shared database pool.
 */
import { AUTH_BASE_PATH, AUTH_ERRORS, AUTH_METHODS_PATH, type SignInMethods } from "@asklog-lms/contracts";
import cors from "cors";
import { Router, type RequestHandler } from "express";
import { toNodeHandler } from "better-auth/node";
import { db } from "../db/client.js";
import { createAuth, syncAdmins, type Auth } from "./better-auth.js";
import { loadAuthConfig, type AuthConfig } from "./config.js";
import { createEmailSender } from "./email.js";

export interface AuthRuntime {
  config: AuthConfig;
  /** Null when AUTH_SECRET is not set: sign-in is off. */
  auth: Auth | null;
  methods: SignInMethods;
}

let runtime: AuthRuntime | undefined;

export function authRuntime(): AuthRuntime {
  if (runtime) return runtime;
  const config = loadAuthConfig();
  const sendSignInEmail = createEmailSender(config);
  const auth = config.authSecret ? createAuth({ ...config, authSecret: config.authSecret }, db(), sendSignInEmail) : null;
  const methods = {
    github: Boolean(auth && config.github),
    google: Boolean(auth && config.google),
    email: Boolean(auth && sendSignInEmail),
  };
  runtime = { config, auth, methods };
  return runtime;
}

/** Says at start-up which ways of signing in are off, so a missing secret shows in the logs. */
export function reportAuth(log: (message: string) => void = console.warn): void {
  const { config, auth } = authRuntime();
  if (!auth) return log("[auth] sign-in is off: AUTH_SECRET is not set");
  if (!config.github) log("[auth] GitHub sign-in is off: GITHUB_CLIENT_ID/SECRET are not set");
  if (!config.google) log("[auth] Google sign-in is off: GOOGLE_CLIENT_ID/SECRET are not set");
  if (config.production && !config.resendApiKey) log("[auth] email sign-in is off: RESEND_API_KEY is not set");
}

/** Applies ADMIN_EMAILS to the accounts already there. */
export async function applyAdminEmails(): Promise<void> {
  await syncAdmins(db(), authRuntime().config.adminEmails);
}

/** Lets the web, and only the web, call the api from a browser with its cookies. */
export function webCors(): RequestHandler {
  return cors({ origin: authRuntime().config.webUrl, credentials: true, maxAge: 600 });
}

/** better-auth under /auth. It reads the raw body itself, so mount it before any body parser. */
export function authRouter(): Router {
  const router = Router();
  const { auth, methods } = authRuntime();
  router.get(AUTH_METHODS_PATH, (_req, res) => {
    res.json(methods);
  });
  // With sign-in off no one can be signed in: say so, as better-auth does,
  // rather than fail the session check every page makes.
  if (!auth) {
    router.get(`${AUTH_BASE_PATH}/get-session`, (_req, res) => {
      res.json(null);
    });
  }
  router.all(
    `${AUTH_BASE_PATH}/*splat`,
    auth
      ? toNodeHandler(auth)
      : (_req, res) => {
          res.status(503).json({ error: AUTH_ERRORS.signInUnavailable });
        },
  );
  return router;
}
