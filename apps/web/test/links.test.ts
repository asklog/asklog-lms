import { describe, expect, it } from "vitest";
import { adminCourseHref, courseHref, searchHref, sectionHref, topicHref } from "@/lib/links";

describe("links", () => {
  it("routes video references to the guided editor by slug or the video editor by id", () => {
    const course = { id: "course-1", slug: "setup & deploy" };
    expect(adminCourseHref({ ...course, guided: true })).toBe("/admin/courses?type=guided&slug=setup%20%26%20deploy");
    expect(adminCourseHref(course)).toBe("/admin/course?id=course-1");
  });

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
