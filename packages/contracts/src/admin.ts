/**
 * The streamer's admin (`admin/*`). Only an admin account may call these;
 * the api checks it on every call, whatever the web app shows.
 *
 * Topic review: the enrichment agents propose topics and tag sections with
 * them; the streamer approves, rejects or renames each topic, and approves or
 * rejects each section's tag on its own. Times are ISO 8601 strings; spans
 * are whole seconds from the start of the video.
 */
import { z } from "zod";
import { COURSE_LESSONS_MAX } from "./admin-courses.js";
import { REVIEW_STATUSES, USER_ROLES } from "./catalog.js";
import { PAGE_OFFSET_MAX, pageSchema } from "./catalog-api.js";

const id = z.uuid();
const isoTime = z.iso.datetime();
/** What a review sets: back to `proposed` is not a decision. */
const decision = z.enum(["approved", "rejected"]);

export const ADMIN_TOPICS_PAGE_SIZE_DEFAULT = 50;
export const ADMIN_TOPICS_PAGE_SIZE_MAX = 200;
export const TOPIC_NAME_MAX = 80;

// admin/session ---------------------------------------------------------------

/** `admin/session`: the signed-in admin, so the web app can tell before it shows the admin. */
export const adminSessionInput = z.object({});
export const adminSessionOutput = z.object({ id: z.string(), role: z.enum(USER_ROLES) });
export type AdminSessionOutput = z.infer<typeof adminSessionOutput>;

/** Check the clips in one draft without sending any unpublished content. */
export const adminSectionAvailabilityInput = z.strictObject({
  sectionIds: z.array(id.toLowerCase()).min(1).max(COURSE_LESSONS_MAX),
});
export const adminSectionAvailabilityOutput = z.object({ available: z.array(id) });
export type AdminSectionAvailabilityOutput = z.infer<typeof adminSectionAvailabilityOutput>;

// admin/ingest ----------------------------------------------------------------

/** `admin/ingest`: whether the nightly reconcile with YouTube still succeeds. */
export const adminIngestInput = z.object({});
export const adminIngestOutput = z.object({
  lastSuccessAt: isoTime.nullable(),
  /** No success for more than a day: withdrawn streams may still be visible. */
  overdue: z.boolean(),
  /** Why the last run failed; null when it did not. */
  lastError: z.string().nullable(),
});
export type AdminIngestOutput = z.infer<typeof adminIngestOutput>;

// admin/topics ----------------------------------------------------------------

const topicCursor = z.object({ proposedAt: isoTime.nullable(), createdAt: isoTime, id });

/** `admin/topics`: topics with every section tagged with them, newest proposal first. */
export const adminTopicsInput = z.object({
  /** Only topics in this state, `proposed` with the approved ones that have a tag to review; all when absent. */
  status: z.enum(REVIEW_STATUSES).optional(),
  limit: z.number().int().min(1).max(ADMIN_TOPICS_PAGE_SIZE_MAX).default(ADMIN_TOPICS_PAGE_SIZE_DEFAULT),
  offset: z.number().int().min(0).max(PAGE_OFFSET_MAX).default(0),
  /** Pass the previous page's nextCursor unchanged instead of a positional offset. */
  after: topicCursor.optional(),
}).refine((q) => !q.after || q.offset === 0, "Invalid review cursor");
export type AdminTopicsInput = z.input<typeof adminTopicsInput>;
/** The input with its defaults filled in, as a function receives it. */
export type AdminTopicsQuery = z.infer<typeof adminTopicsInput>;

/** A section's tag with a topic, reviewed apart from the topic itself. */
export const adminTopicSectionSchema = z.object({
  sectionId: id,
  sectionTitle: z.string(),
  startSeconds: z.number(),
  /** Null: plays to the end of the video. */
  endSeconds: z.number().nullable(),
  videoId: id,
  videoTitle: z.string(),
  status: z.enum(REVIEW_STATUSES),
  proposedBy: z.string().nullable(),
  note: z.string().nullable(),
});
export type AdminTopicSection = z.infer<typeof adminTopicSectionSchema>;

export const adminTopicSchema = z.object({
  id,
  slug: z.string(),
  name: z.string(),
  /** Earlier names, kept on a rename. */
  aliases: z.array(z.string()),
  description: z.string().nullable(),
  categoryId: id.nullable(),
  categoryName: z.string().nullable(),
  status: z.enum(REVIEW_STATUSES),
  /** An agent ("claude", "codex") or "streamer". */
  proposedBy: z.string().nullable(),
  proposedAt: isoTime.nullable(),
  note: z.string().nullable(),
  updatedAt: isoTime,
  /** By where they start: video, then start time. */
  sections: z.array(adminTopicSectionSchema),
});
export type AdminTopic = z.infer<typeof adminTopicSchema>;

export const adminTopicsOutput = z.object({
  topics: z.array(adminTopicSchema),
  page: pageSchema,
  nextCursor: topicCursor.nullable(),
});
export type AdminTopicsOutput = z.infer<typeof adminTopicsOutput>;

// admin/topic -----------------------------------------------------------------

/** `admin/topic`: one topic as it is now, to review again after a `CONFLICT`. */
export const adminTopicInput = z.object({ topicId: id });
export const adminTopicOutput = adminTopicSchema;

// admin/topic-update ----------------------------------------------------------

/** The topic's name as the reviewer saw it: another tab may have renamed it since. */
const expectedName = z.string();

/**
 * `admin/topic-update`: renames a topic, approves or rejects it, or both.
 * A rename keeps the old name in `aliases`. No two topics that are not
 * rejected may share a name, ignoring case: a clash is `CONFLICT`, and so
 * is a topic no longer called `expectedName`.
 */
export const adminTopicUpdateInput = z
  .object({
    topicId: id,
    expectedName,
    name: z.string().trim().min(1).max(TOPIC_NAME_MAX).optional(),
    status: decision.optional(),
  })
  .strict()
  .refine((input) => input.name !== undefined || input.status !== undefined, {
    message: "Send a name, a status or both",
  });
export type AdminTopicUpdateInput = z.infer<typeof adminTopicUpdateInput>;

export const adminTopicUpdateOutput = adminTopicSchema;

// admin/topic-section-update --------------------------------------------------

/**
 * `admin/topic-section-update`: approves or rejects one section's tag with a
 * topic. A tag cannot be approved while its topic is rejected, or decided
 * once the topic is no longer called `expectedName`, or the section
 * `expectedSectionTitle`: `CONFLICT`.
 */
export const adminTopicSectionUpdateInput = z
  .object({ topicId: id, expectedName, sectionId: id, expectedSectionTitle: z.string(), status: decision })
  .strict();
export type AdminTopicSectionUpdateInput = z.infer<typeof adminTopicSectionUpdateInput>;

export const adminTopicSectionUpdateOutput = adminTopicSectionSchema;
