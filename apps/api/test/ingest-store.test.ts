/**
 * The ingest's Postgres store (src/ingest/store.ts) on a real, migrated
 * database: runs from the RSS feed write channels, videos and chapter
 * sections idempotently; a video is available only once its length is known;
 * what the streamer decided survives every run; a video that goes away is
 * withdrawn and, when a course uses it, flagged; and only one run runs at a
 * time.
 */
import type { GuidedDraft } from "@asklog-lms/contracts";
import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSection, search } from "../src/catalog/read.js";
import { db } from "../src/db/client.js";
import { channels, courseModules, courses, guidedCourses, guidedEnrollments, guidedVersions, ingestRuns, lessons, progress, sections, sectionTopics, topics, users, videos } from "../src/db/schema.js";
import { updateTopicSection } from "../src/functions/admin/topics.js";
import { updateVideo } from "../src/functions/admin/videos.js";
import { runIngest, type IngestContext } from "../src/ingest/ingest.js";
import { IngestRunActiveError, IngestRunReplacedError, ingestStore } from "../src/ingest/store.js";
import type { EmbedStatus, FeedVideo, YouTubeFeed } from "../src/ingest/youtube/feed.js";
import { channelListing } from "../src/ingest/youtube/listing.js";
import { useTestDatabase } from "./helpers/database.js";
import { lockup, more, page, serving } from "./helpers/youtube-listing.js";

useTestDatabase();

const CHANNEL = "UCuSGmiNKS2yBPbCWfh3SG3w";
const CHAPTERS = "Today:\n0:00 Intro\n5:00 Setting up k3s\n20:00 Argo CD sync";

const feedVideo = (id: string, overrides: Partial<FeedVideo> = {}): FeedVideo => ({
  id,
  channelId: CHANNEL,
  title: `Stream ${id}`,
  description: CHAPTERS,
  publishedAt: new Date("2026-12-01T18:00:00Z"),
  thumbnailUrl: `https://i2.ytimg.com/vi/${id}/hqdefault.jpg`,
  viewCount: 724,
  ...overrides,
});

function feed(videos: FeedVideo[], embed: Record<string, EmbedStatus> = {}) {
  return {
    getChannel: async () => ({ channelId: CHANNEL, title: "Asklog", videos }),
    embedStatus: async (id: string) => embed[id] ?? "embeddable",
  } as unknown as YouTubeFeed;
}

let clock = new Date("2026-12-07T03:00:00Z");

function run(source: { feed?: YouTubeFeed; listPublic?: IngestContext["listPublic"] }, kind: "sync" | "reconcile" = "sync") {
  const context: IngestContext = {
    store: ingestStore(),
    channelId: CHANNEL,
    feed: source.feed ?? feed([]),
    listPublic: source.listPublic ?? (async () => new Set(["other", ...(await source.feed!.getChannel(CHANNEL)).videos.map((v) => v.id)])),
    now: () => clock,
  };
  return runIngest({ kind, trigger: kind === "reconcile" ? "nightly" : "manual", triggeredBy: null }, context);
}

/** Gives a stored video its length, as the stream content loader does. */
async function giveLength(externalId: string, seconds = 3600) {
  await db().update(videos).set({ durationSeconds: seconds, kind: "live" }).where(eq(videos.externalId, externalId));
}

const video = async (externalId: string) => (await db().select().from(videos).where(eq(videos.externalId, externalId)))[0];

async function sectionsOf(externalId: string) {
  return db()
    .select({ start: sections.startSeconds, end: sections.endSeconds, title: sections.title, status: sections.status, source: sections.source })
    .from(sections)
    .innerJoin(videos, eq(videos.id, sections.videoId))
    .where(eq(videos.externalId, externalId))
    .orderBy(sections.startSeconds);
}

/** A published course whose one lesson is `externalId` as a whole video. */
async function courseUsing(externalId: string) {
  const v = (await video(externalId))!;
  const [course] = await db().insert(courses).values({ slug: `c-${externalId.toLowerCase()}`, title: "Course" }).returning();
  const [module] = await db().insert(courseModules).values({ courseId: course!.id, position: 1, title: "M" }).returning();
  await db().insert(lessons).values({ moduleId: module!.id, position: 1, kind: "video", videoId: v.id });
}

