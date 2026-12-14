/**
 * The catalog's public reads (`catalog/*`): search, topics, courses and
 * videos. Anyone may call them, signed in or not. Each call's input and
 * output is one zod schema here, used by the api to check both and by any
 * client that wants to; the types are inferred from them.
 *
 * Only what viewers may see is ever returned: approved sections, topics and
 * topic tags, published courses, and videos that are available, confirmed by
 * the streamer and not excluded. A course's lesson that cannot play stays in
 * the list as a placeholder with its reason, and nothing that would let it
 * play (no video, no span). Times are ISO 8601 strings; spans are whole
 * seconds.
 */
import { z } from "zod";
import { LESSON_KINDS, LEVELS, UNAVAILABLE_REASONS, VIDEO_KINDS } from "./catalog.js";

export const SEARCH_QUERY_MAX = 200;
export const PAGE_SIZE_DEFAULT = 20;
export const PAGE_SIZE_MAX = 50;
/** Deep pages are for crawling, not reading; this bounds a request's cost. */
export const PAGE_OFFSET_MAX = 1000;

const slug = z.string().min(1).max(100);
const isoTime = z.iso.datetime();
const pageInput = {
  limit: z.number().int().min(1).max(PAGE_SIZE_MAX).default(PAGE_SIZE_DEFAULT),
  offset: z.number().int().min(0).max(PAGE_OFFSET_MAX).default(0),
};

/** A page of a longer list: `offset` rows skipped, at most `limit` returned, and whether more follow. */
export const pageSchema = z.object({ limit: z.number(), offset: z.number(), hasMore: z.boolean() });
export type Page = z.infer<typeof pageSchema>;

export const topicRefSchema = z.object({ slug: z.string(), name: z.string() });
export type TopicRef = z.infer<typeof topicRefSchema>;

export const categoryRefSchema = z.object({ slug: z.string(), name: z.string() });
export type CategoryRef = z.infer<typeof categoryRefSchema>;

/** A video as cards and players show it. `externalId` is the YouTube id to embed. */
export const videoSummarySchema = z.object({
  id: z.string(),
  externalId: z.string(),
  kind: z.enum(VIDEO_KINDS).nullable(),
  title: z.string(),
  publishedAt: isoTime.nullable(),
  durationSeconds: z.number().nullable(),
  thumbnailUrl: z.string().nullable(),
});
export type VideoSummary = z.infer<typeof videoSummarySchema>;

/** A section: a span of a video. `endSeconds` null means it plays to the end of the video. */
export const sectionSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string().nullable(),
  level: z.enum(LEVELS).nullable(),
  startSeconds: z.number(),
  endSeconds: z.number().nullable(),
  /** The streamer's "best explanation" pick. */
  isPick: z.boolean(),
  video: videoSummarySchema,
  topics: z.array(topicRefSchema),
});
export type SectionSummary = z.infer<typeof sectionSummarySchema>;

/**
 * Words around a search's match, split so a client highlights the matched
 * words without parsing markup: join the parts' text to get the passage.
 */
export const matchPartSchema = z.object({ text: z.string(), matched: z.boolean() });
export type MatchPart = z.infer<typeof matchPartSchema>;

export const courseSummarySchema = z.object({
  slug: z.string(),
  title: z.string(),
  goal: z.string(),
  level: z.enum(LEVELS).nullable(),
  coverUrl: z.string().nullable(),
  publishedAt: isoTime,
  /** Lessons in all, available or not. */
  lessonCount: z.number(),
  /** Length of the available lessons. */
  totalSeconds: z.number(),
  /** Distinct live streams the available lessons are cut from. */
  streamCount: z.number(),
});
export type CourseSummary = z.infer<typeof courseSummarySchema>;

/**
 * What a video is about, from its own sections rather than its YouTube title
 * and description (a channel often reuses those for every stream).
 */
