import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { authRouter, webCors } from "../src/auth/index.js";
import { getSessionUser, requireUser } from "../src/auth/session.js";
import { functions } from "../src/functions/index.js";

// A production api whose `asklog-lms-auth` Secret is missing. No database:
// nothing here may touch one.
process.env.NODE_ENV = "production";
process.env.AUTH_SECRET = "";

it("says sign-in is off, answers 503 to signing in, and keeps the rest up", async () => {
  const app = createApp({ functions, resolveCaller: getSessionUser, before: [webCors(), authRouter()] });
  app.get("/me", requireUser, (_req, res) => {
    res.json(res.locals.user);
  });
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string) =>
    fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  try {
    const session = await fetch(`${base}/auth/get-session`);
    expect(session.status).toBe(200);
    expect(await session.json()).toBeNull();
    expect(await (await fetch(`${base}/auth/methods`)).json()).toEqual({ github: false, google: false, email: false });
    const signIn = await post("/auth/sign-in/magic-link");
    expect(signIn.status).toBe(503);
    expect(await signIn.json()).toEqual({ error: "sign_in_unavailable" });
    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect(await (await post("/system/health")).json()).toEqual({ status: "ok", output: { status: "ok" } });
    expect((await fetch(`${base}/me`)).status).toBe(401);
    expect(await (await post("/progress/course")).json()).toMatchObject({ errorCode: "UNAUTHENTICATED" });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
