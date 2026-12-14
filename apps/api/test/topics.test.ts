/**
 * Topic proposals (src/topics/proposals.ts) on a real, migrated database:
 * which sections an agent is asked about, how its answer is read, and that
 * importing it only ever adds proposals, idempotently, leaving what the
 * streamer decided alone.
 */
import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../src/db/client.js";
import { categories, channels, sections, sectionTopics, topics, videos } from "../src/db/schema.js";
import { main } from "../src/scripts/topics.js";
import { importProposals, parseProposal, proposalInput, type ProposalFile } from "../src/topics/proposals.js";
import { useTestDatabase } from "./helpers/database.js";

useTestDatabase();

let ids: { k3s: string; argo: string; hidden: string; rejected: string };

beforeEach(async () => {
  for (const table of [sectionTopics, topics, categories, sections, videos, channels]) await db().delete(table);
  const [channel] = await db().insert(channels).values({ externalId: "UCchannel", title: "Asklog" }).returning();
  const video = async (externalId: string, values: Partial<typeof videos.$inferInsert> = {}) =>
    (
      await db()
        .insert(videos)
        .values({
          channelId: channel!.id,
          externalId,
          title: `Stream ${externalId}`,
          publishedAt: new Date("2026-12-01T18:00:00Z"),
          durationSeconds: 3600,
          privacyStatus: "public",
          embeddable: true,
          availability: "available",
          playbackConfirmedAt: new Date(),
          playbackConfirmedBy: "reviewer",
          ...values,
        })
        .returning()
    )[0]!;
  const live = await video("vid00000001");
  const gone = await video("vid00000002", { availability: "unavailable", unavailableReason: "removed", unavailableSince: new Date() });
  const section = async (videoId: string, startSeconds: number, title: string, status: "proposed" | "rejected" = "proposed") =>
    (await db().insert(sections).values({ videoId, startSeconds, endSeconds: startSeconds + 600, title, source: "chapter", status }).returning())[0]!.id;
  ids = {
    k3s: await section(live.id, 0, "Installing k3s"),
    argo: await section(live.id, 600, "Argo CD sync waves"),
    rejected: await section(live.id, 1200, "Chat and giveaways", "rejected"),
    hidden: await section(gone.id, 0, "Gone"),
  };
  await db().insert(categories).values({ slug: "devops", name: "DevOps" });
});

describe("the agent's input", () => {
  it("is the untagged sections of playable videos, with the taxonomy so far", async () => {
    const [devops] = await db().select().from(categories);
    await db().insert(topics).values({ slug: "k3s", name: "k3s", categoryId: devops!.id, status: "approved" });

    const input = await proposalInput({ limit: 10 });

    expect(input.categories).toEqual([{ slug: "devops", name: "DevOps" }]);
    expect(input.topics).toEqual([{ slug: "k3s", name: "k3s", category: "devops", status: "approved", aliases: [] }]);
    expect(input.sections.map((s) => s.title)).toEqual(["Installing k3s", "Argo CD sync waves"]);
    expect(input.sections[0]).toMatchObject({ sectionId: ids.k3s, startSeconds: 0, endSeconds: 600, video: { title: "Stream vid00000001" } });
    expect(input.instructions).toContain('"sections"');

    // A section with any tag, even only proposed, is not asked about again.
    await importProposals(proposal({ sections: [{ sectionId: ids.k3s, topics: ["k3s"], note: null }] }), by);
    expect((await proposalInput({ limit: 10 })).sections.map((s) => s.sectionId)).toEqual([ids.argo]);
    expect((await proposalInput({ limit: 1 })).sections).toHaveLength(1);
  });
});

const by = { proposedBy: "claude", sourceRun: "claude-test" };
const proposal = (file: Partial<ProposalFile>): ProposalFile => ({ topics: [], sections: [], ...file });

