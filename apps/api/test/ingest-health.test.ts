/**
 * Noticing that the nightly reconcile stopped succeeding
 * (src/ingest/health.ts): by the missing success, whatever stopped it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadAuthConfig } from "../src/auth/config.js";
import { db } from "../src/db/client.js";
import { ingestRuns } from "../src/db/schema.js";
import { alertWhenOverdue, ingestHealth } from "../src/ingest/health.js";
import { useTestDatabase } from "./helpers/database.js";

useTestDatabase();

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000);
const record = (kind: "sync" | "reconcile", status: "succeeded" | "failed", hours: number, error: string | null = null) =>
  db().insert(ingestRuns).values({ kind, status, trigger: "nightly", startedAt: hoursAgo(hours), finishedAt: hoursAgo(hours), error });

const config = loadAuthConfig({ RESEND_API_KEY: "test-key", ADMIN_EMAILS: "a@example.test, b@example.test" });
const sent = vi.spyOn(globalThis, "fetch");

beforeEach(async () => {
  await db().delete(ingestRuns);
  sent.mockReset().mockImplementation(async () => Response.json({ id: "email" }));
});
afterEach(() => vi.clearAllMocks());

describe("the nightly reconcile", () => {
  it("is fine while one succeeded in the last day, even if a later one failed", async () => {
    await record("reconcile", "succeeded", 24);
    await record("reconcile", "failed", 1, "feed down");
    expect(await ingestHealth(db())).toMatchObject({ overdue: false, lastError: "feed down" });
    expect(await alertWhenOverdue(db, config)).toBeNull();
    expect(sent).not.toHaveBeenCalled();
  });

  it("is overdue with no run recorded at all, and a sync does not count", async () => {
    await record("sync", "succeeded", 1);
    expect(await ingestHealth(db())).toEqual({ lastSuccessAt: null, overdue: true, lastError: null });
  });

  it("emails every admin once it is overdue, with the last error", async () => {
    await record("reconcile", "succeeded", 26);
    await record("reconcile", "failed", 2, "Empty public listing");
    expect(await alertWhenOverdue(db, config)).toContain("Empty public listing");
    expect(sent).toHaveBeenCalledOnce();
    const email = JSON.parse(String(sent.mock.calls[0]![1]!.body));
    expect(email).toMatchObject({ to: ["a@example.test", "b@example.test"], subject: expect.stringContaining("not succeeding") });
    expect(email.text).toContain("Empty public listing");
  });

  it("emails when the database cannot be read", async () => {
    const down = () => {
      throw new Error("connect ECONNREFUSED");
    };
    expect(await alertWhenOverdue(down, config)).toContain("ECONNREFUSED");
    expect(sent).toHaveBeenCalledOnce();
  });

  it("says so when no email can be sent, and fails when Resend refuses it", async () => {
    expect(await alertWhenOverdue(db, loadAuthConfig({}))).toContain("No email was sent");
    expect(sent).not.toHaveBeenCalled();
    sent.mockImplementation(async () => new Response("bad key", { status: 401 }));
    await expect(alertWhenOverdue(db, config)).rejects.toThrow("Resend refused the email: 401");
  });
});
