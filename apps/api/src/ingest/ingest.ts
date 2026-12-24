import type { IngestRunKind, IngestRunTrigger, UnavailableReason } from "@asklog-lms/contracts";
import { parseChapters, type ParsedChapter } from "./chapters.js";
import { availability, type Availability } from "./eligibility.js";
import type { YouTubeClient, YouTubeVideo } from "./youtube/client.js";
import { FEED_SIZE, type EmbedStatus, type YouTubeFeed } from "./youtube/feed.js";

/** A run still going after this long is stopped and recorded as failed. */
export const RUN_DEADLINE_MS = 10 * 60 * 1000;
/** oEmbed checks in flight at once. */
const EMBED_CHECKS_AT_ONCE = 4;

/**
 * - `sync`: find the channel's videos and bring them up to date.
 * - `reconcile`: the same, then recheck every video already stored that the
 *   channel listing did not return (made private, deleted, or a course video
 *   from elsewhere), so lessons that can no longer play are flagged.
 */
export type IngestKind = IngestRunKind;
export type IngestTrigger = IngestRunTrigger;

/** What we know about a video. `null` means "unknown": keep what is stored. */
export interface VideoSnapshot {
  externalId: string;
  title: string;
  description: string;
  publishedAt: Date;
  durationSeconds: number | null;
  thumbnailUrl: string | null;
  kind: "live" | "upload" | null;
  availability: Availability;
}

export interface IngestCounts {
  /** Videos checked against YouTube. */
  checked: number;
  available: number;
  unavailable: number;
  /** Chapter sections written. */
  sections: number;
}

/**
 * Where ingestion keeps what it finds. Implemented over Postgres; every call
 * is idempotent, so a run can be repeated or resumed after a failure.
 */
export interface IngestStore {
  upsertChannel(channel: { externalId: string; handle: string | null; title: string }): Promise<void>;
  /** Every stored video of the channel, and every video a course references. */
  knownVideos(channelExternalId: string): Promise<{ externalId: string; publishedAt: Date | null }[]>;
  /**
   * Inserts or updates a video, stamping it as seen at `at`. Leaves the
   * streamer's own fields (exclusion, playback confirmation) alone, and
   * `null` fields as stored. A video that stops being available loses its
   * confirmation, so it is held again if it comes back.
   */
  saveVideo(channelExternalId: string, video: VideoSnapshot, at: Date): Promise<void>;
  /** Flags a stored video unavailable; does nothing for a video not stored. */
  markUnavailable(videoExternalId: string, reason: UnavailableReason, at: Date): Promise<void>;
  /**
   * Makes the video's chapter sections match `chapters`, keyed by start time.
   * A last chapter without an end gets the video's stored length when that
   * is known, and otherwise stays open (it plays to the video's end).
   * Sections the streamer approved or edited are kept.
   */
  saveChapterSections(videoExternalId: string, chapters: ParsedChapter[]): Promise<void>;
  /** Records a new run as running; refuses if another run is still running. */
  startRun(run: { kind: IngestKind; trigger: IngestTrigger; triggeredBy: string | null }): Promise<string>;
  finishRun(runId: string, outcome: { counts: IngestCounts; error: string | null }): Promise<void>;
}

export interface IngestContext {
  store: IngestStore;
  /** The YouTube channel id ("UC..."). */
  channelId: string;
  /** The Data API client, when a key is set; otherwise the RSS feed is used. */
  youtube: YouTubeClient | null;
  feed: YouTubeFeed;
  now?: () => Date;
  /** Defaults to RUN_DEADLINE_MS. */
  runDeadlineMs?: number;
}

export interface IngestRequest {
  kind: IngestKind;
  trigger: IngestTrigger;
  /** Who started a manual run (the admin's user id); null for the nightly job. */
  triggeredBy: string | null;
}

/**
 * Records a run and starts it in the background; returns its id at once.
 * The run's row says when it finished, with its counts or its error.
 */
export async function startIngestRun(context: IngestContext, request: IngestRequest): Promise<string> {
  const { runId, done } = await launch(context, request);
  // The outcome is in the run's row; the error was recorded there.
  done.catch(() => {});
  return runId;
}

