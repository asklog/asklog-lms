/*
 * The api, answered from lib/fixtures.ts. Search is a plain word match over
 * titles, topics and transcript lines; the api ranks for real.
 */
import {
  categories,
  courseDetails,
  courses,
  lessonProgress,
  transcripts,
  overview,
  progress,
  sections,
  streams,
  topicDescriptions,
  topicRefs,
  viewer,
  watched,
} from "./fixtures";
import type { FixtureSection } from "./fixtures";
import { highlight } from "@asklog-lms/design";
import { newestFirst, sectionLength } from "./sections";
import type { Api } from "./api";
import type {
  LadderStep,
  LessonProgress,
  SearchQuery,
  SearchResponse,
  Section,
  Stream,
  StreamDigest,
  TopicDetail,
  TopicRef,
  TopicSummary,
} from "./types";

const DAY = 86_400_000;
/** The fixtures' "now": the day after the latest stream. */
const NOW = Date.parse("2026-12-06");

const LENGTHS = { any: [0, Infinity], short: [0, 600], medium: [600, 1200], long: [1200, Infinity] } as const;
const TIMES = { any: Infinity, month: 31, quarter: 92, year: 366 } as const;

function words(q: string): string[] {
  return q
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1)
    .map((w) => w.replace(/s$/, ""));
}

function score(s: FixtureSection, terms: string[]): number {
  const title = s.title.toLowerCase();
  const line = s.line.text.toLowerCase();
  const topics = s.topics.map((t) => t.name.toLowerCase()).join(" ");
  let total = 0;
  for (const w of terms) {
    const hit = (text: string) => new RegExp(`\\b${w}`, "u").test(text);
    const found = [hit(title) && 3, hit(topics) && 2, hit(line) && 1].filter(Boolean) as number[];
    if (found.length === 0) return 0;
    total += found.reduce((a, b) => a + b, 0);
  }
  // A pick ranks higher among matches; it never makes a section match.
  if (total === 0) return 0;
  return total + (s.isPick ? 2 : 0);
}

function stripLine(s: FixtureSection): Section {
  const { line: _line, ...section } = s;
  return section;
}

function summary(slug: string): TopicSummary | undefined {
  const category = categories.find((c) => c.topics.some((t) => t.slug === slug));
  const ref = Object.values(topicRefs).find((t) => t.slug === slug);
  if (!ref || !category) return undefined;
  const covered = sections.filter((s) => s.topics.some((t) => t.slug === slug));
  return {
    ...ref,
    description: topicDescriptions[slug] ?? `Every section that teaches ${ref.name}, from the streams.`,
    category: { slug: category.slug, name: category.name },
    sectionCount: covered.length,
    totalSeconds: covered.reduce((n, s) => n + (sectionLength(s) ?? 0), 0),
  };
}

function search({ q, level, length = "any", time = "any", sort = "best" }: SearchQuery): SearchResponse {
  const terms = words(q);
  const [min, max] = LENGTHS[length];
  const since = NOW - TIMES[time] * DAY;
  const scored = sections
    .map((s) => ({ s, score: score(s, terms) }))
    .filter(({ s, score }) => {
      const len = (sectionLength(s) ?? 0);
      return (
        score > 0 &&
        (!level || s.level === level) &&
        len >= min &&
        len < max &&
        (since === -Infinity || Date.parse(s.video.publishedAt ?? "") >= since)
      );
    });
  scored.sort((a, b) => {
    if (sort === "newest") return newestFirst(a.s.video.publishedAt, b.s.video.publishedAt);
    if (sort === "shortest") return (sectionLength(a.s) ?? 0) - (sectionLength(b.s) ?? 0);
    return b.score - a.score || newestFirst(a.s.video.publishedAt, b.s.video.publishedAt);
  });
  const hits = scored.map(({ s }) => ({
    section: stripLine(s),
    quote: {
      at: s.line.at,
      parts: highlight(s.line.text, terms).map((p) => ({ text: p.text, matched: p.match })),
    },
  }));
  const topicSlug = Object.values(topicRefs).find((t) => terms.some((w) => t.name.toLowerCase().startsWith(w)))?.slug;
  const topic = topicSlug ? summary(topicSlug) : undefined;
  const course = topic ? courses.find((c) => c.slug === "postgres-in-production" && topic.category?.slug === "databases") : undefined;
  return {
    query: q,
    total: hits.length,
    streamCount: new Set(hits.map((h) => h.section.video.id)).size,
    totalSeconds: hits.reduce((n, h) => n + (sectionLength(h.section) ?? 0), 0),
    hits,
    topic,
    course,
    related: topic?.slug === "postgres" ? ["pgbouncer pool modes", "serverless postgres", "rbac vs rls", "load testing"] : [],
    suggestions: hits.length === 0 ? ["k3s on a vps", "why i skip aws managed services"] : [],
    nextOffset: null,
  };
}

const LADDER: [LadderStep["stage"], string][] = [
  ["start", "oct23-own-server"],
  ["start", "oct23-serverless"],
  ["build", "oct23-pgbouncer"],
  ["build", "oct23-pool-modes"],
  ["build", "nov25-too-many"],
  ["deeper", "oct18-rbac"],
  ["deeper", "nov6-regions"],
];