/** A published guided course whose first version plays `sectionId`; `then` publishes a version without it. */
async function guidedCourseUsing(sectionId: string, then?: "dropped" | "dropped but enrolled") {
  const outline = (steps: object[]) => ({ title: "Guided", modules: [{ steps }] }) as unknown as GuidedDraft;
  const versions = [outline([{ sectionId }]), ...(then ? [outline([])] : [])];
  const [course] = await db()
    .insert(guidedCourses)
    .values({ slug: "guided", draft: versions.at(-1)!, revision: versions.length, publishedVersion: versions.length })
    .returning();
  await db().insert(guidedVersions).values(versions.map((o, i) => ({ courseId: course!.id, version: i + 1, outline: o })));
  if (then === "dropped but enrolled") {
    await db().insert(users).values({ id: "learner", name: "Learner", email: "learner@example.test" });
    await db().insert(guidedEnrollments).values({ userId: "learner", courseId: course!.id, version: 1 });
  }
}

/** Resolves once another session waits on a lock `tx` holds. */
async function blocked(tx: Pick<ReturnType<typeof db>, "execute">) {
  await vi.waitFor(async () => {
    const waiting = await tx.execute(sql`select 1 from pg_locks where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))`);
    expect(waiting.length).toBeGreaterThan(0);
  }, { timeout: 5000 });
}

beforeEach(async () => {
  clock = new Date("2026-12-07T03:00:00Z");
  // The api's login may change rows but not truncate.
  for (const table of [guidedEnrollments, guidedVersions, guidedCourses, ingestRuns, lessons, courseModules, courses, progress, users, sections, topics, videos, channels]) await db().delete(table);
});

describe("an RSS run", () => {
  it("stores the channel, a video of unknown length as not ready, and its chapter sections, the last one open-ended", async () => {
    const { counts } = await run({ feed: feed([feedVideo("vid00000001")]) });

    expect(counts).toEqual({ checked: 1, available: 0, unavailable: 1, sections: 3 });
    expect(await db().select({ title: channels.title, externalId: channels.externalId }).from(channels)).toEqual([
      { title: "Asklog", externalId: CHANNEL },
    ]);
    expect(await video("vid00000001")).toMatchObject({
      kind: null,
      durationSeconds: null,
      viewCount: 724,
      privacyStatus: "public",
      embeddable: true,
      availability: "unavailable",
      unavailableReason: "not_ready",
      playbackConfirmedAt: null,
      // Not every end is known yet.
      chapters: [],
      lastSeenAt: clock,
    });
    expect(await sectionsOf("vid00000001")).toEqual([
      { start: 0, end: 300, title: "Intro", status: "proposed", source: "chapter" },
      { start: 300, end: 1200, title: "Setting up k3s", status: "proposed", source: "chapter" },
      { start: 1200, end: null, title: "Argo CD sync", status: "proposed", source: "chapter" },
    ]);
  });

  it.each(["1:05", "0:51"])("rejects all chapter seeds if the last starts at %s on a 60-second video", async (last) => {
    const source = { feed: feed([feedVideo("vid00000001", { description: `0:00 Intro\n0:30 Middle\n${last} End` })]) };
    await run(source);
    expect(await sectionsOf("vid00000001")).toHaveLength(3);
    await giveLength("vid00000001", 60);

    const { counts } = await run(source);
    expect(await sectionsOf("vid00000001")).toEqual([]);
    expect((await video("vid00000001"))!.chapters).toEqual([]);
    expect(counts.sections).toBe(0);
  });

  it("is idempotent", async () => {
    const source = { feed: feed([feedVideo("vid00000001"), feedVideo("vid00000002", { description: "" })]) };
    await run(source);
    const snapshot = async () => ({
      videos: await db().select().from(videos).orderBy(videos.externalId),
      sections: await db().select().from(sections).orderBy(sections.videoId, sections.startSeconds),
    });
    const first = await snapshot();

    await run(source);

    const second = await snapshot();
    expect(second.sections).toEqual(first.sections);
    expect(second.videos.map(({ updatedAt: _u, lastSeenAt: _l, ...v }) => v)).toEqual(
      first.videos.map(({ updatedAt: _u, lastSeenAt: _l, ...v }) => v),
    );
  });

  it("makes a video available once its length is known, keeping what the feed does not know", async () => {
    await run({ feed: feed([feedVideo("vid00000001")]) });
    await giveLength("vid00000001");

    const { counts } = await run({ feed: feed([feedVideo("vid00000001")]) });

    expect(counts).toMatchObject({ available: 1, unavailable: 0 });
    expect(await video("vid00000001")).toMatchObject({
      availability: "available",
      unavailableReason: null,
      unavailableSince: null,
      kind: "live",
      durationSeconds: 3600,
      viewCount: 724,
      chapters: [
        { title: "Intro", startSeconds: 0, endSeconds: 300 },
        { title: "Setting up k3s", startSeconds: 300, endSeconds: 1200 },
        { title: "Argo CD sync", startSeconds: 1200, endSeconds: 3600 },
      ],
    });
    // The stored length closes the last chapter.
    expect((await sectionsOf("vid00000001")).at(-1)).toMatchObject({ start: 1200, end: 3600 });
  });
});