describe("importing proposals", () => {
  it("adds new topics and section tags as proposed, idempotently", async () => {
    const file = proposal({
      topics: [
        { slug: "argo-cd", name: "Argo CD", category: "devops", description: "GitOps for Kubernetes.", aliases: ["argocd"] },
        { slug: "k3s", name: "k3s", category: null, description: null, aliases: [] },
      ],
      sections: [
        { sectionId: ids.argo, topics: ["argo-cd", "k3s"], note: "syncs an app to k3s" },
        { sectionId: ids.k3s, topics: ["k3s"], note: null },
      ],
    });

    expect(await importProposals(file, by)).toEqual({ topicsAdded: 2, tagsAdded: 3, notes: [] });
    expect(await importProposals(file, by)).toEqual({ topicsAdded: 0, tagsAdded: 0, notes: [] });

    const [argo] = await db().select().from(topics).where(eq(topics.slug, "argo-cd"));
    expect(argo).toMatchObject({ name: "Argo CD", status: "proposed", proposedBy: "claude", sourceRun: "claude-test", aliases: ["argocd"] });
    expect(argo?.categoryId).not.toBeNull();
    const tags = await db().select().from(sectionTopics).where(eq(sectionTopics.sectionId, ids.argo));
    expect(tags).toHaveLength(2);
    expect(tags[0]).toMatchObject({ status: "proposed", proposedBy: "claude", note: "syncs an app to k3s" });
  });

  it("skips a name collision without losing other proposals or guessing a slug", async () => {
    await db().insert(topics).values({ slug: "argocd", name: "Argo CD", status: "approved" });
    const result = await importProposals({
      topics: [
        { slug: "argo-cd", name: "ARGO cd", category: null, description: null, aliases: [] },
        { slug: "k3s", name: "K3s", category: null, description: null, aliases: [] },
      ],
      sections: [{ sectionId: ids.argo, topics: ["argo-cd", "k3s"], note: null }],
    }, by);
    expect(result).toMatchObject({ topicsAdded: 1, tagsAdded: 1 });
    expect(result.notes[0]).toContain("name already used");
    const [tag] = await db().select().from(sectionTopics).innerJoin(topics, eq(topics.id, sectionTopics.topicId));
    expect(tag?.topics.slug).toBe("k3s");
    expect(tag?.section_topics.status).toBe("proposed");
  });

  it("rechecks eligibility on import and drops orphaned topics", async () => {
    const file = {
      topics: [{ slug: "k3s", name: "k3s", category: null, description: null, aliases: [] }],
      sections: Object.values(ids).map((sectionId) => ({ sectionId, topics: ["k3s"], note: null })),
    };
    await db().update(videos).set({ playbackConfirmedAt: null, playbackConfirmedBy: null });
    expect((await proposalInput({ limit: 10 })).sections).toEqual([]);
    expect(await importProposals(file, by)).toMatchObject({ topicsAdded: 0, tagsAdded: 0 });
    await db().update(videos).set({ excluded: true, playbackConfirmedAt: new Date(), playbackConfirmedBy: "reviewer" });
    expect(await importProposals(file, by)).toMatchObject({ topicsAdded: 0, tagsAdded: 0 });
    await db().update(videos).set({ excluded: false });
    await db().update(sections).set({ status: "rejected" }).where(eq(sections.id, ids.argo));
    expect(await importProposals(file, by)).toMatchObject({ topicsAdded: 1, tagsAdded: 1 });
    expect(await db().select().from(sectionTopics)).toMatchObject([{ sectionId: ids.k3s, status: "proposed" }]);
  });

  it("never changes a topic the streamer already has, and skips rejected ones", async () => {
    await db().insert(topics).values([
      { slug: "k3s", name: "k3s (lightweight Kubernetes)", status: "approved" },
      { slug: "giveaways", name: "Giveaways", status: "rejected" },
    ]);

    const result = await importProposals(
      proposal({
        topics: [{ slug: "k3s", name: "K3S", category: "nope", description: "renamed", aliases: [] }],
        sections: [
          { sectionId: ids.k3s, topics: ["k3s", "giveaways", "made-up"], note: null },
          { sectionId: "00000000-0000-4000-8000-000000000000", topics: ["k3s"], note: null },
        ],
      }),
      by,
    );

    expect(result).toEqual({
      topicsAdded: 0,
      tagsAdded: 1,
      notes: [
        "topic k3s: unknown category nope, proposed without one",
        `section ${ids.k3s}: topic giveaways was rejected`,
        `section ${ids.k3s}: unknown topic made-up`,
        "section 00000000-0000-4000-8000-000000000000: not found or no longer eligible",
      ],
    });
    expect((await db().select().from(topics).where(eq(topics.slug, "k3s")))[0]).toMatchObject({ name: "k3s (lightweight Kubernetes)", status: "approved" });
  });
});

