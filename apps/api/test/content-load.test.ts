/**
 * Loading stream content files (src/content/load.ts, scripts/load-content.ts)
 * into a real database: what goes in, that a second load changes nothing,
 * that a changed file updates only what changed, and that the streamer's own
 * decisions win.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StreamContent } from "@asklog-lms/contracts";
import { asc, eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../scripts/load-content.js";
import { emptyCounts, LOADER, loadStreamContent, nameFromSlug, slugify, type PlaybackCheck } from "../src/content/load.js";
import { db } from "../src/db/client.js";
import { channels, courseModules, courses, lessons, sections, sectionTopics, topics, videos } from "../src/db/schema.js";
import { useTestDatabase } from "./helpers/database.js";

useTestDatabase();

const NOW = new Date("2026-12-07T06:00:00Z");
const CHANNEL = { externalId: "UCtestchannel0000000000a", handle: "@test", title: "Test channel" };
const CHANNEL_ENV = { YOUTUBE_CHANNEL_ID: CHANNEL.externalId, YOUTUBE_CHANNEL_TITLE: CHANNEL.title };

function stream(id: string, overrides: Partial<StreamContent["video"]> = {}): StreamContent {
  return {
    video: {
      externalId: id,
      title: `Stream ${id}`,
      publishedAt: "2026-11-20T18:00:00Z",
      durationSeconds: 3600,
      thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      description: "Live coding",
      kind: "live",
      ...overrides,
    },
    sections: [
      { startSeconds: 0, endSeconds: 600, title: "Set up", summary: "Install k3s.", topics: [`K3s ${id}`], transcript: "today we install k3s" },
      { startSeconds: 600, endSeconds: 3600, title: "Deploy", summary: null, topics: [`K3s ${id}`, `Argo CD ${id}`], transcript: null },
    ],
  };
}

async function load(content: StreamContent, now = NOW, check: PlaybackCheck = "public") {
  const counts = emptyCounts();
  await loadStreamContent(db(), content, counts, { channel: CHANNEL, check, now });
  return counts;
}

async function videoRow(id: string) {
  const [row] = await db().select().from(videos).where(eq(videos.externalId, id));
  return row!;
}

async function sectionRows(id: string) {
  const video = await videoRow(id);
  return db().select().from(sections).where(eq(sections.videoId, video.id)).orderBy(asc(sections.startSeconds));
}

async function tagsOf(sectionId: string) {
  const rows = await db()
    .select({ name: topics.name, status: sectionTopics.status })
    .from(sectionTopics)
    .innerJoin(topics, eq(topics.id, sectionTopics.topicId))
    .where(eq(sectionTopics.sectionId, sectionId))
    .orderBy(asc(topics.name));
  return rows;
}

describe("loadStreamContent", () => {
  it("adds the video available and confirmed, with approved sections, topics, tags and transcripts", async () => {
    const counts = await load(stream("aaaaaaaaaa1"));

    expect(counts).toMatchObject({ videosAdded: 1, sectionsAdded: 2, topicsAdded: 2, topicTagsAdded: 3, transcripts: 1 });
    expect(await videoRow("aaaaaaaaaa1")).toMatchObject({
      kind: "live",
      title: "Stream aaaaaaaaaa1",
      durationSeconds: 3600,
      privacyStatus: "public",
      embeddable: true,
      availability: "available",
      playbackConfirmedAt: NOW,
      playbackConfirmedBy: LOADER,
      excluded: false,
    });
    const [first, second] = await sectionRows("aaaaaaaaaa1");
    expect(first).toMatchObject({ startSeconds: 0, endSeconds: 600, title: "Set up", summary: "Install k3s.", transcriptText: "today we install k3s", source: "agent", status: "approved", proposedBy: LOADER });
    expect(second).toMatchObject({ startSeconds: 600, endSeconds: 3600, summary: null, transcriptText: null, status: "approved" });
    expect(await tagsOf(second!.id)).toEqual([
      { name: "Argo CD aaaaaaaaaa1", status: "approved" },
      { name: "K3s aaaaaaaaaa1", status: "approved" },
    ]);
    const [topic] = await db().select().from(topics).where(eq(topics.name, "Argo CD aaaaaaaaaa1"));
    expect(topic).toMatchObject({ slug: "argo-cd-aaaaaaaaaa1", status: "approved", proposedBy: LOADER });
  });

  it("changes nothing when the same file is loaded again", async () => {
    await load(stream("aaaaaaaaaa2"));
    const before = { video: await videoRow("aaaaaaaaaa2"), sections: await sectionRows("aaaaaaaaaa2") };

    const counts = await load(stream("aaaaaaaaaa2"), new Date("2026-12-08T06:00:00Z"));

    expect(counts).toEqual({ ...emptyCounts(), videosUnchanged: 1, sectionsUnchanged: 2, transcripts: 1 });
    expect(await videoRow("aaaaaaaaaa2")).toEqual(before.video);
    expect(await sectionRows("aaaaaaaaaa2")).toEqual(before.sections);
  });

  it("updates only what a changed file changes, and drops what it no longer lists", async () => {
    await load(stream("aaaaaaaaaa3"));
    const changed = stream("aaaaaaaaaa3", { title: "Renamed" });
    changed.sections = [{ ...changed.sections[0]!, title: "Set up k3s", topics: [] }];

    const counts = await load(changed);

    expect(counts).toMatchObject({ videosUpdated: 1, sectionsUpdated: 1, sectionsRemoved: 1, topicTagsRemoved: 1, topicsAdded: 0 });
    expect((await videoRow("aaaaaaaaaa3")).title).toBe("Renamed");
    const rows = await sectionRows("aaaaaaaaaa3");
    expect(rows.map((row) => row.title)).toEqual(["Set up k3s"]);
    expect(await tagsOf(rows[0]!.id)).toEqual([]);
  });

  it("leaves the streamer's decisions alone", async () => {
    await load(stream("aaaaaaaaaa4"));
    const video = await videoRow("aaaaaaaaaa4");
    const [first, second] = await sectionRows("aaaaaaaaaa4");
    const confirmedAt = new Date("2026-12-01T00:00:00Z");
    await db().update(videos).set({ excluded: true, playbackConfirmedAt: confirmedAt, playbackConfirmedBy: "streamer" }).where(eq(videos.id, video.id));
    await db().update(sections).set({ status: "rejected" }).where(eq(sections.id, first!.id));
    await db().update(sections).set({ title: "My title", proposedBy: "streamer" }).where(eq(sections.id, second!.id));
    await db().update(topics).set({ status: "rejected" }).where(eq(topics.name, "Argo CD aaaaaaaaaa4"));
    await db()
      .delete(sectionTopics)
      .where(inArray(sectionTopics.sectionId, [first!.id, second!.id]));

    const counts = await load(stream("aaaaaaaaaa4"));

    expect(counts).toMatchObject({ videosUnchanged: 1, sectionsKept: 2, topicTagsAdded: 0 });
    expect(await videoRow("aaaaaaaaaa4")).toMatchObject({ excluded: true, playbackConfirmedAt: confirmedAt, playbackConfirmedBy: "streamer" });
    const rows = await sectionRows("aaaaaaaaaa4");
    expect(rows.map((row) => [row.status, row.title])).toEqual([
      ["rejected", "Set up"],
      ["approved", "My title"],
    ]);
  });

  it("keeps a section the streamer edited after the loader wrote it", async () => {
    await load(stream("aaaaaaaaab1"));
    const [first, second] = await sectionRows("aaaaaaaaab1");
    // An edit in the admin bumps updated_at; another changes the source.
    await db().update(sections).set({ title: "Edited", updatedAt: new Date("2026-12-07T07:00:00Z") }).where(eq(sections.id, first!.id));
    await db().update(sections).set({ source: "manual" }).where(eq(sections.id, second!.id));

    const counts = await load(stream("aaaaaaaaab1"));

    expect(counts).toMatchObject({ sectionsKept: 2, sectionsUpdated: 0 });
    expect((await sectionRows("aaaaaaaaab1")).map((row) => [row.title, row.source])).toEqual([
      ["Edited", "agent"],
      ["Deploy", "manual"],
    ]);
  });

  it("leaves a withdrawn video withdrawn and writes none of its content", async () => {
    await load(stream("aaaaaaaaab2"));
    const video = await videoRow("aaaaaaaaab2");
    // What the ingest does when it goes private.
    await db()
      .update(videos)
      .set({ availability: "unavailable", unavailableReason: "removed", unavailableSince: NOW, playbackConfirmedAt: null, playbackConfirmedBy: null })
      .where(eq(videos.id, video.id));
    await db().update(sections).set({ transcriptText: null }).where(eq(sections.videoId, video.id));

    const counts = await load(stream("aaaaaaaaab2", { title: "Renamed" }));

    expect(counts).toMatchObject({ videosUpdated: 1, videosSkipped: 1, sectionsUnchanged: 0, transcripts: 0 });
    expect(await videoRow("aaaaaaaaab2")).toMatchObject({ title: "Renamed", availability: "unavailable", unavailableReason: "removed", playbackConfirmedAt: null });
    expect((await sectionRows("aaaaaaaaab2")).map((row) => row.transcriptText)).toEqual([null, null]);
  });

  it("keeps a video held again after it came back, for the streamer to confirm", async () => {
    await load(stream("aaaaaaaaab3"));
    await db().update(videos).set({ playbackConfirmedAt: null, playbackConfirmedBy: null }).where(eq(videos.externalId, "aaaaaaaaab3"));

    await load(stream("aaaaaaaaab3"));

    expect(await videoRow("aaaaaaaaab3")).toMatchObject({ availability: "available", playbackConfirmedAt: null });
  });

  it("publishes a video the ingest held only for its unknown length", async () => {
    await load({ ...stream("aaaaaaaaab4"), sections: [] });
    await db()
      .update(videos)
      .set({ availability: "unavailable", unavailableReason: "not_ready", unavailableSince: NOW, durationSeconds: null, playbackConfirmedAt: null, playbackConfirmedBy: null })
      .where(eq(videos.externalId, "aaaaaaaaab4"));

    const counts = await load(stream("aaaaaaaaab4"));

    expect(counts).toMatchObject({ videosUpdated: 1, sectionsAdded: 2 });
    expect(await videoRow("aaaaaaaaab4")).toMatchObject({
      availability: "available",
      unavailableReason: null,
      durationSeconds: 3600,
      playbackConfirmedBy: LOADER,
    });
  });

  it("adds a video the check does not prove public as unavailable, without its content", async () => {
    await load(stream("aaaaaaaaac5"), NOW, "unlisted");
    expect(await videoRow("aaaaaaaaac5")).toMatchObject({ availability: "unavailable", unavailableReason: "unlisted", privacyStatus: "unlisted", playbackConfirmedAt: null });
    expect(await sectionRows("aaaaaaaaac5")).toEqual([]);

    const counts = await load(stream("aaaaaaaaab5"), NOW, "not_embeddable");

    expect(counts).toMatchObject({ videosAdded: 1, videosSkipped: 1, sectionsAdded: 0 });
    expect(await videoRow("aaaaaaaaab5")).toMatchObject({
      availability: "unavailable",
      unavailableReason: "not_embeddable",
      embeddable: false,
      playbackConfirmedAt: null,
    });
    expect(await sectionRows("aaaaaaaaab5")).toEqual([]);
  });

  it("withdraws a published video the check finds gone: unconfirmed, transcripts cleared, flagged for its course", async () => {
    await load(stream("aaaaaaaaab7"));
    const video = await videoRow("aaaaaaaaab7");
    const [course] = await db().insert(courses).values({ slug: "c-ab7", title: "Course" }).returning();
    const [module] = await db().insert(courseModules).values({ courseId: course!.id, position: 1, title: "M" }).returning();
    await db().insert(lessons).values({ moduleId: module!.id, position: 1, kind: "video", videoId: video.id });
    const later = new Date("2026-12-08T06:00:00Z");

    const counts = await load(stream("aaaaaaaaab7"), later, "removed");

    expect(counts).toMatchObject({ videosWithdrawn: 1, videosSkipped: 1, sectionsUnchanged: 0 });
    expect(await videoRow("aaaaaaaaab7")).toMatchObject({
      availability: "unavailable",
      unavailableReason: "removed",
      unavailableSince: later,
      playbackConfirmedAt: null,
      playbackConfirmedBy: null,
      flaggedAt: later,
    });
    expect((await sectionRows("aaaaaaaaab7")).map((row) => row.transcriptText)).toEqual([null, null]);
  });

  it("waits for a withdrawal running at the same time, and keeps it", async () => {
    await load({ ...stream("aaaaaaaaab8"), sections: [] });
    await db()
      .update(videos)
      .set({ availability: "unavailable", unavailableReason: "not_ready", unavailableSince: NOW, durationSeconds: null, playbackConfirmedAt: null, playbackConfirmedBy: null })
      .where(eq(videos.externalId, "aaaaaaaaab8"));
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));
    // The ingest withdraws it while the load runs.
    const withdrawal = db().transaction(async (tx) => {
      await tx.select().from(videos).where(eq(videos.externalId, "aaaaaaaaab8")).for("update");
      locked();
      await held;
      await tx.update(videos).set({ unavailableReason: "removed" }).where(eq(videos.externalId, "aaaaaaaaab8"));
    });
    await lockTaken;

    const loading = load(stream("aaaaaaaaab8"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    await withdrawal;
    const counts = await loading;

    expect(counts).toMatchObject({ videosSkipped: 1, sectionsAdded: 0 });
    expect(await videoRow("aaaaaaaaab8")).toMatchObject({ availability: "unavailable", unavailableReason: "removed", playbackConfirmedAt: null });
  });

  it("refuses a video stored under another channel, changing nothing", async () => {
    const [other] = await db().insert(channels).values({ externalId: "UCsomeoneelse0000000000a", title: "Someone else" }).returning();
    await db().insert(videos).values({
      channelId: other!.id,
      externalId: "aaaaaaaaab9",
      title: "Theirs",
      durationSeconds: 600,
      privacyStatus: "public",
      embeddable: true,
      availability: "available",
    });
    const before = await videoRow("aaaaaaaaab9");

    await expect(load(stream("aaaaaaaaab9"))).rejects.toThrow("belongs to another channel");

    expect(await videoRow("aaaaaaaaab9")).toEqual(before);
    expect(await sectionRows("aaaaaaaaab9")).toEqual([]);
  });

  it("takes a topic by its slug when the content gives one, and never stands in for a rejected one", async () => {
    await db().insert(topics).values([
      // Named differently from the slug's words: the slug still finds it.
      { slug: "argo-z", name: "Argo Workflows", status: "approved" },
      // Rejected by slug; a live topic of the same name must not stand in.
      { slug: "kube-z", name: "Old Kube Z", status: "rejected" },
      { slug: "kube-z-other", name: "Kube Z", status: "approved" },
    ]);
    const content = stream("aaaaaaaaac1");
    content.sections = [{ ...content.sections[0]!, topics: ["argo-z", "kube-z"] }];

    const counts = await load(content);

    expect(counts).toMatchObject({ topicsAdded: 0, topicTagsAdded: 1 });
    const [row] = await sectionRows("aaaaaaaaac1");
    expect(await tagsOf(row!.id)).toEqual([{ name: "Argo Workflows", status: "approved" }]);
  });

  it("publishes a video again once embedding is back on, unconfirmed for the streamer", async () => {
    // First loaded while embedding was off.
    await load(stream("aaaaaaaaac2"), NOW, "not_embeddable");
    expect(await sectionRows("aaaaaaaaac2")).toEqual([]);

    const counts = await load(stream("aaaaaaaaac2"), new Date("2026-12-08T06:00:00Z"));

    expect(counts).toMatchObject({ videosUpdated: 1, videosSkipped: 0, sectionsAdded: 2, transcripts: 1 });
    expect(await videoRow("aaaaaaaaac2")).toMatchObject({
      availability: "available",
      unavailableReason: null,
      unavailableSince: null,
      embeddable: true,
      playbackConfirmedAt: null,
      playbackConfirmedBy: null,
    });
  });

  it("does not publish a video withdrawn for another reason when it embeds again", async () => {
    await load(stream("aaaaaaaaac3"), NOW, "unlisted");

    const counts = await load(stream("aaaaaaaaac3"));

    expect(counts).toMatchObject({ videosSkipped: 1, sectionsAdded: 0 });
    expect(await videoRow("aaaaaaaaac3")).toMatchObject({ availability: "unavailable", unavailableReason: "unlisted" });
  });

  it("never merges two slugs that share a name", async () => {
    await db().insert(topics).values({ slug: "same-a", name: "Same Name", status: "approved" });
    const content = stream("aaaaaaaaac4");
    content.sections = [{ ...content.sections[0]!, topics: ["same-b"] }];
    const counts = emptyCounts();

    await expect(
      loadStreamContent(db(), content, counts, {
        channel: CHANNEL,
        check: "public",
        catalog: { topics: { "same-b": { name: "same name", description: null } } },
        now: NOW,
      }),
    ).rejects.toThrow("topic same-b: its name is taken by topic same-a");
    // The file's transaction rolled back.
    expect(await db().select().from(videos).where(eq(videos.externalId, "aaaaaaaaac4"))).toEqual([]);
  });

  it("tags a topic once when the content names it in different cases", async () => {
    const content = stream("aaaaaaaaab6");
    content.sections = [{ ...content.sections[0]!, topics: ["Sample Topic", "sample topic", "SAMPLE TOPIC"] }];

    const counts = await load(content);

    expect(counts).toMatchObject({ topicsAdded: 1, topicTagsAdded: 1 });
  });

  it("approves a proposed topic the content names, and does not tag a rejected one", async () => {
    // As topics/proposals.ts writes one nobody has edited.
    const imported = new Date();
    await db().insert(topics).values([
      { slug: "helm-x", name: "Helm X", status: "proposed", proposedBy: "claude", proposedAt: imported, updatedAt: imported },
      { slug: "kustomize-x", name: "Kustomize X", status: "rejected", proposedBy: "claude" },
    ]);
    const content = stream("aaaaaaaaaa5");
    content.sections = [{ ...content.sections[0]!, topics: ["helm x", "Kustomize X"] }];

    const counts = await load(content);

    expect(counts).toMatchObject({ topicsAdded: 0, topicsApproved: 1, topicTagsAdded: 1 });
    const [row] = await sectionRows("aaaaaaaaaa5");
    expect(await tagsOf(row!.id)).toEqual([{ name: "helm x", status: "approved" }]);
    expect((await db().select().from(topics).where(eq(topics.slug, "helm-x")))[0]).toMatchObject({ name: "helm x", status: "approved" });
  });

  it("replaces an unreviewed chapter section at the same start", async () => {
    await load({ ...stream("aaaaaaaaaa6"), sections: [] });
    const video = await videoRow("aaaaaaaaaa6");
    await db().insert(sections).values({ videoId: video.id, startSeconds: 0, endSeconds: 300, title: "Intro", source: "chapter" });

    const counts = await load(stream("aaaaaaaaaa6"));

    expect(counts).toMatchObject({ sectionsUpdated: 1, sectionsAdded: 1 });
    expect((await sectionRows("aaaaaaaaaa6"))[0]).toMatchObject({ title: "Set up", endSeconds: 600, source: "agent", status: "approved", proposedBy: LOADER });
  });
});

describe("topic names from slugs", () => {
  it("spells initials and brands, and keeps small words small", () => {
    expect(nameFromSlug("claude-code")).toBe("Claude Code");
    expect(nameFromSlug("llm-apis")).toBe("LLM APIs");
    expect(nameFromSlug("e2e-testing")).toBe("E2E Testing");
    expect(nameFromSlug("planning-and-specs")).toBe("Planning and Specs");
    expect(nameFromSlug("live-q-and-a")).toBe("Live Q&A");
    expect(nameFromSlug("saas-building")).toBe("SaaS Building");
  });
});

describe("slugify", () => {
  it("makes URL-safe slugs", () => {
    expect(slugify("Argo CD")).toBe("argo-cd");
    expect(slugify("  Next.js / React  ")).toBe("next-js-react");
    expect(slugify("Kubernetes Café")).toBe("kubernetes-cafe");
    expect(slugify("C++")).toBe("c");
    expect(slugify("!!!")).toBe("topic");
  });
});

describe("load-content", () => {
  let folder: string;
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "stream-content-"));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(folder, { recursive: true, force: true });
  });
  const write = (name: string, content: unknown) => writeFile(join(folder, name), JSON.stringify(content));
  /** Writes a stream's file under its video's id, as the loader expects. */
  const save = (content: StreamContent) => write(`${content.video.externalId}.json`, content);
  /** Every test video listed publicly, and embeddable. */
  const deps = {
    env: CHANNEL_ENV,
    embedStatus: async () => "embeddable" as const,
    listing: async () => new Set(Array.from({ length: 10 }, (_, i) => `bbbbbbbbbb${i}`)),
  };

  it("loads every file in the folder and prints the counts", async () => {
    await save(stream("bbbbbbbbbb1"));
    await save(stream("bbbbbbbbbb2"));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    expect(await main([folder], deps)).toBe(0);

    expect(log.mock.calls.at(-1)?.[0]).toContain('"videosAdded": 2');
    expect((await videoRow("bbbbbbbbbb2")).availability).toBe("available");
  });

  it("writes nothing when any file is invalid, and names the problems", async () => {
    await save(stream("bbbbbbbbbb3"));
    const bad = stream("bbbbbbbbbb4");
    bad.sections[1]!.endSeconds = 7200;
    await save(bad);
    await writeFile(join(folder, "brokenjson1.json"), '{"secret transcript');
    const nul = stream("bbbbbbbbbb7");
    nul.sections[0]!.transcript = "private words\u0000more";
    await save(nul);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await main([folder], deps)).toBe(1);

    const message = String(error.mock.calls[0]?.[0]);
    expect(message).toContain("bbbbbbbbbb4.json: sections.1.endSeconds: a section ends after the video does");
    expect(message).toContain("brokenjson1.json: not valid JSON");
    expect(message).toContain("bbbbbbbbbb7.json: sections.0.transcript: contains a control character");
    // Names files and fields only, never what they hold.
    expect(message).not.toContain("secret");
    expect(message).not.toContain("private words");
    expect(await db().select().from(videos).where(eq(videos.externalId, "bbbbbbbbbb3"))).toEqual([]);
  });

  it("only checks with --check", async () => {
    await save(stream("bbbbbbbbbb5"));
    vi.spyOn(console, "log").mockImplementation(() => {});

    expect(await main([folder, "--check"], { env: {} })).toBe(0);
    expect(await db().select().from(videos).where(eq(videos.externalId, "bbbbbbbbbb5"))).toEqual([]);
  });

  it("refuses a file not named by its video's id, and bad usage", async () => {
    await write("bbbbbbbbbb5.json", stream("bbbbbbbbbb6"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await main([folder], deps)).toBe(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("bbbbbbbbbb5.json: video.externalId: not the file's name");
    expect(await main([])).toBe(64);
  });

  it("ignores files that are not content, and reads the topic catalog", async () => {
    const content = stream("bbbbbbbbbb1");
    content.sections = [{ ...content.sections[0]!, topics: ["ci-cd", "llm-apis", "Plain Name"] }];
    await save(content);
    await write("topics.json", { note: "shared tags", topics: { "ci-cd": "Pipelines that test and ship", "llm-apis": { name: "LLM APIs", description: null } } });
    await write("streams-index.json", { streams: [] });
    await writeFile(join(folder, "NOTE.md"), "notes");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    expect(await main([folder], deps)).toBe(0);

    expect(log.mock.calls[0]?.[0]).toBe("1 file(s), 1 section(s), 2 catalog topic(s): valid.");
    expect(log.mock.calls[1]?.[0]).toBe("Ignored (not content): NOTE.md, streams-index.json");
    const added = await db()
      .select({ slug: topics.slug, name: topics.name, description: topics.description })
      .from(topics)
      .where(inArray(topics.slug, ["ci-cd", "llm-apis", "plain-name"]))
      .orderBy(asc(topics.slug));
    expect(added).toEqual([
      { slug: "ci-cd", name: "CI CD", description: "Pipelines that test and ship" },
      { slug: "llm-apis", name: "LLM APIs", description: null },
      { slug: "plain-name", name: "Plain Name", description: null },
    ]);
  });

  it("refuses a catalog with two slugs of the same name", async () => {
    await save(stream("bbbbbbbbbb3"));
    await write("topics.json", { topics: { "ci-cd": { name: "Pipelines", description: null }, pipelines: "Same name, from the slug" } });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await main([folder, "--check"], deps)).toBe(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("topics.json: topics.pipelines: same name as topics.ci-cd");
  });

  it("refuses a topic slug missing from the catalog, inherited names included", async () => {
    const content = stream("bbbbbbbbbb2");
    content.sections = [{ ...content.sections[0]!, topics: ["not-listed", "constructor"] }];
    await save(content);
    await write("topics.json", { topics: { "ci-cd": "Pipelines" } });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await main([folder, "--check"], deps)).toBe(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("bbbbbbbbbb2.json: sections.0.topics.0: not in topics.json");
    expect(String(error.mock.calls[0]?.[0])).toContain("bbbbbbbbbb2.json: sections.0.topics.1: not in topics.json");
  });

  it("needs the channel from the environment to load", async () => {
    await save(stream("bbbbbbbbbb8"));
    vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await main([folder], { ...deps, env: {} })).toBe(64);
    expect(String(error.mock.calls[0]?.[0])).toContain("YOUTUBE_CHANNEL_ID");
    expect(await main([folder], { ...deps, env: { YOUTUBE_CHANNEL_ID: CHANNEL.externalId } })).toBe(64);
    expect(String(error.mock.calls[1]?.[0])).toContain("YOUTUBE_CHANNEL_TITLE");
    expect(await db().select().from(videos).where(eq(videos.externalId, "bbbbbbbbbb8"))).toEqual([]);
  });

  it("loads a video the channel does not list publicly as unlisted, unpublished", async () => {
    await save(stream("ccccccccccc"));
    vi.spyOn(console, "log").mockImplementation(() => {});

    expect(await main([folder], deps)).toBe(0);

    expect(await videoRow("ccccccccccc")).toMatchObject({ availability: "unavailable", unavailableReason: "unlisted" });
  });

  it("loads nothing when the channel's listing cannot be read", async () => {
    await save(stream("bbbbbbbbbb0"));
    vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await main([folder], { ...deps, listing: async () => Promise.reject(new Error("YouTube channel page streams: 429")) })).toBe(1);

    expect(String(error.mock.calls[0]?.[0])).toContain("public listing");
    expect(await db().select().from(videos).where(eq(videos.externalId, "bbbbbbbbbb0"))).toEqual([]);
  });

  it("reports a failed load by file and cause, without the file's text", async () => {
    await save(stream("bbbbbbbbbb9"));
    vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = async () => {
      throw new Error("Failed query: insert ... params: today we install k3s", { cause: new Error("connection refused") });
    };

    expect(await main([folder], { ...deps, embedStatus: failing })).toBe(1);

    const message = String(error.mock.calls[0]?.[0]);
    expect(message).toContain("bbbbbbbbbb9.json: not loaded: connection refused");
    expect(message).not.toContain("today we install");
  });
});
