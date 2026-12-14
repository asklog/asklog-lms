import {
  courseProgressOutput,
  progressCourseInput,
  progressMarkInput,
  progressMarkOutput,
  progressPositionInput,
  progressPositionOutput,
  progressWatchedInput,
  progressWatchedOutput,
} from "@asklog-lms/contracts";
import { ApiError } from "../../core/errors.js";
import type { AnyApiFunction } from "../../core/types.js";
import { db } from "../../db/client.js";
import { courseProgress, findPlayableLesson, saveLessonProgress, watchedSections, type PlayableLesson } from "./store.js";

export const group = "progress";

/** The lesson, if the learner can play it; the same refusal whether it is missing, a draft's or withdrawn. */
async function playable(lessonId: string): Promise<PlayableLesson> {
  const lesson = await findPlayableLesson(db(), lessonId);
  if (!lesson) throw new ApiError("There is no lesson you can play by that id.", "NOT_FOUND");
  return lesson;
}

export const functions: AnyApiFunction[] = [
  {
    name: "course",
    inputSchema: progressCourseInput,
    outputSchema: courseProgressOutput,
    run: async ({ slug }, ctx) => {
      const result = await courseProgress(db(), ctx.caller.id, slug);
      if (!result) throw new ApiError("There is no course by that name.", "NOT_FOUND");
      return result;
    },
  },
  {
    name: "mark",
    inputSchema: progressMarkInput,
    outputSchema: progressMarkOutput,
    run: async ({ lessonId, done }, ctx) => {
      const stored = await saveLessonProgress(db(), ctx.caller.id, await playable(lessonId), { completed: done });
      return { done: stored.completed };
    },
  },
  {
    name: "position",
    inputSchema: progressPositionInput,
    outputSchema: progressPositionOutput,
    run: async ({ lessonId, positionSeconds }, ctx) => {
      const lesson = await playable(lessonId);
      if (lesson.durationSeconds !== null && positionSeconds > lesson.durationSeconds) {
        throw new ApiError("Invalid input: positionSeconds: past the end of the video", "INVALID_INPUT");
      }
      await saveLessonProgress(db(), ctx.caller.id, lesson, { positionSeconds });
      return {};
    },
  },
  {
    name: "watched",
    inputSchema: progressWatchedInput,
    outputSchema: progressWatchedOutput,
    run: async (_input, ctx) => watchedSections(db(), ctx.caller.id),
  },
];
