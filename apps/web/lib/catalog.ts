/*
 * The catalog functions' answers (@asklog-lms/contracts) turned into what the
 * pages draw (lib/types.ts). Anything the api does not send yet (a section
 * count per stream, the course's modules) is left out rather than invented.
 */
import { PAGE_OFFSET_MAX, type Page } from "@asklog-lms/contracts";
import type {
  CourseOutput,
  CourseSummary as CatalogCourse,
  Lesson as CatalogLesson,
  LessonUnavailableReason,
  SearchOutput,
  SectionOutput,
  SectionSummary,
  TopicOutput,
  TopicsOutput,
  VideoOutput,
  VideoSummary,
} from "@asklog-lms/contracts";
import { newestFirst, sectionLength } from "./sections";
import type {
  Category,
  CourseDetail,
  CourseSummary,
  LadderStep,
  LengthFilter,
  Lesson,
  SearchHit,
  SearchQuery,
  SearchResponse,
  Section,
  SectionDetail,
  Stream,
  StreamDetail,
  TimeFilter,
  TopicDetail,
  Video,
} from "./types";

export function toVideo(v: VideoSummary): Video {
  return {
    id: v.id,
    externalId: v.externalId,
    title: v.title,
    kind: v.kind,
    publishedAt: v.publishedAt,
    durationSeconds: v.durationSeconds,
  };
}

export function toSection(s: SectionSummary): Section {
  return {
    id: s.id,
    video: toVideo(s.video),
    startSeconds: s.startSeconds,
    endSeconds: s.endSeconds,
    title: s.title,
    summary: s.summary,
    level: s.level,
    topics: s.topics,
    isPick: s.isPick,
  };
}

export function toCourse(c: CatalogCourse): CourseSummary {
  return {
    slug: c.slug,
    title: c.title,
    summary: c.goal,
    level: c.level,
    coverVideoId: null,
    coverUrl: c.coverUrl,
    lessonCount: c.lessonCount,
    durationSeconds: c.totalSeconds,
    streamCount: c.streamCount,
    videoCount: 0,
    modules: [],
  };
}

/** catalog/section as the player reads it. The api's transcripts are plain text, without times. */
export function toSectionDetail(out: SectionOutput): SectionDetail {
  return {
    ...toSection(out.section),
    transcript: out.transcript ? { kind: "text", text: out.transcript } : { kind: "none" },
    previous: out.previous && toSection(out.previous),
    next: out.next && toSection(out.next),
  };
}

/** Why a lesson cannot play, as the course page says it after "Unavailable: ". */
const UNAVAILABLE: Record<LessonUnavailableReason, string> = {
  removed: "the video was removed from YouTube",
  unlisted: "the video is no longer public on YouTube",
  not_embeddable: "the video can no longer be played here",
  not_ready: "the video is not ready yet",
  other_channel: "the video is on another channel",
  hidden: "hidden by the streamer",
};

function toLesson(l: CatalogLesson): Lesson {
  const title = l.title ?? "Untitled lesson";
  if (!l.available || !l.video) {
    return { kind: "unavailable", id: l.id, title, reason: UNAVAILABLE[l.unavailableReason ?? "hidden"] };
  }
  const video = toVideo(l.video);
  if (l.kind === "video") return { kind: "video", id: l.id, title, video, chapters: [], summary: null, level: null };
  return {
    kind: "section",
    id: l.id,
    title,
    section: {
      id: l.sectionId ?? l.id,
      video,
      startSeconds: l.startSeconds ?? 0,
      endSeconds: l.endSeconds,
      title,
      level: null,
      topics: [],
    },
  };
}

/**
 * catalog/course as the course page draws it. The api does not send outcomes,
 * a short title or chapters yet; the page leaves those out.
 */
export function toCourseDetail(out: CourseOutput): CourseDetail {
  const modules = out.modules.map((m) => ({ id: m.id, title: m.title, lessons: m.lessons.map(toLesson) }));
  const lessons = modules.flatMap((m) => m.lessons);
  const cover = lessons.find((l) => l.kind !== "unavailable");
  const { course } = out;
  return {
    ...toCourse(course),
    coverVideoId: course.coverUrl || !cover ? null : (cover.kind === "section" ? cover.section.video : cover.video).externalId,
    goal: course.description || course.goal,
    publishedAt: course.publishedAt,
    videoCount: lessons.filter((l) => l.kind === "video").length,
    outcomes: [],
    modules,
  };
}

const LENGTHS: Record<LengthFilter, [number, number]> = {
  any: [0, Infinity],
  short: [0, 600],
  medium: [600, 1200],
  long: [1200, Infinity],
};
const DAYS: Record<TimeFilter, number> = { any: Infinity, month: 31, quarter: 92, year: 366 };

/**
 * One page of catalog/search as the page's hits. catalog/search ranks and
 * filters by level; length and date filter here, so a page can yield fewer
 * hits than it had rows (lib/api.ts reads on until it has enough).
 */
