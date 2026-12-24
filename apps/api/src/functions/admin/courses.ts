/**
 * The course builder in the database. Every change to a course runs in one
 * transaction holding the course's row, so two admin tabs saving the same
 * course apply one after the other, and a publish checks the outline it
 * publishes.
 *
 * Positions start at 1, as in the rest of the catalog. A saved outline is
 * written in two passes, through negative positions, because the unique
 * (module, position) and (course, position) constraints are checked per row.
 */
import { createHash } from "node:crypto";
import type {
  AdminCourse,
  AdminCourseOutline,
  AdminCourseSummary,
  AdminCourseUpdateInput,
  AdminLibraryOutput,
  AdminLibraryQuery,
  AdminLibraryVideo,
  LessonUnavailableReason,
} from "@asklog-lms/contracts";
import { and, asc, desc, eq, ilike, inArray, notInArray, sql } from "drizzle-orm";
import { iso, lessonRows, lessonUnavailable, nextPageReachable, type LessonRow } from "../../catalog/read.js";
import { ApiError } from "../../core/errors.js";
import type { Db } from "../../db/client.js";
import { violatesUnique } from "../../db/errors.js";
import { courseModules, courses, lessons, sections, videos } from "../../db/schema.js";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type CourseRow = typeof courses.$inferSelect;

const notFound = () => new ApiError("There is no course by that id.", "NOT_FOUND");

// Reads ----------------------------------------------------------------------

export async function listCourses(db: Db): Promise<AdminCourseSummary[]> {
  const rows = await db.select().from(courses).orderBy(desc(courses.updatedAt), asc(courses.slug));
  const all = rows.length ? await lessonRows(rows.map((row) => row.id), db) : [];
  return rows.map((row) => summary(row, all.filter((lesson) => lesson.courseId === row.id)));
}

export async function getCourse(db: Db, courseId: string): Promise<AdminCourse> {
  // A version and the outline it describes must come from one snapshot.
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(courses).where(eq(courses.id, courseId));
    if (!row) throw notFound();
    return readCourse(tx, row);
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

async function readCourse(tx: Tx, row: CourseRow, loaded?: LessonRow[]): Promise<AdminCourse> {
  const rows = loaded ?? await lessonRows([row.id], tx);
  const ordered = await tx
    .select({ id: courseModules.id, title: courseModules.title })
    .from(courseModules)
    .where(eq(courseModules.courseId, row.id))
    .orderBy(asc(courseModules.position));
  const modules = ordered.map((module) => ({
    ...module,
    lessons: rows.filter((lesson) => lesson.moduleId === module.id).map(toAdminLesson),
  }));
  return courseSnapshot(summary(row, rows), modules);
}

function courseSnapshot(course: AdminCourseSummary, modules: AdminCourse["modules"]): AdminCourse {
  // Only include what replacing the outline can overwrite. A changed goal,
  // publication status or source video's availability is independent.
  const outline = modules.map((m) => [
    m.id, m.title, m.lessons.map((l) => [l.id, l.title, l.kind, l.sectionId ?? l.videoId]),
  ]);
  return {
    course,
    // Publishing and deletion apply to everything reviewed, including source titles.
    revision: createHash("sha256").update(JSON.stringify({ course, modules })).digest("hex"),
    modules,
    outlineVersion: createHash("sha256").update(JSON.stringify(outline)).digest("hex"),
  };
}

function summary(row: CourseRow, rows: LessonRow[]): AdminCourseSummary {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    goal: row.goal,
    description: row.description,
    level: row.level,
    coverUrl: row.coverUrl,
    status: row.status,
    publishedAt: iso(row.publishedAt),
    updatedAt: row.updatedAt.toISOString(),
    lessonCount: rows.length,
    unavailableCount: rows.filter((lesson) => lessonUnavailable(lesson) !== null).length,
  };
}

function toAdminLesson(row: LessonRow) {
  const reason = lessonUnavailable(row);
  const isSection = row.kind === "section";
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    sectionId: isSection ? row.sectionId : null,
    videoId: row.video.id,
    sourceTitle: (isSection ? row.sectionTitle : null) ?? row.video.title,
    videoTitle: row.video.title,
    videoPublishedAt: iso(row.video.publishedAt),
    startSeconds: isSection ? row.startSeconds : null,
    endSeconds: isSection ? row.endSeconds : null,
    available: reason === null,
    unavailableReason: reason,
  };
}

// Details --------------------------------------------------------------------

export async function createCourse(
  db: Db,
  input: Pick<CourseRow, "slug" | "title" | "goal" | "description" | "level" | "coverUrl">,
): Promise<AdminCourse> {
  const [row] = await slugTaken(() => db.insert(courses).values(input).returning({ id: courses.id }));
  return getCourse(db, row!.id);
}

