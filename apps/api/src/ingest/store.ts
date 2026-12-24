/**
 * The ingest's store in Postgres (`IngestStore`, src/ingest/ingest.ts).
 *
 * Every write is idempotent and keeps what the streamer decided: exclusion,
 * playback confirmation, and sections approved, rejected or made by hand.
 * A video whose length is not known yet (the feed gives none; the stream
 * content loader does) is stored as not_ready rather than available. When a
 * video stops being available it loses its playback confirmation, its
 * sections lose their transcripts (vision.md: a withdrawn video leaves nothing
 * searchable behind), and if a course uses it, guided ones included, it is
 * flagged for the admin.
 *
 * Each write holds its run's row and checks that the run is still running, so
 * a run that was replaced can never write beside its replacement.
 */
import type { Chapter } from "@asklog-lms/contracts";
import { and, eq, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { guidedVideoIds, guidedVideoUses } from "../catalog/guided.js";
import { db as sharedDb, type Db } from "../db/client.js";
import { violatesUnique } from "../db/errors.js";
import { channels, ingestRuns, lessons, progress, sections, sectionTopics, videos } from "../db/schema.js";
import { parseChapters } from "./chapters.js";
import type { Availability, IngestCounts, IngestKind, IngestStore, IngestTrigger } from "./ingest.js";

/** Starting a run while another one runs. */
export class IngestRunActiveError extends Error {
  constructor() {
    super("Another ingest run is still running");
    this.name = "IngestRunActiveError";
  }
}

/** Writing for a run that another one has replaced. */
export class IngestRunReplacedError extends Error {
  constructor() {
    super("This ingest run is no longer running: another one replaced it");
    this.name = "IngestRunReplacedError";
  }
}

/** How long a write waits for one lock before the run fails. */
const LOCK_TIMEOUT_MS = 30_000;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export function ingestStore(database: () => Db = sharedDb, lockTimeoutMs = LOCK_TIMEOUT_MS): IngestStore {
  /**
   * One write transaction of a run. Taking a run over updates its row, so
   * the takeover waits for a write in progress, and any later write sees it.
   * The timeouts keep a stuck write from holding up the next run.
   */
  function write<T>(runId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
    return database().transaction(async (tx) => {
      await tx.execute(sql`select set_config('lock_timeout', ${`${lockTimeoutMs}ms`}, true),
        set_config('statement_timeout', '60s', true),
        set_config('idle_in_transaction_session_timeout', '60s', true)`);
      const [run] = await tx.select({ status: ingestRuns.status }).from(ingestRuns).where(eq(ingestRuns.id, runId)).for("share");
      if (run?.status !== "running") throw new IngestRunReplacedError();
      return work(tx);
    });
  }

  return {
    async upsertChannel(runId, channel) {
      await write(runId, (tx) => tx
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
        }));
    },

    async knownVideos(channelExternalId) {
      return database()
        .select({ externalId: videos.externalId, channelId: channels.externalId })
        .from(videos)
        .innerJoin(channels, eq(channels.id, videos.channelId))
        .where(
          or(
            and(eq(channels.source, "youtube"), eq(channels.externalId, channelExternalId)),
            inArray(videos.id, database().select({ id: lessons.videoId }).from(lessons)),
            inArray(videos.id, database().select({ id: sections.videoId }).from(sections).innerJoin(lessons, eq(lessons.sectionId, sections.id))),
            inArray(videos.id, guidedVideoIds(database())),
          ),
        );
    },

    async saveVideo(runId, channelExternalId, video, at) {
      return write(runId, async (tx) => {
        const [channel] = await tx
          .select({ id: channels.id })
          .from(channels)
          .where(and(eq(channels.source, "youtube"), eq(channels.externalId, channelExternalId)));
        if (!channel) throw new Error(`Channel ${channelExternalId} is not stored`);

        const stored = await storedVideo(tx, video.externalId);
        if (stored && stored.channelId !== channel.id) throw new Error(`Video ${video.externalId} belongs to another channel`);
        const length = video.durationSeconds ?? stored?.durationSeconds ?? null;
        const status: Availability = video.availability.available && length === null
          ? { available: false, reason: "not_ready" }
          : video.availability;
        const values = {
          channelId: channel.id,
          externalId: video.externalId,
          kind: video.kind ?? stored?.kind ?? null,
          title: video.title,
          description: video.description,
          publishedAt: video.publishedAt,
          durationSeconds: length,
          thumbnailUrl: video.thumbnailUrl ?? stored?.thumbnailUrl ?? null,
          viewCount: video.viewCount ?? stored?.viewCount ?? null,
          privacyStatus: video.privacyStatus,
          embeddable: video.embeddable,
          availability: status.available ? "available" : "unavailable",
          unavailableReason: status.available ? null : status.reason,
          unavailableSince: status.available ? null : stored?.unavailableSince ?? at,
          lastSeenAt: at,
          updatedAt: at,
        } satisfies typeof videos.$inferInsert;
        if (stored) {
          await tx.update(videos).set(values).where(eq(videos.id, stored.id));
          if (stored.availability === "available" && !status.available) await withdraw(tx, stored.id, at);
        } else {
          // A racing first load must never be overwritten with a stale decision.
          await tx.insert(videos).values({ ...values, firstSeenAt: at });
        }
        return status;
      });
    },

    async reconcileVideo(runId, videoExternalId, status, at) {
      return write(runId, async (tx) => {
        const stored = await storedVideo(tx, videoExternalId);
        if (!stored) throw new Error(`Video ${videoExternalId} is not stored`);

        // Recheck after locking: a loader or an admin may have acted during
        // the network checks. A listing cannot lift a channel restriction.
        if (stored.unavailableReason === "other_channel") return "unavailable";
        if (status.available) {
          if (stored.availability === "available") return "available";
          if (!stored.durationSeconds || stored.unavailableReason === "not_ready") return "unavailable";
          await tx
            .update(videos)
            .set({
              availability: "available",
              unavailableReason: null,
              unavailableSince: null,
              privacyStatus: "public",
              embeddable: true,
              playbackConfirmedAt: null,
              playbackConfirmedBy: null,
              lastSeenAt: at,
              updatedAt: at,
            })
            .where(eq(videos.id, stored.id));
          return "available";
        }

        await tx
          .update(videos)
          .set({
            availability: "unavailable",
            unavailableReason: status.reason,
            ...(status.reason === "unlisted" && { privacyStatus: "unlisted" as const }),
            ...(status.reason === "not_embeddable" && { embeddable: false }),
            unavailableSince: stored.unavailableSince ?? at,
            updatedAt: at,
          })
          .where(eq(videos.id, stored.id));
        if (stored.availability === "available") await withdraw(tx, stored.id, at);
        return "unavailable";
      });
    },

    async saveChapterSections(runId, videoExternalId) {
      return write(runId, async (tx) => {
        const [video] = await tx
          .select({ id: videos.id, description: videos.description, durationSeconds: videos.durationSeconds })
          .from(videos)
          .where(eq(videos.externalId, videoExternalId))
          .for("update");
        if (!video) throw new Error(`Video ${videoExternalId} is not stored`);

        const spans = parseChapters(video.description, video.durationSeconds);
        // Stored chapters have every end known; until the length is, none are.
        const complete = spans.every((c): c is Chapter => c.endSeconds !== null);
        await tx
          .update(videos)
          .set({ chapters: complete ? spans : [] })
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
          // Another title is another subject: what was tagged and reviewed
          // under the old one goes, and the section is proposed afresh. The
          // section is locked before its tags, as a review locks them.
          const [retitled] = await tx
            .select({ id: sections.id })
            .from(sections)
            .where(
              and(
                eq(sections.videoId, video.id),
                eq(sections.startSeconds, chapter.startSeconds),
                eq(sections.source, "chapter"),
                eq(sections.status, "proposed"),
                ne(sections.title, chapter.title),
              ),
            )
            .for("update");
          if (retitled) await tx.delete(sectionTopics).where(eq(sectionTopics.sectionId, retitled.id));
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

        // A proposed chapter can already have reviewed tags, learner
        // progress or a lesson. Deleting it would also delete its tags.
        const starts = seeds.map((c) => c.startSeconds);
        const obsolete = and(
          eq(sections.videoId, video.id),
          eq(sections.source, "chapter"),
          eq(sections.status, "proposed"),
          starts.length > 0 ? notInArray(sections.startSeconds, starts) : undefined,
        );
        // Tag reviews lock the section, not the video. Wait for in-flight
        // decisions here so the DELETE sees them in a fresh READ COMMITTED snapshot.
        await tx.select({ id: sections.id }).from(sections).where(obsolete).orderBy(sections.id).for("update");
        await tx
          .delete(sections)
          .where(
            and(
              obsolete,
              sql`not exists (select 1 from ${sectionTopics} where ${sectionTopics.sectionId} = ${sections.id} and ${sectionTopics.status} <> 'proposed')`,
              sql`not exists (select 1 from ${progress} where ${progress.sectionId} = ${sections.id})`,
              sql`not exists (select 1 from ${lessons} where ${lessons.sectionId} = ${sections.id})`,
            ),
          );
        return seeds.length;
      });
    },

    async startRun(run: { kind: IngestKind; trigger: IngestTrigger; triggeredBy: string | null }) {
      await database()
        .update(ingestRuns)
        .set({ status: "failed", finishedAt: sql`now()`, error: "Abandoned: still running after 2 hours" })
        .where(and(eq(ingestRuns.status, "running"), sql`${ingestRuns.startedAt} < now() - interval '2 hours'`));
      try {
        const [row] = await database()
          .insert(ingestRuns)
          .values({ kind: run.kind, trigger: run.trigger, triggeredBy: run.triggeredBy })
          .returning({ id: ingestRuns.id });
        return row!.id;
      } catch (error) {
        if (violatesUnique(error, "ingest_runs_one_running_idx")) throw new IngestRunActiveError();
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
        .where(and(eq(ingestRuns.id, runId), eq(ingestRuns.status, "running")));
    },
  };
}

