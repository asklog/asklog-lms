/**
 * Topic proposals by hand (src/topics/proposals.ts), against DATABASE_URL or
 * the local database:
 *
 *   pnpm --filter @asklog-lms/api topics propose --agent claude|codex [--limit N] [--dry-run]
 *   pnpm --filter @asklog-lms/api topics export [--limit N] [--out FILE]
 *   pnpm --filter @asklog-lms/api topics import FILE --by AGENT
 *
 * `propose` exports the sections that have no topics yet, hands them to a
 * coding agent on this machine (Claude Code or Codex, on the streamer's own
 * subscription; no API key, nothing billed per call) with every tool turned
 * off, keeps its answer under .topics/, and imports it as proposals for the
 * admin to review. `--dry-run` stops before the import. `export` and `import`
 * are the same two halves, for running any other agent in between.
 */
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { closeDb } from "../db/client.js";
import { errorMessage } from "../ingest/ingest.js";
import { importProposals, parseProposal, proposalInput, type ImportResult } from "../topics/proposals.js";

const USAGE = `usage: topics.ts propose --agent claude|codex [--limit N] [--dry-run]
       topics.ts export [--limit N] [--out FILE]
       topics.ts import FILE --by AGENT`;

const AGENTS = ["claude", "codex"] as const;
type Agent = (typeof AGENTS)[number];
const AGENT_TIMEOUT_MS = 15 * 60 * 1000;

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      agent: { type: "string" },
      limit: { type: "string", default: "40" },
      out: { type: "string" },
      by: { type: "string" },
      "dry-run": { type: "boolean" },
    },
  });
  const [command, file] = positionals;
  const limit = Number(values.limit);
  const usable =
    Number.isInteger(limit) &&
    limit > 0 &&
    limit <= 500 &&
    ((command === "propose" && positionals.length === 1 && AGENTS.includes(values.agent as Agent)) ||
      (command === "export" && positionals.length === 1) ||
      (command === "import" && positionals.length === 2 && !!values.by));
  if (!usable) {
    console.error(USAGE);
    return 64;
  }

  try {
    if (command === "export") {
      const json = JSON.stringify(await proposalInput({ limit }), null, 2);
      if (values.out) await writeFile(values.out, `${json}\n`);
      else console.log(json);
      return 0;
    }
    if (command === "import") {
      const proposal = parseProposal(await readFile(file!, "utf8"));
      report(await importProposals(proposal, { proposedBy: values.by!, sourceRun: `${values.by}-${stamp()}` }));
      return 0;
    }

    const agent = values.agent as Agent;
    const input = await proposalInput({ limit });
    if (input.sections.length === 0) {
      console.log("[topics] every section already has topics; nothing to propose");
      return 0;
    }
    const run = `${agent}-${stamp()}`;
    console.log(`[topics] asking ${agent} about ${input.sections.length} sections (run ${run})`);
    const answer = await askAgent(agent, `${input.instructions}\n\nInput:\n${JSON.stringify({ ...input, instructions: undefined })}`);
    await mkdir(".topics", { recursive: true });
    const saved = join(".topics", `${run}.txt`);
    await writeFile(saved, answer);
    const proposal = parseProposal(answer);
    console.log(`[topics] ${agent} proposed ${proposal.topics.length} new topics for ${proposal.sections.length} sections; answer kept in ${saved}`);
    if (values["dry-run"]) return 0;
    report(await importProposals(proposal, { proposedBy: agent, sourceRun: run }));
    return 0;
  } catch (error) {
    console.error(`[topics] ${command} failed: ${errorMessage(error)}`);
    return 1;
  } finally {
    await closeDb();
  }
}

function report(result: ImportResult): void {
  console.log(`[topics] proposed: ${result.topicsAdded} new topics, ${result.tagsAdded} section tags; review them in the admin`);
  for (const note of result.notes) console.log(`[topics]   ${note}`);
}

/** Runs the agent headless with no tools, the prompt on stdin; resolves to its answer. */
async function askAgent(agent: Agent, prompt: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "asklog-topics-"));
  const last = join(dir, "answer.txt");
  const [command, args] =
    agent === "claude"
      ? (["claude", ["-p", "--output-format", "text", "--tools", ""]] as const)
      : (["codex", ["exec", "--skip-git-repo-check", "--sandbox", "read-only", "--output-last-message", last, "-"]] as const);
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"], timeout: AGENT_TIMEOUT_MS });
      let out = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => (out += chunk));
      child.on("error", (error) => reject(new Error(`Could not start ${command}: ${error.message}`)));
      child.on("close", (code, signal) =>
        code === 0 ? resolve(out) : reject(new Error(`${command} exited with ${signal ?? `code ${code}`}`)),
      );
      child.stdin.end(prompt);
    });
    return agent === "codex" ? await readFile(last, "utf8") : stdout;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
