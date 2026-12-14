import { z } from "zod";
import { COURSE_LESSONS_MAX, COURSE_MODULES_MAX } from "./admin-courses.js";
import { RPC_BODY_BYTES } from "./envelope.js";

// JSONB rejects both NUL and unpaired UTF-16 surrogates. The Unicode
// regexp treats a well-formed surrogate pair as one code point.
const plain = z.string().refine((value) => !value.includes("\0") && !/[\uD800-\uDFFF]/u.test(value),
  "Use valid Unicode without null characters.");
const id = z.uuid().toLowerCase();
const slug = z.string().max(100).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const title = plain.trim().min(1).max(200);
const revision = z.int32().positive();
const manual = z.strictObject({ method: z.literal("manual") });
const checklist = z.strictObject({
  method: z.literal("checklist"),
  items: z.array(z.strictObject({ label: title, required: z.boolean() })).min(1).max(100)
    .refine((items) => items.some((item) => item.required), "Require at least one item."),
});
const question = z.strictObject({
  prompt: plain.trim().min(1).max(1000),
  choices: z.array(title).min(2).max(10).refine((choices) => new Set(choices).size === choices.length, "Duplicate choices."),
});
const quiz = z.strictObject({
  method: z.literal("quiz"),
  passCount: z.int().min(1).max(50),
  questions: z.array(question.extend({
    answer: z.int().nonnegative(),
    hint: plain.trim().max(500).optional(),
  }).refine((q) => q.answer < q.choices.length, "Choose an existing answer.")).min(1).max(50),
}).refine((q) => q.passCount <= q.questions.length, "Pass count exceeds question count.");
const rule = z.discriminatedUnion("method", [manual, checklist, quiz]);

// Client-generated IDs survive reordering. A named gate points to an earlier
// required step, so neither a cycle nor a dependency on bonus work is possible.
const stepFields = {
  id, title, required: z.boolean(),
  gate: z.union([z.enum(["sequence", "open"]), id]),
};
const body = plain.trim().min(1).max(10000);
export const guidedStep = z.discriminatedUnion("kind", [
  z.strictObject({ ...stepFields, kind: z.literal("task"), body, rule }),
  z.strictObject({ ...stepFields, kind: z.literal("read"), body, rule }),
  z.strictObject({ ...stepFields, kind: z.literal("section"), sectionId: id, body: body.optional(), rule }),
  z.strictObject({ ...stepFields, kind: z.literal("checklist"), body: body.optional(), rule: checklist }),
  z.strictObject({ ...stepFields, kind: z.literal("quiz"), body: body.optional(), rule: quiz }),
]);
export type GuidedStep = z.infer<typeof guidedStep>;

export const guidedDraft = z.strictObject({
  title,
  description: plain.trim().max(5000),
  modules: z.array(z.strictObject({ title, steps: z.array(guidedStep).max(COURSE_LESSONS_MAX) })).max(COURSE_MODULES_MAX),
}).superRefine(({ modules }, ctx) => {
  const seen = new Set<string>();
  const required = new Set<string>();
  for (const [m, module] of modules.entries()) {
    for (const [s, step] of module.steps.entries()) {
      const path = ["modules", m, "steps", s];
      if (seen.has(step.id)) ctx.addIssue({ code: "custom", path, message: "Duplicate step ID." });
      if (step.gate !== "sequence" && step.gate !== "open" && !required.has(step.gate)) {
        ctx.addIssue({ code: "custom", path, message: "Choose an earlier required step as the gate." });
      }
      seen.add(step.id);
      if (step.required) required.add(step.id);
    }
  }
  if (seen.size > COURSE_LESSONS_MAX) ctx.addIssue({ code: "custom", message: "Too many steps." });
});
export type GuidedDraft = z.infer<typeof guidedDraft>;

export const guidedCreate = z.strictObject({ slug, title });
export const guidedBySlug = z.strictObject({ slug });
export const guidedPublish = z.strictObject({ slug, revision });
export const guidedSave = guidedPublish.extend({ draft: guidedDraft }).refine(
  (input) => new TextEncoder().encode(JSON.stringify(input)).byteLength <= RPC_BODY_BYTES,
  "The draft is too large. Shorten the course to fit the 100 KiB request limit.",
);
export const guidedAdminCourse = z.object({ slug, revision, publishedVersion: revision.nullable(), draft: guidedDraft });
export const guidedAdminList = z.object({
  courses: z.array(guidedAdminCourse.omit({ draft: true }).extend({ title })),
});

// Public outlines and learner paths are allowlists. Only the step endpoint
// returns content and it never returns the grading key.
const summary = z.object({ slug, version: revision, title, description: z.string() });
export const guidedList = z.object({ courses: z.array(summary) });
const outlineStep = z.object({ ...stepFields, kind: z.enum(["task", "read", "section", "checklist", "quiz"]) });
const moduleSchema = z.object({ title, steps: z.array(outlineStep) });
export const guidedOutline = summary.extend({ modules: z.array(moduleSchema) });
const state = outlineStep.extend({
  state: z.enum(["done", "locked", "next", "available"]),
  blockedBy: id.nullable(),
  unavailable: z.boolean(),
});
export const guidedPath = summary.extend({
  modules: z.array(moduleSchema.extend({ steps: z.array(state) })),
  nextStepId: id.nullable(),
  requiredCount: z.int(),
  completedRequired: z.int(),
});
export type GuidedPath = z.infer<typeof guidedPath>;

export const guidedStart = z.strictObject({ slug, version: revision });
export const guidedStepInput = guidedStart.extend({ stepId: id });
export const guidedContent = outlineStep.extend({
  body: body.optional(),
  rule: z.discriminatedUnion("method", [
    manual, checklist, z.strictObject({ method: z.literal("quiz"), passCount: z.int(), questions: z.array(question) }),
  ]),
  section: z.object({ id, externalId: z.string(), startSeconds: z.int(), endSeconds: z.int().nullable() }).optional(),
  positionSeconds: z.int().nullable(),
  checked: z.array(z.int()),
  done: z.boolean(),
});
export type GuidedContent = z.infer<typeof guidedContent>;

const action = z.discriminatedUnion("method", [
  manual,
  z.strictObject({ method: z.literal("position"), positionSeconds: z.int32().nonnegative() }),
  z.strictObject({ method: z.literal("checklist"), checked: z.array(z.int().nonnegative()).max(100), confirm: z.boolean() }),
  z.strictObject({ method: z.literal("quiz"), answers: z.array(z.int().nonnegative()).min(1).max(50) }),
]);
export const guidedSubmit = guidedStepInput.extend({ action });
export type GuidedSubmission = z.infer<typeof guidedSubmit>;
export const guidedResult = z.object({
  path: guidedPath,
  done: z.boolean(),
  score: z.int().optional(),
  hints: z.array(z.string()).optional(),
});
export type GuidedResult = z.infer<typeof guidedResult>;
