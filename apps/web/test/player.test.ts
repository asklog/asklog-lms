import { describe, expect, it } from "vitest";
import { courseDetails, sections } from "@/lib/fixtures";
import { chapterSegments, currentIndex, lessonPlace, nextInStream, startTime } from "@/lib/player";

const course = courseDetails[0]!;

/** A lesson of the sample course that can play. */
function playableLesson(module: number, index: number) {
  const lesson = course.modules[module]!.lessons[index]!;
  if (lesson.kind === "unavailable") throw new Error("the sample lesson cannot play");
  return lesson;
}

const lines = [
  { startSeconds: 100, text: "a" },
  { startSeconds: 160, text: "b" },
  { startSeconds: 220, text: "c" },
];

describe("currentIndex", () => {
  it("is the last line that has started", () => {
    expect(currentIndex(lines, 90)).toBe(-1);
    expect(currentIndex(lines, 100)).toBe(0);
    expect(currentIndex(lines, 219)).toBe(1);
    expect(currentIndex(lines, 5000)).toBe(2);
  });
});

describe("chapterSegments", () => {
  const chapters = [
    { startSeconds: 119, title: "Second" },
    { startSeconds: 0, title: "Intro" },
    { startSeconds: 162, title: "Third" },
  ];

  it("runs each chapter to the next and marks now and watched", () => {
    expect(chapterSegments(chapters, 470, 170, 170)).toEqual([
      { id: "0", start: 0, end: 119, title: "Intro", state: "watched" },
      { id: "119", start: 119, end: 162, title: "Second", state: "watched" },
      { id: "162", start: 162, end: 470, title: "Third", state: "now" },
    ]);
  });

  it("leaves chapters ahead of the furthest point not watched", () => {
    const states = chapterSegments(chapters, 470, 10, 10).map((s) => s.state);
    expect(states).toEqual(["now", "unwatched", "unwatched"]);
  });
});

describe("lessonPlace", () => {
  it("finds the module and the next playable lesson", () => {
    const place = lessonPlace(course, "lesson-8")!;
    expect(place.current.number).toBe(8);
    expect(place.moduleNumber).toBe(3);
    expect(place.total).toBe(14);
    // Lesson 9 is unavailable, so lesson 10 is next.
    expect(place.next?.lesson.id).toBe("lesson-10");
  });

  it("has no next lesson at the end and nothing for an unknown id", () => {
    expect(lessonPlace(course, "lesson-14")?.next).toBeUndefined();
    expect(lessonPlace(course, "nope")).toBeUndefined();
  });
});

describe("startTime", () => {
  const lesson = playableLesson(1, 2);
  const { startSeconds, endSeconds } = lesson.kind === "section" ? lesson.section : { startSeconds: 0, endSeconds: 0 };

  it("resumes inside the section, or starts at its start", () => {
    // Positions are seconds from the start of the video, not of the lesson.
    expect(startTime(lesson)).toBe(startSeconds);
    expect(startTime(lesson, { saved: startSeconds + 107 })).toBe(startSeconds + 107);
    // Before the section, or too close to its end, to resume.
    expect(startTime(lesson, { saved: 107 })).toBe(startSeconds);
    expect(startTime(lesson, { saved: endSeconds! - 5 })).toBe(startSeconds);
  });

  it("keeps a shared moment, held inside the lesson", () => {
    // A link copied in the last seconds still opens there.
    expect(startTime(lesson, { shared: endSeconds! - 5 })).toBe(endSeconds! - 5);
    expect(startTime(lesson, { shared: -30 })).toBe(startSeconds);
    expect(startTime(lesson, { shared: endSeconds! + 600 })).toBe(endSeconds! - 1);
    // A shared moment wins over a saved place.
    expect(startTime(lesson, { shared: startSeconds + 20, saved: startSeconds + 200 })).toBe(startSeconds + 20);
  });

  it("counts a whole video from zero", () => {
    expect(startTime(playableLesson(0, 0), { saved: 162 })).toBe(162);
  });
});

describe("startTime without a known end", () => {
  it("resumes anywhere after the start", () => {
    const lesson = playableLesson(1, 2);
    if (lesson.kind !== "section") throw new Error("lesson 6 plays a section");
    const open = { ...lesson, section: { ...lesson.section, endSeconds: null, video: { ...lesson.section.video, durationSeconds: null } } };
    expect(startTime(open, { saved: lesson.section.startSeconds + 5000 })).toBe(lesson.section.startSeconds + 5000);
  });
});

describe("nextInStream", () => {
  const stream = sections.filter((s) => s.video.id === "g8xYFPCz1gY");

  it("is the section that starts after this one", () => {
    expect(nextInStream(stream, sections.find((s) => s.id === "nov25-too-many")!)?.id).toBe("nov25-transaction");
  });

  it("is undefined after the last section", () => {
    expect(nextInStream(stream, sections.find((s) => s.id === "nov25-wrap")!)).toBeUndefined();
  });
});
