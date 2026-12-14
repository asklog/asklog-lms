/**
 * The v1 data model (vision.md, "How the data works").
 *
 * The catalog: a channel's videos, cut into sections (the core unit: a span
 * of a video, searchable once approved), tagged with topics in categories,
 * and courses whose lessons are sections or whole videos. Agents and the
 * ingest propose sections and topics; the streamer approves them. Then
 * accounts (better-auth's tables) and each learner's progress.
 *
 * Every table belongs to `asklog_owner`; the api's login reads and writes
 * rows only (deployment/README.md, "Postgres").
 *
 * Change this file, then `pnpm --filter @asklog-lms/api db:generate` to write
 * the migration; commit both.
 */
import {
  AVAILABILITIES,
  CHANNEL_SOURCES,
  COURSE_STATUSES,
  INGEST_RUN_KINDS,
  INGEST_RUN_STATUSES,
  INGEST_RUN_TRIGGERS,
  LESSON_KINDS,
  LEVELS,
  PRIVACY_STATUSES,
  REVIEW_STATUSES,
  SECTION_SOURCES,
  UNAVAILABLE_REASONS,
  USER_ROLES,
  VIDEO_KINDS,
  type Availability,
  type Chapter,
  type ChannelSource,
  type CourseStatus,
  type GuidedDraft,
  type IngestRunKind,
  type IngestRunStatus,
  type IngestRunTrigger,
  type LessonKind,
  type Level,
  type PrivacyStatus,
  type ReviewStatus,
  type SectionSource,
  type UnavailableReason,
  type UserRole,
  type VideoKind,
} from "@asklog-lms/contracts";
import { sql, type SQL } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

/** `column in ('a', 'b')`, for a check against one of the lists in @asklog-lms/contracts. */
const oneOf = (column: string, values: readonly string[]) =>
  sql.raw(`${column} in (${values.map((v) => `'${v}'`).join(", ")})`);

/** A URL-safe name: lower-case words joined by single hyphens. */
const slugCheck = (table: string) => check(`${table}_slug_check`, sql.raw(`slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`));

const id = () => uuid().primaryKey().defaultRandom();
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
/** Set by whoever writes the row; the database does not track it. */
const updatedAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const at = () => timestamp({ withTimezone: true });

/** A stored full-text vector over a row's columns, each with its weight (A ranks highest); nulls count as empty. */
function weightedSearch(columns: [string, "A" | "B" | "C" | "D"][]): SQL {
  return sql.raw(
    columns
      .map(([column, weight]) => `setweight(to_tsvector('english'::regconfig, coalesce("${column}", '')), '${weight}')`)
      .join(" || "),
  );
}

// ---------------------------------------------------------------------------
// The catalog
// ---------------------------------------------------------------------------

/** A creator's channel. v1 indexes one; more are added by hand later. */
export const channels = pgTable(
  "channels",
  {
    id: id(),
    source: text().$type<ChannelSource>().notNull().default("youtube"),
    /** The channel's id at its source (YouTube's "UC..."). */
    externalId: text().notNull(),
    handle: text(),
    title: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("channels_source_external_id_unique").on(t.source, t.externalId), check("channels_source_check", oneOf("source", CHANNEL_SOURCES))],
);

/**
 * Every video the ingest has seen, eligible or not. Viewers see a video only
 * while it is available, its playback is confirmed and it is not excluded;
 * the ingest keeps the row when a video goes away, so lessons that point at
 * it show as unavailable.
 */
