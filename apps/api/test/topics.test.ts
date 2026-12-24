/**
 * Topic proposals (src/topics/proposals.ts) on a real, migrated database:
 * which sections an agent is asked about, how its answer is read, and that
 * importing it only ever adds proposals, idempotently, leaving what the
 * streamer decided alone.
 */
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTopic, listTopics } from "../src/catalog/read.js";
import { emptyCounts, loadStreamContent } from "../src/content/load.js";
import { db, type Db } from "../src/db/client.js";
import { categories, channels, ingestRuns, sections, sectionTopics, topics, videos } from "../src/db/schema.js";
import { listTopics as adminTopics, updateTopic, updateTopicSection } from "../src/functions/admin/topics.js";
import { ingestStore } from "../src/ingest/store.js";
import { main } from "../src/scripts/topics.js";
import { importProposals, parseProposal, proposalInput, type ProposalFile, type ProposalInput } from "../src/topics/proposals.js";
import { useTestDatabase } from "./helpers/database.js";

useTestDatabase();

let ids: { k3s: string; argo: string; hidden: string; rejected: string };
let revisions: Map<string, string>;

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
  const input = await proposalInput({ limit: 10 });
  revisions = new Map(input.sections.map((s) => [s.sectionId, s.revision]));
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
    await importProposals(proposal({ sections: [proposedTag(ids.k3s, ["k3s"])] }), by);
    expect((await proposalInput({ limit: 10 })).sections.map((s) => s.sectionId)).toEqual([ids.argo]);
    expect((await proposalInput({ limit: 1 })).sections).toHaveLength(1);
  });

  it("continues within an undated video after the previous section leaves the queue", async () => {
    await db().update(videos).set({ publishedAt: null });
    const first = await proposalInput({ limit: 1 });
    await importProposals(suggest("k3s"), by);
    const second = await proposalInput({ limit: 1, after: first.nextCursor! });
    expect(second.sections.map((s) => s.sectionId)).toEqual([ids.argo]);
    expect(second.nextCursor).toBeNull();
  });

  it("rejects a malformed cursor instead of restarting the batch", async () => {
    await expect(proposalInput({ limit: 1, after: "invalid" })).rejects.toThrow("Invalid --after cursor");
  });
});

const by = { proposedBy: "claude", sourceRun: "claude-test" };
const proposal = (file: Partial<ProposalFile>): ProposalFile => ({ topics: [], sections: [], ...file });

function proposedTag(sectionId: string, topics: string[], note: string | null = null) {
  return { sectionId, revision: revisions.get(sectionId) ?? "0".repeat(32), topics, note };
}

function suggest(slug: string): ProposalFile {
  return {
    topics: [{ slug, name: `Generated ${slug}`, category: "devops", description: "Unreviewed", aliases: ["generated alias"] }],
    sections: [proposedTag(ids.k3s, [slug])],
  };
}

async function loadReviewed(slug: string | null, entry?: { name: string; description: string }, database: Db = db(), title = slug ? "Installing k3s" : "Postgres VACUUM") {
  const counts = emptyCounts();
  await loadStreamContent(database, {
    video: {
      externalId: "vid00000001", title: "Stream vid00000001", kind: "live", publishedAt: "2026-12-01T18:00:00Z",
      durationSeconds: 3600, description: "", thumbnailUrl: null,
    },
    sections: [{
      startSeconds: 0, endSeconds: title === "Installing k3s" ? 600 : 240, title,
      summary: null, transcript: null, topics: slug ? [slug] : [],
    }],
  }, counts, {
    channel: { externalId: "UCchannel", title: "Asklog", handle: null },
    check: "public",
    catalog: entry && slug ? { topics: { [slug]: entry } } : undefined,
  });
  return counts;
}

async function waitForBlockedWriter(tx: Db) {
  await vi.waitFor(async () => {
    const waiting = await tx.execute(sql`
      select 1 from pg_locks where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))
    `);
    expect(waiting.length).toBeGreaterThan(0);
  }, { timeout: 5000 });
}

