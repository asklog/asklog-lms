import { describe, expect, it } from "vitest";
import { ladderStages, nextOffset, toCategories, toCourseDetail, toTopic } from "@/lib/catalog";
import type { CourseOutput, SectionSummary, TopicOutput } from "@asklog-lms/contracts";
import type { Section } from "@/lib/types";

const wireSection = (id: string, videoId: string, publishedAt: string): SectionSummary => ({
  id,
  title: id,
  summary: null,
  level: null,
  startSeconds: 0,
  endSeconds: 60,
  isPick: false,
  video: { id: videoId, externalId: videoId, kind: "live", title: videoId, publishedAt, durationSeconds: null, thumbnailUrl: null },
  topics: [],
});

describe("catalog answers for the pages", () => {
  it("groups topics under their categories, in the streamer's order", () => {
    const categories = toCategories({
      categories: [
        { slug: "hosting", name: "Hosting", position: 2 },
        { slug: "db", name: "Databases", position: 1 },
        { slug: "empty", name: "Empty", position: 3 },
      ],
      topics: [
        { slug: "k3s", name: "K3s", description: null, category: { slug: "hosting", name: "Hosting" }, sectionCount: 2 },
        { slug: "postgres", name: "Postgres", description: null, category: { slug: "db", name: "Databases" }, sectionCount: 9 },
        { slug: "loose", name: "Loose", description: null, category: null, sectionCount: 1 },
      ],
    });
    expect(categories.map((c) => [c.slug, c.topics.map((t) => t.slug)])).toEqual([
      ["db", ["postgres"]],
      ["hosting", ["k3s"]],
      // A public topic not filed under a category yet stays findable.
      ["uncategorized", ["loose"]],
    ]);
  });

  it("calls the one group All topics while no topic is filed under a category", () => {
    const categories = toCategories({
      categories: [],
      topics: [
        { slug: "postgres", name: "Postgres", description: null, category: null, sectionCount: 9 },
        { slug: "k3s", name: "K3s", description: null, category: null, sectionCount: 2 },
      ],
    });
    expect(categories.map((c) => [c.slug, c.name, c.topics.length])).toEqual([["all", "All topics", 2]]);
  });

  it("pages on while the api has more, and only as far as it serves", () => {
    expect(nextOffset({ limit: 50, offset: 0, hasMore: true }, 50)).toBe(50);
    expect(nextOffset({ limit: 50, offset: 50, hasMore: false }, 20)).toBeNull();
    // An empty page ends it, whatever the flag says.
    expect(nextOffset({ limit: 50, offset: 100, hasMore: true }, 0)).toBeNull();
    // The api takes offsets up to 1000 (PAGE_OFFSET_MAX).
    expect(nextOffset({ limit: 50, offset: 950, hasMore: true }, 50)).toBe(1000);
    expect(nextOffset({ limit: 50, offset: 1000, hasMore: true }, 50)).toBeNull();
  });

  it("names the ladder's stages from its order", () => {
    const steps = (n: number) => ladderStages(Array.from({ length: n }, () => ({}) as Section)).map((s) => s.stage);
    expect(steps(1)).toEqual(["start"]);
    expect(steps(3)).toEqual(["start", "build", "deeper"]);
    expect(steps(7)).toEqual(["start", "build", "build", "build", "build", "deeper", "deeper"]);
  });

  it("takes a topic's streams from the api, beyond the page of sections", () => {
    const old = wireSection("a", "old", "2026-10-01T00:00:00Z").video;
    const out: TopicOutput = {
      topic: { slug: "pg", name: "Postgres", description: null, aliases: [], category: null, parent: null },
      stats: { sections: 30, videos: 2, totalSeconds: 180, lastCoveredAt: null },
      prerequisites: [],
      // Only the first page of sections, all from one stream...
      sections: [wireSection("b", "new", "2026-11-01T00:00:00Z")],
      // ...while the topic has two.
      streams: [
        { ...wireSection("b", "new", "2026-11-01T00:00:00Z").video, sectionCount: 1 },
        { ...old, sectionCount: 29 },
      ],
      ladder: [],
      sectionsPage: { limit: 1, offset: 0, hasMore: true },
      related: [],
      courses: [],
    };
    const topic = toTopic(out);
    expect(topic.streams.map((s) => [s.id, s.sectionCount])).toEqual([
      ["new", 1],
      ["old", 29],
    ]);
    expect(topic.description).toBe("");
    expect(topic.category).toBeNull();
  });

  it("builds the strip from the page's sections when an older api sends no streams", () => {
    const out: TopicOutput = {
      topic: { slug: "pg", name: "Postgres", description: null, aliases: [], category: null, parent: null },
      stats: { sections: 3, videos: 2, totalSeconds: 180, lastCoveredAt: null },
      prerequisites: [],
      ladder: [],
      sections: [wireSection("a", "old", "2026-10-01T00:00:00Z"), wireSection("b", "new", "2026-11-01T00:00:00Z"), wireSection("c", "old", "2026-10-01T00:00:00Z")],
      sectionsPage: { limit: 50, offset: 0, hasMore: false },
      related: [],
      courses: [],
    };
    expect(toTopic(out).streams.map((s) => [s.id, s.sectionCount])).toEqual([
      ["new", 1],
      ["old", 2],
    ]);
  });

  it("turns catalog/course into lessons, unavailable ones without their source", () => {
    const video = wireSection("s", "stream-1", "2026-11-02T16:00:00Z").video;
    const lesson = { position: 1, unavailableReason: null, startSeconds: null, endSeconds: null, sectionId: null, video: null };
    const out: CourseOutput = {
      course: {
        slug: "ship",
        title: "Ship it",
        goal: "Deploy an app.",
        description: "From an empty server to a deployed app.",
        level: "beginner",
        coverUrl: null,
        publishedAt: "2026-11-25T10:00:00Z",
        lessonCount: 3,
        totalSeconds: 1020,
        streamCount: 1,
      },
      modules: [
        {
          id: "m1",
          position: 1,
          title: "The cluster",
          lessons: [
            { ...lesson, id: "l1", kind: "section", title: "Install", available: true, startSeconds: 900, endSeconds: 1920, sectionId: "s1", video },
            { ...lesson, id: "l2", kind: "video", title: null, available: false, unavailableReason: "removed" },
            { ...lesson, id: "l3", kind: "section", title: "Sync", available: false, unavailableReason: "hidden" },
          ],
        },
      ],
    };
    const course = toCourseDetail(out);
    expect(course.summary).toBe("Deploy an app.");
    expect(course.goal).toBe("From an empty server to a deployed app.");
    expect(course.coverVideoId).toBe("stream-1");
    expect(course.modules[0]!.lessons).toEqual([
      {
        kind: "section",
        id: "l1",
        title: "Install",
        section: expect.objectContaining({ id: "s1", startSeconds: 900, endSeconds: 1920, video: expect.objectContaining({ externalId: "stream-1" }) }),
      },
      { kind: "unavailable", id: "l2", title: "Untitled lesson", reason: "the video was removed from YouTube" },
      { kind: "unavailable", id: "l3", title: "Sync", reason: "hidden by the streamer" },
    ]);
  });
});
