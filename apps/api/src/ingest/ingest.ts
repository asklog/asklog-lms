import type { IngestRunKind, IngestRunTrigger, PrivacyStatus, UnavailableReason, VideoKind } from "@asklog-lms/contracts";
import { parseChapters, type ParsedChapter } from "./chapters.js";
import { ingestContext } from "./config.js";
import type { EmbedStatus, YouTubeFeed } from "./youtube/feed.js";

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

/**
 * What YouTube's public pages say about a video. `available` is preliminary:
 * it is necessary for publication but never sufficient, because from outside
 * a members-only video looks public (vision.md excludes those). `confirmed:
 * false` is that hold made explicit: a video reaches the public index or a
 * course only once the streamer confirms its playback in the admin.
 */
export type Availability = { available: true; confirmed: false } | { available: false; reason: UnavailableReason };

/** What we know about a video. `null` means "unknown": keep what is stored. */
export interface VideoSnapshot {
  externalId: string;
  title: string;
  description: string;
  publishedAt: Date;
  durationSeconds: number | null;
  thumbnailUrl: string | null;
  viewCount: number | null;
  kind: VideoKind | null;
  privacyStatus: PrivacyStatus;
  embeddable: boolean;
  availability: Availability;
}

export interface IngestCounts {
  /** Videos checked against YouTube. */
  checked: number;
  available: number;
  unavailable: number;
  /** Chapter sections kept in line with the descriptions. */
  sections: number;
}

/**
 * Where ingestion keeps what it finds. Implemented over Postgres; every call
 * is idempotent, so a run can be repeated or resumed after a failure.
 */
export interface IngestStore {
  upsertChannel(channel: { externalId: string; handle: string | null; title: string }): Promise<void>;
  /** Every stored video of the channel, and every video a course references. */
  knownVideos(channelExternalId: string): Promise<{ externalId: string; channelId: string; availability: "available" | "unavailable" }[]>;
  /**
   * Inserts or updates a video, stamping it as seen at `at`. Leaves the
   * streamer's own fields (exclusion, playback confirmation) alone, and
   * `null` fields as stored. A video that stops being available loses its
   * confirmation, so it is held again if it comes back. Returns the
   * availability stored: not_ready for an available video whose length is
   * not known yet (the feed gives none).
   */
  saveVideo(channelExternalId: string, video: VideoSnapshot, at: Date): Promise<Availability>;
  /** Flags a stored video unavailable; does nothing for a video not stored. */
  markUnavailable(videoExternalId: string, reason: UnavailableReason, at: Date): Promise<void>;
  /**
   * Makes the video's chapter sections match `chapters`, keyed by start time.
   * A last chapter without an end gets the video's stored length when that
   * is known, and otherwise stays open (it plays to the video's end).
   * Sections the streamer approved or edited are kept. Once the video has
   * sections that are not chapters (stream content, the streamer's), no
   * chapter sections are written. Returns how many chapter sections it keeps
   * in line.
   */
  saveChapterSections(videoExternalId: string, chapters: ParsedChapter[]): Promise<number>;
  /** Records a new run as running; refuses if another run is still running. */
  startRun(run: { kind: IngestKind; trigger: IngestTrigger; triggeredBy: string | null }): Promise<string>;
  finishRun(runId: string, outcome: { counts: IngestCounts; error: string | null }): Promise<void>;
}

export interface IngestContext {
  store: IngestStore;
  /** The YouTube channel id ("UC..."). */
  channelId: string;
  feed: YouTubeFeed;
  listPublic: (channelId: string, signal: AbortSignal) => Promise<Set<string>>;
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
export async function startIngestRun(request: IngestRequest, context: IngestContext = ingestContext()): Promise<string> {
  const { runId, done } = await launch(context, request);
  // The outcome is in the run's row; the error was recorded there.
  done.catch(() => {});
  return runId;
}

/** Records a run, runs it and waits for it: for the nightly job and the CLI. */
export async function runIngest(
  request: IngestRequest,
  context: IngestContext = ingestContext(),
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
      await ingestFromFeed(context, request.kind, counts, signal);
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

/**
 * RSS supplies metadata for the newest videos. oEmbed alone cannot tell
 * an unlisted video from a public one. Read each channel's public listing
 * once, including continuations, before changing any catalog rows.
 */
async function ingestFromFeed(context: IngestContext, kind: IngestKind, counts: IngestCounts, signal: AbortSignal): Promise<void> {
  const { store, channelId, feed } = context;
  const now = context.now ?? (() => new Date());
  const channel = await feed.getChannel(channelId, signal);
  const inFeed = new Set(channel.videos.map((video) => video.id));
  const known = kind === "reconcile" ? await store.knownVideos(channelId) : [];
  const missing = known.filter((video) => !inFeed.has(video.externalId));
  const listings = new Map<string, Set<string>>();
  for (const id of new Set([channelId, ...missing.map((video) => video.channelId)])) {
    signal.throwIfAborted();
    const listing = await context.listPublic(id, signal);
    // Never erase an entire channel's transcripts on an empty response.
    if (listing.size === 0) throw new Error(`Empty public listing for ${id}`);
    listings.set(id, listing);
  }

  const checks = [...channel.videos.map((video) => ({ externalId: video.id, channelId })), ...missing];
  const statuses = await mapLimit(checks, EMBED_CHECKS_AT_ONCE, signal, async (video, checkSignal): Promise<Availability> => {
    const status = fromEmbedStatus(await feed.embedStatus(video.externalId, checkSignal));
    if (status.available && !listings.get(video.channelId)!.has(video.externalId)) return { available: false, reason: "unlisted" };
    return status;
  });
  signal.throwIfAborted();
  await store.upsertChannel({ externalId: channelId, handle: null, title: channel.title });
  for (const [i, video] of channel.videos.entries()) {
    signal.throwIfAborted();
    const status = statuses[i]!;
    const stored = await store.saveVideo(
      channelId,
      {
        externalId: video.id,
        title: video.title,
        description: video.description,
        publishedAt: video.publishedAt,
        durationSeconds: null,
        thumbnailUrl: video.thumbnailUrl,
        viewCount: video.viewCount,
        kind: null,
        privacyStatus: !status.available && status.reason === "unlisted" ? "unlisted" : "public",
        embeddable: status.available || status.reason !== "not_embeddable",
        availability: status,
      },
      now(),
    );
    counts.checked++;
    count(counts, stored);
    // Chapters seed sections for any video YouTube plays, before its length is known.
    if (status.available) {
      signal.throwIfAborted();
      const chapters = parseChapters(video.description, null);
      counts.sections += await store.saveChapterSections(video.id, chapters);
    }
  }

  for (const [i, video] of missing.entries()) {
    signal.throwIfAborted();
    const status = statuses[channel.videos.length + i]!;
    if (!status.available) await store.markUnavailable(video.externalId, status.reason, now());
    counts.checked++;
    // An older video held for review or missing a length stays held.
    if (status.available && video.availability === "available") counts.available++;
    else counts.unavailable++;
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
