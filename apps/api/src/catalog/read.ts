/**
 * The catalog's public reads, as viewers see it (vision.md: search, topic
 * and course pages are open without an account).
 *
 * Every read goes through `videoVisible` and `sectionVisible`: a video shows
 * only while it is available, its playback is confirmed by the streamer
 * (members-only videos look public from outside) and it is not excluded; a
 * section shows only when approved and its video shows. Topics and topic
 * tags show when approved, courses when published.
 */
import type {
  CourseModule,
  CourseOutput,
  CourseSummary,
  CoursesOutput,
  Lesson,
  LessonUnavailableReason,
  MatchPart,
  SearchOutput,
  SectionOutput,
  SectionSummary,
  TopicOutput,
  TopicRef,
  TopicsOutput,
  VideoOutput,
  VideoSummary,
  StatsOutput,
  VideoDigest,
  VideosOutput,
  searchInputSchema,
  topicInputSchema,
  videosInputSchema,
} from "@asklog-lms/contracts";
import { PAGE_OFFSET_MAX } from "@asklog-lms/contracts";
import { and, asc, count, desc, eq, gt, inArray, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import { ApiError } from "../core/errors.js";
import { db, type Db } from "../db/client.js";
import {
  categories,
  courseModules,
  courses,
  lessons,
  sectionTopics,
  sections,
  topicPrerequisites,
  topics,
  videos,
} from "../db/schema.js";

export const videoVisible: SQL = and(
  eq(videos.availability, "available"),
  isNotNull(videos.playbackConfirmedAt),
  eq(videos.excluded, false),
)!;

/** Needs `videos` joined on the section's video. */
export const sectionVisible: SQL = and(eq(sections.status, "approved"), videoVisible)!;

const topicTagVisible: SQL = and(eq(sectionTopics.status, "approved"), eq(topics.status, "approved"))!;

/** By name, ignoring case, whatever the database's collation. */
function byName(column: typeof topics.name | typeof categories.name): SQL {
  return sql`lower(${column}), ${column}`;
}

const videoColumns = {
  id: videos.id,
  externalId: videos.externalId,
  kind: videos.kind,
  title: videos.title,
  publishedAt: videos.publishedAt,
  durationSeconds: videos.durationSeconds,
  thumbnailUrl: videos.thumbnailUrl,
};

const sectionColumns = {
  id: sections.id,
  title: sections.title,
  summary: sections.summary,
  level: sections.level,
  startSeconds: sections.startSeconds,
  endSeconds: sections.endSeconds,
  isPick: sections.isPick,
};

type VideoRow = Omit<VideoSummary, "publishedAt"> & { publishedAt: Date | null };
type SectionRow = Omit<SectionSummary, "video" | "topics">;

function toVideo(row: VideoRow): VideoSummary {
  return { ...row, publishedAt: iso(row.publishedAt) };
}

export function iso(date: Date | null): string | null {
  return date ? date.toISOString() : null;
}

/** A span's length: to its end, or to its video's end when it has none (null when neither is known). */
function spanSeconds(start: number, end: number | null, videoSeconds: number | null): number {
  const stop = end ?? videoSeconds;
  return stop === null ? 0 : Math.max(0, stop - start);
}

/** Section rows with their videos, each given its visible topics. */
/** What a read runs on: the pool, or a transaction's connection. */
type Reader = Pick<Db, "select">;

async function withTopics(rows: { section: SectionRow; video: VideoRow }[], q: Reader = db()): Promise<SectionSummary[]> {
  const ids = rows.map((r) => r.section.id);
  const tags = ids.length
    ? await q
        .select({ sectionId: sectionTopics.sectionId, slug: topics.slug, name: topics.name })
        .from(sectionTopics)
        .innerJoin(topics, eq(topics.id, sectionTopics.topicId))
        .where(and(inArray(sectionTopics.sectionId, ids), topicTagVisible))
        .orderBy(byName(topics.name))
    : [];
  return rows.map(({ section, video }) => ({
    ...section,
    video: toVideo(video),
    topics: tags.filter((t) => t.sectionId === section.id).map(({ slug, name }) => ({ slug, name })),
  }));
}

function visibleSections(q: Reader = db()) {
  return q
    .select({ section: sectionColumns, video: videoColumns })
    .from(sections)
    .innerJoin(videos, eq(videos.id, sections.videoId));
}

// catalog/search -------------------------------------------------------------

// Control characters around each match: they cannot occur in a transcript,
// so splitting on them is exact, and no markup reaches a client.
const MATCH_START = "\u0001";
const MATCH_STOP = "\u0002";
const HEADLINE_OPTIONS = `StartSel=${MATCH_START}, StopSel=${MATCH_STOP}, MaxWords=30, MinWords=12, MaxFragments=1`;

/** Whether `column`'s own words match the query: picks the field a passage comes from. */
function fieldMatches(column: SQL | typeof sections.title, query: SQL): SQL {
  return sql`to_tsvector('english'::regconfig, coalesce(${column}, '')) @@ ${query}`;
}

export async function search(input: z.output<typeof searchInputSchema>): Promise<SearchOutput> {
  const query = sql`websearch_to_tsquery('english', ${input.query})`;
  const where = and(
    sectionVisible,
    sql`${sections.searchVector} @@ ${query}`,
    input.level ? eq(sections.level, input.level) : undefined,
  );
  // The streamer's pick ranks as if it matched half again as well (vision.md, ranking signals).
  const rank = sql<number>`ts_rank_cd(${sections.searchVector}, ${query}) * (case when ${sections.isPick} then 1.5 else 1 end)`;
  // The passage comes from the first field whose own words match: the transcript, the summary, then the title.
  const source = sql`case
    when ${fieldMatches(sql`${sections.transcriptText}`, query)} then ${sections.transcriptText}
    when ${fieldMatches(sql`${sections.summary}`, query)} then ${sections.summary}
    else ${sections.title} end`;
  const passage = sql<string>`ts_headline('english', ${source}, ${query}, ${HEADLINE_OPTIONS})`;

  // One row past the page says whether more follow, without counting every match.
  const rows = await db()
    .select({ section: sectionColumns, video: videoColumns, passage })
    .from(sections)
    .innerJoin(videos, eq(videos.id, sections.videoId))
    .where(where)
    // Ties go to the newer video: tools change (vision.md, freshness).
    .orderBy(desc(rank), sql`${videos.publishedAt} desc nulls last`, asc(sections.startSeconds), asc(sections.id))
    .limit(input.limit + 1)
    .offset(input.offset);
  const pageRows = rows.slice(0, input.limit);
  const summaries = await withTopics(pageRows);
  return {
    results: summaries.map((section, i) => ({ section, match: matchParts(pageRows[i]!.passage) })),
    page: { limit: input.limit, offset: input.offset, hasMore: rows.length > input.limit && nextPageReachable(input) },
  };
}

/** Whether the next page's offset is one a caller may ask for. */
export function nextPageReachable(page: { limit: number; offset: number }): boolean {
  return page.offset + page.limit <= PAGE_OFFSET_MAX;
}

function matchParts(passage: string): MatchPart[] {
  const parts: MatchPart[] = [];
  for (const piece of passage.split(MATCH_START)) {
    const stop = piece.indexOf(MATCH_STOP);
    if (stop === -1) {
      if (piece) parts.push({ text: piece, matched: false });
      continue;
    }
    parts.push({ text: piece.slice(0, stop), matched: true });
    const rest = piece.slice(stop + 1);
    if (rest) parts.push({ text: rest, matched: false });
  }
  return parts;
}

// catalog/topics -------------------------------------------------------------

/** Visible sections tagged with the topic `topicId` names (a column or a value). */
function visibleSectionCount(topicId: SQL | string): SQL<number> {
  return sql<number>`(
    select count(*)::int from ${sectionTopics}
    join ${sections} on ${sections.id} = ${sectionTopics.sectionId}
    join ${videos} on ${videos.id} = ${sections.videoId}
    where ${sectionTopics.topicId} = ${topicId} and ${sectionTopics.status} = 'approved' and ${sectionVisible}
  )`;
}

export async function listTopics(): Promise<TopicsOutput> {
  const [categoryRows, topicRows] = await Promise.all([
    db()
      .select({ slug: categories.slug, name: categories.name, position: categories.position })
      .from(categories)
      .orderBy(asc(categories.position), byName(categories.name)),
    db()
      .select({
        slug: topics.slug,
        name: topics.name,
        description: topics.description,
        categorySlug: categories.slug,
        categoryName: categories.name,
        // Qualified by hand: inside the subquery, a bare "id" would be the section's.
        sectionCount: visibleSectionCount(sql`"topics"."id"`),
      })
      .from(topics)
      .leftJoin(categories, eq(categories.id, topics.categoryId))
      .where(eq(topics.status, "approved"))
      .orderBy(byName(topics.name)),
  ]);
  return {
    categories: categoryRows,
    topics: topicRows.map(({ categorySlug, categoryName, ...topic }) => ({
      ...topic,
      category: categorySlug && categoryName ? { slug: categorySlug, name: categoryName } : null,
    })),
  };
}

// catalog/topic --------------------------------------------------------------

const RELATED_TOPICS = 6;

export async function getTopic(input: z.output<typeof topicInputSchema>): Promise<TopicOutput> {
  const [topic] = await db()
    .select({
      id: topics.id,
      slug: topics.slug,
      name: topics.name,
      description: topics.description,
      aliases: topics.aliases,
      parentId: topics.parentId,
      categorySlug: categories.slug,
      categoryName: categories.name,
    })
    .from(topics)
    .leftJoin(categories, eq(categories.id, topics.categoryId))
    .where(and(eq(topics.slug, input.slug), eq(topics.status, "approved")));
  if (!topic) throw new ApiError("No such topic.", "NOT_FOUND");

  const tagged = and(
    sectionVisible,
    sql`exists (select 1 from ${sectionTopics} where ${sectionTopics.sectionId} = ${sections.id} and ${sectionTopics.topicId} = ${topic.id} and ${sectionTopics.status} = 'approved')`,
  );

  const [parent, prerequisites, ladderRows, sectionRows, related, courseIds, streamRows] = await Promise.all([
    topic.parentId
      ? db()
          .select({ slug: topics.slug, name: topics.name })
          .from(topics)
          .where(and(eq(topics.id, topic.parentId), eq(topics.status, "approved")))
          .then((rows) => rows[0] ?? null)
      : null,
    db()
      .select({ slug: topics.slug, name: topics.name })
      .from(topicPrerequisites)
      .innerJoin(topics, eq(topics.id, topicPrerequisites.prerequisiteId))
      .where(and(eq(topicPrerequisites.topicId, topic.id), eq(topics.status, "approved")))
      .orderBy(byName(topics.name)),
    visibleSections()
      .innerJoin(sectionTopics, and(eq(sectionTopics.sectionId, sections.id), eq(sectionTopics.topicId, topic.id)))
      .where(and(sectionVisible, eq(sectionTopics.status, "approved"), isNotNull(sectionTopics.ladderPosition)))
      .orderBy(asc(sectionTopics.ladderPosition)),
    visibleSections()
      .where(tagged)
      .orderBy(sql`${videos.publishedAt} desc nulls last`, asc(sections.startSeconds), asc(sections.id))
      .limit(input.limit)
      .offset(input.offset),
    relatedTopics(topic.id),
    db()
      .selectDistinct({ id: courseModules.courseId })
      .from(lessons)
      .innerJoin(courseModules, eq(courseModules.id, lessons.moduleId))
      .innerJoin(sectionTopics, and(eq(sectionTopics.sectionId, lessons.sectionId), eq(sectionTopics.topicId, topic.id)))
      .where(eq(sectionTopics.status, "approved")),
    // Every stream behind the topic, not only those of the first page of
    // sections. The topic's stats are summed from these rows, so they always
    // agree: as many streams as `stats.videos`, their counts adding up to `stats.sections`.
    db()
      .select({
        ...videoColumns,
        sectionCount: count(),
        seconds: sql<number>`coalesce(sum(greatest(coalesce(${sections.endSeconds}, ${videos.durationSeconds}) - ${sections.startSeconds}, 0)), 0)::int`,
      })
      .from(sections)
      .innerJoin(videos, eq(videos.id, sections.videoId))
      .where(tagged)
      .groupBy(videos.id)
      .orderBy(sql`${videos.publishedAt} desc nulls last`, asc(videos.id)),
  ]);

  const stats = {
    sections: streamRows.reduce((n, row) => n + row.sectionCount, 0),
    videos: streamRows.length,
    totalSeconds: streamRows.reduce((n, row) => n + row.seconds, 0),
    // Newest first, so the first dated stream is the newest.
    lastCoveredAt: streamRows.find((row) => row.publishedAt !== null)?.publishedAt ?? null,
  };

  const [ladder, sectionList, courseList] = await Promise.all([
    withTopics(ladderRows),
    withTopics(sectionRows),
    courseSummaries(courseIds.map((c) => c.id)),
  ]);

  return {
    topic: {
      slug: topic.slug,
      name: topic.name,
      description: topic.description,
      aliases: topic.aliases,
      category: topic.categorySlug && topic.categoryName ? { slug: topic.categorySlug, name: topic.categoryName } : null,
      parent,
    },
    stats: { ...stats, lastCoveredAt: iso(stats.lastCoveredAt) },
    prerequisites,
    streams: streamRows.map(({ sectionCount, seconds: _seconds, ...video }) => ({ ...toVideo(video), sectionCount })),
    ladder,
    sections: sectionList,
    sectionsPage: {
      limit: input.limit,
      offset: input.offset,
      hasMore: input.offset + sectionRows.length < stats.sections && nextPageReachable(input),
    },
    related,
    courses: courseList,
  };
}

/** Topics tagged on the same visible sections, most shared first. */
async function relatedTopics(topicId: string): Promise<TopicRef[]> {
  const rows = await db().execute<{ slug: string; name: string }>(sql`
    select other.slug, other.name
    from ${sectionTopics} mine
    join ${sectionTopics} theirs on theirs.section_id = mine.section_id and theirs.topic_id <> mine.topic_id
    join ${topics} other on other.id = theirs.topic_id
    join ${sections} on ${sections.id} = mine.section_id
    join ${videos} on ${videos.id} = ${sections.videoId}
    where mine.topic_id = ${topicId}
      and mine.status = 'approved' and theirs.status = 'approved' and other.status = 'approved'
      and ${sectionVisible}
    group by other.id, other.slug, other.name
    order by count(*) desc, lower(other.name), other.name
    limit ${RELATED_TOPICS}
  `);
  return rows.map(({ slug, name }) => ({ slug, name }));
}

// catalog/courses and catalog/course ------------------------------------------

export type LessonRow = Awaited<ReturnType<typeof lessonRows>>[number];

/** Every lesson of the courses, in order, with its section and video as stored. */
export function lessonRows(courseIds: string[], from: Pick<Db, "select"> = db()) {
  return from
    .select({
      id: lessons.id,
      courseId: courseModules.courseId,
      moduleId: courseModules.id,
      moduleTitle: courseModules.title,
      modulePosition: courseModules.position,
      position: lessons.position,
      kind: lessons.kind,
      title: lessons.title,
      sectionId: sections.id,
      sectionTitle: sections.title,
      sectionStatus: sections.status,
      startSeconds: sections.startSeconds,
      endSeconds: sections.endSeconds,
      video: videoColumns,
      availability: videos.availability,
      unavailableReason: videos.unavailableReason,
      confirmed: sql<boolean>`${videos.playbackConfirmedAt} is not null`,
      excluded: videos.excluded,
    })
    .from(lessons)
    .innerJoin(courseModules, eq(courseModules.id, lessons.moduleId))
    .leftJoin(sections, eq(sections.id, lessons.sectionId))
    .innerJoin(videos, sql`${videos.id} = coalesce(${lessons.videoId}, ${sections.videoId})`)
    .where(inArray(courseModules.courseId, courseIds))
    .orderBy(asc(courseModules.position), asc(lessons.position));
}

/** Why a lesson cannot play now, or null when it can. */
export function lessonUnavailable(row: LessonRow): LessonUnavailableReason | null {
  if (row.availability === "unavailable") return row.unavailableReason ?? "hidden";
  if (row.excluded || !row.confirmed) return "hidden";
  if (row.kind === "section" && row.sectionStatus !== "approved") return "hidden";
  return null;
}

/**
 * A lesson as anyone may see it. An unavailable one is a placeholder: its
 * reason and the streamer's own title for it, and nothing from its source
 * (an unlisted video's id is enough to open it).
 */
function toLesson(row: LessonRow): Lesson {
  const reason = lessonUnavailable(row);
  const base = { id: row.id, position: row.position, kind: row.kind };
  if (reason !== null) {
    return {
      ...base,
      title: row.title,
      available: false,
      unavailableReason: reason,
      startSeconds: null,
      endSeconds: null,
      sectionId: null,
      video: null,
    };
  }
  const isSection = row.kind === "section";
  return {
    ...base,
    title: row.title ?? (isSection ? row.sectionTitle : null) ?? row.video.title,
    available: true,
    unavailableReason: null,
    startSeconds: isSection ? row.startSeconds : null,
    endSeconds: isSection ? row.endSeconds : null,
    sectionId: isSection ? row.sectionId : null,
    video: toVideo(row.video),
  };
}

/** Published courses by id, newest first, with their lesson counts and lengths. */
async function courseSummaries(ids?: string[]): Promise<(CourseSummary & { id: string; description: string })[]> {
  if (ids && ids.length === 0) return [];
  const rows = await db()
    .select({
      id: courses.id,
      slug: courses.slug,
      title: courses.title,
      goal: courses.goal,
      description: courses.description,
      level: courses.level,
      coverUrl: courses.coverUrl,
      publishedAt: courses.publishedAt,
    })
    .from(courses)
    .where(and(eq(courses.status, "published"), ids ? inArray(courses.id, ids) : undefined))
    .orderBy(desc(courses.publishedAt), asc(courses.slug));
  const all = rows.length ? await lessonRows(rows.map((r) => r.id)) : [];
  return rows.map((course) => {
    const mine = all.filter((l) => l.courseId === course.id);
    const playable = mine.filter((l) => lessonUnavailable(l) === null);
    return {
      ...course,
      publishedAt: course.publishedAt!.toISOString(),
      lessonCount: mine.length,
      totalSeconds: playable.reduce(
        (sum, l) =>
          sum + (l.kind === "section" ? spanSeconds(l.startSeconds!, l.endSeconds, l.video.durationSeconds) : (l.video.durationSeconds ?? 0)),
        0,
      ),
      streamCount: new Set(playable.filter((l) => l.video.kind === "live").map((l) => l.video.id)).size,
    };
  });
}

export async function listCourses(): Promise<CoursesOutput> {
  const list = await courseSummaries();
  return { courses: list.map(({ id: _id, description: _description, ...summary }) => summary) };
}

export async function getCourse(input: { slug: string }): Promise<CourseOutput> {
  const [found] = await db()
    .select({ id: courses.id })
    .from(courses)
    .where(and(eq(courses.slug, input.slug), eq(courses.status, "published")));
  if (!found) throw new ApiError("No such course.", "NOT_FOUND");
  const [[course], rows, moduleRows] = await Promise.all([
    courseSummaries([found.id]),
    lessonRows([found.id]),
    db()
      .select({ id: courseModules.id, position: courseModules.position, title: courseModules.title })
      .from(courseModules)
      .where(eq(courseModules.courseId, found.id))
      .orderBy(asc(courseModules.position)),
  ]);
  const { id: _id, ...summary } = course!;
  const modules: CourseModule[] = moduleRows.map((m) => ({
    ...m,
    lessons: rows.filter((r) => r.moduleId === m.id).map(toLesson),
  }));
  return { course: summary, modules };
}

// catalog/video --------------------------------------------------------------

// Video digests ----------------------------------------------------------------

/** How many topics and highlights a digest names. */
const DIGEST_SIZE = 3;

/**
 * What each video is about, from its own sections (VideoDigest). A topic's
 * weight in a video is the video's sections on it times ln((N + 1) / n), where
 * N videos have tagged sections and n of them have the topic: a topic on
 * nearly every video ("Live Q&A") weighs little, one particular to this video
 * a lot. Its highlights are its longest sections on its top topics, in the
 * order they play; a video whose sections have no public topics yet (their
 * tags still under review) takes its longest visible sections instead.
 */
async function videoDigests(videoIds: string[]): Promise<Map<string, VideoDigest>> {
  const digests = new Map<string, VideoDigest>(videoIds.map((id) => [id, { topics: [], highlights: [] }]));
  if (videoIds.length === 0) return digests;
  const visibleTag = and(sectionVisible, topicTagVisible);
  const [spread, [total], rows, own] = await Promise.all([
    db()
      .select({ slug: topics.slug, videos: sql<number>`count(distinct ${videos.id})::int` })
      .from(sectionTopics)
      .innerJoin(sections, eq(sections.id, sectionTopics.sectionId))
      .innerJoin(videos, eq(videos.id, sections.videoId))
      .innerJoin(topics, eq(topics.id, sectionTopics.topicId))
      .where(visibleTag)
      .groupBy(topics.slug),
    db()
      .select({ videos: sql<number>`count(distinct ${videos.id})::int` })
      .from(sectionTopics)
      .innerJoin(sections, eq(sections.id, sectionTopics.sectionId))
      .innerJoin(videos, eq(videos.id, sections.videoId))
      .innerJoin(topics, eq(topics.id, sectionTopics.topicId))
      .where(visibleTag),
    db()
      .select({
        videoId: sections.videoId,
        sectionId: sections.id,
        title: sections.title,
        startSeconds: sections.startSeconds,
        seconds: sql<number>`greatest(coalesce(${sections.endSeconds}, ${videos.durationSeconds}, ${sections.startSeconds}) - ${sections.startSeconds}, 0)::int`,
        slug: topics.slug,
        name: topics.name,
      })
      .from(sectionTopics)
      .innerJoin(sections, eq(sections.id, sectionTopics.sectionId))
      .innerJoin(videos, eq(videos.id, sections.videoId))
      .innerJoin(topics, eq(topics.id, sectionTopics.topicId))
      .where(and(visibleTag, inArray(sections.videoId, videoIds))),
    // Every visible section of these videos, tagged or not, for highlights.
    db()
      .select({
        videoId: sections.videoId,
        sectionId: sections.id,
        title: sections.title,
        startSeconds: sections.startSeconds,
        seconds: sql<number>`greatest(coalesce(${sections.endSeconds}, ${videos.durationSeconds}, ${sections.startSeconds}) - ${sections.startSeconds}, 0)::int`,
      })
      .from(sections)
      .innerJoin(videos, eq(videos.id, sections.videoId))
      .where(and(sectionVisible, inArray(sections.videoId, videoIds))),
  ]);
  const videosWith = new Map(spread.map((t) => [t.slug, t.videos]));
  const all = total?.videos ?? 0;

  for (const [videoId, digest] of digests) {
    const mine = rows.filter((row) => row.videoId === videoId);
    const counts = new Map<string, { name: string; sections: number }>();
    for (const row of mine) {
      const known = counts.get(row.slug);
      counts.set(row.slug, { name: row.name, sections: (known?.sections ?? 0) + 1 });
    }
    const top = [...counts]
      .map(([slug, { name, sections: n }]) => ({ slug, name, weight: n * Math.log((all + 1) / (videosWith.get(slug) ?? 1)) }))
      .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name))
      .slice(0, DIGEST_SIZE);
    const chosen = new Set(top.map((t) => t.slug));
    const onTopics = new Set(mine.filter((row) => chosen.has(row.slug)).map((row) => row.sectionId));
    // With no public topics, every visible section is a candidate.
    const candidates = own.filter((row) => row.videoId === videoId && (onTopics.size === 0 || onTopics.has(row.sectionId)));
    digest.topics = top.map(({ slug, name }) => ({ slug, name }));
    digest.highlights = candidates
      .sort((a, b) => b.seconds - a.seconds || a.startSeconds - b.startSeconds)
      .slice(0, DIGEST_SIZE)
      .sort((a, b) => a.startSeconds - b.startSeconds)
      .map((s) => s.title);
  }
  return digests;
}

