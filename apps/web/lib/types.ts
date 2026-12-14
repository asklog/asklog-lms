/**
 * The learner-facing data model (vision.md, "Data model"), as the web app
 * reads it from the api. Field names follow the api's schema; these stand in
 * until packages/contracts carries the api's response types. Times are in
 * seconds, dates are ISO strings.
 */

export type Level = "beginner" | "intermediate" | "advanced";

export interface Video {
  id: string;
  /** The YouTube video id. */
  externalId: string;
  title: string;
  /** A live stream archive, or an upload such as a course video; null until known. */
  kind: "live" | "upload" | null;
  /** Null until the ingest has the video's details. */
  publishedAt: string | null;
  /** Unknown until the ingest has the video's details. */
  durationSeconds: number | null;
  viewCount?: number;
}

export interface TopicRef {
  slug: string;
  name: string;
}

/** The core unit: a part of a video with a start and an end. */
export interface Section {
  id: string;
  video: Video;
  startSeconds: number;
  /** Null for the last chapter of a video: it runs to the video's end. */
  endSeconds: number | null;
  title: string;
  summary?: string | null;
  /** Null until the streamer sets it. */
  level: Level | null;
  topics: TopicRef[];
  /** The streamer's "best explanation" flag. */
  isPick?: boolean;
}

/** The transcript line that matched a search, with the words to mark. */
/** The passage that matched a search, split into parts with the matched words marked. */
export interface Quote {
  /** When the passage is said, if it came from the transcript. */
  at: number | null;
  parts: { text: string; matched: boolean }[];
}

export type WatchState = "now" | "watched" | "unwatched";

export type LessonState = "done" | "next" | "todo" | "unavailable";

/** A topic with its category, for topic pages and the topic card in search. */
export interface TopicSummary extends TopicRef {
  description: string;
  /** Null for a topic not filed under a category yet. */
  category: TopicRef | null;
  sectionCount: number;
  totalSeconds: number;
}

/** A category and its topics, for "Browse by topic". */
export interface Category extends TopicRef {
  topics: TopicRef[];
}

export interface CourseSummary {
  slug: string;
  title: string;
  /** One line on what the course covers. */
  summary: string;
  level: Level | null;
  /** The cover: a YouTube video's thumbnail, or an image of its own. */
  coverVideoId: string | null;
  coverUrl?: string | null;
  lessonCount: number;
  durationSeconds: number | null;
  streamCount: number;
  videoCount: number;
  /** Lesson counts per module, in order. */
  modules: { title: string; lessonCount: number }[];
}

/** What the signed-in learner has done in a course. */
export interface CourseProgress {
  slug: string;
  /** Lessons done per module, in order. */
  doneByModule: number[];
  done: number;
  /** Lessons that count: unavailable ones do not. */
  total: number;
  next?: {
    id: string;
    number: number;
    title: string;
    module: string;
    kind: "section" | "video";
    videoId: string;
    publishedAt: string | null;
    startSeconds?: number;
    endSeconds?: number | null;
    durationSeconds: number | null;
  };
}

/** A stream and how many of its sections are approved. */
/**
 * What a stream is about, from its own sections: the channel gives every
 * stream the same YouTube title and description, so pages show this instead.
 */
export interface StreamDigest {
  /** Its most distinctive topics, up to three. */
  topics: TopicRef[];
  /** Titles of its longest sections on those topics (or, with none yet, of all its sections), in play order; up to three. */
  highlights: string[];
}

export interface Stream extends Video {
  sectionCount: number;
  /** Where the api sends it (the stream lists and a stream's page). */
  digest?: StreamDigest;
}

/** A stream with its sections, in order. */
export interface StreamDetail extends Stream {
  /** Chapters from the video's YouTube description, in order. */
  chapters: Chapter[];
  sections: Section[];
}

export interface Overview {
  streams: number;
  totalSeconds: number;
  sections: number;
}

export interface SearchHit {
  section: Section;
  quote: Quote;
}

export type LengthFilter = "any" | "short" | "medium" | "long";
export type TimeFilter = "any" | "month" | "quarter" | "year";
export type SearchSort = "best" | "newest" | "shortest";