describe("importing proposals", () => {
  it.each(["helm-x", "helm-x-2"])("publishes the reviewed display name with a safe slug %s", async (slug) => {
    if (slug === "helm-x-2") {
      await db().insert(topics).values({ name: "Unrelated", slug: "helm-x", status: "rejected" });
    }
    const file = suggest("unreviewed-url");
    file.topics[0]!.name = "hELM x";
    await importProposals(file, by);
    await loadReviewed("Helm X");
    const page = { limit: 10, offset: 0 };
    expect.soft((await listTopics()).topics).toMatchObject([{ name: "Helm X", slug, sectionCount: 1 }]);
    await expect.soft(getTopic({ ...page, slug: "unreviewed-url" })).rejects.toThrow("No such topic");
    expect(await getTopic({ ...page, slug })).toMatchObject({
      topic: { name: "Helm X", slug, aliases: [], description: null, category: null },
      stats: { sections: 1 },
    });
  });

  it("preserves a tag rejection committed while the loader is waiting to promote it", async () => {
    const [topic] = await db().insert(topics).values({ slug: "helm-x", name: "Helm X", status: "approved" }).returning();
    await importProposals(suggest("helm-x"), by);
    const { loading } = await db().transaction(async (tx) => {
      await updateTopicSection(tx, topic!.id, ids.k3s, "rejected");
      const loading = loadReviewed("helm-x");
      await waitForBlockedWriter(tx);
      return { loading };
    });
    await loading;
    expect.soft(await db().select().from(sectionTopics)).toMatchObject([{ status: "rejected" }]);
    expect(await getTopic({ slug: "helm-x", limit: 10, offset: 0 })).toMatchObject({ sections: [], stats: { sections: 0 } });
  });

  it.each([
    { entry: { name: "Helm X Charts", description: "Reviewed copy" } },
    { entry: undefined },
  ])("publishes only reviewed topic metadata after a content load ($entry)", async ({ entry }) => {
    const query = { slug: "helm-x", limit: 10, offset: 0 };
    await importProposals(suggest(query.slug), by);
    await expect(getTopic(query)).rejects.toThrow("No such topic");
    await loadReviewed(query.slug, entry);
    const { topic, stats } = await getTopic(query);
    expect(stats.sections).toBe(1);
    expect(topic).toMatchObject({ name: entry?.name ?? "Helm X", description: entry?.description ?? null, aliases: [], category: null });
  });

  it("drops a stale reply when a content load has tagged the exported section", async () => {
    const input = await proposalInput({ limit: 1 });
    expect(input.sections[0]?.sectionId).toBe(ids.k3s);
    await loadReviewed("reviewed");
    expect(await importProposals(suggest("late"), by)).toMatchObject({ topicsAdded: 0, tagsAdded: 0 });
    expect(await db().select().from(topics)).toMatchObject([{ slug: "reviewed", status: "approved" }]);
    expect(await db().select().from(sectionTopics)).toMatchObject([{ sectionId: ids.k3s, status: "approved" }]);
  });

  it("skips only the changed section in a mixed batch, even when updatedAt is unchanged", async () => {
    const file = suggest("k3s");
    file.topics.push(...suggest("argo-cd").topics);
    file.sections.push(proposedTag(ids.argo, ["argo-cd"]));
    await db().update(sections).set({ summary: "This section now covers something else." }).where(eq(sections.id, ids.k3s));

    expect(await importProposals(file, by)).toEqual({
      topicsAdded: 1,
      tagsAdded: 1,
      notes: [`section ${ids.k3s}: changed since export, export it again`],
    });
    expect(await db().select().from(topics)).toMatchObject([{ slug: "argo-cd" }]);
    expect(await db().select().from(sectionTopics)).toMatchObject([{ sectionId: ids.argo }]);
  });

  it("allows only one competing reply to create a topic and tag for a section", async () => {
    // Keep the first import uncommitted until the other connection actually
    // waits for it. The second must read the tags after that wait.
    const { second } = await db().transaction(async (tx) => {
      expect(await importProposals(suggest("first"), by, tx)).toMatchObject({ topicsAdded: 1, tagsAdded: 1 });
      const second = importProposals(suggest("second"), by);
      await waitForBlockedWriter(tx);
      return { second };
    });
    expect(await second).toMatchObject({ topicsAdded: 0, tagsAdded: 0 });
    expect(await db().select().from(topics)).toHaveLength(1);
    expect(await db().select().from(sectionTopics)).toHaveLength(1);
  });

  it("adds new topics and section tags as proposed, idempotently", async () => {
    const file = proposal({
      topics: [
        { slug: "argo-cd", name: "Argo CD", category: "devops", description: "GitOps for Kubernetes.", aliases: ["argocd"] },
        { slug: "k3s", name: "k3s", category: null, description: null, aliases: [] },
      ],
      sections: [
        proposedTag(ids.argo, ["argo-cd", "k3s"], "syncs an app to k3s"),
        proposedTag(ids.k3s, ["k3s"]),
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
      sections: [proposedTag(ids.argo, ["argo-cd", "k3s"])],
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
      sections: Object.values(ids).map((sectionId) => proposedTag(sectionId, ["k3s"])),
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
          proposedTag(ids.k3s, ["k3s", "giveaways", "made-up"]),
          { sectionId: "00000000-0000-4000-8000-000000000000", revision: "0".repeat(32), topics: ["k3s"], note: null },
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

describe("a reviewer's rename", () => {
  const page = { limit: 10, offset: 0 };
  const imported = async (slug: string, name: string) => {
    const file = suggest(slug);
    file.topics[0]!.name = name;
    await importProposals(file, by);
    return (await db().select().from(topics).where(eq(topics.slug, slug)))[0]!;
  };

  it("committed while the loader waits is kept, and the reference is matched again", async () => {
    const topic = await imported("unreviewed-url", "Helm X");
    const { loading } = await db().transaction(async (tx) => {
      await updateTopic(tx, topic.id, { expectedName: "Helm X", name: "Helm Charts" });
      const loading = loadReviewed("Helm X");
      await waitForBlockedWriter(tx);
      return { loading };
    });
    await loading;
    expect((await db().select().from(topics).where(eq(topics.id, topic.id)))[0]).toMatchObject({
      name: "Helm Charts", slug: "unreviewed-url", aliases: ["generated alias", "Helm X"], status: "proposed",
    });
    // The file's own topic is a new one.
    expect((await listTopics()).topics).toMatchObject([{ name: "Helm X", slug: "helm-x" }]);
  });

  it("is not overwritten or published when the file names the topic's slug", async () => {
    const topic = await imported("helm-x", "Helm X");
    await updateTopic(db(), topic.id, { expectedName: "Helm X", name: "Helm Charts" });
    await loadReviewed("helm-x", { name: "Helm X", description: "Reviewed copy" });
    await expect(getTopic({ slug: "helm-x", ...page })).rejects.toThrow("No such topic");
    // Approving it publishes the reviewer's name, with the file's section.
    await updateTopic(db(), topic.id, { expectedName: "Helm Charts", status: "approved" });
    expect(await getTopic({ slug: "helm-x", ...page })).toMatchObject({ topic: { name: "Helm Charts" }, stats: { sections: 1 } });
  });
});

describe("a section that becomes another subject", () => {
  const page = { limit: 10, offset: 0 };

  beforeEach(async () => {
    await db().delete(ingestRuns);
    await db().insert(topics).values({ slug: "k3s", name: "k3s", status: "approved" });
  });

  const tagged = async (status?: "approved" | "rejected") => {
    await importProposals(proposal({ sections: [proposedTag(ids.k3s, ["k3s"])] }), by);
    const [topic] = await db().select().from(topics);
    if (status) await updateTopicSection(db(), topic!.id, ids.k3s, status);
    return topic!;
  };
  const queued = async () => (await proposalInput({ limit: 1 })).sections[0];
  async function chapters(description: string) {
    await db().update(videos).set({ description }).where(eq(videos.externalId, "vid00000001"));
    const store = ingestStore();
    const run = await store.startRun({ kind: "sync", trigger: "manual", triggeredBy: null });
    try {
      await store.saveChapterSections(run, "vid00000001");
    } finally {
      await store.finishRun(run, { counts: { checked: 0, available: 0, unavailable: 0, sections: 0 }, error: null });
    }
  }
  const rewritten = "0:00 Postgres VACUUM\n4:00 Autovacuum\n10:00 Argo CD sync waves";

  it("loses a tag the loader approved once a later file drops it", async () => {
    await tagged();
    await loadReviewed("k3s");
    expect(await getTopic({ slug: "k3s", ...page })).toMatchObject({ stats: { sections: 1 } });
    // The same title: only the file's topics changed.
    await loadReviewed(null, undefined, db(), "Installing k3s");
    expect(await db().select().from(sectionTopics)).toEqual([]);
    expect(await queued()).toMatchObject({ sectionId: ids.k3s });
  });

  it.each(["rejected", "approved"] as const)("keeps a tag %s by a review the loader's removal waited for", async (status) => {
    // Only the topic is removed: an unchanged section is never locked, so the load waits at the tag.
    const topic = await tagged();
    await loadReviewed("k3s");
    await new Promise((resolve) => setTimeout(resolve, 5));
    const { loading } = await db().transaction(async (tx) => {
      await updateTopicSection(tx, topic.id, ids.k3s, status);
      const loading = loadReviewed(null, undefined, db(), "Installing k3s");
      await waitForBlockedWriter(tx);
      return { loading };
    });
    expect((await loading).topicTagsRemoved).toBe(0);
    expect(await db().select().from(sectionTopics)).toMatchObject([{ status }]);
    // A rejected section is not asked about again, nor published by a later file.
    expect(await queued()).toMatchObject({ sectionId: ids.argo });
    await loadReviewed("k3s");
    expect((await getTopic({ slug: "k3s", ...page })).stats.sections).toBe(status === "approved" ? 1 : 0);
  });

  it("keeps a tag the loader approved and a reviewer then confirmed, while the title stands", async () => {
    const topic = await tagged();
    await loadReviewed("k3s");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await updateTopicSection(db(), topic.id, ids.k3s, "approved");
    await loadReviewed(null, undefined, db(), "Installing k3s");
    expect(await db().select().from(sectionTopics)).toMatchObject([{ status: "approved" }]);
  });

  it.each(["approved", "rejected"] as const)("asks again after the ingest retitles a chapter whose tag was %s", async (status) => {
    await tagged(status);
    await chapters(rewritten);
    expect(await db().select().from(sectionTopics)).toEqual([]);
    // The id stays, for the clips and progress that point at it.
    expect(await queued()).toMatchObject({ sectionId: ids.k3s, title: "Postgres VACUUM", endSeconds: 240 });
    await loadReviewed(null);
    expect((await getTopic({ slug: "k3s", ...page })).stats.sections).toBe(0);
  });

  it("keeps an approved tag when only the chapter's end moves", async () => {
    await tagged("approved");
    await chapters("0:00 Installing k3s\n4:00 Autovacuum\n10:00 Argo CD sync waves");
    expect((await db().select().from(sections).where(eq(sections.id, ids.k3s)))[0]).toMatchObject({ endSeconds: 240 });
    expect(await db().select().from(sectionTopics)).toMatchObject([{ status: "approved" }]);
  });

  it.each([
    { status: "approved", left: [] },
    { status: "rejected", left: [{ status: "rejected" }] },
  ] as const)("does not publish a reviewed file's section under a tag $status for the old one", async ({ status, left }) => {
    await tagged(status);
    await loadReviewed(null);
    expect((await getTopic({ slug: "k3s", ...page })).stats.sections).toBe(0);
    expect(await db().select().from(sectionTopics)).toMatchObject(left);
  });

  it.each(["ingest", "loader"])("waits for a review in progress, then drops it with the old title (%s)", async (writer) => {
    const topic = await tagged();
    const { rewriting } = await db().transaction(async (tx) => {
      await updateTopicSection(tx, topic.id, ids.k3s, "approved", { topicName: "k3s", sectionTitle: "Installing k3s" });
      const rewriting = writer === "ingest" ? chapters(rewritten) : loadReviewed(null);
      await waitForBlockedWriter(tx);
      return { rewriting };
    });
    await rewriting;
    expect(await db().select().from(sectionTopics)).toEqual([]);
  });

  it("refuses a decision made on the old title", async () => {
    const topic = await tagged();
    await chapters(rewritten);
    const again = await proposalInput({ limit: 1 });
    revisions.set(ids.k3s, again.sections[0]!.revision);
    await importProposals(proposal({ sections: [proposedTag(ids.k3s, ["k3s"])] }), by);
    const seen = { topicName: "k3s", sectionTitle: "Installing k3s" };
    await expect(updateTopicSection(db(), topic.id, ids.k3s, "approved", seen)).rejects.toMatchObject({
      code: "CONFLICT", message: "This section is now “Postgres VACUUM”. Review it before you decide.",
    });
    expect(await db().select().from(sectionTopics)).toMatchObject([{ status: "proposed" }]);
  });
});

describe("the review queue", () => {
  const queue = async () => (await adminTopics(db(), { status: "proposed", limit: 50, offset: 0 })).topics;

  it("has an approved topic while one of its tags waits, and what approving publishes", async () => {
    await db().insert(topics).values([
      { slug: "k3s", name: "k3s", status: "approved" },
      { slug: "quiet", name: "Quiet", status: "approved" },
    ]);
    expect(await importProposals(proposal({ sections: [proposedTag(ids.k3s, ["k3s"])] }), by)).toMatchObject({ topicsAdded: 0, tagsAdded: 1 });
    const [topic, ...rest] = await queue();
    expect(rest).toEqual([]);
    expect(topic).toMatchObject({ slug: "k3s", status: "approved", sections: [{ status: "proposed" }] });
    await updateTopicSection(db(), topic!.id, ids.k3s, "approved");
    expect(await queue()).toEqual([]);

    const other = suggest("argo-cd");
    other.sections = [proposedTag(ids.argo, ["argo-cd"])];
    await importProposals(other, by);
    expect(await queue()).toMatchObject([{ slug: "argo-cd", description: "Unreviewed", categoryName: "DevOps", status: "proposed" }]);
  });

  it("leaves out a rejected topic, whatever its tags", async () => {
    await importProposals(suggest("k3s"), by);
    const [topic] = await queue();
    await updateTopic(db(), topic!.id, { expectedName: topic!.name, status: "rejected" });
    expect(await queue()).toEqual([]);
  });
});

describe("reading an agent's answer", () => {
  const answer = JSON.stringify(proposal({ sections: [{ sectionId: "00000000-0000-4000-8000-000000000000", revision: "0".repeat(32), topics: ["k3s"], note: null }] }));

  it("finds the JSON object around a fence or a sentence", () => {
    expect(parseProposal(`Here you go:\n\`\`\`json\n${answer}\n\`\`\``).sections).toHaveLength(1);
  });

  it("refuses anything that does not fit the format", () => {
    expect(() => parseProposal("I could not tag these.")).toThrow("no JSON object");
    const legacy = { sectionId: ids.k3s, topics: ["k3s"], note: null };
    expect(() => parseProposal(JSON.stringify({ topics: [], sections: [legacy] }))).toThrow("revision");
    expect(() => parseProposal("{not json}")).toThrow("not valid JSON");
    expect(() => parseProposal(JSON.stringify({ topics: [], sections: [{ sectionId: "x", topics: ["Not A Slug"], note: null }] }))).toThrow(
      "does not fit the format",
    );
  });
});

describe("topics script", () => {
  it("skips a manual reply after the exported section was rewritten in place", async () => {
    const dir = await mkdtemp(join(tmpdir(), "asklog-export-"));
    const file = join(dir, "batch.json");
    try {
      expect(await main(["export", "--limit", "1", "--out", file])).toBe(0);
      const input: ProposalInput = JSON.parse(await readFile(file, "utf8"));
      expect(input.sections[0]).toMatchObject({ sectionId: ids.k3s, title: "Installing k3s" });
      const reply = suggest("k3s");
      await writeFile(file, JSON.stringify({ ...reply, sections: [{ ...reply.sections[0], revision: input.sections[0]!.revision }] }));
      await loadReviewed(null);
      expect(await main(["import", file, "--by", "test"])).toBe(0);
      await expectRewriteQueued();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("continues past an omitted section and can retry it from the beginning", async () => {
    const dir = await mkdtemp(join(tmpdir(), "asklog-export-"));
    const file = join(dir, "batch.json");
    const batch = async (...args: string[]): Promise<ProposalInput> => {
      expect(await main(["export", "--limit", "1", "--out", file, ...args])).toBe(0);
      return JSON.parse(await readFile(file, "utf8"));
    };
    try {
      const first = await batch();
      expect(first.sections.map((s) => s.sectionId)).toEqual([ids.k3s]);
      await writeFile(file, JSON.stringify(proposal({})));
      expect(await main(["import", file, "--by", "test"])).toBe(0);
      expect(first.nextCursor).toBeTruthy();
      const second = await batch("--after", first.nextCursor!);
      expect(second.sections.map((s) => s.sectionId)).toEqual([ids.argo]);
      expect(second.nextCursor).toBeNull();
      expect((await batch()).sections).toEqual(first.sections);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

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

async function expectRewriteQueued() {
  expect.soft(await db().select().from(topics)).toEqual([]);
  expect.soft(await db().select().from(sectionTopics)).toEqual([]);
  expect((await proposalInput({ limit: 1 })).sections[0]).toMatchObject({ sectionId: ids.k3s, title: "Postgres VACUUM", endSeconds: 240 });
}

describe("topics propose", () => {
  it("rechecks an automated reply after waiting for an in-place rewrite to commit", async () => {
    const bin = await mkdtemp(join(tmpdir(), "asklog-agent-"));
    await writeFile(join(bin, "claude"), `#!/usr/bin/env node
let input = "";
process.stdin.on("data", (c) => (input += c)).on("end", () => {
  const { sections } = JSON.parse(input.slice(input.indexOf("Input:") + 6));
  if (sections[0].title !== "Installing k3s") process.exit(2);
  console.log(JSON.stringify({
    topics: [{ slug: "k3s", name: "K3s", category: null, description: null, aliases: [] }],
    sections: [{ sectionId: sections[0].sectionId, revision: sections[0].revision, topics: ["k3s"], note: null }]
  }));
});
`, { mode: 0o755 });
    const path = process.env.PATH;
    const cwd = process.cwd();
    process.env.PATH = `${bin}:${path}`;
    process.chdir(bin);
    try {
      // Export still sees the old section. Import must wait for the new one.
      const { run } = await db().transaction(async (tx) => {
        await loadReviewed(null, undefined, tx);
        const run = main(["propose", "--agent", "claude", "--limit", "1"]);
        await waitForBlockedWriter(tx);
        return { run };
      });
      expect(await run).toBe(0);
      await expectRewriteQueued();
    } finally {
      process.chdir(cwd);
      process.env.PATH = path;
      await rm(bin, { recursive: true, force: true });
    }
  });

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
  const tags = sections.map((s) => ({ sectionId: s.sectionId, revision: s.revision, topics: ["k3s"], note: null }));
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
      expect(await main(["propose", "--agent", agent, "--dry-run", "--limit", "1"])).toBe(0);
      const next = log.mock.calls.find(([line]) => line.includes("continue with --after"))?.[0].split(" ").at(-1);
      expect(next).toBeTruthy();
      expect(await main(["propose", "--agent", agent, "--dry-run", "--after", next!])).toBe(0);
      const answers = await readdir(".topics");
      expect(answers).toHaveLength(2);
      const resumed = parseProposal(await readFile(join(".topics", answers.sort()[1]!), "utf8"));
      expect(resumed.sections.map((s) => s.sectionId)).toEqual([ids.argo]);
      expect(await db().select().from(sectionTopics)).toEqual([]);
      expect(await main(["propose", "--agent", agent])).toBe(0);

      const tagged = await db().select({ sectionId: sectionTopics.sectionId, proposedBy: sectionTopics.proposedBy }).from(sectionTopics);
      expect(tagged.map((t) => t.sectionId).sort()).toEqual([ids.k3s, ids.argo].sort());
      expect(tagged.every((t) => t.proposedBy === agent)).toBe(true);
      expect(await readdir(join(bin, ".topics"))).toHaveLength(3);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("0 new topics, 2 section tags"));
    } finally {
      log.mockRestore();
      process.chdir(cwd);
      process.env.PATH = path;
      await rm(bin, { recursive: true, force: true });
    }
  });
});
