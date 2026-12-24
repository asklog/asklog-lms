// URLs inside the site. The site is a static export, so a page that shows
// one record takes its id in the query string.

import type { SearchQuery } from "./types";

export function searchHref({ q, level, length, time, sort }: SearchQuery): string {
  const params = new URLSearchParams({ q });
  if (level) params.set("level", level);
  if (length && length !== "any") params.set("length", length);
  if (time && time !== "any") params.set("time", time);
  if (sort && sort !== "best") params.set("sort", sort);
  return `/search?${params}`;
}

export const topicHref = (slug: string) => `/topic?slug=${encodeURIComponent(slug)}`;

export const categoryHref = (slug: string) => `/topics#${encodeURIComponent(slug)}`;

export const courseHref = (slug: string) => `/course?slug=${encodeURIComponent(slug)}`;

/** Guided editors use a slug. Video courses use the catalog record id. */
export function adminCourseHref(course: { guided: true; slug: string } | { guided?: boolean; slug: string; id: string }) {
  return course.guided
    ? `/admin/courses?type=guided&slug=${encodeURIComponent(course.slug)}`
    : `/admin/course?id=${encodeURIComponent(course.id)}`;
}

/** The section player, from the section's start or from a moment inside it. */
export function sectionHref(id: string, at?: number): string {
  const t = at === undefined ? "" : `&t=${Math.floor(at)}`;
  return `/learn?section=${encodeURIComponent(id)}${t}`;
}

/** A lesson in a course's player. */
export const lessonHref = (slug: string, lessonId: string) =>
  `/learn?course=${encodeURIComponent(slug)}&lesson=${encodeURIComponent(lessonId)}`;
