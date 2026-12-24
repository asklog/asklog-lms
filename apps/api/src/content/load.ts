/**
 * Imports stream content files (@asklog-lms/contracts, `streamContentSchema`)
 * into the catalog: the streamer's own public streams, already reviewed, so
 * a new video goes in available and confirmed once a playback check proves
 * it public, the channel's own and embeddable (scripts/load-content.ts:
 * the channel's public listing and oEmbed), and its sections, topics and
 * topic tags approved, with the transcripts that search reads.
 *
 * Loading is idempotent: a file loaded twice changes nothing the second time,
 * and a file changed since updates only what changed. It never undoes what
 * the ingest or the streamer decided:
 *
 * - A video the ingest withdrew (unavailable for any reason but an unknown
 *   length) stays withdrawn: only its title, description and such are
 *   updated, and none of its content is written, so nothing of it becomes
 *   searchable again.
 * - A stored video the check finds not public or not playable is withdrawn
 *   as the ingest would: unavailable with the reason, unconfirmed, its
 *   transcripts cleared, flagged when a course uses it.
 * - The video's row is locked for the whole load of its file, so a
 *   withdrawal running at the same time is never overwritten.
 * - A video stored under another channel is refused, unchanged.
 * - Playback is confirmed only for a video the loader adds, or one the ingest
 *   held only for its unknown length; a video held again after coming back
 *   stays held for the streamer. Exclusion is never touched.
 * - A video unavailable only because embedding was off is published again,
 *   with its content, once the check passes; it stays unconfirmed for the
 *   streamer to confirm in the admin.
 * - Rejected sections, topics and tags stay rejected. A section or tag is the
 *   loader's to change only while nobody has touched it since the loader
 *   wrote it: source, status and author as written, and `updated_at` still
 *   equal to `proposed_at` (every write by the loader sets both).
 * - A proposed topic the streamer has renamed waits for their approval.
 * - A tag approved for a section applies to the title it was approved under:
 *   when a load gives the section another one, only rejections are kept.
 */
import { TOPIC_SLUG, type StreamContent, type StreamSection, type TopicCatalog } from "@asklog-lms/contracts";
import { and, eq, inArray, isNotNull, notInArray, or, sql } from "drizzle-orm";
import { guidedVideoUses, noGuidedReference } from "../catalog/guided.js";
import type { Db } from "../db/client.js";
import { channels, lessons, progress, sections, sectionTopics, topics, videos } from "../db/schema.js";

/** Who the loader writes as, in `proposed_by` and `playback_confirmed_by`. */
export const LOADER = "stream-content";

/** The channel the content comes from, from the environment (scripts/load-content.ts). */
export interface ContentChannel {
  externalId: string;
  handle: string | null;
  title: string;
}

export interface LoadCounts {
  videosAdded: number;
  videosUpdated: number;
  videosUnchanged: number;
  /** Videos whose content was not written: not public, not playable, or withdrawn before. */
  videosSkipped: number;
  /** Stored videos the playback check found gone, withdrawn now. */
  videosWithdrawn: number;
  sectionsAdded: number;
  sectionsUpdated: number;
  sectionsUnchanged: number;
  /** Sections the loader wrote before that a file no longer lists. */
  sectionsRemoved: number;
  /** Sections left as they are: rejected, edited, or written or approved by someone else. */
  sectionsKept: number;
  topicsAdded: number;
  /** Proposed topics the content names, now approved. */
  topicsApproved: number;
  topicTagsAdded: number;
  topicTagsRemoved: number;
  /** Transcripts stored, one per section written that has one. */
  transcripts: number;
}

export function emptyCounts(): LoadCounts {
  return {
    videosAdded: 0,
    videosUpdated: 0,
    videosUnchanged: 0,
    videosSkipped: 0,
    videosWithdrawn: 0,
    sectionsAdded: 0,
    sectionsUpdated: 0,
    sectionsUnchanged: 0,
    sectionsRemoved: 0,
    sectionsKept: 0,
    topicsAdded: 0,
    topicsApproved: 0,
    topicTagsAdded: 0,
    topicTagsRemoved: 0,
    transcripts: 0,
  };
}

/**
 * What the playback check found: `public` when the channel lists the video
 * publicly (not members-only) and oEmbed embeds it; otherwise why not.
 */
export type PlaybackCheck = "public" | "unlisted" | "not_embeddable" | "removed";

