/**
 * One stream's content, as the content workers write it: the video, and its
 * sections with their summaries, topics and transcripts. One JSON file per
 * video; the api's `load-content` script imports a folder of them. The files
 * stay outside the repository.
 */
import { z } from "zod";

/**
 * Text without NUL or other control characters but tab and line breaks:
 * Postgres refuses NUL in text, and a load must never fail halfway on a file
 * that passed the check.
 */
const plain = z.string().refine((value) => ![...value].some(isControl), "contains a control character");
const text = plain.trim().min(1);

function isControl(char: string): boolean {
  const code = char.charCodeAt(0);
  return (code < 0x20 && char !== "\t" && char !== "\n" && char !== "\r") || code === 0x7f;
}

/** Whole seconds, within Postgres' integer. */
const seconds = z.number().int().min(0).max(2_147_483_647);

export const streamSectionSchema = z
  .object({
    startSeconds: seconds,
    endSeconds: seconds.nullable(),
    title: text,
    summary: plain.trim().nullable().default(null),
    /**
     * The section's topics: a slug from the folder's topic catalog
     * (`topicCatalogSchema`, "argo-cd"), or a name as shown to viewers
     * ("Argo CD").
     */
    topics: z.array(text).default([]),
    transcript: plain.trim().nullable().default(null),
  })
  .refine((section) => section.endSeconds === null || section.endSeconds > section.startSeconds, {
    message: "a section must end after it starts",
    path: ["endSeconds"],
  });
export type StreamSection = z.infer<typeof streamSectionSchema>;

export const streamContentSchema = z
  .object({
    video: z.object({
      /** The YouTube video id. */
      externalId: z.string().regex(/^[A-Za-z0-9_-]{11}$/, "not a YouTube video id"),
      title: text,
      publishedAt: z.iso.datetime({ offset: true }),
      durationSeconds: seconds.positive(),
      thumbnailUrl: z.url().nullable().default(null),
      description: plain.default(""),
      kind: z.enum(["live", "upload"]),
    }),
    sections: z.array(streamSectionSchema),
  })
  .superRefine((content, context) => {
    const starts = new Set<number>();
    content.sections.forEach((section, i) => {
      if (starts.has(section.startSeconds)) {
        context.addIssue({ code: "custom", message: "two sections start at the same second", path: ["sections", i, "startSeconds"] });
      }
      starts.add(section.startSeconds);
      if ((section.endSeconds ?? section.startSeconds) > content.video.durationSeconds) {
        context.addIssue({ code: "custom", message: "a section ends after the video does", path: ["sections", i, "endSeconds"] });
      }
    });
  });
export type StreamContent = z.infer<typeof streamContentSchema>;

/** A topic slug: lower-case words joined by single hyphens, as the catalog's slugs are. */
export const TOPIC_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * The folder's topic catalog (`topics.json`, optional): each slug the
 * sections use, with its description, or its name and description.
 */
export const topicCatalogSchema = z.object({
  topics: z.record(
    z.string().regex(TOPIC_SLUG, "not a topic slug"),
    z.union([text, z.object({ name: text, description: plain.trim().nullable().default(null) })]),
  ),
});
export type TopicCatalog = z.infer<typeof topicCatalogSchema>;