export const videoDigestSchema = z.object({
  /** Its most distinctive topics: on many of its sections, and on few other videos. Up to three. */
  topics: z.array(topicRefSchema),
  /**
   * Titles of its longest sections on those topics, in the order they play;
   * with no public topics yet, of its longest visible sections. Up to three.
   */
  highlights: z.array(z.string()),
});
export type VideoDigest = z.infer<typeof videoDigestSchema>;

// catalog/search --------------------------------------------------------------

export const searchInputSchema = z.object({
  /** Words as a person types them: quoted phrases, `or`, and `-word` work as on web search engines. */
  query: z.string().trim().min(1).max(SEARCH_QUERY_MAX),
  level: z.enum(LEVELS).optional(),
  ...pageInput,
});
export type SearchInput = z.input<typeof searchInputSchema>;

export const searchOutputSchema = z.object({
  results: z.array(
    z.object({
      section: sectionSummarySchema,
      /** The passage that matched: from the transcript, the summary or the title, whichever matched first. */
      match: z.array(matchPartSchema),
    }),
  ),
  page: pageSchema,
});
export type SearchOutput = z.infer<typeof searchOutputSchema>;
export type SearchResult = SearchOutput["results"][number];

// catalog/topics --------------------------------------------------------------

export const topicsInputSchema = z.object({});

export const topicSummarySchema = topicRefSchema.extend({
  description: z.string().nullable(),
  category: categoryRefSchema.nullable(),
  /** Visible sections tagged with the topic. */
  sectionCount: z.number(),
});
export type TopicSummary = z.infer<typeof topicSummarySchema>;

export const topicsOutputSchema = z.object({
  /** In the streamer's order. */
  categories: z.array(categoryRefSchema.extend({ position: z.number() })),
  /** By name. */
  topics: z.array(topicSummarySchema),
});
export type TopicsOutput = z.infer<typeof topicsOutputSchema>;

// catalog/topic ---------------------------------------------------------------

export const topicInputSchema = z.object({
  slug,
  /** A page of the topic's `sections`. */
  ...pageInput,
});
export type TopicInput = z.input<typeof topicInputSchema>;

export const topicOutputSchema = z.object({
  topic: topicRefSchema.extend({
    description: z.string().nullable(),
    aliases: z.array(z.string()),
    category: categoryRefSchema.nullable(),
    parent: topicRefSchema.nullable(),
  }),
  stats: z.object({
    sections: z.number(),
    videos: z.number(),
    totalSeconds: z.number(),
    /** When the newest video with one of its sections was published. */
    lastCoveredAt: isoTime.nullable(),
  }),
  prerequisites: z.array(topicRefSchema),
  /**
   * Every visible video with a section on the topic, newest first, with how
   * many of its sections are on the topic (`stats.videos` of them). Optional
   * for clients: an api from before it was added does not send it.
   */
  streams: z.array(videoSummarySchema.extend({ sectionCount: z.number() })).optional(),
  /** "Learn it in order": sections on the topic's ladder, first to last. */
  ladder: z.array(sectionSummarySchema),
  /** The topic's visible sections, newest video first: one page of them (`stats.sections` in all). */
  sections: z.array(sectionSummarySchema),
  sectionsPage: pageSchema,
  /** Topics that share sections with this one, most shared first. */
  related: z.array(topicRefSchema),
  /** Published courses with a lesson on the topic. */
  courses: z.array(courseSummarySchema),
});
export type TopicOutput = z.infer<typeof topicOutputSchema>;

// catalog/courses -------------------------------------------------------------

export const coursesInputSchema = z.object({});

export const coursesOutputSchema = z.object({
  /** Newest first. */
  courses: z.array(courseSummarySchema),
});
export type CoursesOutput = z.infer<typeof coursesOutputSchema>;

// catalog/course --------------------------------------------------------------

export const courseInputSchema = z.object({ slug });
export type CourseInput = z.input<typeof courseInputSchema>;