/** Records a run, runs it and waits for it: for the nightly job and the CLI. */
export async function runIngest(
  context: IngestContext,
  request: IngestRequest,
): Promise<{ runId: string; counts: IngestCounts }> {
  const { runId, done } = await launch(context, request);
  return { runId, counts: await done };
}

async function launch(context: IngestContext, request: IngestRequest) {
  const runId = await context.store.startRun(request);
  const counts: IngestCounts = { checked: 0, available: 0, unavailable: 0, sections: 0 };
  const deadlineMs = context.runDeadlineMs ?? RUN_DEADLINE_MS;
  // Every request listens to it, and the run stops between writes once it fires.
  const signal = AbortSignal.timeout(deadlineMs);
  const done = (async () => {
    try {
      if (context.youtube) await ingestFromApi(context, context.youtube, request.kind, counts, signal);
      else await ingestFromFeed(context, request.kind, counts, signal);
      // A last write that ran past the deadline still fails the run.
      signal.throwIfAborted();
    } catch (caught) {
      // No cause: the recorded message is the root cause's, and this is it.
      const error = signal.aborted ? new Error(`Run stopped at its ${deadlineMs / 1000} s deadline`) : caught;
      await context.store.finishRun(runId, { counts, error: errorMessage(error) });
      throw error;
    }
    await context.store.finishRun(runId, { counts, error: null });
    return counts;
  })();
  return { runId, done };
}

async function ingestFromApi(
  context: IngestContext,
  youtube: YouTubeClient,
  kind: IngestKind,
  counts: IngestCounts,
  signal: AbortSignal,
): Promise<void> {
  const { store, channelId, feed } = context;
  const now = context.now ?? (() => new Date());

  const channel = await youtube.getChannel(channelId, signal);
  signal.throwIfAborted();
  await store.upsertChannel({ externalId: channel.id, handle: channel.handle, title: channel.title });

  const ids = new Set(await youtube.listPlaylistVideoIds(channel.uploadsPlaylistId, signal));
  if (kind === "reconcile") for (const video of await store.knownVideos(channel.id)) ids.add(video.externalId);

  const found = new Map((await youtube.getVideos([...ids], signal)).map((video) => [video.id, video]));
  const statuses = await mapLimit([...ids], EMBED_CHECKS_AT_ONCE, signal, async (id, checkSignal) => {
    const status = availability(found.get(id), channel.id);
    // The API's word on embedding, checked against the embed endpoint itself.
    return status.available ? fromEmbedStatus(await feed.embedStatus(id, checkSignal)) : status;
  });
  for (const [i, id] of [...ids].entries()) {
    signal.throwIfAborted();
    const video = found.get(id);
    const status = statuses[i]!;
    counts.checked++;
    count(counts, status);
    if (!video) {
      await store.markUnavailable(id, "removed", now());
      continue;
    }
    await store.saveVideo(channel.id, snapshot(video, status), now());
    if (status.available) {
      const chapters = parseChapters(video.description, video.durationSeconds);
      await store.saveChapterSections(video.id, chapters);
      counts.sections += chapters.length;
    }
  }
}

/**
 * The key-free first pass: the feed's newest FEED_SIZE videos, checked with
 * oEmbed. The feed gives no duration, so each video's last chapter section
 * has no end (it plays to the video's end) until a length is known.
 *
 * Reconcile rechecks stored videos the feed no longer lists. oEmbed answers
 * the same for public and unlisted videos, so only the feed proves a video
 * public, and only within its window: a video published since the feed's
 * oldest entry (or any video, when the feed lists the whole channel) that is
 * missing from it is not public. An older one cannot be checked without the
 * Data API; it keeps its state unless oEmbed reports it gone.
 */