export async function updateCourse(db: Db, { courseId, expectedStatus, expected, ...change }: AdminCourseUpdateInput): Promise<AdminCourse> {
  return slugTaken(() =>
    db.transaction(async (tx) => {
      const course = await lockCourse(tx, courseId);
      checkStatus(course, expectedStatus);
      for (const key of Object.keys(change) as (keyof typeof change)[]) {
        if (course[key] !== expected[key] && course[key] !== change[key]) {
          throw new ApiError("These details changed elsewhere. Open the saved course in another tab to compare your edits.", "CONFLICT");
        }
      }
      if (change.slug !== undefined && change.slug !== course.slug && course.status === "published") {
        throw new ApiError("A published course's address cannot change: take it back to draft first.", "CONFLICT");
      }
      const [saved] = await tx
        .update(courses)
        .set({ ...change, updatedAt: new Date() })
        .where(eq(courses.id, courseId))
        .returning();
      // Return the snapshot we wrote before another tab can change its status.
      return readCourse(tx, saved!);
    }),
  );
}

export async function deleteCourse(db: Db, courseId: string, revision: string): Promise<void> {
  await db.transaction(async (tx) => {
    const course = await lockCourse(tx, courseId);
    if (course.status === "published") {
      throw new ApiError("Only a draft can be deleted: take the course back to draft first.", "CONFLICT");
    }
    checkRevision(await readCourse(tx, course), revision);
    await tx.delete(courses).where(eq(courses.id, courseId));
  });
}

/** Runs a write, answering CONFLICT when it hits the unique slug. */
async function slugTaken<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (violatesUnique(error, "courses_slug_unique")) {
      throw new ApiError("Another course already has this slug.", "CONFLICT");
    }
    throw error;
  }
}

// Publishing -----------------------------------------------------------------

export async function publishCourse(db: Db, courseId: string, revision: string, published: boolean): Promise<AdminCourse> {
  return db.transaction(async (tx) => {
    const course = await lockCourse(tx, courseId);
    if (published) await lockSources(tx, courseId);
    const rows = await lessonRows([courseId], tx);
    const current = await readCourse(tx, course, rows);
    checkRevision(current, revision);
    if (published === (course.status === "published")) return current;
    if (published) {
      if (rows.length === 0) throw new ApiError("Add a lesson before publishing.", "CONFLICT");
      const blocked = rows.filter((row) => lessonUnavailable(row) !== null);
      if (blocked.length) throw cannotPlay(blocked);
    }
    const now = new Date();
    const [saved] = await tx
      .update(courses)
      .set({ status: published ? "published" : "draft", publishedAt: published ? now : null, updatedAt: now })
      .where(eq(courses.id, courseId))
      .returning();
    return courseSnapshot(summary(saved!, rows), current.modules);
  });
}

function cannotPlay(rows: LessonRow[]): ApiError {
  const names = rows.map((row) => `"${row.title ?? row.sectionTitle ?? row.video.title}" (${lessonUnavailable(row)})`);
  return new ApiError(`These lessons cannot play: ${names.join(", ")}.`, "CONFLICT");
}

// The outline ----------------------------------------------------------------