export async function getVideo(input: { id: string }): Promise<VideoOutput> {
  const [video] = await db()
    .select({ ...videoColumns, description: videos.description, chapters: videos.chapters })
    .from(videos)
    .where(and(eq(videos.id, input.id), videoVisible));
  if (!video) throw new ApiError("No such video.", "NOT_FOUND");
  const rows = await visibleSections()
    .where(and(eq(sections.videoId, video.id), sectionVisible))
    .orderBy(asc(sections.startSeconds));
  const { description, chapters, ...summary } = video;
  const [sectionList, digests] = await Promise.all([withTopics(rows), videoDigests([video.id])]);
  return {
    video: { ...toVideo(summary), description, chapters, digest: digests.get(video.id)! },
    sections: sectionList,
  };
}

// catalog/section -------------------------------------------------------------

/**
 * A section for the player, with the sections around it in its stream. A
 * section that is not approved, or whose video does not show, is NOT_FOUND,
 * as if it did not exist.
 */
export async function getSection(
  input: { id: string },
  /** For tests: runs between reading the section and its neighbours. */
  between?: () => Promise<void>,
): Promise<SectionOutput> {
  // One snapshot for every read, so a video withdrawn meanwhile cannot leave
  // a visible section with its neighbours already gone.
  return db().transaction(
    async (tx) => {
      const [anchor] = await tx
        .select({ section: sectionColumns, video: videoColumns, transcript: sections.transcriptText })
        .from(sections)
        .innerJoin(videos, eq(videos.id, sections.videoId))
        .where(and(eq(sections.id, input.id), sectionVisible));
      if (!anchor) throw new ApiError("No such section.", "NOT_FOUND");
      await between?.();
      // The visible sections just before and after it: one row each way on the
      // (video_id, start_seconds) index, where a start is unique within a video.
      const sameVideo = and(eq(sections.videoId, anchor.video.id), sectionVisible);
      const before = await visibleSections(tx)
        .where(and(sameVideo, lt(sections.startSeconds, anchor.section.startSeconds)))
        .orderBy(desc(sections.startSeconds))
        .limit(1);
      const after = await visibleSections(tx)
        .where(and(sameVideo, gt(sections.startSeconds, anchor.section.startSeconds)))
        .orderBy(asc(sections.startSeconds))
        .limit(1);
      const [section, ...around] = await withTopics([anchor, ...before, ...after], tx);
      return {
        section: section!,
        previous: before.length ? around[0]! : null,
        next: after.length ? around.at(-1)! : null,
        transcript: anchor.transcript?.trim() || null,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

// catalog/stats and catalog/videos -------------------------------------------

/** How long the home page's numbers are reused: they change only when the catalog does. */
const STATS_TTL_MS = 60_000;
let stats: { at: number; value: Promise<StatsOutput> } | undefined;

export function getStats(now = Date.now()): Promise<StatsOutput> {
  if (!stats || now - stats.at >= STATS_TTL_MS) {
    const value = readStats();
    // A failed read is not kept: the next call tries again.
    value.catch(() => {
      if (stats?.value === value) stats = undefined;
    });
    stats = { at: now, value };
  }
  return stats.value;
}

/** Forgets the reused numbers. For tests. */
export function resetStats(): void {
  stats = undefined;
}

async function readStats(): Promise<StatsOutput> {
  const [[streams], [sectionTotals]] = await Promise.all([
    db()
      .select({
        streams: count(),
        totalSeconds: sql<number>`coalesce(sum(${videos.durationSeconds}), 0)::int`,
      })
      .from(videos)
      .where(and(videoVisible, eq(videos.kind, "live"))),
    db().select({ sections: count() }).from(sections).innerJoin(videos, eq(videos.id, sections.videoId)).where(sectionVisible),
  ]);
  return {
    streams: streams?.streams ?? 0,
    totalSeconds: streams?.totalSeconds ?? 0,
    sections: sectionTotals?.sections ?? 0,
  };
}

/** The outer query's video id, qualified by hand: drizzle leaves a single table's columns bare. */
const OUTER_VIDEO_ID = sql`"videos"."id"`;

export async function listVideos(input: z.output<typeof videosInputSchema>): Promise<VideosOutput> {
  const sectionCount = sql<number>`(
    select count(*)::int from ${sections}
    where ${sections.videoId} = ${OUTER_VIDEO_ID} and ${sections.status} = 'approved'
  )`;
  // One row past the page says whether more follow, without counting them.
  const rows = await db()
    .select({ ...videoColumns, sectionCount })
    .from(videos)
    .where(and(videoVisible, input.kind ? eq(videos.kind, input.kind) : undefined))
    .orderBy(sql`${videos.publishedAt} desc nulls last`, asc(videos.id))
    .limit(input.limit + 1)
    .offset(input.offset);
  const page = rows.slice(0, input.limit);
  const digests = await videoDigests(page.map((v) => v.id));
  return {
    videos: page.map(({ sectionCount: n, ...video }) => ({ ...toVideo(video), sectionCount: n, digest: digests.get(video.id)! })),
    page: { limit: input.limit, offset: input.offset, hasMore: rows.length > input.limit && nextPageReachable(input) },
  };
}
