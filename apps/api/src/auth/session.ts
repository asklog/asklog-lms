/**
 * Who is signed in, for the api's own routes. The web hiding a page is never
 * the check: every route that needs an account uses one of these guards.
 */
import { AUTH_ERRORS, sessionUserSchema, type SessionUser } from "@asklog-lms/contracts";
import type { Request, RequestHandler } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { isAdmin } from "./better-auth.js";
import { authRuntime } from "./index.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      /** Set by requireUser and requireAdmin. */
      user?: SessionUser;
    }
  }
}

/** The account signed in on this request, or null. */
export async function getSessionUser(req: Request): Promise<SessionUser | null> {
  const { auth, config } = authRuntime();
  if (!auth) return null;
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!session) return null;
  const { id, email, name, image } = session.user;
  // From the current ADMIN_EMAILS, not the stored role: removing an address
  // takes effect on the next request, whether or not syncAdmins has run.
  const role = isAdmin(session.user, config.adminEmails) ? "admin" : "learner";
  return sessionUserSchema.parse({ id, email, name, image, role });
}

/** Lets signed-in accounts through (401 otherwise) and puts the account in res.locals.user. */
export const requireUser: RequestHandler = async (req, res, next) => {
  const user = await getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: AUTH_ERRORS.signInRequired });
    return;
  }
  res.locals.user = user;
  next();
};

/** Lets only admins through: 401 when signed out, 403 for any other account. */
export const requireAdmin: RequestHandler = async (req, res, next) => {
  const user = await getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: AUTH_ERRORS.signInRequired });
    return;
  }
  if (user.role !== "admin") {
    res.status(403).json({ error: AUTH_ERRORS.forbidden });
    return;
  }
  res.locals.user = user;
  next();
};
