import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { guidedCourses, guidedEnrollments, guidedVersions, sections } from "../db/schema.js";

// Matches the GIN expression on published snapshots. An import must preserve
// every referenced UUID even when a later version drops the clip.
const referencesSection = sql`jsonb_path_query_array(${guidedVersions.outline}, '$.modules[*].steps[*].sectionId')
  @> jsonb_build_array(${sections.id})`;

export const noGuidedReference = sql`not exists (select 1 from ${guidedVersions} where ${referencesSection})`;

// A withdrawal matters to current courses and any older cohort still pinned.
const versionInUse = sql`(
  ${guidedCourses.publishedVersion} = ${guidedVersions.version} or exists (
    select 1 from ${guidedEnrollments}
    where ${guidedEnrollments.courseId} = ${guidedVersions.courseId}
      and ${guidedEnrollments.version} = ${guidedVersions.version}
  )
)`;

/** The ids of every video a guided course plays, as a subquery. */
export function guidedVideoIds(db: Db) {
  return db.select({ id: sections.videoId }).from(sections)
    .innerJoin(guidedVersions, referencesSection)
    .innerJoin(guidedCourses, eq(guidedCourses.id, guidedVersions.courseId))
    .where(versionInUse);
}

// Return one entry per course and video, using the latest affected title.
export function guidedVideoUses(db: Db, videoIds: string[]) {
  return db.selectDistinctOn([sections.videoId, guidedCourses.id], {
    videoId: sections.videoId,
    id: guidedCourses.id,
    slug: guidedCourses.slug,
    title: sql<string>`${guidedVersions.outline}->>'title'`,
    status: sql<"published">`'published'`,
    guided: sql<true>`true`,
  }).from(sections)
    .innerJoin(guidedVersions, referencesSection)
    .innerJoin(guidedCourses, eq(guidedCourses.id, guidedVersions.courseId))
    .where(and(inArray(sections.videoId, videoIds), versionInUse))
    .orderBy(sections.videoId, guidedCourses.id, sql`${guidedVersions.version} desc`);
}
