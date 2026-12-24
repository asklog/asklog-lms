import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "../scripts/sample-data.js";
import { createApp } from "../src/app.js";
import { db } from "../src/db/client.js";
import { channels, courseEnrollments, courseModules, courses, lessons, progress, sections, videos } from "../src/db/schema.js";
import { functions } from "../src/functions/index.js";
import { useTestDatabase } from "./helpers/database.js";

useTestDatabase();

let server: Server;
let base: string;
/** Seeded rows by title. */
const section: Record<string, string> = {};
const video: Record<string, string> = {};
let seededCourse: string;

beforeAll(async () => {
  await seed(db());
  for (const row of await db().select({ id: sections.id, title: sections.title }).from(sections)) section[row.title] = row.id;
  for (const row of await db().select({ id: videos.id, title: videos.title }).from(videos)) video[row.title] = row.id;
  const [course] = await db().select({ id: courses.id }).from(courses).where(eq(courses.slug, "ship-to-k3s"));
  seededCourse = course!.id;

  // The caller comes from a header here, standing in for the session cookie.
  const app = createApp({
    functions,
    resolveCaller: async (req) => {
      const id = req.headers["x-test-user"];
      if (typeof id !== "string") return null;
      return { id, role: id === "subham" ? "admin" : "learner" };
    },
  });
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(async () => {
  await db().delete(courses).where(eq(courses.status, "draft"));
});

async function call(fn: string, data: unknown, user: string | null = "subham") {
  const response = await fetch(`${base}/${fn}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(user && { "x-test-user": user }) },
    body: JSON.stringify(data),
  });
  return response.json();
}

const refused = (errorCode: string) => ({ status: "error", errorCode });

const K3S = "Installing k3s on an arm64 server";
const ARGO = "Argo CD sync: pulling the deploy branch";
const TOO_MANY = '"Too many clients" under a load test';
const PROPOSED = "Letting Claude and Codex review each other";
const POOLING = "Serverless runs Postgres out of connections. The fix";
const WITHDRAWN = "Postgres connection limits, explained";

async function draft(slug = "postgres-for-apps") {
  const created = await call("admin/course-create", { slug, title: "Postgres for apps" });
  expect(created.status).toBe("ok");
  return created.output.course.id as string;
}

async function outlineBase(courseId: string) {
  const { output } = await call("admin/course", { courseId });
  return { courseId, expectedStatus: output.course.status, outlineVersion: output.outlineVersion as string };
}

async function reviewed(courseId: string) {
  const { output } = await call("admin/course", { courseId });
  return { courseId, revision: output.revision as string };
}

async function detailsBase(courseId: string) {
  const { output } = await call("admin/course", { courseId });
  const { title, slug, goal, description, level, coverUrl } = output.course;
  return { courseId, expectedStatus: output.course.status, expected: { title, slug, goal, description, level, coverUrl } };
}

describe("admin course functions", () => {
  it("ask for sign-in, and refuse anyone but an admin", async () => {
    for (const [fn, data] of [
      ["admin/courses", {}],
      ["admin/course", { courseId: seededCourse }],
      ["admin/course-create", { slug: "x", title: "X" }],
      ["admin/course-update", { courseId: seededCourse, title: "X" }],
      ["admin/course-outline", { courseId: seededCourse, modules: [] }],
      ["admin/course-publish", { courseId: seededCourse, published: false }],
      ["admin/course-delete", { courseId: seededCourse }],
      ["admin/library", { kind: "videos" }],
    ] as const) {
      expect(await call(fn, data, null)).toMatchObject(refused("UNAUTHENTICATED"));
      expect(await call(fn, data, "ana")).toMatchObject(refused("FORBIDDEN"));
    }
    const [course] = await db().select().from(courses).where(eq(courses.id, seededCourse));
    expect(course).toMatchObject({ status: "published", title: "Ship a web app to your own k3s server" });
  });
});

describe("admin/courses and admin/course", () => {
  it("list drafts and published courses, last changed first, with lessons that cannot play counted", async () => {
    await draft();
    const { output } = await call("admin/courses", {});
    expect(output.courses.map((c: { slug: string; status: string }) => [c.slug, c.status])).toEqual([
      ["postgres-for-apps", "draft"],
      ["ship-to-k3s", "published"],
    ]);
    expect(output.courses[1]).toMatchObject({ lessonCount: 5, unavailableCount: 1 });
  });

  it("show a course's outline in order, unavailable lessons included", async () => {
    const { output } = await call("admin/course", { courseId: seededCourse });
    expect(output.modules.map((m: { title: string }) => m.title)).toEqual(["The cluster", "The database"]);
    expect(output.modules[1].lessons.map((l: { sourceTitle: string; available: boolean }) => [l.sourceTitle, l.available])).toEqual([
      [TOO_MANY, true],
      [POOLING, true],
      [WITHDRAWN, false],
    ]);
    // Streams often share a title: the date tells them apart.
    const [first] = await db().select().from(videos).where(eq(videos.id, output.modules[1].lessons[0].videoId));
    expect(output.modules[1].lessons[0].videoPublishedAt).toBe(first!.publishedAt!.toISOString());
    // The admin sees what a withdrawn lesson points at, unlike a viewer.
    expect(output.modules[1].lessons[2]).toMatchObject({ kind: "video", videoId: video[WITHDRAWN], unavailableReason: "removed" });
  });

  it("answer NOT_FOUND for a missing course", async () => {
    expect(await call("admin/course", { courseId: "00000000-0000-4000-8000-000000000000" })).toMatchObject(refused("NOT_FOUND"));
  });
});

describe("admin/course-create and admin/course-update", () => {
  it("create an empty draft", async () => {
    const answer = await call("admin/course-create", { slug: "helm-basics", title: "  Helm basics ", level: "beginner" });
    expect(answer.output).toEqual({
      course: expect.objectContaining({ slug: "helm-basics", title: "Helm basics", level: "beginner", status: "draft", publishedAt: null, lessonCount: 0 }),
      modules: [],
      outlineVersion: expect.any(String),
      revision: expect.any(String),
    });
  });

  it("refuse a slug another course has, or one that is not URL-safe", async () => {
    expect(await call("admin/course-create", { slug: "ship-to-k3s", title: "Again" })).toMatchObject(refused("CONFLICT"));
    expect(await call("admin/course-create", { slug: "Ship To K3s", title: "Again" })).toMatchObject(refused("INVALID_INPUT"));
    const id = await draft();
    expect(await call("admin/course-update", { ...await detailsBase(id), slug: "ship-to-k3s" })).toMatchObject(refused("CONFLICT"));
  });

  it("change only the fields sent, and keep a published course's slug", async () => {
    const id = await draft();
    const answer = await call("admin/course-update", { ...await detailsBase(id), goal: "Run Postgres well", slug: "postgres-basics" });
    expect(answer.output.course).toMatchObject({ slug: "postgres-basics", title: "Postgres for apps", goal: "Run Postgres well" });
    expect(await call("admin/course-update", { ...await detailsBase(seededCourse), slug: "k3s" })).toMatchObject(refused("CONFLICT"));
    expect(await call("admin/course-update", { ...await detailsBase(seededCourse), coverUrl: "http://example.com/a.png" })).toMatchObject(
      refused("INVALID_INPUT"),
    );
  });
});

describe("admin/course-outline", () => {
  it("allows only one of two concurrent replacements, even on a previously empty draft", async () => {
    const courseId = await draft();
    const base = await outlineBase(courseId);
    const results = await Promise.all([K3S, ARGO].map((name) => call("admin/course-outline", {
      ...base, modules: [{ title: name, lessons: [{ kind: "section", sectionId: section[name] }] }],
    })));
    expect(results.filter((r) => r.status === "ok")).toHaveLength(1);
    expect(results.find((r) => r.status === "error")).toMatchObject(refused("CONFLICT"));
    const winner = results.find((r) => r.status === "ok").output;
    expect(await call("admin/course-outline", { ...base, modules: [] })).toMatchObject(refused("CONFLICT"));
    expect(await call("admin/course-outline", { courseId, modules: [] })).toMatchObject(refused("INVALID_INPUT"));
    expect((await call("admin/course", { courseId })).output).toEqual(winner);
  });

  it("checks only the edited details and keeps the outline version independent of them", async () => {
    const id = await draft();
    const base = await detailsBase(id);
    const outline = await outlineBase(id);
    expect((await call("admin/course-update", { ...base, title: "First" })).status).toBe("ok");
    const other = await call("admin/course-update", { ...base, goal: "Goal" });
    expect(other.output.course).toMatchObject({ title: "First", goal: "Goal" });
    expect(other.output.outlineVersion).toBe(outline.outlineVersion);
    expect(await call("admin/course-update", { ...base, title: "Second" })).toMatchObject(refused("CONFLICT"));
  });

  it("saves modules and lessons in order, from sections and whole videos", async () => {
    const id = await draft();
    const answer = await call("admin/course-outline", {
      ...await outlineBase(id),
      modules: [
        { title: "Why", lessons: [{ kind: "section", sectionId: section[TOO_MANY], title: "The symptom" }] },
        { title: "Fix", lessons: [{ kind: "video", videoId: video[POOLING] }] },
      ],
    });
    expect(answer.status).toBe("ok");
    expect(answer.output.modules.map((m: { title: string; lessons: { title: string | null; sourceTitle: string }[] }) => [
      m.title,
      m.lessons.map((l) => l.title ?? l.sourceTitle),
    ])).toEqual([
      ["Why", ["The symptom"]],
      ["Fix", [POOLING]],
    ]);
  });

  it("reorders and moves kept lessons, keeping their ids, and removes the rest", async () => {
    const id = await draft();
    const first = await call("admin/course-outline", {
      ...await outlineBase(id),
      modules: [
        {
          title: "One",
          lessons: [
            { kind: "section", sectionId: section[K3S] },
            { kind: "section", sectionId: section[ARGO] },
            { kind: "section", sectionId: section[TOO_MANY] },
          ],
        },
        { title: "Two", lessons: [{ kind: "video", videoId: video[POOLING] }] },
      ],
    });
    const [one, two] = first.output.modules;
    const [k3s, argo, tooMany] = one.lessons.map((l: { id: string }) => l.id);
    const pooling = two.lessons[0].id;

    const second = await call("admin/course-outline", {
      ...await outlineBase(id),
      modules: [
        { id: two.id, title: "Two, first now", lessons: [{ id: tooMany, kind: "section", sectionId: section[TOO_MANY] }, { id: pooling, kind: "video", videoId: video[POOLING] }] },
        { id: one.id, title: "One", lessons: [{ id: argo, kind: "section", sectionId: section[ARGO] }] },
      ],
    });
    expect(second.status).toBe("ok");
    expect(second.output.modules.map((m: { id: string; lessons: { id: string }[] }) => [m.id, m.lessons.map((l) => l.id)])).toEqual([
      [two.id, [tooMany, pooling]],
      [one.id, [argo]],
    ]);
    expect(await db().select().from(lessons).where(eq(lessons.id, k3s))).toEqual([]);
    const positions = await db().select({ position: courseModules.position }).from(courseModules).where(eq(courseModules.courseId, id));
    expect(positions.map((p) => p.position).sort()).toEqual([1, 2]);

    // Emptying the outline removes every module.
    const empty = await call("admin/course-outline", { ...await outlineBase(id), modules: [] });
    expect(empty.output.modules).toEqual([]);
  });

  it("refuses repeats, other courses' ids, unapproved sections and missing videos, and changes nothing", async () => {
    const id = await draft();
    const [otherLesson] = await db().select({ id: lessons.id }).from(lessons).limit(1);
    for (const modules of [
      [{ title: "A", lessons: [{ kind: "section", sectionId: section[K3S] }, { kind: "section", sectionId: section[K3S] }] }],
      [{ title: "A", lessons: [{ id: otherLesson!.id, kind: "section", sectionId: section[K3S] }] }],
      [{ title: "A", lessons: [{ kind: "section", sectionId: section[PROPOSED] }] }],
      [{ title: "A", lessons: [{ kind: "video", videoId: "00000000-0000-4000-8000-000000000000" }] }],
      [{ title: "A", lessons: [{ kind: "video", sectionId: section[K3S] }] }],
    ]) {
      expect(await call("admin/course-outline", { ...await outlineBase(id), modules })).toMatchObject(refused("INVALID_INPUT"));
    }
    expect((await call("admin/course", { courseId: id })).output.modules).toEqual([]);
  });

  it("lets a published course gain only lessons that play now", async () => {
    const { output } = await call("admin/course", { courseId: seededCourse });
    const outline = output.modules.map((m: { id: string; title: string; lessons: { id: string; kind: string; sectionId: string | null; videoId: string; title: string | null }[] }) => ({
      id: m.id,
      title: m.title,
      lessons: m.lessons.map((l) =>
        l.kind === "section" ? { id: l.id, kind: "section", sectionId: l.sectionId, title: l.title } : { id: l.id, kind: "video", videoId: l.videoId, title: l.title },
      ),
    }));
    // Keeping its withdrawn lesson is fine: it is already there, flagged.
    expect((await call("admin/course-outline", { ...await outlineBase(seededCourse), modules: outline })).status).toBe("ok");

    const agents = Object.keys(video).find((title) => title.startsWith("Vibe coding"))!;
    await db().update(videos).set({ excluded: true }).where(eq(videos.id, video[agents]!));
    try {
      const withHidden = structuredClone(outline);
      withHidden[0].lessons.push({ kind: "video", videoId: video[agents], title: null });
      expect(await call("admin/course-outline", { ...await outlineBase(seededCourse), modules: withHidden })).toMatchObject(refused("CONFLICT"));
    } finally {
      await db().update(videos).set({ excluded: false }).where(eq(videos.id, video[agents]!));
    }
    expect((await call("admin/course", { courseId: seededCourse })).output.course.lessonCount).toBe(5);
  });

  it("refuses to empty a published course", async () => {
    expect(await call("admin/course-outline", { ...await outlineBase(seededCourse), modules: [] })).toMatchObject(refused("CONFLICT"));
    expect(await call("admin/course-outline", { ...await outlineBase(seededCourse), modules: [{ title: "Empty", lessons: [] }] })).toMatchObject(
      refused("CONFLICT"),
    );
    expect((await call("admin/course", { courseId: seededCourse })).output.course.lessonCount).toBe(5);
  });

  it("holds a kept lesson pointed at another source to the published rule", async () => {
    const id = await draft();
    await call("admin/course-outline", { ...await outlineBase(id), modules: [{ title: "A", lessons: [{ kind: "video", videoId: video[POOLING] }] }] });
    await call("admin/course-publish", { ...await reviewed(id), published: true });
    const lessonId = (await call("admin/course", { courseId: id })).output.modules[0].lessons[0].id;
    const moved = await call("admin/course-outline", {
      ...await outlineBase(id),
      modules: [{ title: "A", lessons: [{ id: lessonId, kind: "video", videoId: video[WITHDRAWN] }] }],
    });
    expect(moved).toMatchObject(refused("CONFLICT"));
    expect(moved.errorMessage).toContain(WITHDRAWN);
    await call("admin/course-publish", { ...await reviewed(id), published: false });
  });

  it("keeps a learner's progress when lessons move", async () => {
    await db().delete(progress);
    await db().delete(courseEnrollments);
    const { output } = await call("admin/course", { courseId: seededCourse });
    const moved = output.modules.flatMap((m: { lessons: unknown[] }) => m.lessons).reverse();
    const answer = await call("admin/course-outline", {
      ...await outlineBase(seededCourse),
      modules: [
        {
          title: "Everything",
          lessons: moved.map((l: { id: string; kind: string; sectionId: string | null; videoId: string; title: string | null }) =>
            l.kind === "section" ? { id: l.id, kind: "section", sectionId: l.sectionId, title: l.title } : { id: l.id, kind: "video", videoId: l.videoId, title: l.title },
          ),
        },
      ],
    });
    expect(answer.output.modules[0].lessons.map((l: { id: string }) => l.id)).toEqual(moved.map((l: { id: string }) => l.id));
  });
});

describe("admin/course-publish and admin/course-delete", () => {
  it.each(["details", "outline"])("requires fresh review before publishing or deleting after a change to %s", async (part) => {
    const id = await draft(`review-${part}`);
    const modules = [{ title: "Start", lessons: [{ kind: "video", videoId: video[POOLING] }] }];
    await call("admin/course-outline", { ...await outlineBase(id), modules });
    const stale = await reviewed(id);
    if (part === "details") {
      await call("admin/course-update", { ...await detailsBase(id), title: "New title" });
    } else {
      await call("admin/course-outline", { ...await outlineBase(id), modules: [{ ...modules[0], title: "Renamed" }] });
    }
    const latest = (await call("admin/course", { courseId: id })).output;
    expect(latest.revision).not.toBe(stale.revision);
    expect(await call("admin/course-publish", { ...stale, published: true })).toMatchObject(refused("CONFLICT"));
    expect(await call("admin/course-delete", stale)).toMatchObject(refused("CONFLICT"));
    expect((await call("admin/course", { courseId: id })).output).toEqual(latest);
    expect((await call("admin/course-publish", { ...await reviewed(id), published: true })).status).toBe("ok");
  });

  it("rejects both kinds of save across either publication transition", async () => {
    const id = await draft();
    const modules = [{ title: "Start", lessons: [{ kind: "video", videoId: video[POOLING] }] }];
    await call("admin/course-outline", { ...await outlineBase(id), modules });
    for (const published of [true, false]) {
      const details = await detailsBase(id);
      const outline = await outlineBase(id);
      const saved = await call("admin/course-publish", { ...await reviewed(id), published });
      expect(saved.status).toBe("ok");
      expect(await call("admin/course-update", { ...details, goal: "Stale" })).toMatchObject(refused("CONFLICT"));
      expect(await call("admin/course-outline", { ...outline, modules })).toMatchObject(refused("CONFLICT"));
      expect((await call("admin/course", { courseId: id })).output).toEqual(saved.output);
    }
  });

  it("fails closed for an old editor sending unguarded writes", async () => {
    const courseId = await draft();
    const { expected } = await detailsBase(courseId);
    const { outlineVersion } = await outlineBase(courseId);
    for (const [fn, data] of [
      ["course-update", { courseId, expected, goal: "Old" }],
      ["course-outline", { courseId, outlineVersion, modules: [] }],
      ["course-delete", { courseId }],
      ["course-publish", { courseId, published: true }],
    ] as const) {
      expect(await call(`admin/${fn}`, data)).toMatchObject(refused("INVALID_INPUT"));
    }
  });

  it("publishes a draft whose lessons all play, and takes it back to draft", async () => {
    const id = await draft();
    expect(await call("admin/course-publish", { ...await reviewed(id), published: true })).toMatchObject(refused("CONFLICT"));
    await call("admin/course-outline", { ...await outlineBase(id), modules: [{ title: "A", lessons: [{ kind: "video", videoId: video[POOLING] }] }] });
    const published = await call("admin/course-publish", { ...await reviewed(id), published: true });
    expect(published.output.course).toMatchObject({ status: "published", publishedAt: expect.any(String) });
    expect(await call("catalog/course", { slug: "postgres-for-apps" }, null)).toMatchObject({ status: "ok" });

    expect(await call("admin/course-delete", await reviewed(id))).toMatchObject(refused("CONFLICT"));
    const back = await call("admin/course-publish", { ...await reviewed(id), published: false });
    expect(back.output.course).toMatchObject({ status: "draft", publishedAt: null });
    expect(await call("catalog/course", { slug: "postgres-for-apps" }, null)).toMatchObject(refused("NOT_FOUND"));
    expect(await call("admin/course-delete", await reviewed(id))).toEqual({ status: "ok", output: {} });
    expect(await call("admin/course", { courseId: id })).toMatchObject(refused("NOT_FOUND"));
  });

  it("waits for a withdrawal of a lesson's video still in progress, then refuses", async () => {
    const id = await draft();
    await call("admin/course-outline", { ...await outlineBase(id), modules: [{ title: "A", lessons: [{ kind: "video", videoId: video[POOLING] }] }] });
    let answer: Promise<{ status: string; errorCode?: string }> | undefined;
    let settled = false;
    try {
      await db().transaction(async (tx) => {
        await tx
          .update(videos)
          .set({ availability: "unavailable", unavailableReason: "removed", unavailableSince: new Date() })
          .where(eq(videos.id, video[POOLING]!));
        answer = call("admin/course-publish", { ...await reviewed(id), published: true });
        void answer.then(() => (settled = true));
        await new Promise((resolve) => setTimeout(resolve, 300));
        // The publish is blocked on the video's row, not decided from a stale read.
        expect(settled).toBe(false);
      });
      expect(await answer).toMatchObject(refused("CONFLICT"));
    } finally {
      await db()
        .update(videos)
        .set({ availability: "available", unavailableReason: null, unavailableSince: null })
        .where(eq(videos.id, video[POOLING]!));
    }
    expect((await call("admin/course", { courseId: id })).output.course.status).toBe("draft");
  });

  it("runs beside a withdrawal that locks the video, then its sections, without a deadlock", async () => {
    // A section lesson: publishing holds both its video and its section.
    const id = await draft();
    await call("admin/course-outline", { ...await outlineBase(id), modules: [{ title: "A", lessons: [{ kind: "section", sectionId: section[K3S] }] }] });
    const [k3s] = await db().select({ videoId: sections.videoId }).from(sections).where(eq(sections.id, section[K3S]!));
    let answer: Promise<{ status: string; errorCode?: string }> | undefined;
    try {
      // As the ingest withdraws: the video first, then (while the publish waits) its sections.
      await db().transaction(async (tx) => {
        await tx
          .update(videos)
          .set({ availability: "unavailable", unavailableReason: "removed", unavailableSince: new Date() })
          .where(eq(videos.id, k3s!.videoId));
        answer = call("admin/course-publish", { ...await reviewed(id), published: true });
        await new Promise((resolve) => setTimeout(resolve, 300));
        await tx.update(sections).set({ updatedAt: new Date() }).where(eq(sections.videoId, k3s!.videoId));
      });
      // Both finish: the withdrawal commits, and the publish then sees it.
      expect(await answer).toMatchObject(refused("CONFLICT"));
    } finally {
      await db()
        .update(videos)
        .set({ availability: "available", unavailableReason: null, unavailableSince: null })
        .where(eq(videos.id, k3s!.videoId));
    }
    expect((await call("admin/course", { courseId: id })).output.course.status).toBe("draft");
  });

  it("refuses to publish with a lesson that cannot play, naming it", async () => {
    const id = await draft();
    await call("admin/course-outline", { ...await outlineBase(id), modules: [{ title: "A", lessons: [{ kind: "video", videoId: video[WITHDRAWN] }] }] });
    const answer = await call("admin/course-publish", { ...await reviewed(id), published: true });
    expect(answer).toMatchObject(refused("CONFLICT"));
    expect(answer.errorMessage).toContain(WITHDRAWN);
  });
});

describe("admin/library", () => {
  it("finds approved sections by words in their titles, with their videos", async () => {
    const { output } = await call("admin/library", { kind: "sections", query: "argo SYNC" });
    expect(output.sections.map((s: { title: string }) => s.title)).toEqual([ARGO]);
    expect(output.sections[0].video).toMatchObject({ available: true, unavailableReason: null });
    const all = await call("admin/library", { kind: "sections" });
    expect(all.output.sections.map((s: { title: string }) => s.title)).not.toContain(PROPOSED);
  });

  it("finds videos, those that cannot play marked with why, and treats wildcards as text", async () => {
    const { output } = await call("admin/library", { kind: "videos", query: "postgres" });
    expect(output.videos.map((v: { title: string; unavailableReason: string | null }) => [v.title, v.unavailableReason])).toEqual([
      [POOLING, null],
      [WITHDRAWN, "removed"],
    ]);
    expect((await call("admin/library", { kind: "videos", query: "%" })).output.videos).toEqual([]);
    const page = await call("admin/library", { kind: "videos", limit: 1 });
    expect(page.output.page).toEqual({ limit: 1, offset: 0, hasMore: true });
  });
});

describe("admin/library paging", () => {
  it("offers a next page only while its offset is one the caller may ask for", async () => {
    const [channel] = await db().select({ id: channels.id }).from(channels);
    await db()
      .insert(videos)
      .values(
        Array.from({ length: 1001 }, (_, i) => ({
          channelId: channel!.id,
          externalId: `bulk${String(i).padStart(7, "0")}`,
          title: `Bulk ${i}`,
          privacyStatus: "public" as const,
          embeddable: true,
          availability: "available" as const,
          durationSeconds: 60,
        })),
      );
    try {
      // More than 1,000 videos: rows remain after offset 999 either way; the cap (1,000) decides.
      expect((await call("admin/library", { kind: "videos", limit: 1, offset: 999 })).output.page.hasMore).toBe(true);
      expect((await call("admin/library", { kind: "videos", limit: 2, offset: 999 })).output.page.hasMore).toBe(false);
      expect(await call("admin/library", { kind: "videos", limit: 1, offset: 1001 })).toMatchObject(refused("INVALID_INPUT"));
    } finally {
      await db().delete(videos).where(like(videos.externalId, "bulk%"));
    }
  });
});