export const videos = pgTable(
  "videos",
  {
    id: id(),
    channelId: uuid()
      .notNull()
      .references(() => channels.id),
    /** The video's id at its channel's source (YouTube's 11-character id). */
    externalId: text().notNull().unique("videos_external_id_unique"),
    /** Null when the source does not say (the RSS feed). */
    kind: text().$type<VideoKind>(),
    title: text().notNull(),
    description: text().notNull().default(""),
    publishedAt: at(),
    durationSeconds: integer(),
    thumbnailUrl: text(),
    viewCount: bigint({ mode: "number" }),
    /** Chapters parsed from the description, in order. */
    chapters: jsonb().$type<Chapter[]>().notNull().default([]),
    privacyStatus: text().$type<PrivacyStatus>().notNull(),
    embeddable: boolean().notNull(),
    availability: text().$type<Availability>().notNull(),
    unavailableReason: text().$type<UnavailableReason>(),
    unavailableSince: at(),
    /**
     * Set by the streamer once the video is known to play for everyone:
     * a members-only video looks public from outside. Viewers see a video
     * only while it is available, confirmed and not excluded.
     */
    playbackConfirmedAt: at(),
    playbackConfirmedBy: text(),
    /** Hidden by the streamer by hand. Wins over everything else. */
    excluded: boolean().notNull().default(false),
    /**
     * The admin's attention: set when a video a course uses becomes
     * unavailable, resolved by the streamer, who says how in `resolution`.
     */
    flaggedAt: at(),
    flagResolvedAt: at(),
    resolution: text(),
    firstSeenAt: at().notNull().defaultNow(),
    lastSeenAt: at().notNull().defaultNow(),
    searchVector: tsvector().generatedAlwaysAs(
      weightedSearch([
        ["title", "A"],
        ["description", "D"],
      ]),
    ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.channelId, t.publishedAt.desc()),
    index("videos_search_idx").using("gin", t.searchVector),
    check("videos_kind_check", oneOf("kind", VIDEO_KINDS)),
    check("videos_privacy_status_check", oneOf("privacy_status", PRIVACY_STATUSES)),
    check("videos_availability_check", oneOf("availability", AVAILABILITIES)),
    check("videos_unavailable_reason_check", oneOf("unavailable_reason", UNAVAILABLE_REASONS)),
    // A reason and a since exactly when unavailable, neither when available.
    check(
      "videos_unavailable_check",
      sql`(availability = 'available' and unavailable_reason is null and unavailable_since is null) or (availability = 'unavailable' and unavailable_reason is not null and unavailable_since is not null)`,
    ),
    // An available video has a length to play (src/ingest/eligibility.ts: no
    // known length is not_ready); an unavailable one may have none.
    check("videos_available_duration_check", sql`availability <> 'available' or (duration_seconds is not null and duration_seconds > 0)`),
    check(
      "videos_playback_confirmed_check",
      sql`(playback_confirmed_at is null) = (playback_confirmed_by is null)`,
    ),
    check("videos_duration_check", sql`duration_seconds >= 0`),
    check("videos_view_count_check", sql`view_count >= 0`),
    check("videos_chapters_check", sql`jsonb_typeof(chapters) = 'array'`),
    check("videos_flag_check", sql`flag_resolved_at is null or flagged_at is not null`),
  ],
);

/** The core unit: a span of a video. Searchable once approved. */
export const sections = pgTable(
  "sections",
  {
    id: id(),
    videoId: uuid()
      .notNull()
      .references(() => videos.id),
    startSeconds: integer().notNull(),
    /** Null: plays to the end of the video (a last chapter whose video length is unknown). */
    endSeconds: integer(),
    title: text().notNull(),
    summary: text(),
    level: text().$type<Level>(),
    /** The section's transcript; cleared when its video is withdrawn. */
    transcriptText: text(),
    source: text().$type<SectionSource>().notNull(),
    status: text().$type<ReviewStatus>().notNull().default("proposed"),
    /** The streamer's "best explanation" pick, a ranking signal. */
    isPick: boolean().notNull().default(false),
    proposedBy: text(),
    proposedAt: at(),
    searchVector: tsvector().generatedAlwaysAs(
      weightedSearch([
        ["title", "A"],
        ["summary", "B"],
        ["transcript_text", "C"],
      ]),
    ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("sections_video_start_unique").on(t.videoId, t.startSeconds),
    index("sections_search_idx").using("gin", t.searchVector),
    check("sections_span_check", sql`start_seconds >= 0 and (end_seconds is null or end_seconds > start_seconds)`),
    check("sections_level_check", oneOf("level", LEVELS)),
    check("sections_source_check", oneOf("source", SECTION_SOURCES)),
    check("sections_status_check", oneOf("status", REVIEW_STATUSES)),
  ],
);

export const categories = pgTable(
  "categories",
  {
    id: id(),
    slug: text().notNull().unique(),
    name: text().notNull(),
    position: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [slugCheck("categories")],
);

/** Proposed by the enrichment agents, approved by the streamer. A rename keeps the old name in `aliases`. */
export const topics = pgTable(
  "topics",
  {
    id: id(),
    slug: text().notNull().unique(),
    name: text().notNull(),
    description: text(),
    categoryId: uuid().references(() => categories.id),
    parentId: uuid(),
    aliases: text().array().notNull().default(sql`'{}'::text[]`),
    status: text().$type<ReviewStatus>().notNull().default("proposed"),
    /** Who proposed it: an agent ("claude", "codex") or "streamer". */
    proposedBy: text(),
    proposedAt: at(),
    /** The enrichment run that proposed it, as that run names itself. */
    sourceRun: text(),
    note: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.categoryId),
    foreignKey({ columns: [t.parentId], foreignColumns: [t.id] }),
    // One live topic per name, ignoring case; a rejected topic's name may be proposed again.
    uniqueIndex("topics_live_name_idx").on(sql`lower(${t.name})`).where(sql`status <> 'rejected'`),
    slugCheck("topics"),
    check("topics_status_check", oneOf("status", REVIEW_STATUSES)),
    check("topics_parent_check", sql`parent_id <> id`),
  ],
);

/** "Learn X first", on the topic page. */
export const topicPrerequisites = pgTable(
  "topic_prerequisites",
  {
    topicId: uuid()
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    prerequisiteId: uuid()
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.topicId, t.prerequisiteId] }),
    check("topic_prerequisites_self_check", sql`topic_id <> prerequisite_id`),
  ],
);