async function storedVideo(tx: Tx, externalId: string) {
  const [row] = await tx
    .select({
      id: videos.id,
      channelId: videos.channelId,
      availability: videos.availability,
      unavailableReason: videos.unavailableReason,
      unavailableSince: videos.unavailableSince,
      durationSeconds: videos.durationSeconds,
      kind: videos.kind,
      thumbnailUrl: videos.thumbnailUrl,
      viewCount: videos.viewCount,
    })
    .from(videos)
    .where(eq(videos.externalId, externalId))
    .for("update");
  return row ?? null;
}

/** What follows a video becoming unavailable (see the file's comment). */
async function withdraw(tx: Tx, videoId: string, at: Date): Promise<void> {
  await tx.update(videos).set({ playbackConfirmedAt: null, playbackConfirmedBy: null }).where(eq(videos.id, videoId));
  await tx.update(sections).set({ transcriptText: null }).where(eq(sections.videoId, videoId));
  const guided = (await guidedVideoUses(tx, [videoId]).limit(1)).length > 0;
  await tx
    .update(videos)
    .set({ flaggedAt: at, flagResolvedAt: null, resolution: null })
    .where(
      and(
        eq(videos.id, videoId),
        guided ? undefined : or(
          sql`exists (select 1 from ${lessons} where ${lessons.videoId} = ${videos.id})`,
          sql`exists (select 1 from ${lessons} join ${sections} on ${sections.id} = ${lessons.sectionId} where ${sections.videoId} = ${videos.id})`,
        ),
        or(isNull(videos.flaggedAt), sql`${videos.flagResolvedAt} is not null`),
      ),
    );
}