export async function saveOutline(db: Db, { courseId, expectedStatus, outlineVersion, modules }: AdminCourseOutline): Promise<AdminCourse> {
  return db.transaction(async (tx) => {
    const course = await lockCourse(tx, courseId);
    checkStatus(course, expectedStatus);
    const current = await readCourse(tx, course);
    if (outlineVersion !== current.outlineVersion) {
      throw new ApiError("The outline changed elsewhere. Open the saved course in another tab to compare your edits.", "CONFLICT");
    }
    const planned = modules.flatMap((module, m) => module.lessons.map((lesson) => ({ ...lesson, module: m })));
    if (course.status === "published" && planned.length === 0) {
      throw new ApiError("A published course needs a lesson: take it back to draft before emptying it.", "CONFLICT");
    }
    const unchanged = await checkOutline(tx, current.modules, modules, planned);

    // Out of the way first: what goes, then everything kept onto negative positions.
    const keptLessons = planned.flatMap((lesson) => (lesson.id ? [lesson.id] : []));
    const existingModules = tx.select({ id: courseModules.id }).from(courseModules).where(eq(courseModules.courseId, courseId));
    await tx
      .delete(lessons)
      .where(
        and(
          inArray(lessons.moduleId, existingModules),
          keptLessons.length ? notInArray(lessons.id, keptLessons) : undefined,
        ),
      );
    const now = new Date();
    const moduleIds: string[] = [];
    for (const [m, module] of modules.entries()) {
      if (module.id) {
        await tx
          .update(courseModules)
          .set({ title: module.title, position: -(m + 1), updatedAt: now })
          .where(eq(courseModules.id, module.id));
        moduleIds.push(module.id);
      } else {
        const [row] = await tx
          .insert(courseModules)
          .values({ courseId, title: module.title, position: -(m + 1) })
          .returning({ id: courseModules.id });
        moduleIds.push(row!.id);
      }
    }
    for (const [i, lesson] of planned.entries()) {
      const values = {
        moduleId: moduleIds[lesson.module]!,
        position: -(i + 1),
        kind: lesson.kind,
        sectionId: lesson.kind === "section" ? lesson.sectionId : null,
        videoId: lesson.kind === "video" ? lesson.videoId : null,
        title: lesson.title,
      };
      if (lesson.id) await tx.update(lessons).set({ ...values, updatedAt: now }).where(eq(lessons.id, lesson.id));
      else await tx.insert(lessons).values(values);
    }
    // Modules not kept are empty now: their lessons were removed or moved.
    await tx
      .delete(courseModules)
      .where(
        and(
          eq(courseModules.courseId, courseId),
          moduleIds.length ? notInArray(courseModules.id, moduleIds) : undefined,
        ),
      );

    // Then into place, counting from 1.
    await tx.execute(sql`
      update ${courseModules} set position = -position where ${courseModules.courseId} = ${courseId}
    `);
    if (moduleIds.length) {
      await tx.execute(sql`
        update ${lessons} set position = ordered.position
        from (
          select id, row_number() over (partition by module_id order by position desc)::int as position
          from ${lessons} where ${inArray(lessons.moduleId, moduleIds)}
        ) ordered
        where ${lessons.id} = ordered.id
      `);
    }
    await tx.update(courses).set({ updatedAt: now }).where(eq(courses.id, courseId));

    // A published course gains only lessons that play now; a kept lesson pointed somewhere else counts as gained.
    if (course.status === "published") await lockSources(tx, courseId);
    const rows = await lessonRows([courseId], tx);
    if (course.status === "published") {
      const blocked = rows.filter((row) => !unchanged.has(row.id) && lessonUnavailable(row) !== null);
      if (blocked.length) throw cannotPlay(blocked);
    }
    return readCourse(tx, { ...course, updatedAt: now }, rows);
  });
}

type PlannedLesson = AdminCourseOutline["modules"][number]["lessons"][number] & { module: number };

/**
 * Refuses an outline that names another course's modules or lessons, repeats
 * one, or points at what cannot be a lesson. Answers the kept lessons that
 * still point at the same section or video.
 */
async function checkOutline(
  tx: Tx,
  existing: AdminCourse["modules"],
  modules: AdminCourseOutline["modules"],
  planned: PlannedLesson[],
): Promise<Set<string>> {
  const ownModules = new Set(existing.map((module) => module.id));
  const stored = new Map(existing.flatMap((module) => module.lessons.map((lesson) => [lesson.id, lesson] as const)));

  const invalid = (message: string) => new ApiError(`Invalid input: ${message}`, "INVALID_INPUT");
  const once = (values: string[], what: string) => {
    if (new Set(values).size !== values.length) throw invalid(`a ${what} appears more than once`);
  };
  const moduleIds = modules.flatMap((module) => (module.id ? [module.id] : []));
  const lessonIds = planned.flatMap((lesson) => (lesson.id ? [lesson.id] : []));
  once(moduleIds, "module id");
  once(lessonIds, "lesson id");
  if (moduleIds.some((id) => !ownModules.has(id))) throw invalid("a module id is not this course's");
  if (lessonIds.some((id) => !stored.has(id))) throw invalid("a lesson id is not this course's");

  const sectionIds = planned.flatMap((lesson) => (lesson.kind === "section" ? [lesson.sectionId] : []));
  const videoIds = planned.flatMap((lesson) => (lesson.kind === "video" ? [lesson.videoId] : []));
  once(sectionIds, "section");
  once(videoIds, "whole video");
  if (sectionIds.length) {
    const approved = await tx
      .select({ id: sections.id })
      .from(sections)
      .where(and(inArray(sections.id, sectionIds), eq(sections.status, "approved")));
    if (approved.length !== sectionIds.length) throw invalid("a section is missing or not approved");
  }
  if (videoIds.length) {
    const found = await tx.select({ id: videos.id }).from(videos).where(inArray(videos.id, videoIds));
    if (found.length !== videoIds.length) throw invalid("a video is missing");
  }

  return new Set(
    planned.flatMap((lesson) => {
      const before = lesson.id ? stored.get(lesson.id) : undefined;
      const same =
        before !== undefined &&
        before.kind === lesson.kind &&
        (lesson.kind === "section" ? before.sectionId === lesson.sectionId : before.videoId === lesson.videoId);
      return same ? [lesson.id!] : [];
    }),
  );
}

