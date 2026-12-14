import type { AdminLibraryOutput, AdminLibrarySection, GuidedDraft, GuidedStep } from "@asklog-lms/contracts";
import { formatDate, formatTimecode } from "@asklog-lms/design";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorState, LoadingState } from "@/components/ui/States";
import { adminCall, failureText } from "@/lib/admin";
import { nextOffset } from "@/lib/catalog";
import { sectionHref } from "@/lib/links";
import { useLoad } from "@/lib/useLoad";
import { newQuestion, newRule, prerequisites, type Rule } from "./outline";
import s from "./Builder.module.css";

interface Props {
  draft: GuidedDraft;
  step: GuidedStep;
  change: (edit: (copy: GuidedStep) => void) => void;
}

export function StepEditor({ draft, step, change }: Props) {
  const earlier = prerequisites(draft, step);
  const invalid = step.gate !== "open" && step.gate !== "sequence" && !earlier.some((v) => v.id === step.gate);
  const requiredBody = step.kind === "read" || step.kind === "task";
  return <>
    <label className={s.field}>Step title
      <input value={step.title} maxLength={200} onChange={(e) => change((v) => { v.title = e.target.value; })} />
    </label>
    {step.kind === "section" && <Library id={step.sectionId} pick={(section) => change((v) => {
      if (v.kind === "section") {
        v.sectionId = section.id;
        if (!v.title.trim()) v.title = section.title.slice(0, 200);
      }
    })} />}
    <label className={s.field}>
      {step.kind === "read" ? "Reading" : step.kind === "task" ? "Instructions and success criteria" : "Instructions (optional)"}
      <textarea rows={requiredBody ? 5 : 2} value={step.body ?? ""} maxLength={10000}
        onChange={(e) => change((v) => {
          if (e.target.value.trim() || requiredBody) v.body = e.target.value;
          else delete v.body;
        })} />
    </label>
    <div className={s.divider}>
      <h3 className="t-h3">Access</h3>
      <label className={s.check}>
        <input type="checkbox" checked={step.required} onChange={(e) => change((v) => { v.required = e.target.checked; })} />
        Required to finish the course
      </label>
      <label className={s.field}>Unlock this step
        <select aria-invalid={invalid} value={step.gate} onChange={(e) => change((v) => { v.gate = e.target.value; })}>
          <option value="sequence">After prior required steps</option>
          <option value="open">At course start</option>
          {earlier.map((v, i) => <option key={v.id} value={v.id}>After {i + 1}. {v.title || "Untitled step"}</option>)}
          {invalid && <option value={step.gate} disabled>Choose a new prerequisite</option>}
        </select>
      </label>
      {invalid && <p role="alert" className={s.error}>This prerequisite must be an earlier required step.</p>}
    </div>
    <div className={s.divider}>
      <h3 className="t-h3">Completion</h3>
      {step.kind !== "quiz" && step.kind !== "checklist" && <label className={s.field}>Complete by
        <select value={step.rule.method} onChange={(e) => {
          if (step.rule.method !== "manual" && !window.confirm("Replace the current completion rule and its content?")) return;
          change((v) => { v.rule = newRule(e.target.value as Rule["method"]); });
        }}>
          <option value="manual">{step.kind === "read" ? "Acknowledging the reading" : "Marking the step done"}</option>
          <option value="checklist">Confirming required items</option>
          <option value="quiz">Passing a quiz</option>
        </select>
      </label>}
      {step.rule.method === "checklist" && <Checklist rule={step.rule} change={(edit) => change((v) => {
        if (v.rule.method === "checklist") edit(v.rule);
      })} />}
      {step.rule.method === "quiz" && <Quiz rule={step.rule} change={(edit) => change((v) => {
        if (v.rule.method === "quiz") edit(v.rule);
      })} />}
    </div>
  </>;
}

type RuleProps<M extends Rule["method"]> = {
  rule: Extract<Rule, { method: M }>;
  change: (edit: (rule: Extract<Rule, { method: M }>) => void) => void;
};

function Checklist({ rule, change }: RuleProps<"checklist">) {
  return <>
    <p className="t-small c-2">Learners confirm once they have checked all required items.</p>
    {rule.items.map((item, i) => (
      <div className={s.item} key={i}>
        <label className={s.field}>
          <span className="sr-only">Item {i + 1}</span>
          <input maxLength={200} placeholder={`Item ${i + 1}`} value={item.label}
            onChange={(e) => change((v) => { v.items[i]!.label = e.target.value; })} />
        </label>
        <label className={s.check}>
          <input type="checkbox" checked={item.required} aria-label={`Require item ${i + 1}`}
            onChange={(e) => change((v) => { v.items[i]!.required = e.target.checked; })} /> Required
        </label>
        <Remove label={`item ${i + 1}`} disabled={rule.items.length === 1} onClick={() => change((v) => v.items.splice(i, 1))} />
      </div>
    ))}
    <Button disabled={rule.items.length >= 100} onClick={() => change((v) => v.items.push({ label: "", required: true }))}>+ Add item</Button>
  </>;
}