describe("the streamer's decisions", () => {
  it("survive every run", async () => {
    await run({ feed: feed([feedVideo("vid00000001")]) });
    const v = (await video("vid00000001"))!;
    await db()
      .update(videos)
      .set({ excluded: true, playbackConfirmedAt: new Date("2026-12-07T04:00:00Z"), playbackConfirmedBy: "subham" })
      .where(eq(videos.id, v.id));
    await db()
      .update(sections)
      .set({ status: "approved", title: "Installing k3s on one node" })
      .where(and(eq(sections.videoId, v.id), eq(sections.startSeconds, 300)));

    // The description drops the k3s chapter and renames the intro.
    await run({ feed: feed([feedVideo("vid00000001", { description: "0:00 Welcome\n20:00 Argo CD sync\n40:00 Wrap up" })]) });

    expect(await video("vid00000001")).toMatchObject({ excluded: true, playbackConfirmedBy: "subham" });
    expect(await sectionsOf("vid00000001")).toEqual([
      { start: 0, end: 1200, title: "Welcome", status: "proposed", source: "chapter" },
      { start: 300, end: 1200, title: "Installing k3s on one node", status: "approved", source: "chapter" },
      { start: 1200, end: 2400, title: "Argo CD sync", status: "proposed", source: "chapter" },
      { start: 2400, end: null, title: "Wrap up", status: "proposed", source: "chapter" },
    ]);
  });

  it("sections from the stream content or the streamer take over from chapters", async () => {
    await run({ feed: feed([feedVideo("vid00000001")]) });
    const v = (await video("vid00000001"))!;
    await db()
      .update(sections)
      .set({ status: "approved" })
      .where(and(eq(sections.videoId, v.id), eq(sections.startSeconds, 300)));
    await db().insert(sections).values({ videoId: v.id, startSeconds: 600, endSeconds: 900, title: "Mine", source: "manual" });

    const { counts } = await run({ feed: feed([feedVideo("vid00000001", { description: "0:00 Welcome\n10:00 Middle\n20:00 Argo CD sync" })]) });

    // Unreviewed chapter sections go; the reviewed one and the streamer's stay.
    expect(await sectionsOf("vid00000001")).toEqual([
      { start: 300, end: 1200, title: "Setting up k3s", status: "approved", source: "chapter" },
      { start: 600, end: 900, title: "Mine", status: "proposed", source: "manual" },
    ]);
    expect(counts.sections).toBe(0);
  });

  it.each(["timestamps removed", "manual cut"])("keeps reviewed topic tags on proposed chapters after %s", async (change) => {
    const source = { feed: feed([feedVideo("vid00000001")]) };
    await run(source);
    const chapters = await db().select().from(sections).orderBy(sections.startSeconds);
    const [topic] = await db().insert(topics).values({ slug: "k3s", name: "k3s" }).returning();
    const links = (["approved", "rejected", "proposed"] as const).map((status, i) => ({
      sectionId: chapters[i]!.id, topicId: topic!.id, status,
    }));
    await db().insert(sectionTopics).values(links);

    if (change === "manual cut") {
      await db().insert(sections).values({ videoId: chapters[0]!.videoId, startSeconds: 600, title: "Mine", source: "manual" });
      await run(source);
    } else {
      await run({ feed: feed([feedVideo("vid00000001", { description: "" })]) });
    }

    const remaining = await db().select().from(sectionTopics).orderBy(sectionTopics.status);
    expect(remaining).toMatchObject(links.slice(0, 2));
  });

  it.each(["approved", "rejected"] as const)("keeps a tag %s while chapter cleanup waits for its review", async (status) => {
    const id = "vid00000001";
    await run({ feed: feed([feedVideo(id)]) });
    const chapters = await db().select().from(sections).orderBy(sections.startSeconds);
    const [topic] = await db().insert(topics).values({ slug: "k3s", name: "k3s" }).returning();
    const links = chapters.map((chapter) => ({ sectionId: chapter.id, topicId: topic!.id }));
    await db().insert(sectionTopics).values(links);

    const { cleanup } = await db().transaction(async (review) => {
      await updateTopicSection(review, topic!.id, chapters[0]!.id, status);
      const cleanup = run({ feed: feed([feedVideo(id, { description: "" })]) });
      // Do not commit the review until Postgres confirms the other session is waiting on it.
      await vi.waitFor(async () => {
        const waiting = await review.execute(sql`
          select 1 from pg_locks where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))
        `);
        expect(waiting.length).toBeGreaterThan(0);
      }, { timeout: 5000 });
      return { cleanup };
    });
    await cleanup;

    expect(await db().select().from(sectionTopics)).toMatchObject([{ ...links[0], status }]);
    expect((await sectionsOf(id)).map((chapter) => chapter.start)).toEqual([0]);
  });

  it("keeps progress on a chapter that disappears", async () => {
    await run({ feed: feed([feedVideo("vid00000001")]) });
    const [chapter] = await db().select().from(sections).where(eq(sections.startSeconds, 300));
    await db().insert(users).values({ id: "learner", name: "Learner", email: "learner@example.test" });
    await db().insert(progress).values({ userId: "learner", sectionId: chapter!.id, positionSeconds: 320 });

    await run({ feed: feed([feedVideo("vid00000001", { description: "" })]) });
    expect((await sectionsOf("vid00000001")).map((s) => s.start)).toEqual([300]);
    expect(await db().select().from(progress)).toMatchObject([{ positionSeconds: 320 }]);
  });

  it("an unreviewed chapter section a course uses is kept when its chapter goes", async () => {
    await run({ feed: feed([feedVideo("vid00000001")]) });
    const v = (await video("vid00000001"))!;
    const [section] = await db().select().from(sections).where(and(eq(sections.videoId, v.id), eq(sections.startSeconds, 300)));
    const [course] = await db().insert(courses).values({ slug: "k3s", title: "k3s" }).returning();
    const [module] = await db().insert(courseModules).values({ courseId: course!.id, position: 1, title: "M" }).returning();
    await db().insert(lessons).values({ moduleId: module!.id, position: 1, kind: "section", sectionId: section!.id });

    await run({ feed: feed([feedVideo("vid00000001", { description: "" })]) });

    expect((await sectionsOf("vid00000001")).map((s) => s.start)).toEqual([300]);
  });
});

