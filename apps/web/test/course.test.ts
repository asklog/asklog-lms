import { describe, expect, it } from "vitest";
import {
  courseStats,
  lessonLength,
  lessonsOf,
  lessonState,
  moduleStatus,
  sourceStreams,
  streamName,
  streamTag,
  upNext,
} from "@/lib/course";
import { courseDetails, lessonProgress, streams } from "@/lib/fixtures";
import type { Lesson, LessonProgress } from "@/lib/types";

const course = courseDetails[0]!;
const progress = lessonProgress["postgres-in-production"]!;
const ids = (n: number[]) => n.map((i) => `lesson-${i}`);

describe("lessonsOf", () => {
  it("numbers lessons from 1 across modules", () => {
    const lessons = lessonsOf(course);
    expect(lessons).toHaveLength(14);
    expect(lessons[5]).toMatchObject({ number: 6, lesson: { id: "lesson-6" } });
  });
});

describe("upNext", () => {
  it("is the resume lesson while it is open", () => {
    expect(upNext(course, progress)?.id).toBe("lesson-6");
  });

  it("skips a resume lesson that is done and unavailable lessons", () => {
    const done = ids([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(upNext(course, { done, resume: { lessonId: "lesson-8", positionSeconds: 0 } })?.id).toBe("lesson-10");
  });

  it("is the first lesson for a new learner and undefined once all are done", () => {
    expect(upNext(course, { done: [], resume: null })?.id).toBe("lesson-1");
    const all = lessonsOf(course).map((entry) => entry.lesson.id);
    expect(upNext(course, { done: all, resume: null })).toBeUndefined();
  });
});

describe("lessonState", () => {
  it("gives every lesson one of the four states", () => {
    const next = upNext(course, progress);
    const states = lessonsOf(course).map(({ lesson }) => lessonState(lesson, progress, next));
    expect(states).toEqual([
      "done", "done", "done", "done", "done", "next",
      "todo", "todo", "unavailable", "todo", "todo", "todo", "todo", "todo",
    ]);
  });
});

describe("courseStats", () => {
  it("leaves unavailable lessons out of progress and length", () => {
    expect(courseStats(course, progress)).toEqual({
      lessons: 14,
      available: 13,
      done: 5,
      length: 8740,
      remaining: 5675,
      streams: 5,
      courseVideos: 1,
      partialLength: false,
    });
  });

  it("says when some lengths are not known, so the totals are only what is known", () => {
    const first = course.modules[0]!.lessons[0]! as Extract<Lesson, { kind: "video" }>;
    const unmeasured = { ...first, video: { ...first.video, durationSeconds: null } };
    const partial = { ...course, modules: [{ ...course.modules[0]!, lessons: [unmeasured] }] };
    expect(courseStats(partial, { done: [], resume: null })).toMatchObject({ length: 0, partialLength: true });
  });
});

describe("lessonLength", () => {
  const base = course.modules[1]!.lessons[2]! as Extract<Lesson, { kind: "section" }>;

  it("runs a section without an end to the end of its video, and is null when that is unknown too", () => {
    const toEnd = { ...base, section: { ...base.section, endSeconds: null } };
    expect(lessonLength(toEnd)).toBe(streams.nov25.durationSeconds! - base.section.startSeconds);
    const unknown = { ...toEnd, section: { ...toEnd.section, video: { ...streams.nov25, durationSeconds: null } } };
    expect(lessonLength(unknown)).toBeNull();
  });
});

describe("sourceStreams", () => {
  it("lists streams by date and merges touching spans", () => {
    const sources = sourceStreams(course);
    expect(sources.map((s) => s.video.id)).toEqual([
      streams.oct18.id,
      streams.oct23.id,
      streams.nov6.id,
      streams.nov10.id,
      streams.nov25.id,
    ]);
    const oct23 = sources[1]!;
    expect(oct23.lessons).toBe(5);
    // 2:23:10 - 2:38:45, 2:38:45 - 2:46:20 and 2:46:20 - 2:55:00 touch: one span.
    expect(oct23.spans).toEqual([
      { start: 6500, end: 7020 },
      { start: 8590, end: 10500 },
      { start: 13205, end: 13890 },
    ]);
  });
});

describe("moduleStatus", () => {
  it("says done, how many are done, or how many are unavailable", () => {
    const [why, pooling, access, running] = course.modules;
    const p: LessonProgress = progress;
    expect(moduleStatus(why!, p)).toBe("done");
    expect(moduleStatus(pooling!, p)).toBe("2 of 3");
    expect(moduleStatus(access!, p)).toBe("1 unavailable");
    expect(moduleStatus(running!, p)).toBeUndefined();
  });
});

describe("streamTag", () => {
  it("keeps the models after the bar", () => {
    expect(streamTag("Vibe coding an app like a senior engineer | Opus 5.5 🔴 LIVE")).toBe("Opus 5.5");
  });
});

describe("streamName", () => {
  const title = "Vibe coding an app like a senior engineer | Opus 5.5 🔴 LIVE";
  it("names a stream by its date and models", () => {
    expect(streamName({ title, publishedAt: "2026-12-05T16:00:00Z" })).toBe("Stream, 5 Dec · Opus 5.5");
  });
  it("leaves the date out when it is not known", () => {
    expect(streamName({ title, publishedAt: null })).toBe("Stream · Opus 5.5");
  });
});
