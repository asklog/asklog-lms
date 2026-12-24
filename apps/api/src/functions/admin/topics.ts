/**
 * Topic review in the database. Every rule that two admin tabs could race on
 * is checked by Postgres in the same statement or transaction as the change:
 * one live topic per name is the unique index `topics_live_name_idx`, and a
 * section's tag is approved only while its topic row is locked and not
 * rejected.
 */
import type { AdminTopic, AdminTopicSection, AdminTopicsOutput, AdminTopicsQuery, ReviewStatus } from "@asklog-lms/contracts";
import { and, asc, desc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { nextPageReachable } from "../../catalog/read.js";
import { ApiError } from "../../core/errors.js";
import type { Db } from "../../db/client.js";
import { violatesUnique } from "../../db/errors.js";
import { categories, sections, sectionTopics, topics, videos } from "../../db/schema.js";
import { afterNewest, cursorTime } from "./paging.js";

const LIVE_NAME_INDEX = "topics_live_name_idx";

type TopicRow = typeof topics.$inferSelect;

/** To review: a proposed topic, or an approved one with a section's tag still to review. */
const toReview = sql`(${topics.status} = 'proposed' or (${topics.status} = 'approved' and exists (
  select 1 from ${sectionTopics} where ${sectionTopics.topicId} = ${topics.id} and ${sectionTopics.status} = 'proposed'
)))`;

export async function listTopics(db: Db, { status, limit, offset, after }: AdminTopicsQuery): Promise<AdminTopicsOutput> {
  const boundary = after && afterNewest(
    topics.proposedAt,
    after.proposedAt,
    sql`(${topics.createdAt} < ${after.createdAt}::timestamptz or
      (${topics.createdAt} = ${after.createdAt}::timestamptz and ${topics.id} > ${after.id}::uuid))`,
  );
  const rows = await db
    .select({ ...getTableColumns(topics), proposal: cursorTime(topics.proposedAt), creation: cursorTime(topics.createdAt) })
    .from(topics)
    .where(and(status === "proposed" ? toReview : status && eq(topics.status, status), boundary))
    .orderBy(sql`${topics.proposedAt} desc nulls last`, desc(topics.createdAt), asc(topics.id))
    .limit(limit + 1)
    .offset(offset);
  const page = rows.slice(0, limit);
  const hasMore = rows.length > limit && nextPageReachable({ limit, offset });
  const last = page.at(-1);
  return {
    topics: await withSections(db, page),
    page: { limit, offset, hasMore },
    nextCursor: hasMore && last ? { proposedAt: last.proposal, createdAt: last.creation!, id: last.id } : null,
  };
}

export async function getTopic(db: Db, topicId: string): Promise<AdminTopic> {
  const [row] = await db.select().from(topics).where(eq(topics.id, topicId));
  if (!row) throw notFound();
  return (await withSections(db, [row]))[0]!;
}

/** Renames a topic (keeping the old name as an alias), sets its status, or both. */
export async function updateTopic(
  db: Db,
  topicId: string,
  { expectedName, ...change }: { expectedName: string; name?: string; status?: Exclude<ReviewStatus, "proposed"> },
): Promise<AdminTopic> {
  try {
    await db.transaction(async (tx) => {
      const [topic] = await tx.select().from(topics).where(eq(topics.id, topicId)).for("update");
      if (!topic) throw notFound();
      checkName(topic, expectedName);
      const renamed = change.name !== undefined && change.name !== topic.name;
      // A change of case only is a correction, not a name worth searching by.
      const keepAlias =
        renamed &&
        change.name!.toLowerCase() !== topic.name.toLowerCase() &&
        !topic.aliases.some((alias) => alias.toLowerCase() === topic.name.toLowerCase());
      await tx
        .update(topics)
        .set({
          ...(renamed && { name: change.name }),
          ...(keepAlias && { aliases: [...topic.aliases, topic.name] }),
          ...(change.status && { status: change.status }),
          updatedAt: new Date(),
        })
        .where(eq(topics.id, topicId));
    });
  } catch (error) {
    // Covers a rename and a rejected topic approved again under a name taken since.
    if (violatesUnique(error, LIVE_NAME_INDEX)) {
      throw new ApiError("Another topic that is not rejected already has this name.", "CONFLICT");
    }
    throw error;
  }
  return getTopic(db, topicId);
}

/** Approves or rejects one section's tag with a topic; `expected` is what the reviewer saw them called. */
export async function updateTopicSection(
  db: Db,
  topicId: string,
  sectionId: string,
  status: Exclude<ReviewStatus, "proposed">,
  expected?: { topicName: string; sectionTitle: string },
): Promise<AdminTopicSection> {
  await db.transaction(async (tx) => {
    // The section first, as the content loader locks them.
    const [section] = await tx.select({ title: sections.title }).from(sections).where(eq(sections.id, sectionId)).for("share");
    // Held until commit, so a rejection or a rename of the topic waits for this change, or this change sees it.
    const [topic] = await tx.select({ name: topics.name, status: topics.status }).from(topics).where(eq(topics.id, topicId)).for("share");
    if (!topic) throw notFound();
    if (expected) checkName(topic, expected.topicName);
    if (expected && section && section.title !== expected.sectionTitle) {
      throw new ApiError(`This section is now “${section.title}”. Review it before you decide.`, "CONFLICT");
    }
    if (status === "approved" && topic.status === "rejected") {
      throw new ApiError("The topic is rejected: approve the topic before its sections.", "CONFLICT");
    }
    const updated = await tx
      .update(sectionTopics)
      .set({ status, updatedAt: new Date() })
      .where(and(eq(sectionTopics.topicId, topicId), eq(sectionTopics.sectionId, sectionId)))
      .returning({ sectionId: sectionTopics.sectionId });
    if (updated.length === 0) throw new ApiError("That section is not tagged with this topic.", "NOT_FOUND");
  });
  const [link] = await sectionLinks(db, [topicId], sectionId);
  return link!.section;
}

const notFound = () => new ApiError("There is no topic by that id.", "NOT_FOUND");

/** A decision is on the name the reviewer saw, never on one another tab gave the topic since. */
function checkName(topic: Pick<TopicRow, "name">, expected: string) {
  if (topic.name !== expected) {
    throw new ApiError(`This topic is now called “${topic.name}”. Review it before you decide.`, "CONFLICT");
  }
}

async function withSections(db: Db, rows: TopicRow[]): Promise<AdminTopic[]> {
  const links = await sectionLinks(db, rows.map((row) => row.id));
  const categoryIds = rows.flatMap((row) => row.categoryId ?? []);
  const named = categoryIds.length ? await db.select().from(categories).where(inArray(categories.id, categoryIds)) : [];
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    aliases: row.aliases,
    description: row.description,
    categoryId: row.categoryId,
    categoryName: named.find((category) => category.id === row.categoryId)?.name ?? null,
    status: row.status,
    proposedBy: row.proposedBy,
    proposedAt: row.proposedAt?.toISOString() ?? null,
    note: row.note,
    updatedAt: row.updatedAt.toISOString(),
    sections: links.filter((link) => link.topicId === row.id).map((link) => link.section),
  }));
}

async function sectionLinks(
  db: Db,
  topicIds: string[],
  sectionId?: string,
): Promise<{ topicId: string; section: AdminTopicSection }[]> {
  if (topicIds.length === 0) return [];
  const rows = await db
    .select({
      topicId: sectionTopics.topicId,
      sectionId: sections.id,
      sectionTitle: sections.title,
      startSeconds: sections.startSeconds,
      endSeconds: sections.endSeconds,
      videoId: videos.id,
      videoTitle: videos.title,
      status: sectionTopics.status,
      proposedBy: sectionTopics.proposedBy,
      note: sectionTopics.note,
    })
    .from(sectionTopics)
    .innerJoin(sections, eq(sections.id, sectionTopics.sectionId))
    .innerJoin(videos, eq(videos.id, sections.videoId))
    .where(and(inArray(sectionTopics.topicId, topicIds), sectionId ? eq(sectionTopics.sectionId, sectionId) : undefined))
    .orderBy(sql`${videos.publishedAt} asc nulls last`, asc(videos.id), asc(sections.startSeconds));
  return rows.map(({ topicId, ...section }) => ({ topicId, section }));
}
