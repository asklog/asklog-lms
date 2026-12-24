/**
 * The course builder in the streamer's admin (`admin/course*`, `admin/library`).
 * Only an admin account may call these.
 *
 * A course is modules of lessons; a lesson is an approved stream section or
 * a whole video. The streamer saves the whole outline at once, in order,
 * then publishes. A course is published only while every lesson in it can
 * play; one that stops playing later (its video withdrawn) stays as an
 * unavailable lesson, flagged in the admin. Times are ISO 8601 strings;
 * spans are whole seconds from the start of the video.
 */
import { z } from "zod";
import { COURSE_STATUSES, LEVELS, VIDEO_KINDS } from "./catalog.js";
import { LESSON_UNAVAILABLE_REASONS, PAGE_OFFSET_MAX, pageSchema } from "./catalog-api.js";

const id = z.uuid();
const isoTime = z.iso.datetime();
/** A URL-safe name: lower-case words joined by single hyphens (the database checks the same). */
const slug = z
  .string()
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "lower-case words joined by single hyphens");
const title = z.string().trim().min(1).max(200);

export const COURSE_MODULES_MAX = 50;
export const COURSE_LESSONS_MAX = 500;
export const LIBRARY_PAGE_SIZE_DEFAULT = 20;
export const LIBRARY_PAGE_SIZE_MAX = 100;

// A course as the admin sees it ---------------------------------------------------

/** A lesson as stored, with what it points at and whether it can play now. */
export const adminLessonSchema = z.object({
  id,
  kind: z.enum(["section", "video"]),
  /** The streamer's own title; null to use the section's or video's. */
  title: z.string().nullable(),
  sectionId: id.nullable(),
  videoId: id,
  /** The section's title, or the video's for a whole-video lesson. */
  sourceTitle: z.string(),
  videoTitle: z.string(),
  /** When the video was published: streams often share a title. */
  videoPublishedAt: isoTime.nullable(),
  /** The span, for a section lesson. */
  startSeconds: z.number().nullable(),
  endSeconds: z.number().nullable(),
  available: z.boolean(),
  unavailableReason: z.enum(LESSON_UNAVAILABLE_REASONS).nullable(),
});
export type AdminLesson = z.infer<typeof adminLessonSchema>;

export const adminCourseModuleSchema = z.object({ id, title: z.string(), lessons: z.array(adminLessonSchema) });
export type AdminCourseModule = z.infer<typeof adminCourseModuleSchema>;

const courseFields = {
  slug: z.string(),
  title: z.string(),
  goal: z.string(),
  description: z.string(),
  level: z.enum(LEVELS).nullable(),
  coverUrl: z.string().nullable(),
};

export const adminCourseSummarySchema = z.object({
  id,
  ...courseFields,
  status: z.enum(COURSE_STATUSES),
  publishedAt: isoTime.nullable(),
  updatedAt: isoTime,
  lessonCount: z.number(),
  /** Lessons that cannot play now: the streamer's attention. */
  unavailableCount: z.number(),
});
export type AdminCourseSummary = z.infer<typeof adminCourseSummarySchema>;

const digest = z.string().regex(/^[a-f0-9]{64}$/);

/** A course with its outline, in order. */
export const adminCourseSchema = z.object({
  course: adminCourseSummarySchema,
  /** The whole saved course reviewed before a publication change or deletion. */
  revision: digest,
  outlineVersion: digest,
  modules: z.array(adminCourseModuleSchema),
});
export type AdminCourse = z.infer<typeof adminCourseSchema>;

// admin/courses ---------------------------------------------------------------

/** `admin/courses`: every course, drafts too, last changed first. */
export const adminCoursesInput = z.object({});
export const adminCoursesOutput = z.object({ courses: z.array(adminCourseSummarySchema) });
export type AdminCoursesOutput = z.infer<typeof adminCoursesOutput>;

// admin/course ----------------------------------------------------------------

/** `admin/course`: one course with its outline. */
export const adminCourseInput = z.object({ courseId: id });
export const adminCourseOutput = adminCourseSchema;

// admin/course-create and admin/course-update ---------------------------------

const editableFields = {
  slug,
  title,
  goal: z.string().trim().max(500),
  description: z.string().trim().max(5000),
  level: z.enum(LEVELS).nullable(),
  coverUrl: z.url({ protocol: /^https$/ }).max(2000).nullable(),
};

/** `admin/course-create`: a new, empty draft. A slug another course has is `CONFLICT`. */
export const adminCourseCreateInput = z
  .object({
    slug: editableFields.slug,
    title: editableFields.title,
    goal: editableFields.goal.default(""),
    description: editableFields.description.default(""),
    level: editableFields.level.default(null),
    coverUrl: editableFields.coverUrl.default(null),
  })
  .strict();
export type AdminCourseCreateInput = z.input<typeof adminCourseCreateInput>;
export const adminCourseCreateOutput = adminCourseSchema;