/** A section's topics, each reviewed on its own. */
export const sectionTopics = pgTable(
  "section_topics",
  {
    sectionId: uuid()
      .notNull()
      .references(() => sections.id, { onDelete: "cascade" }),
    topicId: uuid()
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    status: text().$type<ReviewStatus>().notNull().default("proposed"),
    /** Place on the topic's "learn it in order" ladder; null when not on it. */
    ladderPosition: integer(),
    proposedBy: text(),
    proposedAt: at(),
    note: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.sectionId, t.topicId] }),
    index().on(t.topicId),
    unique("section_topics_ladder_unique").on(t.topicId, t.ladderPosition),
    check("section_topics_status_check", oneOf("status", REVIEW_STATUSES)),
  ],
);

export const courses = pgTable(
  "courses",
  {
    id: id(),
    slug: text().notNull().unique(),
    title: text().notNull(),
    goal: text().notNull().default(""),
    description: text().notNull().default(""),
    level: text().$type<Level>(),
    coverUrl: text(),
    status: text().$type<CourseStatus>().notNull().default("draft"),
    publishedAt: at(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    slugCheck("courses"),
    check("courses_level_check", oneOf("level", LEVELS)),
    check("courses_status_check", oneOf("status", COURSE_STATUSES)),
    check("courses_published_check", sql`(status = 'published') = (published_at is not null)`),
  ],
);

export const courseModules = pgTable(
  "course_modules",
  {
    id: id(),
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    title: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("course_modules_position_unique").on(t.courseId, t.position)],
);

/**
 * A course's lesson: a stream section, or a whole YouTube video made for the
 * course. Its section or video cannot be deleted while it points at it; a
 * withdrawn video shows as an unavailable lesson instead.
 */
export const lessons = pgTable(
  "lessons",
  {
    id: id(),
    moduleId: uuid()
      .notNull()
      .references(() => courseModules.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    kind: text().$type<LessonKind>().notNull(),
    sectionId: uuid().references(() => sections.id),
    videoId: uuid().references(() => videos.id),
    /** Overrides the section's or video's own title when set. */
    title: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("lessons_position_unique").on(t.moduleId, t.position),
    index().on(t.sectionId),
    index().on(t.videoId),
    check("lessons_kind_check", oneOf("kind", LESSON_KINDS)),
    check(
      "lessons_target_check",
      sql`(kind = 'section' and section_id is not null and video_id is null) or (kind = 'video' and video_id is not null and section_id is null)`,
    ),
  ],
);

/** One run of the YouTube ingest. */
export const ingestRuns = pgTable(
  "ingest_runs",
  {
    id: id(),
    kind: text().$type<IngestRunKind>().notNull(),
    trigger: text().$type<IngestRunTrigger>().notNull(),
    /** Who started a manual run (a user id), or null for the schedule. */
    triggeredBy: text(),
    status: text().$type<IngestRunStatus>().notNull().default("running"),
    startedAt: at().notNull().defaultNow(),
    finishedAt: at(),
    /** What the run did, by name: {"seen": 120, "added": 2, "withdrawn": 1, ...}. */
    counts: jsonb().$type<Record<string, number>>().notNull().default({}),
    error: text(),
  },
  (t) => [
    index().on(t.startedAt.desc()),
    // At most one run at a time: starting one while another runs fails on this index.
    uniqueIndex("ingest_runs_one_running_idx").on(sql`(true)`).where(sql`status = 'running'`),
    check("ingest_runs_kind_check", oneOf("kind", INGEST_RUN_KINDS)),
    check("ingest_runs_trigger_check", oneOf("trigger", INGEST_RUN_TRIGGERS)),
    check("ingest_runs_status_check", oneOf("status", INGEST_RUN_STATUSES)),
    check("ingest_runs_finished_check", sql`(status = 'running') = (finished_at is null)`),
  ],
);

// ---------------------------------------------------------------------------
// Accounts: better-auth's tables (its Drizzle adapter, snake_case), with text
// ids the library generates.
// ---------------------------------------------------------------------------

export const users = pgTable(
  "users",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    email: text().notNull().unique(),
    emailVerified: boolean().notNull().default(false),
    image: text(),
    /** Admins are granted at boot from configuration, never by hand in code. */
    role: text().$type<UserRole>().notNull().default("learner"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [check("users_role_check", oneOf("role", USER_ROLES))],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text().notNull().unique(),
    expiresAt: at().notNull(),
    ipAddress: text(),
    userAgent: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId)],
);

/** One per sign-in method a user has linked (GitHub, Google, ...). */
export const accounts = pgTable(
  "accounts",
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text().notNull(),
    providerId: text().notNull(),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: at(),
    refreshTokenExpiresAt: at(),
    scope: text(),
    password: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("accounts_provider_account_unique").on(t.providerId, t.accountId), index().on(t.userId)],
);

