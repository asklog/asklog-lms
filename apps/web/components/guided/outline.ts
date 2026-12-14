import { guidedDraft, type GuidedDraft, type GuidedStep } from "@asklog-lms/contracts";

export const kinds = { task: "Task", read: "Reading", checklist: "Checklist", quiz: "Quiz", section: "Stream section" };
export type Kind = GuidedStep["kind"];
export type Rule = GuidedStep["rule"];
export type Selection = { module: number; step?: number } | null;

export function newQuestion() {
  return { prompt: "", choices: ["", ""], answer: 0 };
}

export function newRule(method: Rule["method"]): Rule {
  switch (method) {
    case "checklist": return { method, items: [{ label: "", required: true }] };
    case "quiz": return { method, passCount: 1, questions: [newQuestion()] };
    case "manual": return { method };
  }
}

export function newStep(kind: Kind): GuidedStep {
  const common = { id: crypto.randomUUID(), title: "", required: true, gate: "sequence" };
  switch (kind) {
    case "checklist": return { ...common, kind, rule: { method: kind, items: [{ label: "", required: true }] } };
    case "quiz": return { ...common, kind, rule: { method: kind, questions: [newQuestion()], passCount: 1 } };
    case "section": return { ...common, kind, sectionId: "", rule: { method: "manual" } };
    default: return { ...common, kind, body: "", rule: { method: "manual" } };
  }
}

export function prerequisites(draft: GuidedDraft, step: GuidedStep) {
  const all = draft.modules.flatMap((m) => m.steps);
  return all.slice(0, all.findIndex((s) => s.id === step.id)).filter((s) => s.required);
}

export function validate(draft: GuidedDraft, publishing: boolean): { message: string; at: Selection } | null {
  const result = guidedDraft.safeParse(draft);
  if (!result.success) {
    const { path, message } = result.error.issues[0]!;
    const module = path[1];
    const step = path[3];
    const at = typeof module === "number" ? { module, step: typeof step === "number" ? step : undefined } : null;
    const field = path.at(-1);
    const help: Record<string, string> = {
      title: "Enter a title.", body: "Add the reading or instructions.", sectionId: "Choose a stream section.",
      label: "Enter the checklist item.", prompt: "Enter the question.", choices: "Give each answer a different label.",
    };
    const problem = path.includes("choices") ? "Give each answer a different, nonempty label." : help[String(field)] ?? message;
    return { message: problem, at };
  }
  if (!publishing) return null;
  if (!draft.modules.length) return { message: "Add a module first.", at: null };
  const empty = draft.modules.findIndex((m) => !m.steps.length);
  if (empty >= 0) return { message: "Add a step to this module.", at: { module: empty } };
  if (!draft.modules.some((m) => m.steps.some((step) => step.required))) {
    return { message: "Make at least one step required.", at: { module: 0, step: 0 } };
  }
  return null;
}
