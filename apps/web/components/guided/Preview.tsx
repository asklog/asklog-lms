import type { GuidedDraft, GuidedStep } from "@asklog-lms/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { sectionHref } from "@/lib/links";
import { kinds } from "./outline";
import s from "./Builder.module.css";

// Local to this mount. Previewing an unpublished draft never creates an
// enrollment, submits a learner answer or changes saved progress.
export function Preview({ draft, reset }: { draft: GuidedDraft; reset: () => void }) {
  const [done, setDone] = useState(new Set<string>());
  const [selected, select] = useState<string>();
  const steps = draft.modules.flatMap((m) => m.steps);
  const next = steps.find((step) => step.required && !done.has(step.id));
  const current = steps.find((step) => step.id === selected) ?? next;
  const byId = new Map(steps.map((step, i) => [step.id, i]));
  function blocker(step: GuidedStep) {
    if (done.has(step.id) || step.gate === "open") return;
    if (step.gate === "sequence") return next && byId.get(next.id)! < byId.get(step.id)! ? next : undefined;
    if (!done.has(step.gate)) return steps[byId.get(step.gate)!];
  }
  return <>
    <div className={s.between}>
      <p className="c-2">Learner preview · Progress resets when you leave.</p>
      <Button onClick={reset}>Reset preview</Button>
    </div>
    <div className={s.columns}>
      <aside className={s.outline} aria-label="Preview path">
        {draft.modules.map((module, i) => <div key={i} className={s.group}>
          <h2 className="t-h3">{module.title}</h2>
          {module.steps.map((step) => {
            const locked = blocker(step);
            return <button key={step.id} className={s.row} aria-current={step === current}
              disabled={!!locked} onClick={() => select(step.id)}>
              <span>{step.title}
                <span className={s.meta}>
                  {locked ? `Locked · Finish ${locked.title}` : done.has(step.id) ? "Done" : step === next ? "Next" : "Available"}
                  {!step.required && " · Optional"}
                </span>
              </span>
            </button>;
          })}
        </div>)}
      </aside>
      {current ? <section className={s.panel}>
        <p className="t-eyebrow c-3">{kinds[current.kind]}</p>
        <h2 className="t-h3">{current.title}</h2>
        {current.body && <p className={s.reading}>{current.body}</p>}
        {current.kind === "section" && <a className="link" href={sectionHref(current.sectionId)} target="_blank" rel="noreferrer">Play section ↗</a>}
        {done.has(current.id) ? <p className={s.live}>Done</p> : <Attempt key={current.id} step={current} complete={() => {
          setDone(new Set(done).add(current.id));
          select(undefined);
        }} />}
      </section> : <section className={s.panel}><h2 className="t-h3">Course complete</h2><p>All required steps are done.</p></section>}
    </div>
  </>;
}

function Attempt({ step, complete }: { step: GuidedStep; complete: () => void }) {
  const [choices, setChoices] = useState<Record<number, number>>({});
  const [result, setResult] = useState("");
  const rule = step.rule;
  if (rule.method === "manual") return <Button variant="teal" onClick={complete}>Mark done</Button>;
  if (rule.method === "checklist") return <>
    {rule.items.map((item, i) => <label key={i} className={s.check}>
      <input type="checkbox" checked={!!choices[i]} onChange={(e) => setChoices({ ...choices, [i]: Number(e.target.checked) })} />
      {item.label}{!item.required && " (optional)"}
    </label>)}
    <Button variant="teal" disabled={rule.items.some((item, i) => item.required && !choices[i])} onClick={complete}>Confirm</Button>
  </>;
  return <>
    {rule.questions.map((q, i) => <div className={s.question} key={i}>
      <h3 className="t-body">{q.prompt}</h3>
      {q.choices.map((label, j) => <label key={j} className={s.check}>
        <input type="radio" name={`question-${i}`} checked={choices[i] === j}
          onChange={() => { setChoices({ ...choices, [i]: j }); setResult(""); }} />
        {label}
      </label>)}
    </div>)}
    {result && <p role="status">{result}</p>}
    <Button variant="teal" disabled={rule.questions.some((_, i) => choices[i] === undefined)} onClick={() => {
      const missed = rule.questions.filter((q, i) => q.answer !== choices[i]);
      const score = rule.questions.length - missed.length;
      if (score >= rule.passCount) complete();
      else setResult(`${score} correct. Try again. ${missed.map((q) => q.hint).filter(Boolean).join(" ")}`);
    }}>Check answers</Button>
  </>;
}
