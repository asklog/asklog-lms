import type { AdminSectionAvailabilityOutput, GuidedDraft, GuidedStep } from "@asklog-lms/contracts";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { ErrorState, LoadingState } from "@/components/ui/States";
import { adminCall, failureText } from "@/lib/admin";
import { sectionHref } from "@/lib/links";
import { useLoad } from "@/lib/useLoad";
import { kinds } from "./outline";
import s from "./Builder.module.css";

type PreviewProps = { draft: GuidedDraft; reset: () => void };

export function Preview(props: PreviewProps) {
  const sectionIds = useMemo(() => {
    const ids = props.draft.modules.flatMap((m) => m.steps.flatMap((step) =>
      step.kind === "section" ? [step.sectionId] : []));
    return [...new Set(ids)];
  }, [props.draft]);
  if (!sectionIds.length) return <Path {...props} available={new Set()} />;
  return <CheckSections {...props} sectionIds={sectionIds} />;
}

function CheckSections({ sectionIds, ...props }: PreviewProps & { sectionIds: string[] }) {
  const result = useLoad(() => adminCall<AdminSectionAvailabilityOutput>("section-availability", { sectionIds }), [sectionIds]);
  if (result.status === "loading") return <LoadingState label="Checking stream sections" />;
  if (result.status === "error") {
    return <ErrorState title="Could not check stream sections" actions={<Button onClick={result.retry}>Try again</Button>}>
      {failureText(result.error)}
    </ErrorState>;
  }
  return <Path {...props} available={new Set(result.data.available)} />;
}

// Local to this mount. Previewing an unpublished draft never creates an
// enrollment, submits a learner answer or changes saved progress.
function Path({ draft, reset, available }: PreviewProps & { available: Set<string> }) {
  const [done, setDone] = useState(new Set<string>());
  const [selected, select] = useState<string>();
  const detail = useRef<HTMLElement>(null);
  const [checks, setChecks] = useState<Record<string, number[]>>({});
  const steps = draft.modules.flatMap((m) => m.steps);
  const required = steps.filter((step) => step.required);
  const completed = required.filter((step) => done.has(step.id)).length;
  const next = required.find((step) => !done.has(step.id));
  const current = steps.find((step) => step.id === selected) ?? next;
  const byId = new Map(steps.map((step, i) => [step.id, i]));
  function blocker(step: GuidedStep) {
    if (done.has(step.id) || step.gate === "open") return;
    if (step.gate === "sequence") return next && byId.get(next.id)! < byId.get(step.id)! ? next : undefined;
    if (!done.has(step.gate)) return steps[byId.get(step.gate)!];
  }
  const locked = current && blocker(current);
  const unavailable = (step: GuidedStep) => step.kind === "section" && !available.has(step.sectionId);

  function view(id?: string) {
    select(id);
    requestAnimationFrame(() => {
      const heading = detail.current?.querySelector("h2");
      heading?.focus({ preventScroll: true });
      detail.current?.scrollIntoView?.({ block: "nearest" });
    });
  }

  return <>
    <div className={s.between}>
      <p className="c-2">Learner preview · Progress resets when you leave.</p>
      <Button onClick={reset}>Reset preview</Button>
    </div>
    <div className={s.columns}>
      <aside className={s.outline} aria-label="Preview path">
        <div className={s.between}>
          <h2 className="t-h3">Course progress</h2>
          <span className="t-mono c-2">{completed} / {required.length} required</span>
        </div>
        <div className={s.track} role="progressbar" aria-label="Required steps"
          style={{ gap: `min(2px, ${30 / required.length}%)` }}
          aria-valuemin={0} aria-valuemax={required.length} aria-valuenow={completed}
          aria-valuetext={`${completed} of ${required.length} required steps done`}>
          {required.map((step) => <span key={step.id} data-done={done.has(step.id)} data-next={step === next} />)}
        </div>
        {draft.description && <p className="t-small c-2">{draft.description}</p>}
        {draft.modules.map((module, i) => <div key={i} className={s.group}>
          <h3 className="t-eyebrow c-2">{module.title}</h3>
          {module.steps.map((step, index) => {
            const past = done.has(step.id);
            const state = unavailable(step) ? "Unavailable" : past ? "Done" : blocker(step) ? "Locked" : step === next ? "Next" : "Available";
            return <button key={step.id} className={s.row} aria-current={step === current}
              data-state={state} onClick={() => view(step.id)}>
              <span className={s.number} aria-hidden="true">{past ? <Icon name="check" size={16} /> : index + 1}</span>
              <span>{step.title}
                <span className={s.meta}>{state} · {kinds[step.kind]}{!step.required && " · Optional"}</span>
              </span>
            </button>;
          })}
        </div>)}
      </aside>
      <section ref={detail} className={s.panel}>
        {!next && <div role="status" className={s.live}>Course complete</div>}
        {current ? <>
          <p className="t-eyebrow c-3">{kinds[current.kind]} · {current.required ? "Required" : "Optional"}</p>
          <h2 tabIndex={-1} className="t-h3">{current.title}</h2>
          {unavailable(current) ? <>
            <p>This section is unavailable. Choose a playable section in the editor.</p>
            {!current.required && <Button variant="ghost" onClick={() => view()}>Skip optional step</Button>}
          </> : locked ? <>
            <p>Complete “{locked.title}” first.</p>
            <Button variant="ink" iconEnd="arrowRight" onClick={() => view(locked.id)}>View prerequisite</Button>
          </> : <>
            {current.body && <p className={s.reading}>{current.body}</p>}
            {current.kind === "section" && <a className="link" href={sectionHref(current.sectionId)} target="_blank" rel="noreferrer">Play section ↗</a>}
            {done.has(current.id) ? <>
              <p className={s.live}>Done</p>
              {next && <Button iconEnd="arrowRight" onClick={() => view()}>Resume</Button>}
            </> : <>
              <Attempt key={current.id} step={current} checked={checks[current.id] ?? []}
                onCheck={(items) => setChecks({ ...checks, [current.id]: items })}
                complete={() => {
                  setDone(new Set(done).add(current.id));
                  view();
                }} />
              {!current.required && <Button variant="ghost" onClick={() => view()}>Skip optional step</Button>}
            </>}
          </>}
        </> : <h2 tabIndex={-1} className="t-h3">Review any step in the outline.</h2>}
      </section>
    </div>
  </>;
}

function Attempt({ step, checked, onCheck, complete }: {
  step: GuidedStep;
  checked: number[];
  onCheck: (items: number[]) => void;
  complete: () => void;
}) {
  const [choices, setChoices] = useState<Record<number, number>>({});
  const [result, setResult] = useState("");
  const rule = step.rule;
  if (rule.method === "manual") return <Button variant="teal" onClick={complete}>Mark done</Button>;
  if (rule.method === "checklist") return <>
    {rule.items.map((item, i) => <label key={i} className={s.check}>
      <input type="checkbox" checked={checked.includes(i)}
        onChange={(e) => onCheck(e.target.checked ? [...checked, i] : checked.filter((n) => n !== i))} />
      {item.label}{!item.required && " (optional)"}
    </label>)}
    <Button variant="teal" disabled={rule.items.some((item, i) => item.required && !checked.includes(i))} onClick={complete}>Confirm</Button>
  </>;
  return <>
    {rule.questions.map((q, i) => <div className={s.question} key={i} role="group" aria-label={q.prompt}>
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
