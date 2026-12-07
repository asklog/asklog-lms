/**
 * The ingest's store in Postgres (`IngestStore`, src/ingest/ingest.ts).
 *
 * Every write is idempotent and keeps what the streamer decided: exclusion,
 * playback confirmation, and sections approved, rejected or made by hand.
 * A video whose length is not known yet (the feed gives none; the stream
 * content loader does) is stored as not_ready rather than available. When a
 * video stops being available it loses its playback confirmation, its
 * sections lose their transcripts (vision.md: a withdrawn video leaves nothing
 * searchable behind), and if a course uses it, it is flagged for the admin.
 */
import type { Chapter } from "@asklog-lms/contracts";
import { and, eq, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { db as sharedDb, type Db } from "../db/client.js";
import { channels, ingestRuns, lessons, sections, videos } from "../db/schema.js";
import type { ParsedChapter } from "./chapters.js";
import type { IngestCounts, IngestKind, IngestStore, IngestTrigger } from "./ingest.js";

/** A run still "running" after this long died without finishing (a killed pod). */
const ABANDONED_AFTER_MS = 2 * 60 * 60 * 1000;

/** Starting a run while another one runs. */
export class IngestRunActiveError extends Error {
  constructor() {
    super("Another ingest run is still running");
    this.name = "IngestRunActiveError";
  }
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export function ingestStore(database: () => Db = sharedDb): IngestStore {
  return {
    async upsertChannel(channel) {
      await database()
        .insert(channels)
        .values({ source: "youtube", externalId: channel.externalId, handle: channel.handle, title: channel.title })
        .onConflictDoUpdate({
          target: [channels.source, channels.externalId],
          set: {
            // The feed has no handle; keep one set before.
            handle: sql`coalesce(excluded.handle, ${channels.handle})`,
            title: sql`excluded.title`,
            updatedAt: sql`now()`,
          },
        });
    },

    async knownVideos(channelExternalId) {
      return database()
        .select({ externalId: videos.externalId, publishedAt: videos.publishedAt })
        .from(videos)
        .innerJoin(channels, eq(channels.id, videos.channelId))
        .where(
          or(
            and(eq(channels.source, "youtube"), eq(channels.externalId, channelExternalId)),
            inArray(videos.id, database().select({ id: lessons.videoId }).from(lessons)),
          ),
        );
    },

    async saveVideo(channelExternalId, video, at) {
      return database().transaction(async (tx) => {
        const [channel] = await tx
          .select({ id: channels.id })
          .from(channels)
          .where(and(eq(channels.source, "youtube"), eq(channels.externalId, channelExternalId)));
        if (!channel) throw new Error(`Channel ${channelExternalId} is not stored`);

        const stored = await storedVideo(tx, video.externalId);
        const before = stored?.availability ?? null;
        // Available needs a length to play (the schema checks it too).
        const length = video.durationSeconds ?? stored?.durationSeconds ?? null;
        const status = video.availability.available && length === null ? ({ available: false, reason: "not_ready" } as const) : video.availability;
        const unavailable = status.available ? null : { reason: status.reason, since: at };
        const [row] = await tx
          .insert(videos)
          .values({
            channelId: channel.id,
            externalId: video.externalId,
            kind: video.kind,
            title: video.title,
            description: video.description,
            publishedAt: video.publishedAt,
            // The stored length when the source has none: Postgres checks the
            // proposed row before it finds the conflict.
            durationSeconds: length,
            thumbnailUrl: video.thumbnailUrl,
            viewCount: video.viewCount,
            privacyStatus: video.privacyStatus,
            embeddable: video.embeddable,
            availability: status.available ? "available" : "unavailable",
            unavailableReason: unavailable?.reason ?? null,
            unavailableSince: unavailable?.since ?? null,
            firstSeenAt: at,
            lastSeenAt: at,
            updatedAt: at,
          })
          .onConflictDoUpdate({
            target: videos.externalId,
            set: {
              // What the source does not know (null) stays as stored.
              kind: sql`coalesce(excluded.kind, ${videos.kind})`,
              durationSeconds: sql`coalesce(excluded.duration_seconds, ${videos.durationSeconds})`,
              viewCount: sql`coalesce(excluded.view_count, ${videos.viewCount})`,
              title: sql`excluded.title`,
              description: sql`excluded.description`,
              publishedAt: sql`excluded.published_at`,
              thumbnailUrl: sql`coalesce(excluded.thumbnail_url, ${videos.thumbnailUrl})`,
              privacyStatus: sql`excluded.privacy_status`,
              embeddable: sql`excluded.embeddable`,
              availability: sql`excluded.availability`,
              unavailableReason: sql`excluded.unavailable_reason`,
              // Unavailable since it first became so, not since this run.
              unavailableSince: sql`case when excluded.availability = 'unavailable' then coalesce(${videos.unavailableSince}, excluded.unavailable_since) end`,
              lastSeenAt: sql`excluded.last_seen_at`,
              updatedAt: sql`excluded.updated_at`,
            },
          })
          .returning({ id: videos.id });
        if (before === "available" && !status.available) await withdraw(tx, row!.id, at);
        return status;
      });
    },

    async markUnavailable(videoExternalId, reason, at) {
      await database().transaction(async (tx) => {
        const before = (await storedVideo(tx, videoExternalId))?.availability ?? null;
        if (before === null) return;
        const [row] = await tx
          .update(videos)
          .set({
            availability: "unavailable",
            unavailableReason: reason,
            unavailableSince: sql`coalesce(${videos.unavailableSince}, ${at.toISOString()}::timestamptz)`,
            updatedAt: at,
          })
          .where(eq(videos.externalId, videoExternalId))
          .returning({ id: videos.id });
        if (before === "available") await withdraw(tx, row!.id, at);
      });
    },

    async saveChapterSections(videoExternalId, chapters) {
      return database().transaction(async (tx) => {
        const [video] = await tx
          .select({ id: videos.id, durationSeconds: videos.durationSeconds })
          .from(videos)
          .where(eq(videos.externalId, videoExternalId));
        if (!video) throw new Error(`Video ${videoExternalId} is not stored`);

        const spans = withKnownEnd(chapters, video.durationSeconds);
        // Stored chapters have every end known; until the length is, none are.
        const complete = spans.every((c): c is Chapter => c.endSeconds !== null);
        await tx
          .update(videos)
          .set({ chapters: complete ? spans.map((c) => ({ title: c.title, startSeconds: c.startSeconds, endSeconds: c.endSeconds! })) : [] })
          .where(eq(videos.id, video.id));

        // Chapters only seed sections: once the video has sections from the
        // stream content or the streamer, they are left out.
        const [cut] = await tx
          .select({ id: sections.id })
          .from(sections)
          .where(and(eq(sections.videoId, video.id), ne(sections.source, "chapter")))
          .limit(1);
        const seeds = cut ? [] : spans;

        for (const chapter of seeds) {
          await tx
            .insert(sections)
            .values({
              videoId: video.id,
              startSeconds: chapter.startSeconds,
              endSeconds: chapter.endSeconds,
              title: chapter.title,
              source: "chapter",
              proposedBy: "ingest",
              proposedAt: sql`now()`,
            })
            .onConflictDoUpdate({
              target: [sections.videoId, sections.startSeconds],
              set: { endSeconds: sql`excluded.end_seconds`, title: sql`excluded.title`, updatedAt: sql`now()` },
              // Only chapter sections still awaiting review follow the description,
              // and only when it changed them.
              setWhere: and(
                eq(sections.source, "chapter"),
                eq(sections.status, "proposed"),
                sql`(${sections.title}, ${sections.endSeconds}) is distinct from (excluded.title, excluded.end_seconds)`,
              ),
            });
        }

        // Chapters gone from the description take their unreviewed sections
        // with them, unless a course already uses one.
        const starts = seeds.map((c) => c.startSeconds);
        await tx
          .delete(sections)
          .where(
            and(
              eq(sections.videoId, video.id),
              eq(sections.source, "chapter"),
              eq(sections.status, "proposed"),
              starts.length > 0 ? notInArray(sections.startSeconds, starts) : undefined,
              sql`not exists (select 1 from ${lessons} where ${lessons.sectionId} = ${sections.id})`,
            ),
          );
        return seeds.length;
      });
    },

    async startRun(run: { kind: IngestKind; trigger: IngestTrigger; triggeredBy: string | null }) {
      const abandoned = new Date(Date.now() - ABANDONED_AFTER_MS);
      await database()
        .update(ingestRuns)
        .set({ status: "failed", finishedAt: sql`now()`, error: "Abandoned: still running after 2 hours" })
        .where(and(eq(ingestRuns.status, "running"), lt(ingestRuns.startedAt, abandoned)));
      try {
        const [row] = await database()
          .insert(ingestRuns)
          .values({ kind: run.kind, trigger: run.trigger, triggeredBy: run.triggeredBy })
          .returning({ id: ingestRuns.id });
        return row!.id;
      } catch (error) {
        if (isUniqueViolation(error, "ingest_runs_one_running_idx")) throw new IngestRunActiveError();
        throw error;
      }
    },

    async finishRun(runId: string, outcome: { counts: IngestCounts; error: string | null }) {
      await database()
        .update(ingestRuns)
        .set({
          status: outcome.error === null ? "succeeded" : "failed",
          finishedAt: sql`now()`,
          counts: { ...outcome.counts },
          error: outcome.error,
        })
        .where(eq(ingestRuns.id, runId));
    },
  };
}

async function storedVideo(tx: Tx, externalId: string) {
  const [row] = await tx
    .select({ availability: videos.availability, durationSeconds: videos.durationSeconds })
    .from(videos)
    .where(eq(videos.externalId, externalId));
  return row ?? null;
}

/** What follows a video becoming unavailable (see the file's comment). */
async function withdraw(tx: Tx, videoId: string, at: Date): Promise<void> {
  await tx.update(videos).set({ playbackConfirmedAt: null, playbackConfirmedBy: null }).where(eq(videos.id, videoId));
  await tx.update(sections).set({ transcriptText: null }).where(eq(sections.videoId, videoId));
  await tx
    .update(videos)
    .set({ flaggedAt: at, flagResolvedAt: null, resolution: null })
    .where(
      and(
        eq(videos.id, videoId),
        or(
          sql`exists (select 1 from ${lessons} where ${lessons.videoId} = ${videos.id})`,
          sql`exists (select 1 from ${lessons} join ${sections} on ${sections.id} = ${lessons.sectionId} where ${sections.videoId} = ${videos.id})`,
        ),
        or(isNull(videos.flaggedAt), sql`${videos.flagResolvedAt} is not null`),
      ),
    );
}

/** Closes an open last chapter with the video's length, when that is known. */
function withKnownEnd(chapters: ParsedChapter[], durationSeconds: number | null): ParsedChapter[] {
  return chapters.map((c) =>
    c.endSeconds === null && durationSeconds !== null && durationSeconds > c.startSeconds
      ? { ...c, endSeconds: durationSeconds }
      : c,
  );
}

function isUniqueViolation(error: unknown, constraint: string): boolean {
  // Drizzle wraps the driver's error as its cause.
  for (let e: unknown = error; e; e = (e as { cause?: unknown }).cause) {
    const pg = e as { code?: string; constraint_name?: string };
    if (pg.code === "23505" && pg.constraint_name === constraint) return true;
  }
  return false;
}