/** Short-lived tokens, such as emailed sign-in links. */
export const verifications = pgTable(
  "verifications",
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: at().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.identifier)],
);

/** better-auth's rate limiter, kept in the database so it holds across restarts. */
export const rateLimits = pgTable("rate_limits", {
  id: text().primaryKey(),
  key: text().notNull().unique(),
  count: integer().notNull(),
  /** Milliseconds since the epoch, as better-auth writes it. */
  lastRequest: bigint({ mode: "number" }).notNull(),
});

// ---------------------------------------------------------------------------
// Learners
// ---------------------------------------------------------------------------

/** Courses a learner has started ("Continue your course"). */
export const courseEnrollments = pgTable(
  "course_enrollments",
  {
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    startedAt: at().notNull().defaultNow(),
    lastLessonId: uuid().references(() => lessons.id, { onDelete: "set null" }),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.courseId] })],
);

/**
 * What a learner has watched, per section or per whole video, so a section
 * done in one course is done in every course and stream ribbon that shows it.
 */
export const progress = pgTable(
  "progress",
  {
    id: id(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sectionId: uuid().references(() => sections.id, { onDelete: "cascade" }),
    videoId: uuid().references(() => videos.id, { onDelete: "cascade" }),
    /** Where to resume, in seconds into the video. */
    positionSeconds: integer(),
    completedAt: at(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("progress_user_section_idx").on(t.userId, t.sectionId).where(sql`section_id is not null`),
    uniqueIndex("progress_user_video_idx").on(t.userId, t.videoId).where(sql`video_id is not null`),
    check("progress_target_check", sql`num_nonnulls(section_id, video_id) = 1`),
    check("progress_position_check", sql`position_seconds >= 0`),
  ],
);

// Guided courses are independent of open video playlists. An entire ordered
// draft is validated and saved together. Publishing copies that revision once.
export const guidedCourses = pgTable(
  "guided_courses",
  {
    id: id(),
    slug: text().notNull().unique(),
    revision: integer().notNull().default(1),
    draft: jsonb().$type<GuidedDraft>().notNull(),
    publishedVersion: integer(),
    updatedAt: updatedAt(),
  },
  () => [
    slugCheck("guided_courses"),
    check("guided_revision_check", sql`revision > 0 and published_version between 1 and revision`),
  ],
);

export const guidedVersions = pgTable(
  "guided_versions",
  {
    courseId: uuid().notNull().references(() => guidedCourses.id),
    version: integer().notNull(),
    outline: jsonb().$type<GuidedDraft>().notNull(),
    publishedAt: at().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.courseId, t.version] }),
    index("guided_versions_sections_idx").using("gin", sql`jsonb_path_query_array(${t.outline}, '$.modules[*].steps[*].sectionId')`),
  ],
);

export const guidedEnrollments = pgTable(
  "guided_enrollments",
  {
    userId: text().notNull().references(() => users.id, { onDelete: "cascade" }),
    courseId: uuid().notNull(),
    version: integer().notNull(),
    startedAt: at().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.courseId] }),
    index("guided_enrollments_version_idx").on(t.courseId, t.version),
    foreignKey({
      columns: [t.courseId, t.version],
      foreignColumns: [guidedVersions.courseId, guidedVersions.version],
    }),
  ],
);

// Step IDs are local to the pinned outline. Neither a repeated section nor a
// legacy progress mark can award credit in another placement.
export const guidedProgress = pgTable(
  "guided_progress",
  {
    userId: text().notNull(),
    courseId: uuid().notNull(),
    stepId: uuid().notNull(),
    checked: integer().array().notNull().default([]),
    positionSeconds: integer(),
    completedAt: at(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.courseId, t.stepId] }),
    foreignKey({
      columns: [t.userId, t.courseId],
      foreignColumns: [guidedEnrollments.userId, guidedEnrollments.courseId],
    }).onDelete("cascade"),
    check("guided_position_check", sql`position_seconds >= 0`),
  ],
);