/**
 * `admin/course-update`: changes a course's details; only the fields sent.
 * A published course's slug is its address and cannot change: `CONFLICT`.
 */
export const adminCourseUpdateInput = z
  .object({
    courseId: id,
    // Compare just the fields being edited, allowing independent edits to coexist.
    expectedStatus: z.enum(COURSE_STATUSES),
    expected: z.object(courseFields).strict(),
    slug: editableFields.slug.optional(),
    title: editableFields.title.optional(),
    goal: editableFields.goal.optional(),
    description: editableFields.description.optional(),
    level: editableFields.level.optional(),
    coverUrl: editableFields.coverUrl.optional(),
  })
  .strict();
export type AdminCourseUpdateInput = z.infer<typeof adminCourseUpdateInput>;
export const adminCourseUpdateOutput = adminCourseSchema;

// admin/course-outline --------------------------------------------------------

const outlineLesson = z.discriminatedUnion("kind", [
  z.object({ id: id.optional(), kind: z.literal("section"), sectionId: id, title: title.nullable().default(null) }).strict(),
  z.object({ id: id.optional(), kind: z.literal("video"), videoId: id, title: title.nullable().default(null) }).strict(),
]);

/**
 * `admin/course-outline`: the course's whole outline, in order. Modules and
 * lessons sent with an `id` are kept (a lesson may move between modules);
 * those without are added; any not sent are removed. Each section and
 * whole video is in a course at most once. A section lesson needs an
 * approved section. In a published course, every lesson added must play.
 */
export const adminCourseOutlineInput = z
  .object({
    courseId: id,
    // The version returned with the outline on which these edits were based.
    outlineVersion: digest,
    expectedStatus: z.enum(COURSE_STATUSES),
    modules: z
      .array(z.object({ id: id.optional(), title, lessons: z.array(outlineLesson) }).strict())
      .max(COURSE_MODULES_MAX),
  })
  .strict()
  .refine((input) => input.modules.flatMap((m) => m.lessons).length <= COURSE_LESSONS_MAX, {
    message: `At most ${COURSE_LESSONS_MAX} lessons in a course`,
    path: ["modules"],
  });
export type AdminCourseOutlineInput = z.input<typeof adminCourseOutlineInput>;
export type AdminCourseOutline = z.infer<typeof adminCourseOutlineInput>;
export const adminCourseOutlineOutput = adminCourseSchema;

// admin/course-publish --------------------------------------------------------

/**
 * `admin/course-publish`: publishes a draft, or takes a course back to draft.
 * Publishing needs at least one lesson, and every lesson able to play:
 * `CONFLICT` otherwise, naming what is in the way.
 */
export const adminCoursePublishInput = z.object({ courseId: id, revision: digest, published: z.boolean() }).strict();
export const adminCoursePublishOutput = adminCourseSchema;

// admin/course-delete ---------------------------------------------------------

/** `admin/course-delete`: deletes a draft. A published course is taken back to draft first: `CONFLICT`. */
export const adminCourseDeleteInput = z.object({ courseId: id, revision: digest }).strict();
export const adminCourseDeleteOutput = z.object({});

// admin/library ---------------------------------------------------------------

/** `admin/library`: approved sections, or videos, to build lessons from, by title. */
export const adminLibraryInput = z.object({
  kind: z.enum(["sections", "videos"]),
  /** Words in the title; everything when absent. */
  query: z.string().trim().max(200).optional(),
  limit: z.number().int().min(1).max(LIBRARY_PAGE_SIZE_MAX).default(LIBRARY_PAGE_SIZE_DEFAULT),
  offset: z.number().int().min(0).max(PAGE_OFFSET_MAX).default(0),
});
export type AdminLibraryInput = z.input<typeof adminLibraryInput>;
export type AdminLibraryQuery = z.infer<typeof adminLibraryInput>;

export const adminLibraryVideoSchema = z.object({
  id,
  externalId: z.string(),
  kind: z.enum(VIDEO_KINDS).nullable(),
  title: z.string(),
  publishedAt: isoTime.nullable(),
  durationSeconds: z.number().nullable(),
  thumbnailUrl: z.string().nullable(),
  /** Whether viewers can play it now, and if not, why. */
  available: z.boolean(),
  unavailableReason: z.enum(LESSON_UNAVAILABLE_REASONS).nullable(),
});
export type AdminLibraryVideo = z.infer<typeof adminLibraryVideoSchema>;

export const adminLibrarySectionSchema = z.object({
  id,
  title: z.string(),
  startSeconds: z.number(),
  endSeconds: z.number().nullable(),
  video: adminLibraryVideoSchema,
});
export type AdminLibrarySection = z.infer<typeof adminLibrarySectionSchema>;

/** Newest video first; a video's sections in order. */
export const adminLibraryOutput = z.object({
  sections: z.array(adminLibrarySectionSchema),
  videos: z.array(adminLibraryVideoSchema),
  page: pageSchema,
});
export type AdminLibraryOutput = z.infer<typeof adminLibraryOutput>;