async function ingestFromFeed(context: IngestContext, kind: IngestKind, counts: IngestCounts, signal: AbortSignal): Promise<void> {
  const { store, channelId, feed } = context;
  const now = context.now ?? (() => new Date());

  const channel = await feed.getChannel(channelId, signal);
  signal.throwIfAborted();
  await store.upsertChannel({ externalId: channelId, handle: null, title: channel.title });

  const statuses = await mapLimit(channel.videos, EMBED_CHECKS_AT_ONCE, signal, async (video, checkSignal) =>
    fromEmbedStatus(await feed.embedStatus(video.id, checkSignal)),
  );
  for (const [i, video] of channel.videos.entries()) {
    signal.throwIfAborted();
    const status = statuses[i]!;
    counts.checked++;
    count(counts, status);
    await store.saveVideo(
      channelId,
      {
        externalId: video.id,
        title: video.title,
        description: video.description,
        publishedAt: video.publishedAt,
        durationSeconds: null,
        thumbnailUrl: video.thumbnailUrl,
        kind: null,
        availability: status,
      },
      now(),
    );
    if (status.available) {
      const chapters = parseChapters(video.description, null);
      await store.saveChapterSections(video.id, chapters);
      counts.sections += chapters.length;
    }
  }

  if (kind !== "reconcile") return;
  const listed = new Set(channel.videos.map((video) => video.id));
  const windowStart =
    channel.videos.length < FEED_SIZE ? -Infinity : Math.min(...channel.videos.map((video) => video.publishedAt.getTime()));
  const missing = (await store.knownVideos(channelId)).filter((video) => !listed.has(video.externalId));
  const embeds = await mapLimit(missing, EMBED_CHECKS_AT_ONCE, signal, (video, checkSignal) =>
    feed.embedStatus(video.externalId, checkSignal),
  );
  for (const [i, video] of missing.entries()) {
    signal.throwIfAborted();
    let status = fromEmbedStatus(embeds[i]!);
    const inWindow = video.publishedAt !== null && video.publishedAt.getTime() >= windowStart;
    if (status.available && inWindow) status = { available: false, reason: "unlisted" };
    counts.checked++;
    count(counts, status);
    if (!status.available) await store.markUnavailable(video.externalId, status.reason, now());
  }
}

/**
 * `work` over `items`, at most `limit` at a time; results in input order.
 * The first failure stops it: nothing new starts, the work in flight is
 * cancelled through its signal, and it settles before that failure is thrown,
 * so nothing is still running once the run is recorded as failed.
 */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  signal: AbortSignal,
  work: (item: T, signal: AbortSignal) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  const failed = new AbortController();
  const workSignal = AbortSignal.any([signal, failed.signal]);
  let failure: { error: unknown } | null = null;
  let next = 0;
  const worker = async () => {
    while (!failure && next < items.length) {
      const i = next++;
      try {
        results[i] = await work(items[i]!, workSignal);
      } catch (error) {
        failure ??= { error };
        failed.abort();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failure) throw (failure as { error: unknown }).error;
  return results;
}

function snapshot(video: YouTubeVideo, status: Availability): VideoSnapshot {
  return {
    externalId: video.id,
    title: video.title,
    description: video.description,
    publishedAt: video.publishedAt,
    // 0 while a stream is scheduled or live: not known yet.
    durationSeconds: video.durationSeconds || null,
    thumbnailUrl: video.thumbnailUrl,
    kind: video.kind,
    availability: status,
  };
}

function fromEmbedStatus(status: EmbedStatus): Availability {
  return status === "embeddable" ? { available: true, confirmed: false } : { available: false, reason: status };
}

function count(counts: IngestCounts, status: Availability): void {
  if (status.available) counts.available++;
  else counts.unavailable++;
}

/**
 * The root cause's message. A failed query's own message repeats the SQL and
 * every parameter (whole video descriptions), so its cause is what is kept.
 */
export function errorMessage(error: unknown): string {
  let root = error;
  while (root instanceof Error && root.cause instanceof Error) root = root.cause;
  if (!(root instanceof Error)) return String(root);
  if (root.message) return root.message;
  // A connection refused on every address (IPv6 and IPv4) is an
  // AggregateError with no message of its own.
  if (root instanceof AggregateError && root.errors.length > 0) {
    return [...new Set(root.errors.map(errorMessage))].join("; ");
  }
  return (root as { code?: string }).code ?? root.name;
}
