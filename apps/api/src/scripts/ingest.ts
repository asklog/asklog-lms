/**
 * One ingest run of the YouTube channel (src/ingest), recorded in
 * ingest_runs. Run nightly by the CronJob (deployment/kubernetes/ingest), and
 * by hand:
 *
 *   pnpm --filter @asklog-lms/api ingest sync|reconcile [--by NAME]
 *   pnpm --filter @asklog-lms/api ingest check
 *
 * `sync` brings the channel's listed videos up to date; `reconcile` also
 * rechecks every stored video and every video a course uses. The nightly job
 * runs `reconcile --nightly`. `check` emails the admins and exits 1 when no
 * reconcile has succeeded for more than a day. Exits 64 for bad usage, 1 when
 * the run fails, and 75 (EX_TEMPFAIL) when another run is still running.
 */
import { hostname, userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadAuthConfig } from "../auth/config.js";
import { closeDb, db } from "../db/client.js";
import { alertWhenOverdue } from "../ingest/health.js";
import { errorMessage, runIngest, type IngestKind } from "../ingest/ingest.js";
import { IngestRunActiveError } from "../ingest/store.js";

const USAGE = "usage: ingest.ts sync|reconcile [--nightly | --by NAME]\n       ingest.ts check";

export async function main(argv = process.argv.slice(2)): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { nightly: { type: "boolean" }, by: { type: "string" } },
    });
  } catch (error) {
    console.error(`${errorMessage(error)}\n${USAGE}`);
    return 64;
  }
  const { positionals, values } = parsed;
  if (argv.length === 1 && argv[0] === "check") return check();
  const [kind] = positionals;
  if (positionals.length !== 1 || (kind !== "sync" && kind !== "reconcile") || (values.nightly && values.by)) {
    console.error(USAGE);
    return 64;
  }

  const request = values.nightly
    ? ({ kind, trigger: "nightly", triggeredBy: null } as const)
    : ({ kind: kind as IngestKind, trigger: "manual", triggeredBy: values.by ?? `${userInfo().username}@${hostname()}` } as const);
  try {
    const { runId, counts } = await runIngest(request);
    console.log(
      `[ingest] ${kind} ok run=${runId} checked=${counts.checked} available=${counts.available} unavailable=${counts.unavailable} sections=${counts.sections}`,
    );
    return 0;
  } catch (error) {
    if (error instanceof IngestRunActiveError) {
      console.error(`[ingest] ${kind} skipped: ${error.message}`);
      return 75;
    }
    console.error(`[ingest] ${kind} failed: ${errorMessage(error)}`);
    return 1;
  } finally {
    await closeDb();
  }
}

async function check(): Promise<number> {
  try {
    const problem = await alertWhenOverdue(db, loadAuthConfig());
    if (problem === null) {
      console.log("[ingest] check ok");
      return 0;
    }
    console.error(`[ingest] check failed: ${problem}`);
  } catch (error) {
    console.error(`[ingest] check failed, and the admins could not be emailed: ${errorMessage(error)}`);
  } finally {
    await closeDb();
  }
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