export interface LoadOptions {
  channel: ContentChannel;
  check: PlaybackCheck;
  /** The folder's topic catalog, when it has one. */
  catalog?: TopicCatalog;
  now?: Date;
}

/** A topic as the content names it: by slug (from the catalog, or as given) or by name. */
export interface TopicRef {
  slug: string;
  name: string;
  description: string | null;
  /** Named by its slug: the topic with that slug, and no other. */
  bySlug: boolean;
}

/**
 * What a section's topic token stands for. A slug takes its name and
 * description from the catalog, or a name made from its words ("ci-cd" ->
 * "CI CD"; the streamer can rename it); anything else is a name.
 */
export function topicRef(token: string, catalog?: TopicCatalog): TopicRef {
  const entry = catalog && Object.hasOwn(catalog.topics, token) ? catalog.topics[token] : undefined;
  if (typeof entry === "string") return { slug: token, name: nameFromSlug(token), description: entry, bySlug: true };
  if (entry) return { slug: token, name: entry.name, description: entry.description, bySlug: true };
  if (TOPIC_SLUG.test(token)) return { slug: token, name: nameFromSlug(token), description: null, bySlug: true };
  return { slug: slugify(token), name: token, description: null, bySlug: false };
}

/** Words that read as initials or a brand's own casing. */
const SPELLED = new Map(
  Object.entries({ ai: "AI", api: "API", apis: "APIs", cd: "CD", ci: "CI", e2e: "E2E", llm: "LLM", llms: "LLMs", mcp: "MCP", ml: "ML", q: "Q", saas: "SaaS", ui: "UI", ux: "UX", devops: "DevOps" }),
);