function Remove({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return <button type="button" className={s.remove} aria-label={`Remove ${label}`} disabled={disabled} onClick={onClick}>×</button>;
}

function Quiz({ rule, change }: RuleProps<"quiz">) {
  return <>
    {rule.questions.map((q, i) => {
      function edit(fn: (question: typeof q) => void) {
        change((v) => fn(v.questions[i]!));
      }
      return <div className={s.question} key={i} role="group" aria-label={`Question ${i + 1}`}>
        <div className={s.between}>
          <h4 className="t-eyebrow c-2">Question {i + 1}</h4>
          {rule.questions.length > 1 && <Remove label={`question ${i + 1}`} disabled={false} onClick={() => change((v) => {
            v.questions.splice(i, 1);
            v.passCount = Math.min(v.passCount, v.questions.length);
          })} />}
        </div>
        <label className={s.field}>Prompt
          <textarea rows={2} maxLength={1000} value={q.prompt} onChange={(e) => edit((v) => { v.prompt = e.target.value; })} />
        </label>
        <p className="t-small c-2">Select the correct answer. To remove it, select another answer first.</p>
        {q.choices.map((choice, j) => <div key={j} className={s.choice}>
          <label className={s.check}>
            <input type="radio" name={`correct-${i}`} checked={q.answer === j} aria-label={`Correct answer ${j + 1}`}
              onChange={() => edit((v) => { v.answer = j; })} />
          </label>
          <label className={s.field}>
            <span className="sr-only">Answer {j + 1}</span>
            <input maxLength={200} value={choice} placeholder={`Answer ${j + 1}`} onChange={(e) => edit((v) => { v.choices[j] = e.target.value; })} />
          </label>
          <Remove label={`answer ${j + 1}`} disabled={q.choices.length <= 2 || q.answer === j} onClick={() => edit((v) => {
            v.choices.splice(j, 1);
            if (v.answer > j) v.answer--;
          })} />
        </div>)}
        <Button disabled={q.choices.length === 10} onClick={() => edit((v) => v.choices.push(""))}>+ Add answer</Button>
        <label className={s.field}>Hint after a missed answer (optional)
          <input value={q.hint ?? ""} maxLength={500} onChange={(e) => edit((v) => { v.hint = e.target.value; })} />
        </label>
      </div>;
    })}
    <Button disabled={rule.questions.length === 50} onClick={() => change((v) => v.questions.push(newQuestion()))}>+ Add question</Button>
    <label className={s.field}>Correct answers needed to pass
      <select value={rule.passCount} onChange={(e) => change((v) => { v.passCount = Number(e.target.value); })}>
        {rule.questions.map((_, i) => <option key={i} value={i + 1}>{i + 1} of {rule.questions.length}</option>)}
      </select>
    </label>
  </>;
}

function Library({ id, pick }: { id: string; pick: (section: AdminLibrarySection) => void }) {
  const [show, setShow] = useState(!id);
  return <div className={s.stack}>
    {id && <div className={s.between}>
      <a className="link" href={sectionHref(id)} target="_blank" rel="noreferrer">Open selected section ↗</a>
      <Button onClick={() => setShow(!show)}>{show ? "Cancel" : "Change section"}</Button>
    </div>}
    {show && <Search pick={(section) => { pick(section); setShow(false); }} />}
  </div>;
}

function Search({ pick }: { pick: (section: AdminLibrarySection) => void }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState({ query: "", offset: 0 });
  const limit = 5;
  const list = useLoad(() => adminCall<AdminLibraryOutput>("library", { kind: "sections", ...page, limit }), [page]);
  const next = list.status === "ready" && nextOffset(list.data.page, list.data.sections.length);
  return <div className={s.question}>
    <form onSubmit={(e) => { e.preventDefault(); setPage({ query, offset: 0 }); }} className={s.item}>
      <label className={s.field}>
        <span className="sr-only">Section title</span>
        <input type="search" placeholder="Section title" maxLength={200} value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <Button type="submit" icon="search">Search</Button>
    </form>
    {list.status === "loading" && <LoadingState label="Finding approved sections" rows={2} />}
    {list.status === "error" && <ErrorState title="Could not load sections" actions={<Button onClick={list.retry}>Retry</Button>}>
      {failureText(list.error)}
    </ErrorState>}
    {list.status === "ready" && <>
      {list.data.sections.length === 0 && <p>No approved sections found.</p>}
      {list.data.sections.map((v) => <button key={v.id} className={s.row} disabled={!v.video.available} onClick={() => pick(v)}>
        <span>{v.title}
          <span className={s.meta}>{v.video.title}{v.video.publishedAt && ` · ${formatDate(v.video.publishedAt)}`}</span>
          <span className="t-mono">{formatTimecode(v.startSeconds)}{v.endSeconds !== null && ` - ${formatTimecode(v.endSeconds)}`}
            {!v.video.available && " · Unavailable"}</span>
        </span>
      </button>)}
      <div className={s.actions}>
        {page.offset > 0 && <Button onClick={() => setPage({ ...page, offset: page.offset - limit })}>Previous</Button>}
        {next && <Button onClick={() => setPage({ ...page, offset: next })}>Next</Button>}
      </div>
    </>}
  </div>;
}