/** Why a lesson cannot play: its video's reason, or `hidden` (excluded, unconfirmed, or a section not approved). */
export const LESSON_UNAVAILABLE_REASONS = [...UNAVAILABLE_REASONS, "hidden"] as const;
export type LessonUnavailableReason = (typeof LESSON_UNAVAILABLE_REASONS)[number];

/**
 * A lesson. When it is available, `video` (and, for a section, the span) is
 * what to play. When it is not, it is a placeholder: its reason, and the
 * lesson's own title if the streamer gave it one; nothing about the source
 * (an unlisted video's id would open it).
 */
export const lessonSchema = z.object({
  id: z.string(),
  position: z.number(),
  kind: z.enum(LESSON_KINDS),
  /** The lesson's own title, else (when available) its section's or video's; null for an untitled unavailable lesson. */
  title: z.string().nullable(),
  available: z.boolean(),
  unavailableReason: z.enum(LESSON_UNAVAILABLE_REASONS).nullable(),
  /** The span to play, for an available section lesson. */
  startSeconds: z.number().nullable(),
  endSeconds: z.number().nullable(),
  sectionId: z.string().nullable(),
  video: videoSummarySchema.nullable(),
});
export type Lesson = z.infer<typeof lessonSchema>;

export const courseModuleSchema = z.object({
  id: z.string(),
  position: z.number(),
  title: z.string(),
  lessons: z.array(lessonSchema),
});
export type CourseModule = z.infer<typeof courseModuleSchema>;

export const courseOutputSchema = z.object({
  course: courseSummarySchema.extend({ description: z.string() }),
  modules: z.array(courseModuleSchema),
});
export type CourseOutput = z.infer<typeof courseOutputSchema>;

// catalog/video ---------------------------------------------------------------

/** The video's id in the catalog (not its YouTube id). */
export const videoInputSchema = z.object({ id: z.uuid() });
export type VideoInput = z.input<typeof videoInputSchema>;

export const videoOutputSchema = z.object({
  video: videoSummarySchema.extend({
    description: z.string(),
    chapters: z.array(z.object({ title: z.string(), startSeconds: z.number(), endSeconds: z.number() })),
    digest: videoDigestSchema,
  }),
  /** Its visible sections, in order. */
  sections: z.array(sectionSummarySchema),
});
export type VideoOutput = z.infer<typeof videoOutputSchema>;

// catalog/section -------------------------------------------------------------

/** The section's id in the catalog. */
export const sectionInputSchema = z.object({ id: z.uuid() });
export type SectionInput = z.input<typeof sectionInputSchema>;

export const sectionOutputSchema = z.object({
  /** The section, with its video and topics. */
  section: sectionSummarySchema,
  /** The visible sections just before and after it in its video, by start; null at either end. */
  previous: sectionSummarySchema.nullable(),
  next: sectionSummarySchema.nullable(),
  /** The section's transcript as plain text, without times; null when it has none. */
  transcript: z.string().nullable(),
});
export type SectionOutput = z.infer<typeof sectionOutputSchema>;

// catalog/stats ---------------------------------------------------------------

export const statsInputSchema = z.object({});

/** The home page's headline numbers ("412 hours of live coding, cut into 3,180 searchable sections"). */
export const statsOutputSchema = z.object({
  /** Visible live streams. */
  streams: z.number(),
  /** Their total length, of those whose length is known. */
  totalSeconds: z.number(),
  /** Visible sections, from any visible video. */
  sections: z.number(),
});
export type StatsOutput = z.infer<typeof statsOutputSchema>;

// catalog/videos --------------------------------------------------------------

export const videosInputSchema = z.object({
  kind: z.enum(VIDEO_KINDS).optional(),
  ...pageInput,
});
export type VideosInput = z.input<typeof videosInputSchema>;

export const videosOutputSchema = z.object({
  /** Visible videos, newest first, each with how many visible sections it has. */
  videos: z.array(videoSummarySchema.extend({ sectionCount: z.number(), digest: videoDigestSchema })),
  page: pageSchema,
});
export type VideosOutput = z.infer<typeof videosOutputSchema>;
