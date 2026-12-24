/**
 * Whether the nightly reconcile still succeeds. It looks for a success, not
 * for failures, so it also notices a job that never started or died before
 * its run was recorded. The admin's overview shows it, and
 * `scripts/ingest.ts check` emails the admins (deployment/README.md).
 */
import type { AdminIngestOutput } from "@asklog-lms/contracts";
import { and, desc, eq } from "drizzle-orm";
import type { AuthConfig } from "../auth/config.js";
import { sendEmail } from "../auth/email.js";
import type { Db } from "../db/client.js";
import { ingestRuns } from "../db/schema.js";
import { errorMessage } from "./ingest.js";

/** A nightly run is due every 24 hours; this leaves it an hour to finish. */
export const RECONCILE_OVERDUE_MS = 25 * 60 * 60 * 1000;

export async function ingestHealth(db: Db, now = new Date()): Promise<AdminIngestOutput> {
  const reconciles = eq(ingestRuns.kind, "reconcile");
  const [success] = await db
    .select({ at: ingestRuns.finishedAt })
    .from(ingestRuns)
    .where(and(reconciles, eq(ingestRuns.status, "succeeded")))
    .orderBy(desc(ingestRuns.startedAt))
    .limit(1);
  const [last] = await db
    .select({ status: ingestRuns.status, error: ingestRuns.error })
    .from(ingestRuns)
    .where(reconciles)
    .orderBy(desc(ingestRuns.startedAt))
    .limit(1);
  const at = success?.at ?? null;
  return {
    lastSuccessAt: at?.toISOString() ?? null,
    overdue: at === null || now.getTime() - at.getTime() > RECONCILE_OVERDUE_MS,
    lastError: last?.status === "failed" ? last.error : null,
  };
}

/**
 * Checks the reconcile and emails every admin when it is overdue, or when
 * that cannot be told. Answers what is wrong, or null.
 */
export async function alertWhenOverdue(db: () => Db, config: AuthConfig): Promise<string | null> {
  let problem: string;
  try {
    const health = await ingestHealth(db());
    if (!health.overdue) return null;
    problem = [
      health.lastSuccessAt ? `The nightly video check last succeeded at ${health.lastSuccessAt}.` : "The nightly video check has never succeeded.",
      health.lastError && `Its last run failed: ${health.lastError}`,
    ].filter(Boolean).join(" ");
  } catch (error) {
    problem = `Whether the nightly video check succeeded could not be read: ${errorMessage(error)}`;
  }
  if (!config.resendApiKey || config.adminEmails.length === 0) {
    return `${problem} No email was sent: RESEND_API_KEY or ADMIN_EMAILS is not set.`;
  }
  await sendEmail(config.resendApiKey, {
    from: config.emailFrom,
    to: config.adminEmails,
    subject: "asklog learn: the nightly video check is not succeeding",
    text: [
      problem,
      "",
      "Until it succeeds, a stream removed or made private on YouTube can stay visible on the site.",
      'How to look into it: deployment/README.md, "YouTube ingest".',
    ].join("\n"),
  });
  return problem;
}
