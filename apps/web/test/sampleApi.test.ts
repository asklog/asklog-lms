import { describe, expect, it } from "vitest";
import { sampleApi } from "@/lib/sampleApi";
import { sectionEnd, sectionLength } from "@/lib/sections";

describe("sample search", () => {
  it("finds sections by their words, picks first", async () => {
    const result = await sampleApi.search({ q: "postgres connections" });
    expect(result.total).toBeGreaterThan(3);
    expect(result.hits[0]?.section.title).toBe("Why serverless runs Postgres out of connections");
    expect(result.hits[0]?.quote.parts.filter((p) => p.matched).map((p) => p.text)).toEqual(["connection", "Postgres"]);
    expect(result.topic?.slug).toBe("postgres");
    expect(result.streamCount).toBe(new Set(result.hits.map((h) => h.section.video.id)).size);
  });

  it("filters by level, length and date", async () => {
    const all = await sampleApi.search({ q: "postgres" });
    const advanced = await sampleApi.search({ q: "postgres", level: "advanced" });
    expect(advanced.total).toBeGreaterThan(0);
    expect(advanced.total).toBeLessThan(all.total);
    expect(advanced.hits.every((h) => h.section.level === "advanced")).toBe(true);

    const short = await sampleApi.search({ q: "postgres", length: "short" });
    expect(short.hits.every((h) => (sectionLength(h.section) ?? 0) < 600)).toBe(true);

    const recent = await sampleApi.search({ q: "postgres", time: "month" });
    expect(recent.hits.every((h) => (h.section.video.publishedAt ?? "") >= "2026-11-05")).toBe(true);
  });

  it("sorts newest and shortest first when asked", async () => {
    const newest = await sampleApi.search({ q: "postgres", sort: "newest" });
    const dates = newest.hits.map((h) => h.section.video.publishedAt);
    expect(dates).toEqual([...dates].sort().reverse());

    const shortest = await sampleApi.search({ q: "postgres", sort: "shortest" });
    const lengths = shortest.hits.map((h) => (sectionLength(h.section) ?? 0));
    expect(lengths).toEqual([...lengths].sort((a, b) => a - b));
  });

  it("never lets a pick match on its own", async () => {
    const result = await sampleApi.search({ q: "a ?" }); // no word long enough to search for
    expect(result.total).toBe(0);
  });

  it("offers close searches when nothing matches", async () => {
    const result = await sampleApi.search({ q: "terraform drift" });
    expect(result.total).toBe(0);
    expect(result.suggestions.length).toBeGreaterThan(0);
  });
});

describe("sample topics and streams", () => {
  it("lines a topic up from start here to go deeper", async () => {
    const topic = await sampleApi.topic("postgres");
    expect(topic?.ladder.map((s) => s.stage)).toEqual(["start", "start", "build", "build", "build", "deeper", "deeper"]);
    expect(topic?.sections.length).toBe(topic?.sectionCount);
    expect(topic?.streams.reduce((n, s) => n + s.sectionCount, 0)).toBe(topic?.sectionCount);
  });

  it("answers null for a topic that does not exist", async () => {
    expect(await sampleApi.topic("nope")).toBeNull();
  });

  it("keeps every section inside its stream", async () => {
    for (const s of await sampleApi.streams({ limit: 20 })) {
      const detail = await sampleApi.stream(s.id);
      for (const section of detail?.sections ?? []) {
        expect(section.startSeconds).toBeLessThan(sectionEnd(section) ?? Infinity);
        expect(sectionEnd(section)).toBeLessThanOrEqual(s.durationSeconds ?? Infinity);
      }
    }
  });
});
