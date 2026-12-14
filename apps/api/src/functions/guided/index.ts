import {
  guidedAdminCourse, guidedAdminList, guidedBySlug, guidedContent, guidedCreate, guidedList, guidedOutline,
  guidedPath, guidedPublish, guidedResult, guidedSave, guidedStart, guidedStepInput, guidedSubmit,
} from "@asklog-lms/contracts";
import { z } from "zod";
import type { AnyApiFunction } from "../../core/types.js";
import { db } from "../../db/client.js";
import { catalog, create, draft, drafts, edit, outline } from "./courses.js";
import { openStep, start, submit } from "./learning.js";

const readBudget = { perClient: 120, total: 3000 };

export const functions: AnyApiFunction[] = [
  {
    name: "admin/guided-courses", auth: "admin", inputSchema: z.strictObject({}), outputSchema: guidedAdminList,
    run: () => drafts(db()),
  },
  {
    name: "admin/guided-course", auth: "admin", inputSchema: guidedBySlug, outputSchema: guidedAdminCourse,
    run: ({ slug }) => draft(db(), slug),
  },
  {
    name: "admin/guided-create", auth: "admin", inputSchema: guidedCreate, outputSchema: guidedAdminCourse,
    run: ({ slug, title }) => create(db(), slug, title),
  },
  {
    name: "admin/guided-save", auth: "admin", inputSchema: guidedSave, outputSchema: guidedAdminCourse,
    run: ({ slug, revision, draft }) => edit(db(), slug, revision, draft),
  },
  {
    name: "admin/guided-publish", auth: "admin", inputSchema: guidedPublish, outputSchema: guidedAdminCourse,
    run: ({ slug, revision }) => edit(db(), slug, revision),
  },
  {
    name: "guided/courses", auth: "none", budget: readBudget, inputSchema: z.strictObject({}), outputSchema: guidedList,
    run: () => catalog(db()),
  },
  {
    name: "guided/outline", auth: "none", budget: readBudget, inputSchema: guidedBySlug, outputSchema: guidedOutline,
    run: ({ slug }) => outline(db(), slug),
  },
  {
    name: "guided/start", auth: "required", inputSchema: guidedStart, outputSchema: guidedPath,
    run: (input, { caller }) => start(db(), caller.id, input),
  },
  {
    name: "guided/step", auth: "required", inputSchema: guidedStepInput, outputSchema: guidedContent,
    run: (input, { caller }) => openStep(db(), caller.id, input),
  },
  {
    name: "guided/submit", auth: "required", inputSchema: guidedSubmit, outputSchema: guidedResult,
    run: (input, { caller }) => submit(db(), caller.id, input),
  },
];
