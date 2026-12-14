import type { GuidedDraft, GuidedStep } from "@asklog-lms/contracts";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { sectionVisible } from "../../catalog/read.js";
import { ApiError } from "../../core/errors.js";
import type { Db } from "../../db/client.js";
import { violatesUnique } from "../../db/errors.js";
import { guidedCourses as courses, guidedVersions as versions, sections, videos } from "../../db/schema.js";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export const missing = () => new ApiError("Course not found.", "NOT_FOUND");

export async function drafts(db: Db) {
  return {
    courses: await db.select({
      slug: courses.slug, revision: courses.revision, publishedVersion: courses.publishedVersion,
      title: sql<string>`${courses.draft}->>'title'`,
    }).from(courses).orderBy(desc(courses.updatedAt), courses.slug),
  };
}

export async function draft(db: Db, slug: string) {
  const [row] = await db.select().from(courses).where(eq(courses.slug, slug));
  if (!row) throw missing();
  return row;
}

export async function create(db: Db, slug: string, title: string) {
  try {
    const [row] = await db.insert(courses).values({ slug, draft: { title, description: "", modules: [] } }).returning();
    return row!;
  } catch (error) {
    if (violatesUnique(error, "guided_courses_slug_unique")) {
      throw new ApiError("A guided course already has this slug.", "CONFLICT");
    }
    throw error;
  }
}

// A save increments the revision. Publish snapshots that exact revision,
// leaving it editable as the starting point for the next draft.
export async function edit(db: Db, slug: string, revision: number, draft?: GuidedDraft) {
  return db.transaction(async (tx) => {
    const [course] = await tx.select().from(courses).where(eq(courses.slug, slug)).for("update");
    if (!course) throw missing();
    if (course.revision !== revision) throw new ApiError("Reload the newer draft before editing.", "CONFLICT");
    if (!draft) {
      if (course.publishedVersion === revision) return course;
      const { modules } = course.draft;
      if (!modules.length || modules.some((m) => !m.steps.length)) {
        throw new ApiError("Add a module and a step in every module before publishing.", "CONFLICT");
      }
      const steps = modules.flatMap((m) => m.steps);
      if (!steps.some((step) => step.required)) throw new ApiError("Require at least one step.", "CONFLICT");
      const media = await playableSections(tx, steps);
      const blocked = steps.find((step) => step.kind === "section" && !media.has(step.sectionId));
      if (blocked) throw new ApiError(`Choose an approved, playable section for "${blocked.title}".`, "CONFLICT");
      await tx.insert(versions).values({ courseId: course.id, version: revision, outline: course.draft });
    }
    const changes = draft ? { draft, revision: revision + 1 } : { publishedVersion: revision };
    const [row] = await tx.update(courses).set({ ...changes, updatedAt: new Date() })
      .where(eq(courses.id, course.id)).returning();
    return row!;
  });
}

const published = and(eq(courses.id, versions.courseId), eq(courses.publishedVersion, versions.version));

export async function catalog(db: Db) {
  return {
    courses: await db.select({
      slug: courses.slug, version: versions.version,
      title: sql<string>`${versions.outline}->>'title'`,
      description: sql<string>`${versions.outline}->>'description'`,
    }).from(courses).innerJoin(versions, published).orderBy(courses.slug),
  };
}

export function stepSummary({ id, title, kind, gate, required }: GuidedStep) {
  return { id, title, kind, gate, required };
}

export async function outline(db: Db, slug: string) {
  const [row] = await db.select({ version: versions.version, outline: versions.outline })
    .from(courses).innerJoin(versions, published).where(eq(courses.slug, slug));
  if (!row) throw missing();
  const { title, description, modules } = row.outline;
  return {
    slug, version: row.version, title, description,
    modules: modules.map((m) => ({ title: m.title, steps: m.steps.map(stepSummary) })),
  };
}

// Live eligibility always wins over the snapshot. Lock videos first, in the
// same order as the existing builder, before checking the approved spans.
export async function playableSections(tx: Tx, steps: GuidedStep[]) {
  const ids = steps.flatMap((s) => s.kind === "section" ? [s.sectionId] : []);
  if (!ids.length) return new Map<string, never>();
  await tx.select({ id: videos.id }).from(videos).where(inArray(videos.id,
    tx.select({ id: sections.videoId }).from(sections).where(inArray(sections.id, ids)),
  )).orderBy(videos.id).for("share");
  const rows = await tx.select({
    id: sections.id, externalId: videos.externalId, startSeconds: sections.startSeconds,
    endSeconds: sections.endSeconds, duration: videos.durationSeconds,
  }).from(sections).innerJoin(videos, eq(sections.videoId, videos.id))
    .where(and(inArray(sections.id, ids), sectionVisible,
      sql`${sections.startSeconds} < ${videos.durationSeconds}`,
      sql`(${sections.endSeconds} is null or ${sections.endSeconds} <= ${videos.durationSeconds})`))
    .orderBy(sections.id).for("share");
  return new Map(rows.map((row) => [row.id, row]));
}