/**
 * Holds the course's videos and sections until commit, so what a check finds
 * playable stays so: a withdrawal by the ingest, or a section's rejection,
 * waits for this transaction, then sees the course as it was left.
 *
 * Lock order, everywhere in the api: a course's row, then videos, then
 * sections, each by id. The ingest withdraws a video before its sections, so
 * taking sections first here would deadlock with it.
 */
async function lockSources(tx: Tx, courseId: string): Promise<void> {
  const lessonsOf = sql`select ${lessons.sectionId}, ${lessons.videoId} from ${lessons}
    join ${courseModules} on ${courseModules.id} = ${lessons.moduleId}
    where ${courseModules.courseId} = ${courseId}`;
  await tx.execute(sql`
    select id from ${videos}
    where id in (select video_id from (${lessonsOf}) l)
       or id in (select ${sections.videoId} from ${sections} where ${sections.id} in (select section_id from (${lessonsOf}) l))
    order by id for share
  `);
  await tx.execute(sql`select id from ${sections} where id in (select section_id from (${lessonsOf}) l) order by id for share`);
}

function checkStatus(course: CourseRow, expected: CourseRow["status"]) {
  if (course.status !== expected) {
    throw new ApiError(
      `This course is now ${course.status === "published" ? "published" : "a draft"}. Your edits were not saved. Open the course in another tab to review them.`,
      "CONFLICT",
    );
  }
}

function checkRevision(current: AdminCourse, revision: string) {
  if (current.revision !== revision) {
    throw new ApiError("This course changed elsewhere. Review the latest version before continuing.", "CONFLICT");
  }
}

async function lockCourse(tx: Tx, courseId: string): Promise<CourseRow> {
  const [course] = await tx.select().from(courses).where(eq(courses.id, courseId)).for("update");
  if (!course) throw notFound();
  return course;
}

// The library ----------------------------------------------------------------

/** Why a video cannot play now, or null when it can: the catalog's rule for a whole-video lesson. */
const videoUnavailable = sql<LessonUnavailableReason | null>`case
  when ${videos.availability} = 'unavailable' then coalesce(${videos.unavailableReason}, 'hidden')
  when ${videos.excluded} or ${videos.playbackConfirmedAt} is null then 'hidden'
end`;

const libraryVideoColumns = {
  id: videos.id,
  externalId: videos.externalId,
  kind: videos.kind,
  title: videos.title,
  publishedAt: videos.publishedAt,
  durationSeconds: videos.durationSeconds,
  thumbnailUrl: videos.thumbnailUrl,
  unavailableReason: videoUnavailable,
};

type LibraryVideoRow = Omit<AdminLibraryVideo, "publishedAt" | "available"> & { publishedAt: Date | null };

function toLibraryVideo({ publishedAt, unavailableReason, ...row }: LibraryVideoRow): AdminLibraryVideo {
  return { ...row, publishedAt: iso(publishedAt), available: unavailableReason === null, unavailableReason };
}

export async function library(db: Db, { kind, query, limit, offset }: AdminLibraryQuery): Promise<AdminLibraryOutput> {
  const words = query ? query.split(/\s+/).map((word) => ilike(kind === "sections" ? sections.title : videos.title, `%${escapeLike(word)}%`)) : [];
  const newestFirst = [sql`${videos.publishedAt} desc nulls last`, asc(videos.id)];
  if (kind === "videos") {
    const rows = await db
      .select(libraryVideoColumns)
      .from(videos)
      .where(and(...words))
      .orderBy(...newestFirst)
      .limit(limit + 1)
      .offset(offset);
    return { sections: [], videos: rows.slice(0, limit).map(toLibraryVideo), page: { limit, offset, hasMore: rows.length > limit && nextPageReachable({ limit, offset }) } };
  }
  const rows = await db
    .select({
      id: sections.id,
      title: sections.title,
      startSeconds: sections.startSeconds,
      endSeconds: sections.endSeconds,
      video: libraryVideoColumns,
    })
    .from(sections)
    .innerJoin(videos, eq(videos.id, sections.videoId))
    .where(and(eq(sections.status, "approved"), ...words))
    .orderBy(...newestFirst, asc(sections.startSeconds))
    .limit(limit + 1)
    .offset(offset);
  return {
    sections: rows.slice(0, limit).map(({ video, ...section }) => ({ ...section, video: toLibraryVideo(video) })),
    videos: [],
    page: { limit, offset, hasMore: rows.length > limit && nextPageReachable({ limit, offset }) },
  };
}

function escapeLike(word: string): string {
  return word.replace(/[\\%_]/g, (c) => `\\${c}`);
}