/** "llm-apis" -> "LLM APIs", "live-q-and-a" -> "Live Q&A". */
export function nameFromSlug(slug: string): string {
  return slug
    .split("-")
    .map((word, i) => SPELLED.get(word) ?? (i > 0 && ["and", "or", "of", "a", "the"].includes(word) ? word : word[0]!.toUpperCase() + word.slice(1)))
    .join(" ")
    .replace(/\bQ and a\b/, "Q&A");
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Loads one stream's content in one transaction, adding to `counts`. */
export async function loadStreamContent(db: Db, content: StreamContent, counts: LoadCounts, options: LoadOptions): Promise<void> {
  const now = options.now ?? new Date();
  await db.transaction(async (tx) => {
    const channelId = await channel(tx, options.channel);
    const { videoId, writeContent } = await video(tx, channelId, content.video, options.check, counts, now);
    if (!writeContent) {
      counts.videosSkipped++;
      return;
    }
    const loaded = await videoSections(tx, videoId, content.sections, counts, now);
    for (const { sectionId, section } of loaded) {
      const topicIds = await topicsNamed(tx, section.topics.map((token) => topicRef(token, options.catalog)), counts, now);
      await topicTags(tx, sectionId, topicIds, counts, now);
    }
  });
}

async function channel(tx: Tx, given: ContentChannel): Promise<string> {
  await tx.insert(channels).values({ source: "youtube", ...given }).onConflictDoNothing();
  const [row] = await tx
    .select({ id: channels.id })
    .from(channels)
    .where(and(eq(channels.source, "youtube"), eq(channels.externalId, given.externalId)));
  return row!.id;
}

async function video(
  tx: Tx,
  channelId: string,
  given: StreamContent["video"],
  check: PlaybackCheck,
  counts: LoadCounts,
  now: Date,
): Promise<{ videoId: string; writeContent: boolean }> {
  const details = {
    channelId,
    kind: given.kind,
    title: given.title,
    description: given.description,
    publishedAt: new Date(given.publishedAt),
    durationSeconds: given.durationSeconds,
    thumbnailUrl: given.thumbnailUrl,
  };
  const plays = check === "public";
  // Held until the transaction ends: the decision below rests on this row.
  const [stored] = await tx.select().from(videos).where(eq(videos.externalId, given.externalId)).for("update");
  // The files are one channel's: a video stored under another is not theirs to change.
  if (stored && stored.channelId !== channelId) throw new Error(`video ${given.externalId} belongs to another channel; nothing of it was changed`);
  if (!stored) {
    const [row] = await tx
      .insert(videos)
      .values({
        externalId: given.externalId,
        ...details,
        privacyStatus: check === "unlisted" ? "unlisted" : "public",
        embeddable: check !== "not_embeddable",
        ...(plays
          ? { availability: "available", playbackConfirmedAt: now, playbackConfirmedBy: LOADER }
          : { availability: "unavailable", unavailableReason: check, unavailableSince: now }),
        firstSeenAt: now,
        lastSeenAt: now,
      })
      .returning({ id: videos.id });
    counts.videosAdded++;
    return { videoId: row!.id, writeContent: plays };
  }

  // Held only for its unknown length, which the file now gives.
  const lengthOnly = stored.availability === "unavailable" && stored.unavailableReason === "not_ready";
  // Embedding turned back on: it plays again, but the streamer confirms it.
  const embedsAgain = stored.availability === "unavailable" && stored.unavailableReason === "not_embeddable" && plays;
  const publish = (lengthOnly && plays) || embedsAgain;
  const withdraw = stored.availability === "available" && !plays;
  const change: Partial<typeof videos.$inferInsert> = changed(stored, details);
  if (publish) {
    Object.assign(change, { availability: "available", unavailableReason: null, unavailableSince: null, embeddable: true });
    if (lengthOnly && stored.playbackConfirmedAt === null) Object.assign(change, { playbackConfirmedAt: now, playbackConfirmedBy: LOADER });
  }
  if (withdraw) {
    Object.assign(change, {
      availability: "unavailable",
      unavailableReason: check,
      unavailableSince: now,
      playbackConfirmedAt: null,
      playbackConfirmedBy: null,
      ...(check === "unlisted" && { privacyStatus: "unlisted" }),
      ...(check === "not_embeddable" && { embeddable: false }),
    });
    const [used] = await tx
      .select({ id: lessons.id })
      .from(lessons)
      .leftJoin(sections, eq(sections.id, lessons.sectionId))
      .where(or(eq(lessons.videoId, stored.id), eq(sections.videoId, stored.id)))
      .limit(1);
    const needsFlag = stored.flaggedAt === null || stored.flagResolvedAt !== null;
    if (needsFlag && (used || (await guidedVideoUses(tx, [stored.id]).limit(1)).length)) {
      Object.assign(change, { flaggedAt: now, flagResolvedAt: null, resolution: null });
    }
    // Nothing of a withdrawn video stays searchable.
    // updated_at stays: clearing a transcript is not an edit to the section.
    await tx.update(sections).set({ transcriptText: null }).where(and(eq(sections.videoId, stored.id), isNotNull(sections.transcriptText)));
    counts.videosWithdrawn++;
  }
  if (Object.keys(change).length === 0) {
    counts.videosUnchanged++;
  } else {
    await tx.update(videos).set({ ...change, updatedAt: now }).where(eq(videos.id, stored.id));
    counts.videosUpdated++;
  }
  return { videoId: stored.id, writeContent: plays && (stored.availability === "available" || publish) };
}

/**
 * Makes the video's sections match the file, keyed by start. Returns the
 * sections the loader owns now, whose topic tags it then sets.
 */
async function videoSections(
  tx: Tx,
  videoId: string,
  given: StreamSection[],
  counts: LoadCounts,
  now: Date,
): Promise<{ sectionId: string; section: StreamSection }[]> {
  const stored = new Map((await tx.select().from(sections).where(eq(sections.videoId, videoId))).map((row) => [row.startSeconds, row]));
  const loaded: { sectionId: string; section: StreamSection }[] = [];
  for (const section of given) {
    const wanted = {
      endSeconds: section.endSeconds,
      title: section.title,
      summary: section.summary || null,
      transcriptText: section.transcript || null,
      source: "agent" as const,
      status: "approved" as const,
    };
    if (wanted.transcriptText) counts.transcripts++;
    const row = stored.get(section.startSeconds);
    if (!row) {
      const [inserted] = await tx
        .insert(sections)
        .values({ videoId, startSeconds: section.startSeconds, ...wanted, proposedBy: LOADER, proposedAt: now, updatedAt: now })
        .returning({ id: sections.id });
      counts.sectionsAdded++;
      loaded.push({ sectionId: inserted!.id, section });
      continue;
    }
    // Ours and untouched, or a chapter section nobody reviewed yet; anything else is the streamer's.
    const replaceable = untouched(row) || (row.source === "chapter" && row.status === "proposed");
    if (!replaceable) {
      counts.sectionsKept++;
      continue;
    }
    const change = changed(row, { ...wanted, proposedBy: LOADER });
    if (Object.keys(change).length === 0) {
      counts.sectionsUnchanged++;
    } else {
      await tx.update(sections).set({ ...change, proposedAt: now, updatedAt: now }).where(eq(sections.id, row.id));
      if (change.title !== undefined) counts.topicTagsRemoved += await dropOldTags(tx, row.id);
      counts.sectionsUpdated++;
    }
    loaded.push({ sectionId: row.id, section });
  }

  // Sections from an earlier load that the file no longer lists, unless a
  // lesson or a learner's progress points at one.
  const starts = new Set(given.map((section) => section.startSeconds));
  const stale = [...stored.values()]
    .filter((row) => untouched(row) && !starts.has(row.startSeconds))
    .map((row) => row.id);
  if (stale.length > 0) {
    const removed = await tx
      .delete(sections)
      .where(
        and(
          inArray(sections.id, stale),
          noGuidedReference,
          sql`not exists (select 1 from ${lessons} where ${lessons.sectionId} = ${sections.id})`,
          sql`not exists (select 1 from ${progress} where ${progress.sectionId} = ${sections.id})`,
        ),
      )
      .returning({ id: sections.id });
    counts.sectionsRemoved += removed.length;
  }
  return loaded;
}

/** Removes what others tagged a section with under its old title; the loader's own tags follow the file. */
async function dropOldTags(tx: Tx, sectionId: string): Promise<number> {
  // The section is locked by now, as a review locks it first: this sees every review of the old title.
  const tags = await tx.select().from(sectionTopics).where(eq(sectionTopics.sectionId, sectionId));
  const old = tags.filter((tag) => tag.status !== "rejected" && !untouched(tag)).map((tag) => tag.topicId);
  if (old.length > 0) await tx.delete(sectionTopics).where(and(eq(sectionTopics.sectionId, sectionId), inArray(sectionTopics.topicId, old)));
  return old.length;
}

/**
 * The ids of these topics, adding or approving them; a topic the streamer
 * rejected is left out, and a proposed one they renamed is left for them to
 * approve. A slug is authoritative: the topic with that slug
 * is the one, and when it is rejected nothing else stands in for it. A new
 * slug whose name another live topic already has is refused (names are
 * unique among live topics), never merged into it. A topic named by name
 * matches by name, ignoring case.
 */
async function topicsNamed(tx: Tx, refs: TopicRef[], counts: LoadCounts, now: Date): Promise<string[]> {
  const ids = new Set<string>();
  // One topic per slug, and per name ignoring case for topics named by name.
  const unique = new Map(refs.map((ref) => [ref.bySlug ? `slug:${ref.slug}` : `name:${ref.name.toLowerCase()}`, ref]));
  for (const ref of unique.values()) {
    const { matches, live } = await liveTopic(tx, ref);
    if (live) {
      ids.add(live.id);
      // A proposal the streamer renamed is theirs to approve.
      if (live.status === "proposed" && live.proposedAt?.getTime() === live.updatedAt.getTime()) {
        // Publish only the file's metadata, never what an agent wrote.
        await tx
          .update(topics)
          .set({
            name: ref.name,
            slug: ref.bySlug ? ref.slug : await freeSlug(tx, ref.slug, live.id),
            description: ref.description,
            aliases: [],
            categoryId: null,
            status: "approved",
            updatedAt: now,
          })
          .where(eq(topics.id, live.id));
        counts.topicsApproved++;
      }
      continue;
    }
    if (matches.length > 0) continue;
    const [row] = await tx
      .insert(topics)
      .values({
        // A slug the content gives is free here (no topic has it); a slug made from a name may not be.
        slug: ref.bySlug ? ref.slug : await freeSlug(tx, ref.slug),
        name: ref.name,
        description: ref.description,
        status: "approved",
        proposedBy: LOADER,
        proposedAt: now,
        sourceRun: LOADER,
      })
      .returning({ id: topics.id });
    counts.topicsAdded++;
    ids.add(row!.id);
  }
  return [...ids];
}

/**
 * The topics a reference matches, and the live one among them. A proposed one
 * is locked, so no review changes it before it is promoted; when one did
 * while this waited for the lock, the reference is matched again.
 */
async function liveTopic(tx: Tx, ref: TopicRef) {
  const columns = {
    id: topics.id,
    slug: topics.slug,
    name: topics.name,
    status: topics.status,
    proposedAt: topics.proposedAt,
    updatedAt: topics.updatedAt,
  };
  for (;;) {
    const bySlug = ref.bySlug ? await tx.select(columns).from(topics).where(eq(topics.slug, ref.slug)) : [];
    const byName =
      bySlug.length > 0 ? [] : await tx.select(columns).from(topics).where(sql`lower(${topics.name}) = lower(${ref.name})`);
    // A slug is never merged into a topic with another slug that shares its name.
    const namesake = ref.bySlug && byName.find((topic) => topic.status !== "rejected");
    if (namesake) throw new Error(`topic ${ref.slug}: its name is taken by topic ${namesake.slug}`);
    const matches = bySlug.length > 0 ? bySlug : byName;
    const live = matches.find((topic) => topic.status !== "rejected");
    if (live?.status !== "proposed") return { matches, live };
    const [locked] = await tx.select(columns).from(topics).where(eq(topics.id, live.id)).for("update");
    if (locked?.updatedAt.getTime() === live.updatedAt.getTime()) return { matches, live };
  }
}

/** Makes the section's topic tags match, keeping tags the streamer rejected or someone else added. */
async function topicTags(tx: Tx, sectionId: string, topicIds: string[], counts: LoadCounts, now: Date): Promise<void> {
  const stored = await tx.select().from(sectionTopics).where(eq(sectionTopics.sectionId, sectionId));
  const byTopic = new Map(stored.map((tag) => [tag.topicId, tag]));
  for (const topicId of topicIds) {
    const tag = byTopic.get(topicId);
    if (!tag) {
      await tx.insert(sectionTopics).values({ sectionId, topicId, status: "approved", proposedBy: LOADER, proposedAt: now, updatedAt: now });
      counts.topicTagsAdded++;
    } else if (tag.status === "proposed") {
      await tx
        .update(sectionTopics)
        // The loader's from here on: a later file may remove it until a reviewer touches it.
        .set({ status: "approved", proposedBy: LOADER, proposedAt: now, note: null, updatedAt: now })
        .where(and(eq(sectionTopics.sectionId, sectionId), eq(sectionTopics.topicId, topicId), eq(sectionTopics.status, "proposed")));
    }
  }
  // `untouched` in the statement itself: a review can commit while this waits
  // for the row, and must win.
  const removed = await tx
    .delete(sectionTopics)
    .where(
      and(
        eq(sectionTopics.sectionId, sectionId),
        topicIds.length > 0 ? notInArray(sectionTopics.topicId, topicIds) : undefined,
        eq(sectionTopics.proposedBy, LOADER),
        eq(sectionTopics.status, "approved"),
        eq(sectionTopics.proposedAt, sectionTopics.updatedAt),
      ),
    )
    .returning({ topicId: sectionTopics.topicId });
  counts.topicTagsRemoved += removed.length;
}

/** Written by the loader and changed by nobody since (see the file's comment). */
function untouched(row: { proposedBy: string | null; status: string; proposedAt: Date | null; updatedAt: Date; source?: string }): boolean {
  return (
    row.proposedBy === LOADER &&
    row.status === "approved" &&
    (row.source === undefined || row.source === "agent") &&
    row.proposedAt !== null &&
    row.proposedAt.getTime() === row.updatedAt.getTime()
  );
}

/** "Argo CD" -> "argo-cd"; a name with no letters or digits becomes "topic". */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
  return slug || "topic";
}

/** A proposed topic being promoted can reuse its own slug if the reviewed name yields it. */
async function freeSlug(tx: Tx, slug: string, promotingId?: string): Promise<string> {
  const taken = new Set(
    (await tx.select({ id: topics.id, slug: topics.slug }).from(topics).where(sql`${topics.slug} = ${slug} or ${topics.slug} like ${`${slug}-%`}`))
      .filter((row) => row.id !== promotingId)
      .map((row) => row.slug),
  );
  if (!taken.has(slug)) return slug;
  for (let n = 2; ; n++) if (!taken.has(`${slug}-${n}`)) return `${slug}-${n}`;
}

/** The fields of `wanted` whose values differ from `stored`'s. */
function changed<T extends Record<string, unknown>>(stored: Record<string, unknown>, wanted: T): Partial<T> {
  const change: Partial<T> = {};
  for (const key of Object.keys(wanted) as (keyof T & string)[]) {
    if (!same(stored[key], wanted[key])) change[key] = wanted[key];
  }
  return change;
}

function same(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}