describe("a video that goes away", () => {
  const firstPage = page("streams", [lockup("live0000001"), more("next")], CHANNEL);
  const uploads = page("videos", [lockup("upload00001")], CHANNEL);
  it.each([
    { error: "streams, page 1: empty", streams: page("streams", [], CHANNEL), videos: uploads },
    { error: "streams, page 2: empty", streams: firstPage, videos: uploads, next: [] },
    { error: "streams, page 2: no new videos", streams: firstPage, videos: uploads, next: [lockup("live0000001")] },
    {
      error: "streams: advertised tab was not read",
      streams: page("featured", [], CHANNEL),
      videos: page("videos", [lockup("upload00001")], CHANNEL, ["streams"]),
    },
    {
      error: "videos: advertised tab was not read",
      streams: page("streams", [lockup("live0000001")], CHANNEL, ["videos"]),
      videos: page("featured", [], CHANNEL),
    },
  ])("fails before catalog writes on $error", async ({ streams, videos: uploadsPage, next, error }) => {
    const id = "vid00000001";
    const source = { feed: feed([feedVideo(id)]) };
    await run(source);
    await giveLength(id);
    await run(source);
    await db().update(videos).set({ playbackConfirmedAt: clock, playbackConfirmedBy: "subham" });
    await db().update(sections).set({ transcriptText: "original" });
    const catalog = async () => ({
      channels: await db().select().from(channels),
      videos: await db().select().from(videos),
      sections: await db().select().from(sections).orderBy(sections.startSeconds),
    });
    const before = await catalog();
    const { fetch } = serving({ streams, videos: uploadsPage }, { next: next ?? [] });
    const nightly = run({
      feed: feed([feedVideo("upload00001")]),
      listPublic: (channel, signal) => channelListing(channel, { fetch, signal }),
    }, "reconcile");

    await expect(nightly).rejects.toThrow(error);
    expect(await catalog()).toEqual(before);
  });

  it.each(["streams", "videos"])("withdraws a confirmed duplicate badged members-only on %s alone", async (restrictedTab) => {
    const id = "vid00000001";
    const source = { feed: feed([feedVideo(id)]) };
    await run(source);
    await giveLength(id);
    await run(source);
    await updateVideo(db(), (await video(id))!.id, { playbackConfirmed: true }, "subham");
    const [chapter] = await db()
      .update(sections)
      .set({ status: "approved", transcriptText: "private walkthrough" })
      .where(eq(sections.startSeconds, 0))
      .returning({ id: sections.id });
    const query = { query: "walkthrough", limit: 10, offset: 0 };
    expect((await getSection(chapter!)).transcript).toBe("private walkthrough");
    expect((await search(query)).results).toHaveLength(1);

    const copy = (tab: string) => lockup(id, restrictedTab === tab ? "Members only" : undefined);
    const { fetch } = serving({
      streams: page("streams", [copy("streams")], CHANNEL, ["videos"]),
      videos: page("videos", [copy("videos"), lockup("upload00001")], CHANNEL, ["streams"]),
    });
    await run({
      feed: feed([]),
      listPublic: (channel, signal) => channelListing(channel, { fetch, signal }),
    }, "reconcile");

    expect((await search(query)).results).toEqual([]);
    expect(await video(id)).toMatchObject({ availability: "unavailable", playbackConfirmedAt: null, playbackConfirmedBy: null });
    expect(await db().select({ text: sections.transcriptText }).from(sections)).toEqual(Array(3).fill({ text: null }));
    await expect(getSection(chapter!)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("is withdrawn: unconfirmed, transcripts cleared, flagged when a course uses it", async () => {
    await run({ feed: feed([feedVideo("vid00000001"), feedVideo("vid00000002")]) });
    await giveLength("vid00000001");
    await giveLength("vid00000002");
    await run({ feed: feed([feedVideo("vid00000001"), feedVideo("vid00000002")]) });
    await courseUsing("vid00000001");
    await db().update(videos).set({ playbackConfirmedAt: clock, playbackConfirmedBy: "subham" });
    await db().update(sections).set({ transcriptText: "today we install k3s" });

    clock = new Date("2026-12-08T03:00:00Z");
    // Neither is in the feed any more: one was deleted, one had embedding turned off.
    const { counts } = await run({ feed: feed([], { vid00000001: "removed", vid00000002: "not_embeddable" }) }, "reconcile");

    expect(counts).toMatchObject({ checked: 2, unavailable: 2 });
    expect(await video("vid00000001")).toMatchObject({
      availability: "unavailable",
      unavailableReason: "removed",
      unavailableSince: clock,
      playbackConfirmedAt: null,
      flaggedAt: clock,
    });
    expect(await video("vid00000002")).toMatchObject({ unavailableReason: "not_embeddable", flaggedAt: null });
    expect(await db().select({ t: sections.transcriptText }).from(sections)).toEqual(
      Array.from({ length: 6 }, () => ({ t: null })),
    );

    // A later run keeps when it first went away, and does not flag it again.
    const flagged = clock;
    clock = new Date("2026-12-09T03:00:00Z");
    await run({ feed: feed([], { vid00000001: "removed" }) }, "reconcile");
    expect(await video("vid00000001")).toMatchObject({ unavailableSince: flagged, flaggedAt: flagged });
  });

  it("comes back held, until the streamer confirms it again", async () => {
    await run({ feed: feed([feedVideo("vid00000001")]) });
    await giveLength("vid00000001");
    await run({ feed: feed([feedVideo("vid00000001")]) });
    await db().update(videos).set({ playbackConfirmedAt: clock, playbackConfirmedBy: "subham" });

    // Gone from a feed that lists the whole channel, though oEmbed still embeds it: unlisted.
    await run({ feed: feed([]) }, "reconcile");
    expect(await video("vid00000001")).toMatchObject({ availability: "unavailable", unavailableReason: "unlisted", playbackConfirmedAt: null });

    await run({ feed: feed([feedVideo("vid00000001")]) });
    expect(await video("vid00000001")).toMatchObject({
      availability: "available",
      unavailableReason: null,
      unavailableSince: null,
      playbackConfirmedAt: null,
    });
  });

  it.each(["unlisted", "not_embeddable"] as const)("restores a video withdrawn as %s outside RSS for fresh confirmation", async (reason) => {
    const id = "vid00000001";
    const source = { feed: feed([feedVideo(id)]) };
    await run(source);
    await giveLength(id);
    await run(source);
    await db().update(videos).set({ playbackConfirmedAt: clock, playbackConfirmedBy: "subham", excluded: true });
    await run({ feed: feed([], { [id]: reason === "unlisted" ? "embeddable" : reason }) }, "reconcile");
    expect(await video(id)).toMatchObject({ unavailableReason: reason, playbackConfirmedAt: null });

    const returned = { feed: feed([]), listPublic: async () => new Set([id]) };
    const { counts } = await run(returned, "reconcile");
    expect(await video(id)).toMatchObject({
      availability: "available", unavailableReason: null, unavailableSince: null,
      privacyStatus: "public", embeddable: true, playbackConfirmedAt: null, playbackConfirmedBy: null, excluded: true,
    });
    expect(counts).toEqual({ checked: 1, available: 1, unavailable: 0, sections: 0 });

    const confirmed = await updateVideo(db(), (await video(id))!.id, { playbackConfirmed: true }, "subham");
    expect(confirmed.playbackConfirmedBy).toBe("subham");
    await run(returned, "reconcile");
    expect((await video(id))!.playbackConfirmedAt?.toISOString()).toEqual(confirmed.playbackConfirmedAt);
  });

  it("keeps a returning video unavailable until its length is known", async () => {
    const id = "vid00000001";
    await run({ feed: feed([feedVideo(id)]) });
    await run({ feed: feed([]) }, "reconcile");
    const { counts } = await run({ feed: feed([]), listPublic: async () => new Set([id]) }, "reconcile");
    expect(counts).toMatchObject({ available: 0, unavailable: 1 });
    expect((await video(id))!.availability).toBe("unavailable");
  });

  it("respects a separate hold applied while checking the listing", async () => {
    const id = "vid00000001";
    const source = { feed: feed([feedVideo(id)]) };
    await run(source);
    await giveLength(id);
    await run(source);

    const { counts } = await run({
      feed: feed([]),
      listPublic: async () => {
        await db().update(videos).set({ availability: "unavailable", unavailableReason: "other_channel", unavailableSince: clock });
        return new Set([id]);
      },
    }, "reconcile");
    expect(counts).toMatchObject({ available: 0, unavailable: 1 });
    expect((await video(id))!.unavailableReason).toBe("other_channel");
  });

  it("reconcile also checks course videos from other channels", async () => {
    await run({ feed: feed([]) });
    const [other] = await db().insert(channels).values({ externalId: "UCsomeoneelse", title: "Someone else" }).returning();
    await db().insert(videos).values({
      channelId: other!.id,
      externalId: "vid00000009",
      title: "A talk",
      publishedAt: clock,
      durationSeconds: 600,
      privacyStatus: "public",
      embeddable: true,
      availability: "available",
    });
    await courseUsing("vid00000009");

    const listed = {
      feed: feed([]),
      listPublic: async (id: string) => new Set(id === other!.externalId ? ["vid00000009"] : ["other"]),
    };
    await run(listed, "reconcile");
    expect(await video("vid00000009")).toMatchObject({ availability: "available", flaggedAt: null });

    await run({ feed: feed([], { vid00000009: "removed" }) }, "reconcile");

    expect(await video("vid00000009")).toMatchObject({ availability: "unavailable", unavailableReason: "removed", flaggedAt: clock });

    const { counts } = await run(listed, "reconcile");
    expect(await video("vid00000009")).toMatchObject({ availability: "available", playbackConfirmedAt: null, flaggedAt: clock });
    expect(counts).toMatchObject({ checked: 1, available: 1 });
  });
});

describe("a guided course's clip", () => {
  async function confirmedClip(channelExternalId: string) {
    await run({ feed: feed([]) });
    await db().insert(channels).values({ externalId: channelExternalId, title: "Channel" }).onConflictDoNothing();
    const [channel] = await db().select().from(channels).where(eq(channels.externalId, channelExternalId));
    const [stored] = await db().insert(videos).values({
      channelId: channel!.id, externalId: "vid00000009", title: "A talk", publishedAt: clock, durationSeconds: 600,
      privacyStatus: "public", embeddable: true, availability: "available", playbackConfirmedAt: clock, playbackConfirmedBy: "subham",
    }).returning();
    const [section] = await db().insert(sections).values({
      videoId: stored!.id, startSeconds: 0, endSeconds: 60, title: "Clip", source: "manual", status: "approved", transcriptText: "words",
    }).returning();
    return section!.id;
  }
  const removed = { feed: feed([], { vid00000009: "removed" }) };

  it.each([undefined, "dropped but enrolled"] as const)("from another channel is withdrawn and flagged (%s)", async (then) => {
    await guidedCourseUsing(await confirmedClip("UCsomeoneelse"), then);
    const { counts } = await run(removed, "reconcile");
    expect(counts).toMatchObject({ checked: 1, unavailable: 1 });
    expect(await video("vid00000009")).toMatchObject({ unavailableReason: "removed", playbackConfirmedAt: null, flaggedAt: clock });
    expect(await db().select({ text: sections.transcriptText }).from(sections)).toEqual([{ text: null }]);
  });

  it("is withdrawn when its whole channel is gone, without failing the run", async () => {
    await guidedCourseUsing(await confirmedClip("UCsomeoneelse"));
    const listPublic = async (channel: string) => {
      if (channel !== CHANNEL) throw new Error("YouTube channel page streams: 404");
      return new Set(["other"]);
    };
    await run({ ...removed, listPublic }, "reconcile");
    expect(await video("vid00000009")).toMatchObject({ unavailableReason: "removed", flaggedAt: clock });
    // One that still embeds needs the listing: without it nothing is known.
    await db().update(videos).set({ availability: "available", unavailableReason: null, unavailableSince: null });
    await expect(run({ feed: feed([]), listPublic }, "reconcile")).rejects.toThrow("404");
    expect((await video("vid00000009"))!.availability).toBe("available");
  });

  it("from another channel is left alone once no current or enrolled version plays it", async () => {
    await guidedCourseUsing(await confirmedClip("UCsomeoneelse"), "dropped");
    expect((await run(removed, "reconcile")).counts.checked).toBe(0);
  });

  it.each([
    { then: undefined, flagged: true },
    { then: "dropped but enrolled", flagged: true },
    { then: "dropped", flagged: false },
  ] as const)("on the channel is flagged only for a version in use ($then)", async ({ then, flagged }) => {
    await guidedCourseUsing(await confirmedClip(CHANNEL), then);
    await run(removed, "reconcile");
    expect(await video("vid00000009")).toMatchObject({ availability: "unavailable", flaggedAt: flagged ? clock : null });
  });

  it("keeps an unresolved flag as it was", async () => {
    await guidedCourseUsing(await confirmedClip(CHANNEL));
    const earlier = new Date("2026-12-01T00:00:00Z");
    await db().update(videos).set({ flaggedAt: earlier });
    await run(removed, "reconcile");
    expect((await video("vid00000009"))!.flaggedAt).toEqual(earlier);
  });
});

describe("a run that is replaced", () => {
  const id = "vid00000001";
  const nightly = { kind: "reconcile", trigger: "nightly", triggeredBy: null } as const;
  const age = () => db().update(ingestRuns).set({ startedAt: new Date(Date.now() - 3 * 60 * 60 * 1000) }).where(eq(ingestRuns.status, "running"));

  beforeEach(async () => {
    const source = { feed: feed([feedVideo(id)]) };
    await run(source);
    await giveLength(id);
    await run(source);
    await db().update(videos).set({ playbackConfirmedAt: clock, playbackConfirmedBy: "subham" });
  });

  it("writes nothing more", async () => {
    const replaced = run({
      feed: feed([], { [id]: "removed" }),
      // Taken over while this run is still checking YouTube.
      listPublic: async () => {
        await age();
        await ingestStore().startRun(nightly);
        return new Set(["other"]);
      },
    }, "reconcile");
    await expect(replaced).rejects.toBeInstanceOf(IngestRunReplacedError);
    expect(await video(id)).toMatchObject({ availability: "available", playbackConfirmedBy: "subham" });
    const runs = await db().select({ status: ingestRuns.status }).from(ingestRuns).orderBy(ingestRuns.startedAt);
    expect(runs.map((r) => r.status)).toEqual(["failed", "succeeded", "succeeded", "running"]);
  });

  it("holds the takeover until its outstanding write ends", async () => {
    let started = false;
    const { old, takeover } = await db().transaction(async (tx) => {
      await tx.select().from(videos).where(eq(videos.externalId, id)).for("update");
      const old = run({
        feed: feed([], { [id]: "removed" }),
        listPublic: async () => {
          await age();
          return new Set(["other"]);
        },
      }, "reconcile").catch((error: unknown) => error);
      await blocked(tx);
      const takeover = ingestStore().startRun(nightly).then(() => (started = true));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(started).toBe(false);
      return { old, takeover };
    });
    await Promise.all([old, takeover]);
    // The write committed before its replacement began.
    expect((await video(id))!.availability).toBe("unavailable");
  });

  it("fails instead of waiting on a lock for ever", async () => {
    await db().transaction(async (tx) => {
      await tx.select().from(videos).where(eq(videos.externalId, id)).for("update");
      const stuck = runIngest(nightly, {
        store: ingestStore(db, 200), channelId: CHANNEL, feed: feed([], { [id]: "removed" }), listPublic: async () => new Set(["other"]),
      });
      await expect(stuck).rejects.toMatchObject({ cause: { message: expect.stringContaining("lock timeout") } });
    });
    expect(await video(id)).toMatchObject({ availability: "available", playbackConfirmedBy: "subham" });
  });
});

describe("runs", () => {
  it("are recorded with their counts", async () => {
    const { runId } = await run({ feed: feed([feedVideo("vid00000001")]) });

    const [row] = await db().select().from(ingestRuns).where(eq(ingestRuns.id, runId));
    expect(row).toMatchObject({
      kind: "sync",
      trigger: "manual",
      status: "succeeded",
      counts: { checked: 1, available: 0, unavailable: 1, sections: 3 },
      error: null,
    });
    expect(row?.finishedAt).toBeInstanceOf(Date);
  });

  it("run one at a time, and a run abandoned hours ago does not block the next", async () => {
    const store = ingestStore();
    const stale = await store.startRun({ kind: "sync", trigger: "manual", triggeredBy: "subham" });

    await expect(store.startRun({ kind: "reconcile", trigger: "nightly", triggeredBy: null })).rejects.toBeInstanceOf(
      IngestRunActiveError,
    );

    await db().update(ingestRuns).set({ startedAt: new Date(Date.now() - 3 * 60 * 60 * 1000) });
    await store.startRun({ kind: "reconcile", trigger: "nightly", triggeredBy: null });
    await store.finishRun(stale, { counts: { checked: 0, available: 0, unavailable: 0, sections: 0 }, error: null });
    const runs = await db().select({ status: ingestRuns.status, error: ingestRuns.error }).from(ingestRuns).orderBy(ingestRuns.startedAt);
    expect(runs).toEqual([
      { status: "failed", error: "Abandoned: still running after 2 hours" },
      { status: "running", error: null },
    ]);
  });

  it("record a failure", async () => {
    const broken = { getChannel: async () => Promise.reject(new Error("feed down")) } as unknown as YouTubeFeed;

    await expect(run({ feed: broken })).rejects.toThrow("feed down");

    expect(await db().select({ status: ingestRuns.status, error: ingestRuns.error }).from(ingestRuns)).toEqual([
      { status: "failed", error: "feed down" },
    ]);
  });
});