export interface SearchQuery {
  q: string;
  level?: Level;
  length?: LengthFilter;
  time?: TimeFilter;
  sort?: SearchSort;
}

export interface SearchResponse {
  query: string;
  total: number;
  streamCount: number;
  totalSeconds: number;
  hits: SearchHit[];
  /** The topic the query is about, when there is one. */
  topic?: TopicSummary;
  /** The course that covers that topic. */
  course?: CourseSummary;
  related: string[];
  /** Close searches when nothing matched. */
  suggestions: string[];
  /** Where the next page of matches starts, or null when these are all of them. */
  nextOffset: number | null;
}

/** A section's place in a topic's "learn it in order" ladder. */
export interface LadderStep {
  stage: "start" | "build" | "deeper";
  section: Section;
}

export interface TopicDetail extends TopicSummary {
  prerequisites: TopicRef[];
  related: TopicRef[];
  streamCount: number;
  lastCoveredAt: string | null;
  streams: Stream[];
  ladder: LadderStep[];
  /** The first page of the topic's sections, newest stream first (`sectionCount` in all). */
  sections: Section[];
  /** Where the next page of `sections` starts (`Api.topicSections`), or null when they are all here. */
  sectionsNextOffset: number | null;
  courses: CourseSummary[];
}

/** A further page of a topic's sections. */
export interface SectionPage {
  sections: Section[];
  nextOffset: number | null;
}

/** A chapter from a video's YouTube description. */
export interface Chapter {
  startSeconds: number;
  title: string;
}

interface LessonBase {
  id: string;
  title: string;
}

/** A course lesson cut from a stream: the section plays from its start to its end. */
export interface SectionLesson extends LessonBase {
  kind: "section";
  section: Section;
}

/** A course lesson that is a whole YouTube video made for the course. */
export interface VideoLesson extends LessonBase {
  kind: "video";
  video: Video;
  chapters: Chapter[];
  summary: string | null;
  level: Level | null;
  /** The stream the video was cut from, if it was. */
  cutFrom?: Video;
}

/**
 * A lesson that cannot play: its video went private or was removed, or its
 * section is hidden. Nothing about its source is known (an unlisted video's id
 * would open it).
 */
export interface UnavailableLesson extends LessonBase {
  kind: "unavailable";
  /** Why, in words: "the video was removed from YouTube". */
  reason: string;
}

export type Lesson = SectionLesson | VideoLesson | UnavailableLesson;
export type PlayableLesson = SectionLesson | VideoLesson;

export interface CourseModule {
  id: string;
  title: string;
  lessons: Lesson[];
}

/** A course with its lessons, for the course page and the player. */
export interface CourseDetail extends Omit<CourseSummary, "modules"> {
  /** The subject in a few words, for breadcrumbs: "Postgres in production". The title when not set. */
  shortTitle?: string;
  /** One or two sentences: what the course teaches. */
  goal: string;
  /** The level a learner reaches, when the course spans more than one. */
  levelTo?: Level;
  publishedAt: string;
  /** Set when the course changed after it was published. */
  updatedAt?: string;
  /** What a learner has at the end; empty when the streamer has not listed them. */
  outcomes: string[];
  modules: CourseModule[];
}

/** What the signed-in learner has done in one course's lessons (`progress/course`). */
export interface LessonProgress {
  done: string[];
  /**
   * The lesson to resume and where in it, in seconds from the start of its
   * video (not of the lesson). Null when there is none to resume.
   */
  resume: { lessonId: string; positionSeconds: number } | null;
}

/** A line of a section's transcript. */
export interface TranscriptLine {
  startSeconds: number;
  text: string;
}

/**
 * A section's transcript: lines with times (each plays from its moment),
 * plain text when no times are known, or none at all.
 */
export type SectionTranscript =
  | { kind: "lines"; lines: TranscriptLine[] }
  | { kind: "text"; text: string }
  | { kind: "none" };

/** A section with what the player shows under it. */
export interface SectionDetail extends Section {
  transcript: SectionTranscript;
  /** The visible sections just before and after it in its stream. */
  previous: Section | null;
  next: Section | null;
}
