/**
 * Progress in the database. A lesson's progress is its target's: the section
 * it plays, or the whole video. Only lessons a learner can play are written:
 * in a published course, on a video viewers can see, and for a section lesson
 * an approved section. Positions are seconds from the start of the video.
 */
import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { courseEnrollments, courseModules, courses, lessons, progress, sections, videos } from "../../db/schema.js";

/** A video viewers can see: available, its playback confirmed, not excluded. */
const visible = and(
  eq(videos.availability, "available"),
  isNotNull(videos.playbackConfirmedAt),
  eq(videos.excluded, false),
);

/** A lesson can be played: its video is visible and, for a section lesson, its section is approved. */
const playable = and(visible, or(isNull(lessons.sectionId), eq(sections.status, "approved")));

export interface PlayableLesson {
  id: string;
  courseId: string;
  /** Exactly one of these is set: the lesson's target. */
  sectionId: string | null;
  videoId: string | null;
  /** Where the lesson starts in its video, and how long the video is when known. */
  startSeconds: number;
  durationSeconds: number | null;
}

export async function findPlayableLesson(db: Db, lessonId: string): Promise<PlayableLesson | undefined> {
  const [row] = await db
    .select({
      id: lessons.id,
      courseId: courses.id,
      sectionId: lessons.sectionId,
      videoId: lessons.videoId,
      startSeconds: sql<number>`coalesce(${sections.startSeconds}, 0)`,
      durationSeconds: videos.durationSeconds,
    })
    .from(lessons)
    .innerJoin(courseModules, eq(courseModules.id, lessons.moduleId))
    .innerJoin(courses, and(eq(courses.id, courseModules.courseId), eq(courses.status, "published")))
    .leftJoin(sections, eq(sections.id, lessons.sectionId))
    .innerJoin(videos, eq(videos.id, sql`coalesce(${lessons.videoId}, ${sections.videoId})`))
    .where(and(eq(lessons.id, lessonId), playable));
  return row;
}

/**
 * Records what the learner did in a lesson, and that it is the lesson to
 * resume. Done is set to the state asked for (setting it twice is the same as
 * once); the place and the lesson to resume are the last write's. Returns
 * whether the lesson is done, as stored.
 */
export async function saveLessonProgress(
  db: Db,
  userId: string,
  lesson: PlayableLesson,
  change: { completed?: boolean; positionSeconds?: number },
): Promise<{ completed: boolean }> {
  const now = new Date();
  const set = {
    updatedAt: now,
    ...(change.completed !== undefined && { completedAt: change.completed ? now : null }),
    ...(change.positionSeconds !== undefined && { positionSeconds: change.positionSeconds }),
  };
  return db.transaction(async (tx) => {
    const insert = tx.insert(progress).values({ userId, sectionId: lesson.sectionId, videoId: lesson.videoId, ...set });
    // The unique indexes are partial: one per section, one per whole video.
    const [stored] = await (lesson.sectionId
      ? insert.onConflictDoUpdate({
          target: [progress.userId, progress.sectionId],
          targetWhere: sql`section_id is not null`,
          set,
        })
      : insert.onConflictDoUpdate({
          target: [progress.userId, progress.videoId],
          targetWhere: sql`video_id is not null`,
          set,
        })
    ).returning({ completedAt: progress.completedAt });
    await tx
      .insert(courseEnrollments)
      .values({ userId, courseId: lesson.courseId, lastLessonId: lesson.id, updatedAt: now })
      .onConflictDoUpdate({
        target: [courseEnrollments.userId, courseEnrollments.courseId],
        set: { lastLessonId: lesson.id, updatedAt: now },
      });
    return { completed: stored!.completedAt !== null };
  });
}

export interface CourseProgress {
  done: string[];
  resume: { lessonId: string; positionSeconds: number } | null;
}

/** A published course's progress for the learner, or undefined when there is no such course. */
export async function courseProgress(db: Db, userId: string, slug: string): Promise<CourseProgress | undefined> {
  const [course] = await db
    .select({ id: courses.id })
    .from(courses)
    .where(and(eq(courses.slug, slug), eq(courses.status, "published")));
  if (!course) return undefined;

  const rows = await db
    .select({
      id: lessons.id,
      startSeconds: sql<number>`coalesce(${sections.startSeconds}, 0)`,
      completedAt: progress.completedAt,
      positionSeconds: progress.positionSeconds,
      playable: sql<boolean>`coalesce(${playable}, false)`,
    })
    .from(lessons)
    .innerJoin(courseModules, eq(courseModules.id, lessons.moduleId))
    .leftJoin(sections, eq(sections.id, lessons.sectionId))
    .innerJoin(videos, eq(videos.id, sql`coalesce(${lessons.videoId}, ${sections.videoId})`))
    .leftJoin(
      progress,
      and(
        eq(progress.userId, userId),
        sql`(${progress.sectionId} = ${lessons.sectionId} or ${progress.videoId} = ${lessons.videoId})`,
      ),
    )
    .where(eq(courseModules.courseId, course.id))
    .orderBy(courseModules.position, lessons.position);

  const [enrollment] = await db
    .select({ lastLessonId: courseEnrollments.lastLessonId })
    .from(courseEnrollments)
    .where(and(eq(courseEnrollments.userId, userId), eq(courseEnrollments.courseId, course.id)));
  // A lesson that can no longer be played is not offered as the place to resume; its saved progress stays.
  const last = rows.find((row) => row.id === enrollment?.lastLessonId && row.playable);

  return {
    done: rows.filter((row) => row.completedAt).map((row) => row.id),
    resume: last ? { lessonId: last.id, positionSeconds: last.positionSeconds ?? last.startSeconds } : null,
  };
}

/** Ids of the sections the learner has watched to the end. */
export async function watchedSections(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .select({ sectionId: progress.sectionId })
    .from(progress)
    .where(and(eq(progress.userId, userId), isNotNull(progress.sectionId), isNotNull(progress.completedAt)));
  return rows.flatMap((row) => (row.sectionId ? [row.sectionId] : []));
}
