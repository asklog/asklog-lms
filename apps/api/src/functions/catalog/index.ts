import {
  courseInputSchema,
  courseOutputSchema,
  coursesInputSchema,
  coursesOutputSchema,
  searchInputSchema,
  searchOutputSchema,
  sectionInputSchema,
  sectionOutputSchema,
  statsInputSchema,
  statsOutputSchema,
  topicInputSchema,
  topicOutputSchema,
  topicsInputSchema,
  topicsOutputSchema,
  videoInputSchema,
  videoOutputSchema,
  videosInputSchema,
  videosOutputSchema,
} from "@asklog-lms/contracts";
import type { z } from "zod";
import {
  getCourse,
  getSection,
  getStats,
  getTopic,
  getVideo,
  listCourses,
  listTopics,
  listVideos,
  search,
} from "../../catalog/read.js";
import type { Budget } from "../../core/budget.js";
import type { AnyApiFunction, PublicApiFunction } from "../../core/types.js";

// The catalog's public reads (src/catalog/read.ts). Their schemas, and the
// types inferred from them, are in @asklog-lms/contracts (catalog-api.ts).
// Anyone may call them, so each has a request budget (src/core/budget.ts).

export const group = "catalog";

/** Search ranks every match: the costliest read, with the tightest budget. */
const SEARCH_BUDGET: Budget = { perClient: 30, total: 600 };
/** Page reads: a page view makes a few of these. */
const READ_BUDGET: Budget = { perClient: 120, total: 3000 };

/** A public catalog read, typed from its contract schemas. */
function read<In, Out>(
  name: string,
  inputSchema: z.ZodType<In>,
  outputSchema: z.ZodType<Out>,
  budget: Budget,
  run: (input: In) => Promise<Out>,
): PublicApiFunction<In, Out> {
  return { name, auth: "none", inputSchema, outputSchema, budget, run: (input) => run(input) };
}

export const functions: AnyApiFunction[] = [
  read("search", searchInputSchema, searchOutputSchema, SEARCH_BUDGET, search),
  read("topics", topicsInputSchema, topicsOutputSchema, READ_BUDGET, listTopics),
  read("topic", topicInputSchema, topicOutputSchema, READ_BUDGET, getTopic),
  read("courses", coursesInputSchema, coursesOutputSchema, READ_BUDGET, listCourses),
  read("course", courseInputSchema, courseOutputSchema, READ_BUDGET, getCourse),
  read("video", videoInputSchema, videoOutputSchema, READ_BUDGET, getVideo),
  read("videos", videosInputSchema, videosOutputSchema, READ_BUDGET, listVideos),
  read("section", sectionInputSchema, sectionOutputSchema, READ_BUDGET, getSection),
  // Reused for a minute (src/catalog/read.ts), so most calls cost no query.
  read("stats", statsInputSchema, statsOutputSchema, READ_BUDGET, () => getStats()),
];
