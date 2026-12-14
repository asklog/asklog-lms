import type { GuidedContent, GuidedPath, GuidedResult, GuidedStep, GuidedSubmission } from "@asklog-lms/contracts";
import { and, eq } from "drizzle-orm";
import { ApiError } from "../../core/errors.js";
import type { Db } from "../../db/client.js";
import {
  guidedCourses as courses, guidedEnrollments as enrollments, guidedProgress as progress, guidedVersions as versions,
} from "../../db/schema.js";
import { missing, playableSections, stepSummary, type Tx } from "./courses.js";

type CourseRequest = Pick<GuidedSubmission, "slug" | "version">;
type StepRequest = Omit<GuidedSubmission, "action">;
type Session = Awaited<ReturnType<typeof load>>;
type StepState = GuidedPath["modules"][number]["steps"][number];
const stale = () => new ApiError("Reload your course to continue on your version.", "CONFLICT");

async function load(tx: Tx, userId: string, { slug, version }: CourseRequest, start = false) {
  const [course] = await tx.select({ id: courses.id, published: courses.publishedVersion })
    .from(courses).where(eq(courses.slug, slug)).for("share");
  if (!course?.published) throw missing();
  const courseId = course.id;
  // Only the current version can be started. A repeat start resumes the
  // existing pin, including after a newer version has been published.
  if (start && course.published === version) {
    await tx.insert(enrollments).values({ userId, courseId, version }).onConflictDoNothing();
  }
  // Serialize progress changes per enrollment, including calls in one batch.
  // Read credit only after taking this lock, in a new statement.
  const [pin] = await tx.select({ version: enrollments.version, outline: versions.outline })
    .from(enrollments).innerJoin(versions, and(
      eq(versions.courseId, enrollments.courseId), eq(versions.version, enrollments.version),
    )).where(and(eq(enrollments.userId, userId), eq(enrollments.courseId, courseId)))
    .for("update", { of: enrollments });
  if (!pin || (!start && pin.version !== version)) throw stale();
  const rows = await tx.select().from(progress).where(and(eq(progress.userId, userId), eq(progress.courseId, courseId)));
  const records = new Map(rows.map((row) => [row.stepId, row]));
  const steps = pin.outline.modules.flatMap((m) => m.steps);
  const media = await playableSections(tx, steps);
  return { userId, courseId, slug, ...pin, steps, records, media };
}

// The same computation drives navigation and authorizes every read and write.
function states({ steps, records, media }: Session) {
  const byId = new Map<string, StepState>();
  let nextStepId: string | null = null;
  let requiredCount = 0;
  let completedRequired = 0;
  for (const step of steps) {
    const { id, gate, required } = step;
    const done = !!records.get(id)?.completedAt;
    let blockedBy: string | null = null;
    if (!done && gate !== "open") {
      if (gate === "sequence") blockedBy = nextStepId;
      else if (!records.get(gate)?.completedAt) blockedBy = gate;
    }
    if (required) {
      requiredCount++;
      if (done) completedRequired++;
      else nextStepId ??= id;
    }
    byId.set(id, {
      ...stepSummary(step),
      state: done ? "done" : blockedBy ? "locked" : id === nextStepId ? "next" : "available",
      blockedBy,
      unavailable: step.kind === "section" && !media.has(step.sectionId),
    });
  }
  return { byId, nextStepId, requiredCount, completedRequired };
}

function path(session: Session): GuidedPath {
  const { slug, version, outline } = session;
  const { byId, ...counts } = states(session);
  const modules = outline.modules.map((module) => ({
    title: module.title,
    steps: module.steps.map((step) => byId.get(step.id)!),
  }));
  return { slug, version, title: outline.title, description: outline.description, modules, ...counts };
}

export function start(db: Db, userId: string, input: CourseRequest) {
  return db.transaction(async (tx) => path(await load(tx, userId, input, true)));
}

