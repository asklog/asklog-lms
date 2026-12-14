import { createApp } from "./app.js";
import { applyAdminEmails, authRouter, reportAuth, webCors } from "./auth/index.js";
import { getSessionUser } from "./auth/session.js";
import { functions } from "./functions/index.js";

const port = Number(process.env.PORT ?? 5021);

const app = createApp({ functions, resolveCaller: getSessionUser, before: [webCors(), authRouter()] });

reportAuth();
// Only keeps users.role current for direct readers; admin checks use ADMIN_EMAILS itself.
// The error's type only: a query error carries its bound values, the addresses.
applyAdminEmails().catch((error: unknown) =>
  console.error("[auth] Could not apply ADMIN_EMAILS to users.role", error instanceof Error ? error.name : typeof error),
);

// Express 5 hands a failed listen (such as a port in use) to this callback.
app.listen(port, (error) => {
  if (error) throw error;
  console.log(`api listening on http://localhost:${port}`);
});
