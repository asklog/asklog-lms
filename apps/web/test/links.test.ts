import { describe, expect, it } from "vitest";
import { courseHref, searchHref, sectionHref, topicHref } from "@/lib/links";

describe("links", () => {
  it("keeps only the filters that are set", () => {
    expect(searchHref({ q: "postgres connections" })).toBe("/search?q=postgres+connections");
    expect(searchHref({ q: "rls", level: "advanced", length: "any", time: "month", sort: "best" })).toBe(
      "/search?q=rls&level=advanced&time=month",
    );
  });

  it("puts a record's id in the query string", () => {
    expect(topicHref("next.js & co")).toBe("/topic?slug=next.js%20%26%20co");
    expect(courseHref("postgres-in-production")).toBe("/course?slug=postgres-in-production");
    expect(sectionHref("oct23-serverless")).toBe("/learn?section=oct23-serverless");
    expect(sectionHref("oct23-serverless", 8148.7)).toBe("/learn?section=oct23-serverless&t=8148");
  });
});
