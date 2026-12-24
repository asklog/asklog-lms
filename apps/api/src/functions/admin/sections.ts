import { and, eq, inArray, sql } from "drizzle-orm";
import { sectionVisible } from "../../catalog/read.js";
import type { Db } from "../../db/client.js";
import { sections, videos } from "../../db/schema.js";

/** Read-only preview snapshot. A trimmed video can invalidate an approved clip. */
export async function sectionAvailability(db: Db, sectionIds: string[]) {
  const rows = await db
    .select({ id: sections.id })
    .from(sections)
    .innerJoin(videos, eq(sections.videoId, videos.id))
    .where(and(
      inArray(sections.id, sectionIds),
      sectionVisible,
      sql`${sections.startSeconds} < ${videos.durationSeconds}`,
      sql`(${sections.endSeconds} is null or ${sections.endSeconds} <= ${videos.durationSeconds})`,
    ));
  return { available: rows.map(({ id }) => id) };
}