describe("reading an agent's answer", () => {
  const answer = JSON.stringify(proposal({ sections: [{ sectionId: "00000000-0000-4000-8000-000000000000", topics: ["k3s"], note: null }] }));

  it("finds the JSON object around a fence or a sentence", () => {
    expect(parseProposal(`Here you go:\n\`\`\`json\n${answer}\n\`\`\``).sections).toHaveLength(1);
  });

  it("refuses anything that does not fit the format", () => {
    expect(() => parseProposal("I could not tag these.")).toThrow("no JSON object");
    expect(() => parseProposal("{not json}")).toThrow("not valid JSON");
    expect(() => parseProposal(JSON.stringify({ topics: [], sections: [{ sectionId: "x", topics: ["Not A Slug"], note: null }] }))).toThrow(
      "does not fit the format",
    );
  });
});

describe("topics script", () => {
  it.each([[[]], [["propose"]], [["propose", "--agent", "gpt"]], [["import", "file.json"]], [["export", "--limit", "0"]]])(
    "exits 64 with usage for %j",
    async (argv) => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await main(argv)).toBe(64);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("usage:"));
      error.mockRestore();
    },
  );
});

describe("topics propose", () => {
  it.each(["claude", "codex"])("hands the untagged sections to %s and imports only after a dry run", async (agent) => {
    await db().insert(topics).values({ slug: "k3s", name: "k3s", status: "approved" });
    // A local stand-in for each CLI tags every section it receives with k3s.
    const bin = await mkdtemp(join(tmpdir(), "asklog-agent-"));
    await writeFile(
      join(bin, agent),
      `#!/usr/bin/env node
if (process.env.DATABASE_URL || process.env.TEST_DATABASE_URL) process.exit(2);
let input = "";
process.stdin.on("data", (c) => (input += c)).on("end", () => {
  const { sections } = JSON.parse(input.slice(input.indexOf("Input:") + 6));
  const tags = sections.map((s) => ({ sectionId: s.sectionId, topics: ["k3s"], note: null }));
  const last = process.argv.indexOf("--output-last-message");
  if (last !== -1) {
    if (!process.argv.includes("read-only") || !process.argv.includes("--ignore-user-config")) process.exit(3);
    require("node:fs").writeFileSync(process.argv[last + 1], JSON.stringify({ topics: [], sections: tags }));
    return;
  }
  console.log("Here are my proposals:\\n" + JSON.stringify({ topics: [], sections: tags }));
});
`,
    );
    await chmod(join(bin, agent), 0o755);
    const path = process.env.PATH;
    const cwd = process.cwd();
    process.env.PATH = `${bin}:${path}`;
    process.chdir(bin);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await main(["propose", "--agent", agent, "--dry-run"])).toBe(0);
      expect(await db().select().from(sectionTopics)).toEqual([]);
      expect(await main(["propose", "--agent", agent])).toBe(0);

      const tagged = await db().select({ sectionId: sectionTopics.sectionId, proposedBy: sectionTopics.proposedBy }).from(sectionTopics);
      expect(tagged.map((t) => t.sectionId).sort()).toEqual([ids.k3s, ids.argo].sort());
      expect(tagged.every((t) => t.proposedBy === agent)).toBe(true);
      expect(await readdir(join(bin, ".topics"))).toHaveLength(2);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("0 new topics, 2 section tags"));
    } finally {
      log.mockRestore();
      process.chdir(cwd);
      process.env.PATH = path;
      await rm(bin, { recursive: true, force: true });
    }
  });
});
