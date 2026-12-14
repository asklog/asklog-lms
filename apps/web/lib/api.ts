/*
 * Data for the pages, from the api at NEXT_PUBLIC_API_URL (learn-api.asklog.ai
 * by default). With NEXT_PUBLIC_SAMPLE_DATA=1 (local development, the UI-only
 * deploy) the same calls are answered from sample data (lib/sampleApi.ts), so
 * pages never know which one they read.
 */
import {
  createApiClient,
  PAGE_OFFSET_MAX,
  PAGE_SIZE_MAX,
  type CallApi,
  type CourseInput,
  type CourseOutput,
  type CourseProgressOutput,
  type CoursesOutput,
  type ProgressCourseInput,
  type ProgressMarkInput,
  type ProgressMarkOutput,
  type ProgressPositionInput,
  type SearchInput,
  type SearchOutput,
  type SectionInput,
  type SectionOutput,
  type StatsOutput,
  type TopicInput,
  type TopicOutput,
  type TopicsOutput,
  type VideoInput,
  type VideoOutput,
  type VideosInput,
  type VideosOutput,
} from "@asklog-lms/contracts";
import {
  nextOffset,
  refineHits,
  searchResponse,
  toCategories,
  toCourse,
  toCourseDetail,
  toSection,
  toSectionDetail,
  toStream,
  toTopic,
  toVideo,
} from "./catalog";
import { authClient } from "./auth";
import { sampleApi } from "./sampleApi";
import { API_URL as SITE_API_URL, SAMPLE_DATA } from "./site";
import type {
  Category,
  CourseDetail,
  CourseProgress,
  CourseSummary,
  LessonProgress,
  SectionDetail,
  Overview,
  SearchQuery,
  SearchHit,
  SearchResponse,
  SectionPage,
  Stream,
  StreamDetail,
  TopicDetail,
} from "./types";

export interface Viewer {
  /** The account's id: data loaded for one account is never shown to another. */
  id: string;
  name: string;
}

export interface Api {
  /** The headline counts. */
  overview(): Promise<Overview>;
  categories(): Promise<Category[]>;
  topic(slug: string): Promise<TopicDetail | null>;
  /** A topic's sections from `offset` (the previous page's `nextOffset`). */
  topicSections(slug: string, offset: number): Promise<SectionPage>;
  courses(): Promise<CourseSummary[]>;
  /** Live streams, newest first; a page shorter than `limit` is the last. */
  streams(options: { limit: number; offset?: number }): Promise<Stream[]>;
  stream(id: string): Promise<StreamDetail | null>;
  /** Matches for the query, from `offset` in the ranked list (the previous answer's `nextOffset`). */
  search(query: SearchQuery, offset?: number): Promise<SearchResponse>;
  /** The signed-in learner, or null when signed out. */
  viewer(): Promise<Viewer | null>;
  /** The signed-in learner's courses, most recent first. */
  progress(): Promise<CourseProgress[]>;
  /** Ids of the sections the signed-in learner has watched. */
  watched(): Promise<string[]>;
  /** A course with its modules and lessons, or null when there is no such published course. */
  course(slug: string): Promise<CourseDetail | null>;
  /** The signed-in learner's lessons done in a course, and where to resume; empty when signed out. */
  courseProgress(slug: string): Promise<LessonProgress>;
  /** A section with its transcript, or null when there is no such section to show. */
  section(id: string): Promise<SectionDetail | null>;
  /**
   * Sets a course lesson done, or not done, and answers whether it is done as
   * the api stored it: pages show that answer, not what they asked for.
   * Needs a signed-in learner.
   */
  markLesson(lessonId: string, done: boolean): Promise<boolean>;
  /** Saves where the learner is in a lesson, in seconds from the start of its video. Needs a signed-in learner. */
  saveLessonPosition(lessonId: string, positionSeconds: number): Promise<void>;
}

/** Enough matches for a screenful, and the most catalog pages one search reads for them. */
const SEARCH_BATCH = 20;
const SEARCH_PAGES = 4;

export const API_URL = SITE_API_URL.replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    /** The envelope's errorCode, or "unreachable" when no usable answer came. */
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

// Catalog calls need no account; the learner's own data travels with the
// sign-in cookie.
const publicCall = createApiClient({ baseUrl: API_URL, credentials: "omit" });
const signedInCall = createApiClient({ baseUrl: API_URL, credentials: "include" });

async function call<T>(fn: string, input: object = {}, client: CallApi = publicCall): Promise<T> {
  const result = await client<T>(fn, input);
  if (result.ok) return result.output;
  throw new ApiError(result.code ?? result.kind, result.message);
}