export function refineHits(query: SearchQuery, out: SearchOutput, now = Date.now()): SearchHit[] {
  const [min, max] = LENGTHS[query.length ?? "any"];
  const since = now - DAYS[query.time ?? "any"] * 86_400_000;
  return out.results
    .map((r) => ({ section: toSection(r.section), quote: { at: null, parts: r.match } }))
    .filter(({ section }) => {
      const length = sectionLength(section);
      const inLength = length === null ? min === 0 && max === Infinity : length >= min && length < max;
      const published = section.video.publishedAt ? Date.parse(section.video.publishedAt) : null;
      const inTime = since === -Infinity || (published !== null && published >= since);
      return inLength && inTime;
    });
}

/** The hits found so far as a response: ordered as asked, with their counts and where more start. */
export function searchResponse(query: SearchQuery, found: SearchHit[], nextOffset: number | null): SearchResponse {
  const hits = [...found];
  if (query.sort === "newest") hits.sort((a, b) => newestFirst(a.section.video.publishedAt, b.section.video.publishedAt));
  if (query.sort === "shortest") {
    hits.sort((a, b) => (sectionLength(a.section) ?? Infinity) - (sectionLength(b.section) ?? Infinity));
  }
  return {
    query: query.q,
    total: hits.length,
    streamCount: new Set(hits.map((h) => h.section.video.id)).size,
    totalSeconds: hits.reduce((n, h) => n + (sectionLength(h.section) ?? 0), 0),
    hits,
    related: [],
    suggestions: [],
    nextOffset,
  };
}

/** The group for public topics not filed under a category yet, last in the list. */
export const OTHER_CATEGORY = { slug: "uncategorized", name: "Other topics" } as const;
/** The one group when no topic is filed under a category yet: "other" than nothing reads wrong. */
export const ALL_CATEGORY = { slug: "all", name: "All topics" } as const;

/**
 * Categories in the streamer's order, each with its topics by name; uncategorized topics go under
 * "Other topics", or under "All topics" when none is filed yet.
 */
export function toCategories(out: TopicsOutput): Category[] {
  const known = new Set(out.categories.map((c) => c.slug));
  const ref = ({ slug, name }: { slug: string; name: string }) => ({ slug, name });
  const filed = [...out.categories]
    .sort((a, b) => a.position - b.position)
    .map((c) => ({
      slug: c.slug,
      name: c.name,
      topics: out.topics.filter((t) => t.category?.slug === c.slug).map(ref),
    }));
  const other = out.topics.filter((t) => !t.category || !known.has(t.category.slug)).map(ref);
  const anyFiled = filed.some((c) => c.topics.length > 0);
  return [...filed, { ...(anyFiled ? OTHER_CATEGORY : ALL_CATEGORY), topics: other }].filter((c) => c.topics.length > 0);
}

/**
 * The ladder comes as one ordered list; the page names its stages: the first
 * step starts here, the last third goes deeper, the rest build on it.
 */
export function ladderStages(sections: Section[]): LadderStep[] {
  const deeperFrom = Math.max(1, Math.ceil((sections.length * 2) / 3));
  return sections.map((section, i) => ({
    stage: i === 0 ? "start" : i >= deeperFrom ? "deeper" : "build",
    section,
  }));
}

/** The streams among a topic's sections, newest first, with how many of those sections each holds. */
/** The streams behind a page of sections: what an api from before `streams` leaves the strip with. */
function streamsOf(sections: Section[]): Stream[] {
  const byVideo = new Map<string, Stream>();
  for (const s of sections) {
    const known = byVideo.get(s.video.id);
    byVideo.set(s.video.id, { ...s.video, sectionCount: (known?.sectionCount ?? 0) + 1 });
  }
  return [...byVideo.values()].sort((a, b) => newestFirst(a.publishedAt, b.publishedAt));
}

/** Where the page after this one starts, or null when there is none the api will serve. */
export function nextOffset(page: Page, received: number): number | null {
  const next = page.offset + received;
  return page.hasMore && received > 0 && next <= PAGE_OFFSET_MAX ? next : null;
}

export function toTopic(out: TopicOutput): TopicDetail {
  const sections = out.sections.map(toSection);
  return {
    slug: out.topic.slug,
    name: out.topic.name,
    description: out.topic.description ?? "",
    category: out.topic.category,
    sectionCount: out.stats.sections,
    totalSeconds: out.stats.totalSeconds,
    prerequisites: out.prerequisites,
    related: out.related,
    streamCount: out.stats.videos,
    lastCoveredAt: out.stats.lastCoveredAt,
    // Every stream behind the topic; an older api sends none, so the page's own sections stand in.
    streams: out.streams?.map((v) => ({ ...toVideo(v), sectionCount: v.sectionCount })) ?? streamsOf(sections),
    ladder: ladderStages(out.ladder.map(toSection)),
    sections,
    sectionsNextOffset: nextOffset(out.sectionsPage, out.sections.length),
    courses: out.courses.map(toCourse),
  };
}

export function toStream(out: VideoOutput): StreamDetail {
  return {
    ...toVideo(out.video),
    sectionCount: out.sections.length,
    digest: out.video.digest,
    chapters: out.video.chapters.map(({ startSeconds, title }) => ({ startSeconds, title })),
    sections: out.sections.map(toSection),
  };
}