function topic(slug: string): TopicDetail | null {
  const base = summary(slug);
  if (!base) return null;
  const covered = sections
    .filter((s) => s.topics.some((t) => t.slug === slug))
    .sort((a, b) => newestFirst(a.video.publishedAt, b.video.publishedAt) || a.startSeconds - b.startSeconds);
  const byStream = new Map<string, Stream>();
  for (const s of covered) {
    const known = byStream.get(s.video.id);
    byStream.set(s.video.id, { ...(s.video as Stream), sectionCount: (known?.sectionCount ?? 0) + 1 });
  }
  const ladder =
    slug === "postgres"
      ? LADDER.flatMap(([stage, id]) => {
          const s = covered.find((c) => c.id === id);
          return s ? [{ stage, section: stripLine(s) }] : [];
        })
      : covered.slice(0, 5).map((s, i) => ({ stage: i < 1 ? "start" : i < 4 ? "build" : "deeper", section: stripLine(s) }) as LadderStep);
  return {
    ...base,
    prerequisites: slug === "postgres" ? [topicRefs.sqlBasics, topicRefs.docker, topicRefs.vps] : [],
    related: slug === "postgres" ? [topicRefs.pgbouncer, topicRefs.migrations, topicRefs.rbac, topicRefs.k3s, topicRefs.serverless] : [],
    streamCount: byStream.size,
    lastCoveredAt: covered[0]?.video.publishedAt ?? "",
    streams: [...byStream.values()],
    ladder,
    sections: covered.map(stripLine),
    sectionsNextOffset: null,
    courses: slug === "postgres" ? courses.filter((c) => c.slug !== "agents-as-one-team") : [],
  };
}

/** A sample stream's digest, as the api derives one: its longest sections, and their most common topics. */
function digestOf(streamId: string): StreamDigest {
  const own = sections.filter((s) => s.video.id === streamId);
  const longest = [...own].sort((a, b) => (sectionLength(b) ?? 0) - (sectionLength(a) ?? 0)).slice(0, 3);
  const counts = new Map<string, { topic: TopicRef; n: number }>();
  for (const topic of longest.flatMap((s) => s.topics)) {
    counts.set(topic.slug, { topic, n: (counts.get(topic.slug)?.n ?? 0) + 1 });
  }
  return {
    topics: [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 3).map((c) => c.topic),
    highlights: longest.sort((a, b) => a.startSeconds - b.startSeconds).map((s) => s.title),
  };
}

const allStreams = Object.values(streams)
  .sort((a, b) => newestFirst(a.publishedAt, b.publishedAt))
  .map((s) => ({ ...s, digest: digestOf(s.id) }));

export const sampleApi: Api = {
  overview: async () => overview,
  categories: async () => categories,
  topic: async (slug) => topic(slug),
  courses: async () => courses,
  topicSections: async (slug, offset) => ({ sections: topic(slug)?.sections.slice(offset) ?? [], nextOffset: null }),
  streams: async ({ limit, offset = 0 }) => allStreams.slice(offset, offset + limit),
  stream: async (id) => {
    const found = allStreams.find((s) => s.id === id);
    if (!found) return null;
    return {
      ...found,
      chapters: [],
      sections: sections.filter((s) => s.video.id === id).map(stripLine),
    };
  },
  search: async (query) => search(query),
  viewer: async () => ({ id: "sample", ...viewer }),
  progress: async () => progress,
  watched: async () => watched,
  course: async (slug) => courseDetails.find((c) => c.slug === slug) ?? null,
  courseProgress: async (slug) => lessonProgress[slug] ?? { done: [], resume: null },
  section: async (id) => {
    const found = sections.find((s) => s.id === id);
    if (!found) return null;
    const stream = sections.filter((s) => s.video.id === found.video.id).sort((a, b) => a.startSeconds - b.startSeconds);
    const at = stream.indexOf(found);
    const lines = transcripts[id];
    return {
      ...stripLine(found),
      transcript: lines?.length ? { kind: "lines", lines } : { kind: "none" },
      previous: at > 0 ? stripLine(stream[at - 1]!) : null,
      next: at < stream.length - 1 ? stripLine(stream[at + 1]!) : null,
    };
  },
  // The sample learner's progress changes for the page's lifetime only.
  markLesson: async (lessonId, done) => {
    const [slug, progress] = progressOf(lessonId);
    const rest = progress.done.filter((id) => id !== lessonId);
    lessonProgress[slug] = { ...progress, done: done ? [...rest, lessonId] : rest };
    return done;
  },
  saveLessonPosition: async (lessonId, positionSeconds) => {
    const [slug, progress] = progressOf(lessonId);
    lessonProgress[slug] = { ...progress, resume: { lessonId, positionSeconds: Math.floor(positionSeconds) } };
  },
};

/** The sample progress of the course a lesson is in. */
function progressOf(lessonId: string): [string, LessonProgress] {
  const course = courseDetails.find((c) => c.modules.some((m) => m.lessons.some((l) => l.id === lessonId)));
  if (!course) throw new Error(`No sample course has lesson ${lessonId}`);
  return [course.slug, lessonProgress[course.slug] ?? { done: [], resume: null }];
}