/** A record that may not exist: null for NOT_FOUND, the error otherwise. */
async function maybe<T>(fn: string, input: object): Promise<T | null> {
  try {
    return await call<T>(fn, input);
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") return null;
    throw error;
  }
}

/**
 * The signed-in learner's data. Signed out reads as empty, not as a failure,
 * and so does a function the api does not offer yet (UNKNOWN_FUNCTION), so
 * pages fall back to their signed-out view instead of an error.
 */
async function mine<T>(fn: string, empty: T, input: object = {}): Promise<T> {
  try {
    return await call<T>(fn, input, signedInCall);
  } catch (error) {
    if (error instanceof ApiError && (error.code === "UNAUTHENTICATED" || error.code === "UNKNOWN_FUNCTION")) {
      return empty;
    }
    throw error;
  }
}

const rpcApi: Api = {
  overview: () => call<StatsOutput>("catalog/stats"),
  streams: async ({ limit, offset }) => {
    const out = await call<VideosOutput>("catalog/videos", {
      kind: "live",
      limit,
      ...(offset !== undefined && { offset }),
    } satisfies VideosInput);
    return out.videos.map((v) => ({ ...toVideo(v), sectionCount: v.sectionCount, digest: v.digest }));
  },
  categories: async () => toCategories(await call<TopicsOutput>("catalog/topics")),
  topic: async (slug) => {
    const out = await maybe<TopicOutput>("catalog/topic", { slug, limit: PAGE_SIZE_MAX } satisfies TopicInput);
    return out && toTopic(out);
  },
  topicSections: async (slug, offset) => {
    const out = await call<TopicOutput>("catalog/topic", { slug, limit: PAGE_SIZE_MAX, offset } satisfies TopicInput);
    return { sections: out.sections.map(toSection), nextOffset: nextOffset(out.sectionsPage, out.sections.length) };
  },
  courses: async () => (await call<CoursesOutput>("catalog/courses")).courses.map(toCourse),
  stream: async (id) => {
    const out = await maybe<VideoOutput>("catalog/video", { id } satisfies VideoInput);
    return out && toStream(out);
  },
  search: async (query, from = 0) => {
    // Length and date filter after the api ranks, so a page may hold few
    // matches: read on until there are enough to show, or nothing is left.
    const found: SearchHit[] = [];
    let offset = from;
    let more = true;
    for (let pages = 0; more && found.length < SEARCH_BATCH && pages < SEARCH_PAGES; pages++) {
      if (offset > PAGE_OFFSET_MAX) {
        more = false;
        break;
      }
      const out = await call<SearchOutput>("catalog/search", {
        query: query.q,
        ...(query.level && { level: query.level }),
        limit: PAGE_SIZE_MAX,
        offset,
      } satisfies SearchInput);
      found.push(...refineHits(query, out));
      offset += out.results.length;
      more = out.page.hasMore && out.results.length > 0;
    }
    return searchResponse(query, found, more ? offset : null);
  },
  viewer: async () => {
    // The session lives with sign-in (/auth on the api), not the functions.
    const { data, error } = await authClient.getSession();
    if (data) return { id: data.user.id, name: data.user.name || data.user.email };
    // No session, or an expired one (401), is signed out; anything else is not known.
    if (!error || error.status === 401) return null;
    throw new ApiError("unreachable", "Could not check who is signed in.");
  },
  // One course's progress is progress/course; the list across courses is not offered yet.
  progress: () => mine<CourseProgress[]>("progress/courses", []),
  watched: () => mine<string[]>("progress/watched", []),
  course: async (slug) => {
    const out = await maybe<CourseOutput>("catalog/course", { slug } satisfies CourseInput);
    return out && toCourseDetail(out);
  },
  courseProgress: (slug) =>
    mine<CourseProgressOutput>("progress/course", { done: [], resume: null }, { slug } satisfies ProgressCourseInput),
  section: async (id) => {
    try {
      const out = await maybe<SectionOutput>("catalog/section", { id } satisfies SectionInput);
      return out && toSectionDetail(out);
    } catch (error) {
      // A link whose id is not a catalog id (mistyped, or cut short) has nothing to play.
      if (error instanceof ApiError && error.code === "INVALID_INPUT") return null;
      throw error;
    }
  },
  markLesson: async (lessonId, done) => {
    const out = await call<ProgressMarkOutput>("progress/mark", { lessonId, done } satisfies ProgressMarkInput, signedInCall);
    return out.done;
  },
  saveLessonPosition: async (lessonId, positionSeconds) => {
    const input = { lessonId, positionSeconds: Math.floor(positionSeconds) } satisfies ProgressPositionInput;
    await call("progress/position", input, signedInCall);
  },
};

export const api: Api = SAMPLE_DATA ? sampleApi : rpcApi;
