import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "../scripts/sample-data.js";
import { createApp } from "../src/app.js";
import { db } from "../src/db/client.js";
import { courseEnrollments, courseModules, courses, lessons, progress, sections, users, videos } from "../src/db/schema.js";
import { functions } from "../src/functions/index.js";
import { useTestDatabase } from "./helpers/database.js";

useTestDatabase();

let server: Server;
let base: string;
/** The seeded course's lesson ids, in course order: three sections, a course video, a withdrawn video. */
let lesson: string[];

beforeAll(async () => {
  await seed(db());
  await db()
    .insert(users)
    .values([
      { id: "ana", name: "Ana", email: "ana@example.test" },
      { id: "ben", name: "Ben", email: "ben@example.test" },
    ]);
  const rows = await db()
    .select({ id: lessons.id })
    .from(lessons)
    .innerJoin(courseModules, eq(courseModules.id, lessons.moduleId))
    .orderBy(asc(courseModules.position), asc(lessons.position));
  lesson = rows.map((row) => row.id);

  // The caller comes from a header here, standing in for the session cookie.
  const app = createApp({
    functions,
    resolveCaller: async (req) => {
      const id = req.headers["x-test-user"];
      return typeof id === "string" ? { id, role: "learner" } : null;
    },
  });
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(async () => {
  await db().delete(progress);
  await db().delete(courseEnrollments);
});

async function call(fn: string, data: unknown, user: string | null = "ana") {
  const response = await fetch(`${base}/${fn}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(user && { "x-test-user": user }) },
    body: JSON.stringify(data),
  });
  return response.json();
}

const ok = (output: unknown) => ({ status: "ok", output });

describe("progress functions", () => {
  it("all need a signed-in learner", async () => {
    for (const [fn, data] of [
      ["progress/course", { slug: "ship-to-k3s" }],
      ["progress/mark", { lessonId: lesson[0], done: true }],
      ["progress/position", { lessonId: lesson[0], positionSeconds: 1000 }],
      ["progress/watched", {}],
    ] as const) {
      expect(await call(fn, data, null)).toMatchObject({ status: "error", errorCode: "UNAUTHENTICATED" });
    }
  });
});

describe("progress/course", () => {
  it("starts empty", async () => {
    expect(await call("progress/course", { slug: "ship-to-k3s" })).toEqual(ok({ done: [], resume: null }));
  });

  it("does not know a missing or draft course", async () => {
    expect(await call("progress/course", { slug: "no-such-course" })).toMatchObject({ errorCode: "NOT_FOUND" });
    await db().update(courses).set({ status: "draft", publishedAt: null }).where(eq(courses.slug, "ship-to-k3s"));
    try {
      expect(await call("progress/course", { slug: "ship-to-k3s" })).toMatchObject({ errorCode: "NOT_FOUND" });
    } finally {
      await db()
        .update(courses)
        .set({ status: "published", publishedAt: new Date("2026-11-25T10:00:00Z") })
        .where(eq(courses.slug, "ship-to-k3s"));
    }
  });
});

describe("progress/mark", () => {
  it("marks a section lesson and a course video done, and undoes it", async () => {
    expect(await call("progress/mark", { lessonId: lesson[0], done: true })).toEqual(ok({ done: true }));
    expect(await call("progress/mark", { lessonId: lesson[3], done: true })).toEqual(ok({ done: true }));
    expect(await call("progress/course", { slug: "ship-to-k3s" })).toMatchObject(
      ok({ done: [lesson[0], lesson[3]], resume: { lessonId: lesson[3], positionSeconds: 0 } }),
    );

    expect(await call("progress/mark", { lessonId: lesson[0], done: false })).toEqual(ok({ done: false }));
    expect((await call("progress/course", { slug: "ship-to-k3s" })).output.done).toEqual([lesson[3]]);
  });

  it("sets done to the state asked for: twice is the same as once, and it answers what is stored", async () => {
    expect(await call("progress/mark", { lessonId: lesson[0], done: true })).toEqual(ok({ done: true }));
    expect(await call("progress/mark", { lessonId: lesson[0], done: true })).toEqual(ok({ done: true }));
    expect((await call("progress/course", { slug: "ship-to-k3s" })).output.done).toEqual([lesson[0]]);
    expect(await call("progress/mark", { lessonId: lesson[0], done: false })).toEqual(ok({ done: false }));
    expect(await call("progress/mark", { lessonId: lesson[0], done: false })).toEqual(ok({ done: false }));
    expect((await call("progress/course", { slug: "ship-to-k3s" })).output.done).toEqual([]);
  });

  it("keeps each learner's progress their own", async () => {
    await call("progress/mark", { lessonId: lesson[1], done: true }, "ana");
    expect((await call("progress/course", { slug: "ship-to-k3s" }, "ben")).output).toEqual({ done: [], resume: null });
  });

  it("refuses a withdrawn video's lesson, an unknown lesson and a bad id", async () => {
    expect(await call("progress/mark", { lessonId: lesson[4], done: true })).toMatchObject({ errorCode: "NOT_FOUND" });
    expect(await call("progress/mark", { lessonId: "00000000-0000-4000-8000-000000000000", done: true })).toMatchObject({
      errorCode: "NOT_FOUND",
    });
    expect(await call("progress/mark", { lessonId: "lesson-1", done: true })).toMatchObject({ errorCode: "INVALID_INPUT" });
  });
});

describe("lessons that cannot be played", () => {
  /** Runs `work` with the given lesson's section set to `status`, then approves it again. */
  async function withSectionStatus(index: number, status: "proposed" | "rejected", work: () => Promise<void>) {
    const [row] = await db().select({ sectionId: lessons.sectionId }).from(lessons).where(eq(lessons.id, lesson[index]!));
    await db().update(sections).set({ status }).where(eq(sections.id, row!.sectionId!));
    try {
      await work();
    } finally {
      await db().update(sections).set({ status: "approved" }).where(eq(sections.id, row!.sectionId!));
    }
  }

  it("refuse writes when the section is not approved", async () => {
    for (const status of ["proposed", "rejected"] as const) {
      await withSectionStatus(0, status, async () => {
        expect(await call("progress/mark", { lessonId: lesson[0], done: true })).toMatchObject({ errorCode: "NOT_FOUND" });
        expect(await call("progress/position", { lessonId: lesson[0], positionSeconds: 1000 })).toMatchObject({
          errorCode: "NOT_FOUND",
        });
      });
    }
    expect((await call("progress/course", { slug: "ship-to-k3s" })).output).toEqual({ done: [], resume: null });
  });

  it("are not offered as the place to resume, and keep their saved progress", async () => {
    await call("progress/mark", { lessonId: lesson[0], done: true });
    await withSectionStatus(0, "proposed", async () => {
      expect((await call("progress/course", { slug: "ship-to-k3s" })).output).toEqual({ done: [lesson[0]], resume: null });
    });
    // Approved again, it is back as the place to resume.
    expect((await call("progress/course", { slug: "ship-to-k3s" })).output.resume).toMatchObject({ lessonId: lesson[0] });

    await call("progress/position", { lessonId: lesson[3], positionSeconds: 300 });
    const [row] = await db().select({ videoId: lessons.videoId }).from(lessons).where(eq(lessons.id, lesson[3]!));
    await db().update(videos).set({ excluded: true }).where(eq(videos.id, row!.videoId!));
    try {
      expect((await call("progress/course", { slug: "ship-to-k3s" })).output.resume).toBeNull();
    } finally {
      await db().update(videos).set({ excluded: false }).where(eq(videos.id, row!.videoId!));
    }
  });
});

describe("progress/position", () => {
  it("saves where to resume, in seconds into the video, without marking it done", async () => {
    expect(await call("progress/position", { lessonId: lesson[2], positionSeconds: 8100 })).toEqual(ok({}));
    expect((await call("progress/course", { slug: "ship-to-k3s" })).output).toEqual({
      done: [],
      resume: { lessonId: lesson[2], positionSeconds: 8100 },
    });
  });

  it("resumes a section lesson with no saved place at the section's start", async () => {
    await call("progress/mark", { lessonId: lesson[1], done: false });
    // The seeded section starts at 1:12:40.
    expect((await call("progress/course", { slug: "ship-to-k3s" })).output.resume).toEqual({
      lessonId: lesson[1],
      positionSeconds: 72 * 60 + 40,
    });
  });

  it("refuses a place past the end of the video", async () => {
    // The course video is 14:02 long.
    expect(await call("progress/position", { lessonId: lesson[3], positionSeconds: 14 * 60 + 3 })).toMatchObject({
      errorCode: "INVALID_INPUT",
    });
  });
});

describe("progress/watched", () => {
  it("lists the sections done, in any course", async () => {
    await call("progress/mark", { lessonId: lesson[0], done: true });
    await call("progress/mark", { lessonId: lesson[3], done: true });
    const [section] = await db()
      .select({ sectionId: lessons.sectionId })
      .from(lessons)
      .where(eq(lessons.id, lesson[0]!));
    // The course video is not a section, so only the first lesson's section is listed.
    expect(await call("progress/watched", {})).toEqual(ok([section!.sectionId]));
  });
});