function unlocked(session: Session, stepId: string) {
  const step = session.steps.find((s) => s.id === stepId);
  if (!step) throw new ApiError("Step not found.", "NOT_FOUND");
  const { byId } = states(session);
  const state = byId.get(stepId)!;
  if (state.blockedBy) {
    const blocker = byId.get(state.blockedBy)!;
    throw new ApiError(`Complete "${blocker.title}" first.`, "FORBIDDEN");
  }
  if (state.unavailable) throw new ApiError("This section is unavailable.", "CONFLICT");
  return step;
}

function learnerRule(rule: GuidedStep["rule"]): GuidedContent["rule"] {
  if (rule.method !== "quiz") return rule;
  return {
    method: "quiz", passCount: rule.passCount,
    questions: rule.questions.map(({ prompt, choices }) => ({ prompt, choices })),
  };
}

function inClip(clip: { startSeconds: number; endSeconds: number | null; duration: number | null }, seconds: number) {
  return seconds >= clip.startSeconds && seconds <= (clip.endSeconds ?? clip.duration!);
}

export function openStep(db: Db, userId: string, input: StepRequest): Promise<GuidedContent> {
  return db.transaction(async (tx) => {
    const session = await load(tx, userId, input);
    const step = unlocked(session, input.stepId);
    const record = session.records.get(step.id);
    const section = step.kind === "section" ? session.media.get(step.sectionId) : undefined;
    const seconds = record?.positionSeconds;
    const positionSeconds = section && seconds != null && inClip(section, seconds) ? seconds : null;
    return {
      ...stepSummary(step), body: step.body, rule: learnerRule(step.rule),
      section, positionSeconds, checked: record?.checked ?? [], done: !!record?.completedAt,
    };
  });
}

function invalid(): never {
  throw new ApiError("The submission does not match this step.", "INVALID_INPUT");
}

export function submit(db: Db, userId: string, input: GuidedSubmission): Promise<GuidedResult> {
  return db.transaction(async (tx) => {
    const session = await load(tx, userId, input);
    const step = unlocked(session, input.stepId);
    const { rule } = step;
    const { action } = input;
    const previous = session.records.get(step.id);

    let change: Partial<Pick<typeof progress.$inferInsert, "checked" | "positionSeconds" | "completedAt">>;
    let feedback: Pick<GuidedResult, "score" | "hints"> = {};
    switch (action.method) {
      case "position": {
        if (step.kind !== "section") invalid();
        const clip = session.media.get(step.sectionId)!;
        if (!inClip(clip, action.positionSeconds)) invalid();
        change = { positionSeconds: action.positionSeconds };
        break;
      }
      case "checklist": {
        if (rule.method !== "checklist") invalid();
        const checked = new Set(action.checked);
        if (checked.size !== action.checked.length || action.checked.some((i) => i >= rule.items.length)) invalid();
        const ready = rule.items.every((item, i) => !item.required || checked.has(i));
        if (action.confirm && !ready) throw new ApiError("Check every required item first.", "CONFLICT");
        change = { checked: action.checked, completedAt: action.confirm ? new Date() : null };
        break;
      }
      case "quiz": {
        if (rule.method !== "quiz" || action.answers.length !== rule.questions.length) invalid();
        const missed = rule.questions.filter((q, i) => {
          if (action.answers[i]! >= q.choices.length) invalid();
          return action.answers[i] !== q.answer;
        });
        const score = rule.questions.length - missed.length;
        if (!previous?.completedAt && score < rule.passCount) {
          return { path: path(session), done: false, score, hints: missed.flatMap((q) => q.hint ? [q.hint] : []) };
        }
        feedback = { score };
        change = { completedAt: new Date() };
        break;
      }
      case "manual":
        if (rule.method !== "manual") invalid();
        change = { completedAt: new Date() };
    }
    // Only a valid submission can be a retry. Keep the original credit and
    // ticks, but continue accepting playback positions on a revisit.
    if (previous?.completedAt && action.method !== "position") return { path: path(session), done: true };
    const [row] = await tx.insert(progress).values({ userId, courseId: session.courseId, stepId: step.id, ...change })
      .onConflictDoUpdate({ target: [progress.userId, progress.courseId, progress.stepId], set: change }).returning();
    session.records.set(step.id, row!);
    return { path: path(session), done: !!row!.completedAt, ...feedback };
  });
}
