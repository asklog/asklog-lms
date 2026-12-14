/**
 * The catalog's public reads (`catalog/*`) through the real HTTP app, against
 * a migrated database holding the sample data (scripts/sample-data.ts).
 */
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import type {
  CourseOutput,
  CoursesOutput,
  Envelope,
  SearchOutput,
  SectionOutput,
  StatsOutput,
  TopicOutput,
  TopicsOutput,
  VideoOutput,
  VideosOutput,
} from "@asklog-lms/contracts";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "../scripts/sample-data.js";
import { createApp } from "../src/app.js";
import { getSection, resetStats } from "../src/catalog/read.js";
import { resetBudgets } from "../src/core/budget.js";
import { db } from "../src/db/client.js";
import { sectionTopics, sections, topics, videos } from "../src/db/schema.js";
import { functions } from "../src/functions/index.js";
import { useTestDatabase } from "./helpers/database.js";

useTestDatabase();

let server: Server;
let base: string;

beforeAll(async () => {
  await seed(db());
  server = createApp({ functions, resolveCaller: async () => null }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

// Every test starts with the request budgets unspent (they are tested in catalog-budget.test.ts).
beforeEach(() => {
  resetBudgets();
  resetStats();
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

async function call<T>(fn: string, input: unknown = {}): Promise<Envelope<T>> {
  const response = await fetch(`${base}/catalog/${fn}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as Envelope<T>;
}

async function ok<T>(fn: string, input: unknown = {}): Promise<T> {
  const answer = await call<T>(fn, input);
  if (answer.status !== "ok") throw new Error(`${fn}: ${answer.errorMessage}`);
  return answer.output;
}

const titles = (out: SearchOutput) => out.results.map((r) => r.section.title);

describe("catalog/search", () => {
  it("finds sections by their words, with the video, topics and the matched passage", async () => {
    const out = await ok<SearchOutput>("search", { query: "argo cd sync" });
    expect(titles(out)).toEqual(["Argo CD sync: pulling the deploy branch"]);
    const [hit] = out.results;
    expect(hit!.section).toMatchObject({
      startSeconds: 72 * 60 + 40,
      endSeconds: 88 * 60,
      isPick: true,
      video: { externalId: "sample00001", kind: "live", title: "Deploying a Next.js app to k3s with Argo CD" },
      topics: [
        { slug: "argo-cd", name: "Argo CD" },
        { slug: "kubernetes", name: "Kubernetes" },
      ],
    });
    expect(hit!.section.video.publishedAt).toBe("2026-11-02T16:00:00.000Z");
    expect(hit!.match.filter((p) => p.matched).map((p) => p.text.toLowerCase())).toEqual(
      expect.arrayContaining(["argo", "cd"]),
    );
    // The transcript never says "sync", so the passage is the summary, which has every word.
    expect(hit!.match.map((p) => p.text).join("")).toContain("watching it sync");
    expect(out.page).toEqual({ limit: 20, offset: 0, hasMore: false });
  });

  it("matches the transcript, stemmed", async () => {
    expect(titles(await ok<SearchOutput>("search", { query: "clients" }))).toEqual([
      '"Too many clients" under a load test',
    ]);
  });

  it("takes the passage from a field that matched", async () => {
    // Only the title says "arm64"; the section's transcript does not.
    const [hit] = (await ok<SearchOutput>("search", { query: "arm64" })).results;
    expect(hit!.section.title).toBe("Installing k3s on an arm64 server");
    expect(hit!.match.map((p) => p.text).join("")).toBe("Installing k3s on an arm64 server");
    expect(hit!.match.filter((p) => p.matched).map((p) => p.text)).toEqual(["arm64"]);
  });

  it("shows only approved sections", async () => {
    // "Letting Claude and Codex review each other" is still proposed.
    expect(titles(await ok<SearchOutput>("search", { query: "review" }))).toEqual([]);
  });

  it("hides a video until its playback is confirmed, and when it is excluded", async () => {
    const query = { query: "argo" };
    expect(titles(await ok<SearchOutput>("search", query))).toHaveLength(1);
    await db().update(videos).set({ playbackConfirmedAt: null, playbackConfirmedBy: null }).where(eq(videos.externalId, "sample00001"));
    expect(titles(await ok<SearchOutput>("search", query))).toEqual([]);
    await db()
      .update(videos)
      .set({ playbackConfirmedAt: new Date(), playbackConfirmedBy: "streamer", excluded: true })
      .where(eq(videos.externalId, "sample00001"));
    expect(titles(await ok<SearchOutput>("search", query))).toEqual([]);
    await db().update(videos).set({ excluded: false }).where(eq(videos.externalId, "sample00001"));
  });

  it("filters by level and pages", async () => {
    const all = await ok<SearchOutput>("search", { query: "postgres or k3s or argo" });
    expect(all.results).toHaveLength(3);
    expect(all.page.hasMore).toBe(false);
    expect(titles(await ok<SearchOutput>("search", { query: "postgres or k3s or argo", level: "beginner" }))).toEqual([
      "Installing k3s on an arm64 server",
    ]);
    const first = await ok<SearchOutput>("search", { query: "postgres or k3s or argo", limit: 2 });
    expect(first.page).toEqual({ limit: 2, offset: 0, hasMore: true });
    const second = await ok<SearchOutput>("search", { query: "postgres or k3s or argo", limit: 2, offset: 2 });
    expect(second.results).toHaveLength(1);
    expect(second.page).toEqual({ limit: 2, offset: 2, hasMore: false });
    expect([...titles(first), ...titles(second)]).toEqual(titles(all));
  });

  it("answers nothing for words that carry no meaning, and refuses an empty query", async () => {
    expect(await ok<SearchOutput>("search", { query: "the and of" })).toMatchObject({ results: [], page: { hasMore: false } });
    expect(await call("search", { query: "  " })).toMatchObject({ status: "error", errorCode: "INVALID_INPUT" });
    expect(await call("search", { query: "k3s", limit: 500 })).toMatchObject({ status: "error", errorCode: "INVALID_INPUT" });
  });
});

describe("catalog/topics and catalog/topic", () => {
  it("lists approved topics with their categories and visible section counts", async () => {
    const out = await ok<TopicsOutput>("topics");
    expect(out.categories).toEqual([
      { slug: "devops", name: "DevOps", position: 1 },
      { slug: "databases", name: "Databases", position: 2 },
    ]);
    expect(out.topics.map((t) => [t.slug, t.sectionCount, t.category?.slug])).toEqual([
      ["argo-cd", 1, "devops"],
      ["k3s", 1, "devops"],
      ["kubernetes", 2, "devops"],
      ["postgres-connections", 1, "databases"],
    ]);
  });

  it("answers a topic page: ladder, sections, stats, prerequisites, related topics and courses", async () => {
    const out = await ok<TopicOutput>("topic", { slug: "argo-cd" });
    expect(out.topic).toMatchObject({
      slug: "argo-cd",
      aliases: ["argocd", "gitops"],
      category: { slug: "devops", name: "DevOps" },
      parent: { slug: "kubernetes", name: "Kubernetes" },
    });
    expect(out.prerequisites).toEqual([{ slug: "k3s", name: "k3s" }]);
    expect(out.ladder.map((s) => s.title)).toEqual(["Argo CD sync: pulling the deploy branch"]);
    expect(out.sections.map((s) => s.title)).toEqual(["Argo CD sync: pulling the deploy branch"]);
    expect(out.sectionsPage).toEqual({ limit: 20, offset: 0, hasMore: false });
    expect(out.stats).toEqual({
      sections: 1,
      videos: 1,
      totalSeconds: 88 * 60 - (72 * 60 + 40),
      lastCoveredAt: "2026-11-02T16:00:00.000Z",
    });
    expect(out.related).toEqual([{ slug: "kubernetes", name: "Kubernetes" }]);
    expect(out.courses.map((c) => c.slug)).toEqual(["ship-to-k3s"]);
  });

  it("orders a ladder by position", async () => {
    const out = await ok<TopicOutput>("topic", { slug: "kubernetes" });
    expect(out.ladder.map((s) => s.title)).toEqual([
      "Installing k3s on an arm64 server",
      "Argo CD sync: pulling the deploy branch",
    ]);
  });

  it("lists every stream behind a topic, beyond the page of sections, newest first", async () => {
    // Tag a section of a second stream with the topic for this test.
    const [clients] = await db().select({ id: sections.id }).from(sections).where(eq(sections.title, '"Too many clients" under a load test'));
    const [kubernetes] = await db().select({ id: topics.id }).from(topics).where(eq(topics.slug, "kubernetes"));
    await db().insert(sectionTopics).values({ sectionId: clients!.id, topicId: kubernetes!.id, status: "approved" });
    try {
      const out = await ok<TopicOutput>("topic", { slug: "kubernetes", limit: 1 });
      expect(out.sections).toHaveLength(1);
      expect(out.streams!.map((v) => [v.externalId, v.sectionCount])).toEqual([
        ["sample00002", 1],
        ["sample00001", 2],
      ]);
      expect(out.streams).toHaveLength(out.stats.videos);
      // Read together, so they always agree.
      expect(out.streams!.reduce((n, v) => n + v.sectionCount, 0)).toBe(out.stats.sections);
    } finally {
      await db().delete(sectionTopics).where(and(eq(sectionTopics.sectionId, clients!.id), eq(sectionTopics.topicId, kubernetes!.id)));
    }
  });

  it("does not show a proposed topic, or one that does not exist", async () => {
    expect(await call("topic", { slug: "code-review-agents" })).toMatchObject({ status: "error", errorCode: "NOT_FOUND" });
    expect(await call("topic", { slug: "nope" })).toMatchObject({ status: "error", errorCode: "NOT_FOUND" });
  });
});

describe("catalog/courses and catalog/course", () => {
  it("lists published courses with lesson counts, length and streams", async () => {
    const { courses } = await ok<CoursesOutput>("courses");
    // Available lessons: two k3s sections, one stream section, and the 14:02 course video.
    const length = 17 * 60 + (88 * 60 - (72 * 60 + 40)) + (8 * 60 + 40) + (14 * 60 + 2);
    expect(courses).toEqual([
      {
        slug: "ship-to-k3s",
        title: "Ship a web app to your own k3s server",
        goal: "Go from an empty server to a deployed app with a database, synced by Argo CD.",
        level: "beginner",
        coverUrl: null,
        publishedAt: "2026-11-25T10:00:00.000Z",
        lessonCount: 5,
        totalSeconds: length,
        streamCount: 2,
      },
    ]);
  });

  it("answers a course's modules and lessons, keeping an unavailable lesson in place", async () => {
    const out = await ok<CourseOutput>("course", { slug: "ship-to-k3s" });
    expect(out.modules.map((m) => m.title)).toEqual(["The cluster", "The database"]);
    const lessons = out.modules[1]!.lessons;
    expect(lessons.map((l) => [l.kind, l.title, l.available, l.unavailableReason])).toEqual([
      ["section", '"Too many clients" under a load test', true, null],
      ["video", "Serverless runs Postgres out of connections. The fix", true, null],
      ["video", null, false, "removed"],
    ]);
    expect(lessons[0]).toMatchObject({ startSeconds: 2 * 3600 + 14 * 60 + 30, endSeconds: 2 * 3600 + 23 * 60 + 10 });
    expect(lessons[1]).toMatchObject({ startSeconds: null, endSeconds: null, sectionId: null, video: { externalId: "sample00003" } });
  });

  it("marks a lesson hidden while its section is not approved", async () => {
    await db().update(sections).set({ status: "proposed" }).where(eq(sections.title, "Installing k3s on an arm64 server"));
    const out = await ok<CourseOutput>("course", { slug: "ship-to-k3s" });
    expect(out.modules[0]!.lessons[0]).toMatchObject({ available: false, unavailableReason: "hidden" });
    await db().update(sections).set({ status: "approved" }).where(eq(sections.title, "Installing k3s on an arm64 server"));
  });

  it("gives away nothing of an unavailable lesson's source, such as an unlisted video's id", async () => {
    await db()
      .update(videos)
      .set({ privacyStatus: "unlisted", unavailableReason: "unlisted" })
      .where(eq(videos.externalId, "sample00004"));
    const response = await fetch(`${base}/catalog/course`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug: "ship-to-k3s" }),
    });
    const text = await response.text();
    expect(text).not.toContain("sample00004");
    expect(text).not.toContain("Postgres connection limits, explained");
    const lesson = (JSON.parse(text) as Envelope<CourseOutput> & { status: "ok" }).output.modules[1]!.lessons[2];
    expect(lesson).toEqual({
      id: lesson!.id,
      position: 3,
      kind: "video",
      title: null,
      available: false,
      unavailableReason: "unlisted",
      startSeconds: null,
      endSeconds: null,
      sectionId: null,
      video: null,
    });
  });

  it("does not show a draft course", async () => {
    expect(await call("course", { slug: "nope" })).toMatchObject({ status: "error", errorCode: "NOT_FOUND" });
  });
});

describe("catalog/video", () => {
  it("answers a visible video with its chapters and approved sections", async () => {
    const [stream] = await db().select({ id: videos.id }).from(videos).where(eq(videos.externalId, "sample00002"));
    const out = await ok<VideoOutput>("video", { id: stream!.id });
    expect(out.video).toMatchObject({ externalId: "sample00002", description: "Live: building with coding agents.", chapters: [] });
    expect(out.sections.map((s) => s.title)).toEqual(['"Too many clients" under a load test']);

    const [course] = await db().select({ id: videos.id }).from(videos).where(eq(videos.externalId, "sample00003"));
    expect((await ok<VideoOutput>("video", { id: course!.id })).video.chapters).toHaveLength(3);
  });

  it("does not show an unavailable video, and refuses an id that is not one", async () => {
    const [gone] = await db().select({ id: videos.id }).from(videos).where(eq(videos.externalId, "sample00004"));
    expect(await call("video", { id: gone!.id })).toMatchObject({ status: "error", errorCode: "NOT_FOUND" });
    expect(await call("video", { id: "sample00001" })).toMatchObject({ status: "error", errorCode: "INVALID_INPUT" });
  });
});

describe("catalog/section", () => {
  async function sectionId(title: string): Promise<string> {
    const [row] = await db().select({ id: sections.id }).from(sections).where(eq(sections.title, title));
    return row!.id;
  }

  it("answers a section with its video, topics and the sections around it in its stream", async () => {
    const install = await ok<SectionOutput>("section", { id: await sectionId("Installing k3s on an arm64 server") });
    expect(install.section).toMatchObject({
      title: "Installing k3s on an arm64 server",
      startSeconds: 15 * 60,
      endSeconds: 32 * 60,
      video: { externalId: "sample00001", durationSeconds: 4 * 3600 + 12 * 60 + 5 },
      topics: [{ slug: "k3s" }, { slug: "kubernetes" }],
    });
    expect(install.previous).toBeNull();
    expect(install.transcript).toBe(
      "so k3s is a whole kubernetes in one binary, we install it with the script and pin the version",
    );
    expect(install.next).toMatchObject({ title: "Argo CD sync: pulling the deploy branch", topics: [{ slug: "argo-cd" }, { slug: "kubernetes" }] });

    const argo = await ok<SectionOutput>("section", { id: await sectionId("Argo CD sync: pulling the deploy branch") });
    expect(argo.previous?.title).toBe("Installing k3s on an arm64 server");
    expect(argo.next).toBeNull();

    // A uuid in capitals is the same section, answered with the catalog's own id.
    const id = await sectionId("Argo CD sync: pulling the deploy branch");
    const upper = await ok<SectionOutput>("section", { id: id.toUpperCase() });
    expect(upper.section.id).toBe(id);
    expect(upper.previous?.title).toBe("Installing k3s on an arm64 server");
  });

  it("reads the section and its neighbours from one snapshot", async () => {
    const id = await sectionId("Installing k3s on an arm64 server");
    const hide = (excluded: boolean) => db().update(videos).set({ excluded }).where(eq(videos.externalId, "sample00001"));
    try {
      // The video is withdrawn after the section is read, before its neighbours are.
      const out = await getSection({ id }, async () => {
        await hide(true);
      });
      expect(out.section.id).toBe(id);
      expect(out.next?.title).toBe("Argo CD sync: pulling the deploy branch");
      // Read again, the withdrawal shows: the section is gone, not half there.
      expect(await call("section", { id })).toMatchObject({ status: "error", errorCode: "NOT_FOUND" });
    } finally {
      await hide(false);
    }
  });

  it("leaves out sections not approved, as the section itself and as a neighbour", async () => {
    const clients = await ok<SectionOutput>("section", { id: await sectionId('"Too many clients" under a load test') });
    // The stream's other section is only proposed.
    expect(clients.next).toBeNull();
    const proposed = await sectionId("Letting Claude and Codex review each other");
    expect(await call("section", { id: proposed })).toMatchObject({ status: "error", errorCode: "NOT_FOUND" });
  });

  it("refuses an id that is not one, and says NOT_FOUND for one that does not exist", async () => {
    expect(await call("section", { id: "install-k3s" })).toMatchObject({ status: "error", errorCode: "INVALID_INPUT" });
    expect(await call("section", { id: "00000000-0000-4000-8000-000000000000" })).toMatchObject({
      status: "error",
      errorCode: "NOT_FOUND",
    });
  });
});

describe("a video viewers may not see", () => {
  const hidden = "sample00001";
  const states = {
    unlisted: { availability: "unavailable", privacyStatus: "unlisted", unavailableReason: "unlisted", unavailableSince: new Date() },
    unconfirmed: { playbackConfirmedAt: null, playbackConfirmedBy: null },
    excluded: { excluded: true },
  } as const;
  const visibleAgain = {
    availability: "available",
    privacyStatus: "public",
    unavailableReason: null,
    unavailableSince: null,
    playbackConfirmedAt: new Date(),
    playbackConfirmedBy: "streamer",
    excluded: false,
  } as const;

  async function raw(fn: string, input: unknown): Promise<string> {
    const response = await fetch(`${base}/catalog/${fn}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return response.text();
  }

  for (const [state, change] of Object.entries(states)) {
    it(`leaves no trace of an ${state} video on any path`, async () => {
      const [video] = await db().select({ id: videos.id }).from(videos).where(eq(videos.externalId, hidden));
      const [section] = await db().select({ id: sections.id }).from(sections).where(eq(sections.videoId, video!.id));
      // Visible first, so each path below is known to reach it.
      expect(await raw("search", { query: "argo or k3s" })).toContain(hidden);

      await db().update(videos).set(change).where(eq(videos.externalId, hidden));
      const answers = {
        search: await raw("search", { query: "argo or k3s or deploy or install" }),
        topics: await raw("topics", {}),
        "topic argo-cd": await raw("topic", { slug: "argo-cd" }),
        "topic kubernetes": await raw("topic", { slug: "kubernetes" }),
        courses: await raw("courses", {}),
        course: await raw("course", { slug: "ship-to-k3s" }),
        video: await raw("video", { id: video!.id }),
        section: await raw("section", { id: section!.id }),
        videos: await raw("videos", {}),
        "videos live": await raw("videos", { kind: "live" }),
      };
      for (const [path, text] of Object.entries(answers)) {
        expect(text, path).not.toContain(hidden);
        expect(text, path).not.toContain(video!.id);
        expect(text, path).not.toContain("Deploying a Next.js app to k3s with Argo CD");
      }
      expect(JSON.parse(answers.video)).toMatchObject({ status: "error", errorCode: "NOT_FOUND" });
      expect(JSON.parse(answers.section)).toMatchObject({ status: "error", errorCode: "NOT_FOUND" });

      await db().update(videos).set(visibleAgain).where(eq(videos.externalId, hidden));
    });
  }
});

describe("paging stops at the deepest page a caller may ask for", () => {
  it("says there is no more when the next offset would be past the limit", async () => {
    const [video] = await db().select({ id: videos.id }).from(videos).where(eq(videos.externalId, "sample00002"));
    const many = Array.from({ length: 1002 }, (_, i) => ({
      videoId: video!.id,
      startSeconds: 40_000 + i * 10,
      endSeconds: 40_000 + i * 10 + 5,
      title: `Zyzzyva ${i}`,
      source: "manual" as const,
      status: "approved" as const,
    }));
    await db().insert(sections).values(many);
    try {
      expect((await ok<SearchOutput>("search", { query: "zyzzyva", limit: 1, offset: 999 })).page.hasMore).toBe(true);
      expect((await ok<SearchOutput>("search", { query: "zyzzyva", limit: 1, offset: 1000 })).page.hasMore).toBe(false);
      expect(await call("search", { query: "zyzzyva", limit: 1, offset: 1001 })).toMatchObject({ errorCode: "INVALID_INPUT" });
    } finally {
      await db().delete(sections).where(sql`${sections.title} like 'Zyzzyva %'`);
    }
  });

  it("does the same for the video list", async () => {
    const [channel] = await db().select({ channelId: videos.channelId }).from(videos).limit(1);
    const many = Array.from({ length: 1002 }, (_, i) => ({
      channelId: channel!.channelId,
      externalId: `paging-${i}`,
      kind: "upload" as const,
      title: `Paging ${i}`,
      publishedAt: new Date(Date.UTC(2020, 0, 1) + i * 60_000),
      durationSeconds: 60,
      privacyStatus: "public" as const,
      embeddable: true,
      availability: "available" as const,
      playbackConfirmedAt: new Date(),
      playbackConfirmedBy: "streamer",
    }));
    await db().insert(videos).values(many);
    try {
      expect((await ok<VideosOutput>("videos", { kind: "upload", limit: 1, offset: 999 })).page.hasMore).toBe(true);
      expect((await ok<VideosOutput>("videos", { kind: "upload", limit: 1, offset: 1000 })).page.hasMore).toBe(false);
      expect(await call("videos", { kind: "upload", limit: 1, offset: 1001 })).toMatchObject({ errorCode: "INVALID_INPUT" });
    } finally {
      await db().delete(videos).where(sql`${videos.externalId} like 'paging-%'`);
    }
  });
});

describe("catalog/stats and catalog/videos", () => {
  it("counts visible live streams, their length and visible sections", async () => {
    expect(await ok<StatsOutput>("stats")).toEqual({
      streams: 2,
      totalSeconds: 4 * 3600 + 12 * 60 + 5 + (8 * 3600 + 21 * 60 + 23),
      sections: 3,
    });
  });

  it("leaves out a stream until its playback is confirmed", async () => {
    await db().update(videos).set({ playbackConfirmedAt: null, playbackConfirmedBy: null }).where(eq(videos.externalId, "sample00002"));
    expect(await ok<StatsOutput>("stats")).toEqual({ streams: 1, totalSeconds: 4 * 3600 + 12 * 60 + 5, sections: 2 });
    await db()
      .update(videos)
      .set({ playbackConfirmedAt: new Date(), playbackConfirmedBy: "streamer" })
      .where(eq(videos.externalId, "sample00002"));
  });

  it("lists visible videos newest first, with their visible section counts", async () => {
    const out = await ok<VideosOutput>("videos");
    expect(out.videos.map((v) => [v.externalId, v.kind, v.sectionCount])).toEqual([
      ["sample00003", "upload", 0],
      ["sample00002", "live", 1],
      ["sample00001", "live", 2],
    ]);
    expect(out.page).toEqual({ limit: 20, offset: 0, hasMore: false });
  });

  it("says what each video is about from its own sections, not its YouTube text", async () => {
    const { videos } = await ok<VideosOutput>("videos", { kind: "live" });
    const k3s = videos.find((v) => v.externalId === "sample00001")!;
    // Kubernetes is on both of its sections; each topic is on no other stream.
    expect(k3s.digest.topics.map((t) => t.slug)).toEqual(["kubernetes", "argo-cd", "k3s"]);
    expect(k3s.digest.highlights).toEqual(["Installing k3s on an arm64 server", "Argo CD sync: pulling the deploy branch"]);
    // The proposed section is not a highlight.
    const agents = videos.find((v) => v.externalId === "sample00002")!;
    expect(agents.digest.highlights).toEqual(['"Too many clients" under a load test']);

    const one = await ok<VideoOutput>("video", { id: k3s.id });
    expect(one.video.digest).toEqual(k3s.digest);
  });

  it("still names highlights for a stream whose tags are all under review", async () => {
    const [k3s] = await db().select({ id: videos.id }).from(videos).where(eq(videos.externalId, "sample00001"));
    const own = await db().select({ id: sections.id }).from(sections).where(eq(sections.videoId, k3s!.id));
    const tags = await db().select().from(sectionTopics).where(inArray(sectionTopics.sectionId, own.map((s) => s.id)));
    await db().update(sectionTopics).set({ status: "proposed" }).where(inArray(sectionTopics.sectionId, own.map((s) => s.id)));
    try {
      const { videos: list } = await ok<VideosOutput>("videos", { kind: "live" });
      const digest = list.find((v) => v.externalId === "sample00001")!.digest;
      expect(digest.topics).toEqual([]);
      expect(digest.highlights).toEqual(["Installing k3s on an arm64 server", "Argo CD sync: pulling the deploy branch"]);
    } finally {
      for (const tag of tags) {
        await db()
          .update(sectionTopics)
          .set({ status: tag.status })
          .where(and(eq(sectionTopics.sectionId, tag.sectionId), eq(sectionTopics.topicId, tag.topicId)));
      }
    }
  });

  it("weighs a topic by how few videos share it", async () => {
    // Tag the agents stream's section with Kubernetes too: it is now on both streams, so it weighs less.
    const [clients] = await db().select({ id: sections.id }).from(sections).where(eq(sections.title, '"Too many clients" under a load test'));
    const [kubernetes] = await db().select({ id: topics.id }).from(topics).where(eq(topics.slug, "kubernetes"));
    await db().insert(sectionTopics).values({ sectionId: clients!.id, topicId: kubernetes!.id, status: "approved" });
    try {
      const { videos } = await ok<VideosOutput>("videos", { kind: "live" });
      const agents = videos.find((v) => v.externalId === "sample00002")!;
      expect(agents.digest.topics.map((t) => t.slug)).toEqual(["postgres-connections", "kubernetes"]);
    } finally {
      await db().delete(sectionTopics).where(and(eq(sectionTopics.sectionId, clients!.id), eq(sectionTopics.topicId, kubernetes!.id)));
    }
  });

  it("filters by kind and pages", async () => {
    const live = await ok<VideosOutput>("videos", { kind: "live", limit: 1 });
    expect(live.videos.map((v) => v.externalId)).toEqual(["sample00002"]);
    expect(live.page).toEqual({ limit: 1, offset: 0, hasMore: true });
    const next = await ok<VideosOutput>("videos", { kind: "live", limit: 1, offset: 1 });
    expect(next.videos.map((v) => v.externalId)).toEqual(["sample00001"]);
    expect(next.page.hasMore).toBe(false);
    expect(await call("videos", { limit: 51 })).toMatchObject({ status: "error", errorCode: "INVALID_INPUT" });
  });
});
