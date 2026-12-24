/**
 * Videos in the admin: flags the ingest raised, playback confirmation and
 * hiding by hand. Each change locks the video's row, so a resolve never
 * crosses a new flag the ingest is writing at the same moment.
 */
import type { AdminVideo, AdminVideoFilter, AdminVideosOutput, AdminVideosQuery } from "@asklog-lms/contracts";
import { and, asc, count, eq, getTableColumns, gt, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { guidedVideoUses } from "../../catalog/guided.js";
import { nextPageReachable } from "../../catalog/read.js";
import { ApiError } from "../../core/errors.js";
import type { Db } from "../../db/client.js";
import { courseModules, courses, lessons, sections, videos } from "../../db/schema.js";
import { afterNewest, cursorTime } from "./paging.js";

type VideoRow = typeof videos.$inferSelect;

const flagOpen: SQL = and(isNotNull(videos.flaggedAt), isNull(videos.flagResolvedAt))!;

const filters: Record<AdminVideoFilter, SQL | undefined> = {
  flagged: flagOpen,
  unconfirmed: and(eq(videos.availability, "available"), isNull(videos.playbackConfirmedAt), eq(videos.excluded, false)),
  all: undefined,
};

const notFound = () => new ApiError("There is no video by that id.", "NOT_FOUND");

export async function listVideos(db: Db, { filter, limit, offset, after }: AdminVideosQuery): Promise<AdminVideosOutput> {
  const boundary = after && (after.filter === "flagged"
    ? sql`(${videos.flaggedAt}, ${videos.id}) > (${after.at}::timestamptz, ${after.id}::uuid)`
    : afterNewest(videos.publishedAt, after.at, gt(videos.id, after.id)));
  const order =
    filter === "flagged"
      ? [asc(videos.flaggedAt), asc(videos.id)]
      : [sql`${videos.publishedAt} desc nulls last`, asc(videos.id)];
  const [rows, [flagged]] = await Promise.all([
    db
      .select({ ...getTableColumns(videos), at: cursorTime(filter === "flagged" ? videos.flaggedAt : videos.publishedAt) })
      .from(videos)
      .where(and(filters[filter], boundary))
      .orderBy(...order)
      .limit(limit + 1)
      .offset(offset),
    db.select({ n: count() }).from(videos).where(flagOpen),
  ]);
  const hasMore = rows.length > limit && nextPageReachable({ limit, offset });
  const last = rows[limit - 1];
  return {
    videos: await withCourses(db, rows.slice(0, limit)),
    page: { limit, offset, hasMore },
    nextCursor: hasMore && last
      ? filter === "flagged" ? { filter, at: last.at!, id: last.id } : { filter, at: last.at, id: last.id }
      : null,
    flaggedCount: flagged!.n,
  };
}

export async function resolveFlag(db: Db, videoId: string, flaggedAt: string, resolution: string): Promise<AdminVideo> {
  await db.transaction(async (tx) => {
    const [video] = await tx.select().from(videos).where(eq(videos.id, videoId)).for("update");
    if (!video) throw notFound();
    if (!video.flaggedAt || video.flagResolvedAt) throw new ApiError("This video has no open flag.", "CONFLICT");
    // Timestamps travel as milliseconds; the flag the streamer saw is the one they resolve.
    if (video.flaggedAt.getTime() !== new Date(flaggedAt).getTime()) {
      throw new ApiError("The video was flagged again since you looked: review it again.", "CONFLICT");
    }
    const now = new Date();
    await tx.update(videos).set({ flagResolvedAt: now, resolution, updatedAt: now }).where(eq(videos.id, videoId));
  });
  return getVideo(db, videoId);
}

export async function updateVideo(
  db: Db,
  videoId: string,
  change: { playbackConfirmed?: boolean; excluded?: boolean },
  confirmedBy: string,
): Promise<AdminVideo> {
  await db.transaction(async (tx) => {
    const [video] = await tx.select().from(videos).where(eq(videos.id, videoId)).for("update");
    if (!video) throw notFound();
    if (change.playbackConfirmed && video.playbackConfirmedAt === null && video.availability !== "available") {
      throw new ApiError("Only a video YouTube serves can be confirmed to play.", "CONFLICT");
    }
    const now = new Date();
    // Confirming again keeps who confirmed first, and when.
    const confirm =
      change.playbackConfirmed === undefined || change.playbackConfirmed === (video.playbackConfirmedAt !== null)
        ? {}
        : change.playbackConfirmed
          ? { playbackConfirmedAt: now, playbackConfirmedBy: confirmedBy }
          : { playbackConfirmedAt: null, playbackConfirmedBy: null };
    await tx
      .update(videos)
      .set({ ...confirm, ...(change.excluded !== undefined && { excluded: change.excluded }), updatedAt: now })
      .where(eq(videos.id, videoId));
  });
  return getVideo(db, videoId);
}

async function getVideo(db: Db, videoId: string): Promise<AdminVideo> {
  const [row] = await db.select().from(videos).where(eq(videos.id, videoId));
  if (!row) throw notFound();
  return (await withCourses(db, [row]))[0]!;
}

/** The video under a lesson: the whole video's, or its section's. */
const lessonVideo = sql<string>`coalesce(${lessons.videoId}, ${sections.videoId})`;

async function withCourses(db: Db, rows: VideoRow[]): Promise<AdminVideo[]> {
  const ids = rows.map((row) => row.id);
  const uses = ids.length
    ? await db
        .selectDistinct({
          videoId: lessonVideo,
          id: courses.id,
          slug: courses.slug,
          title: courses.title,
          status: courses.status,
        })
        .from(lessons)
        .leftJoin(sections, eq(sections.id, lessons.sectionId))
        .innerJoin(courseModules, eq(courseModules.id, lessons.moduleId))
        .innerJoin(courses, eq(courses.id, courseModules.courseId))
        .where(inArray(lessonVideo, ids))
        .orderBy(asc(courses.slug))
    : [];
  if (ids.length) uses.push(...await guidedVideoUses(db, ids));
  return rows.map((row) => ({
    id: row.id,
    externalId: row.externalId,
    kind: row.kind,
    title: row.title,
    publishedAt: iso(row.publishedAt),
    durationSeconds: row.durationSeconds,
    thumbnailUrl: row.thumbnailUrl,
    privacyStatus: row.privacyStatus,
    embeddable: row.embeddable,
    availability: row.availability,
    unavailableReason: row.unavailableReason,
    unavailableSince: iso(row.unavailableSince),
    playbackConfirmedAt: iso(row.playbackConfirmedAt),
    playbackConfirmedBy: row.playbackConfirmedBy,
    excluded: row.excluded,
    visible: row.availability === "available" && row.playbackConfirmedAt !== null && !row.excluded,
    flaggedAt: iso(row.flaggedAt),
    flagResolvedAt: iso(row.flagResolvedAt),
    resolution: row.resolution,
    lastSeenAt: row.lastSeenAt.toISOString(),
    courses: uses.filter((use) => use.videoId === row.id).map(({ videoId: _videoId, ...course }) => course),
  }));
}

function iso(date: Date | null): string | null {
  return date ? date.toISOString() : null;
}
