/**
 * Videos in the streamer's admin (`admin/videos`, `admin/video-*`). Only an
 * admin account may call these.
 *
 * The ingest flags a video when one a course uses stops playing; the
 * streamer resolves the flag, saying how. The streamer also confirms that a
 * video plays for everyone (a members-only video looks public from outside)
 * and may hide one by hand. Viewers see a video only while it is available,
 * confirmed and not excluded. Times are ISO 8601 strings.
 */
import { z } from "zod";
import { AVAILABILITIES, COURSE_STATUSES, PRIVACY_STATUSES, UNAVAILABLE_REASONS, VIDEO_KINDS } from "./catalog.js";
import { PAGE_OFFSET_MAX, pageSchema } from "./catalog-api.js";

const id = z.uuid();
const isoTime = z.iso.datetime();

export const ADMIN_VIDEOS_PAGE_SIZE_DEFAULT = 50;
export const ADMIN_VIDEOS_PAGE_SIZE_MAX = 200;
export const RESOLUTION_MAX = 1000;

/**
 * Which videos to list. `flagged`: flags not yet resolved. `unconfirmed`:
 * available, not hidden, waiting for the streamer to confirm playback.
 * `all`: every video the ingest has seen.
 */
export const ADMIN_VIDEO_FILTERS = ["flagged", "unconfirmed", "all"] as const;
export type AdminVideoFilter = (typeof ADMIN_VIDEO_FILTERS)[number];

/** A course with a lesson on the video, whole or one of its sections. */
export const adminVideoCourseSchema = z.object({
  id,
  slug: z.string(),
  title: z.string(),
  status: z.enum(COURSE_STATUSES),
  /** Guided courses use their own editor, addressed by slug. */
  guided: z.literal(true).optional(),
});

export const adminVideoSchema = z.object({
  id,
  externalId: z.string(),
  kind: z.enum(VIDEO_KINDS).nullable(),
  title: z.string(),
  publishedAt: isoTime.nullable(),
  durationSeconds: z.number().nullable(),
  thumbnailUrl: z.string().nullable(),
  privacyStatus: z.enum(PRIVACY_STATUSES),
  embeddable: z.boolean(),
  availability: z.enum(AVAILABILITIES),
  unavailableReason: z.enum(UNAVAILABLE_REASONS).nullable(),
  unavailableSince: isoTime.nullable(),
  playbackConfirmedAt: isoTime.nullable(),
  playbackConfirmedBy: z.string().nullable(),
  excluded: z.boolean(),
  /** Whether viewers can see it now: available, confirmed and not excluded. */
  visible: z.boolean(),
  flaggedAt: isoTime.nullable(),
  flagResolvedAt: isoTime.nullable(),
  /** How the streamer resolved the flag. */
  resolution: z.string().nullable(),
  lastSeenAt: isoTime,
  courses: z.array(adminVideoCourseSchema),
});
export type AdminVideo = z.infer<typeof adminVideoSchema>;

// admin/videos ----------------------------------------------------------------

const videoCursor = z.discriminatedUnion("filter", [
  z.object({ filter: z.literal("flagged"), at: isoTime, id }),
  z.object({ filter: z.enum(["unconfirmed", "all"]), at: isoTime.nullable(), id }),
]);

/** `admin/videos`: flagged ones oldest flag first; the others newest video first. */
export const adminVideosInput = z.object({
  filter: z.enum(ADMIN_VIDEO_FILTERS).default("flagged"),
  limit: z.number().int().min(1).max(ADMIN_VIDEOS_PAGE_SIZE_MAX).default(ADMIN_VIDEOS_PAGE_SIZE_DEFAULT),
  offset: z.number().int().min(0).max(PAGE_OFFSET_MAX).default(0),
  /** Pass the previous page's nextCursor unchanged instead of a positional offset. */
  after: videoCursor.optional(),
}).refine((q) => !q.after || (q.offset === 0 && q.after.filter === q.filter), "Invalid review cursor");
export type AdminVideosInput = z.input<typeof adminVideosInput>;
export type AdminVideosQuery = z.infer<typeof adminVideosInput>;

export const adminVideosOutput = z.object({
  videos: z.array(adminVideoSchema),
  page: pageSchema,
  nextCursor: videoCursor.nullable(),
  /** Flags waiting for the streamer, whatever the filter: the admin's badge. */
  flaggedCount: z.number(),
});
export type AdminVideosOutput = z.infer<typeof adminVideosOutput>;

// admin/video-resolve ---------------------------------------------------------

/**
 * `admin/video-resolve`: resolves a video's flag, saying how ("replaced the
 * lesson", "asked to make it public again"). `flaggedAt` is the flag the
 * streamer reviewed, as `admin/videos` listed it: when that flag is no
 * longer the open one (resolved already, or flagged again since), it is
 * `CONFLICT`, so a stale page never closes a newer flag.
 */
export const adminVideoResolveInput = z
  .object({ videoId: id, flaggedAt: isoTime, resolution: z.string().trim().min(1).max(RESOLUTION_MAX) })
  .strict();
export type AdminVideoResolveInput = z.infer<typeof adminVideoResolveInput>;
export const adminVideoResolveOutput = adminVideoSchema;

// admin/video-update ----------------------------------------------------------

/**
 * `admin/video-update`: confirms (or withdraws the confirmation) that a
 * video plays for everyone, and hides or shows it by hand. Only the fields
 * sent change. Only an available video can be confirmed: `CONFLICT`
 * otherwise.
 */
export const adminVideoUpdateInput = z
  .object({ videoId: id, playbackConfirmed: z.boolean().optional(), excluded: z.boolean().optional() })
  .strict()
  .refine((input) => input.playbackConfirmed !== undefined || input.excluded !== undefined, {
    message: "Send playbackConfirmed, excluded or both",
  });
export type AdminVideoUpdateInput = z.infer<typeof adminVideoUpdateInput>;
export const adminVideoUpdateOutput = adminVideoSchema;
