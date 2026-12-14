"use client";

import { COURSE_LESSONS_MAX, COURSE_MODULES_MAX, guidedSave, type GuidedDraft, type GuidedStep } from "@asklog-lms/contracts";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { adminCall, AdminError, failureText } from "@/lib/admin";
import { Version, type Course } from "./Version";
import { kinds, newStep, validate, type Kind, type Selection } from "./outline";
import { StepEditor } from "./StepEditor";
import { Preview } from "./Preview";
import s from "./Builder.module.css";

// Next navigation can unmount the editor without unloading the document.
// Keep incomplete drafts (including grading keys) in this tab's memory only.
const localDrafts = new Map<string, { revision: number; draft: GuidedDraft }>();

export function Editor({ adminId, initial, reload }: { adminId: string; initial: Course; reload: () => void }) {
  const key = JSON.stringify([adminId, initial.slug]);
  const [restored] = useState(() => {
    const entry = localDrafts.get(key);
    return entry?.revision === initial.revision ? entry.draft : undefined;
  });
  const [course, setCourse] = useState(initial);
  const [draft, setDraft] = useState(restored ?? initial.draft);
  const [selection, select] = useState<Selection>(null);
  const [mode, setMode] = useState<"edit" | "preview" | "publish">("edit");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) alert.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);
  const drag = useRef<Selection>(null);
  const [previewId, resetPreview] = useState(0);
  const dirty = draft !== course.draft;
  const module = selection && draft.modules[selection.module];
  const step = selection?.step !== undefined && module ? module.steps[selection.step] : undefined;
  const steps = draft.modules.flatMap((m) => m.steps);

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function choose(at: Selection) {
    select(at);
    requestAnimationFrame(() => {
      const editor = panel.current;
      if (!editor) return;
      const top = editor.getBoundingClientRect().top;
      if (top < 80 || top > window.innerHeight - 200 || window.matchMedia("(max-width: 820px)").matches) {
        editor.scrollIntoView?.({ block: "start" });
      }
      editor.querySelector("input")?.focus({ preventScroll: true });
    });
  }

  function change(edit: (copy: GuidedDraft) => void) {
    const copy = structuredClone(draft);
    edit(copy);
    localDrafts.set(key, { revision: course.revision, draft: copy });
    setDraft(copy);
    if (!conflict) setError("");
  }

  function move(from: NonNullable<Selection>, to: NonNullable<Selection>) {
    change(({ modules }) => {
      if (from.step === undefined) {
        modules.splice(to.module, 0, modules.splice(from.module, 1)[0]!);
      } else {
        const [item] = modules[from.module]!.steps.splice(from.step, 1);
        const target = modules[to.module]!.steps;
        target.splice(to.step ?? target.length, 0, item!);
      }
    });
    select(to);
  }

  function remove() {
    if (!selection || !window.confirm(step ? "Remove this step?" : "Remove this module and all its steps?")) return;
    change(({ modules }) => {
      if (selection.step === undefined) modules.splice(selection.module, 1);
      else modules[selection.module]!.steps.splice(selection.step, 1);
    });
    select(selection.step === undefined ? null : { module: selection.module });
  }

  function addStep(m: number, kind: Kind) {
    change(({ modules }) => modules[m]!.steps.push(newStep(kind)));
    choose({ module: m, step: draft.modules[m]!.steps.length });
  }

  function check(publishing: boolean) {
    const issue = validate(draft, publishing);
    if (issue) {
      setError(issue.message);
      select(issue.at);
      return false;
    }
    setError("");
    return true;
  }

  async function save(publish: boolean) {
    if (!check(publish)) return;
    setBusy(true);
    try {
      const { slug, revision } = course;
      const input = guidedSave.safeParse({ slug, revision, draft });
      if (!input.success) {
        setError(input.error.issues[0]!.message);
        return;
      }
      const saved = publish
        ? await adminCall<Course>("guided-publish", { slug, revision })
        : await adminCall<Course>("guided-save", input.data);
      if (localDrafts.get(key)?.draft === draft) localDrafts.delete(key);
      setCourse(saved);
      setDraft(saved.draft);
      setConflict(false);
    } catch (e) {
      setError(failureText(e));
      setConflict(e instanceof AdminError && e.code === "CONFLICT");
    } finally {
      setBusy(false);
      setMode("edit");
    }
  }

  const addModule = (
    <Button block disabled={draft.modules.length >= COURSE_MODULES_MAX} onClick={() => {
      change(({ modules }) => modules.push({ title: "", steps: [] }));
      choose({ module: draft.modules.length });
    }}>+ Add module</Button>
  );

  return (
    <fieldset disabled={busy} className={s.builder}>
      <div className={s.between}>
        <div>
          <Link className={s.back} href="/admin/courses?type=guided"><Icon name="chevronLeft" size={15} /> Guided courses</Link>
          <h1 className="t-h2">{draft.title || "Untitled course"}</h1>
          <p role="status" className="t-small c-2"><Version course={course} />{dirty && " · Unsaved changes"}</p>
        </div>
        {mode === "edit" && <div className={s.actions}>
          <Button variant="ghost" icon="play" onClick={() => check(true) && setMode("preview")}>Preview</Button>
          <Button disabled={!dirty} onClick={() => save(false)}>{busy ? "Saving…" : "Save draft"}</Button>
          <Button variant="ink" disabled={dirty || course.publishedVersion === course.revision}
            onClick={() => check(true) && setMode("publish")}>Publish</Button>
        </div>}
        {mode === "preview" && <Button icon="chevronLeft" onClick={() => setMode("edit")}>Back to editor</Button>}
      </div>
      {restored && dirty && !conflict && <div className={s.between}>
        <p className="t-small c-2">Restored unsaved changes from this tab.</p>
        <Button onClick={() => {
          if (!window.confirm("Discard local edits and load the current draft?")) return;
          localDrafts.delete(key);
          reload();
        }}>Discard changes</Button>
      </div>}
      {error && <div role="alert" ref={alert} className={s.error}>
        {error}
        {conflict && <Button onClick={() => {
          if (!dirty || window.confirm("Discard local edits and load the current draft?")) {
            localDrafts.delete(key);
            reload();
          }
        }}>Reload draft</Button>}
      </div>}
      {mode === "publish" && <section className={s.panel}>
        <h2 className="t-h3">Publish version {course.revision}?</h2>
        <p>New learners will start this version with {steps.filter((v) => v.required).length} required and {steps.filter((v) => !v.required).length} optional steps.</p>
        {course.publishedVersion && <p>Current learners keep the version they started and all their progress.</p>}
        <div className={s.actions}>
          <Button variant="ink" onClick={() => save(true)}>{busy ? "Publishing…" : "Confirm publication"}</Button>
          <Button onClick={() => setMode("edit")}>Cancel</Button>
        </div>
      </section>}
      {mode === "preview" && <Preview key={previewId} draft={draft} reset={() => resetPreview(previewId + 1)} />}
      {mode === "edit" && <div className={s.columns}>
        <aside className={s.outline} aria-label="Course outline">
          <div className={s.between}>
            <h2 className="t-h3">Outline</h2>
            <span className="t-mono c-2">
              {draft.modules.length} {draft.modules.length === 1 ? "module" : "modules"} · {steps.length} {steps.length === 1 ? "step" : "steps"}
            </span>
          </div>
          <button className={s.row} aria-current={selection === null} onClick={() => choose(null)}>
            <Icon name="book" size={18} />Course details
          </button>
          {draft.modules.map((group, m) => (
            <div className={s.group} key={m}>
              <button className={s.row} aria-current={selection?.module === m && !step} onClick={() => choose({ module: m })}>
                <span className="t-mono">{String(m + 1).padStart(2, "0")}</span>{group.title || "Untitled module"}
              </button>
              {group.steps.map((item, i) => (
                <button className={s.row} key={item.id} aria-current={item.id === step?.id}
                  onClick={() => choose({ module: m, step: i })}
                  draggable onDragStart={(e) => {
                    drag.current = { module: m, step: i };
                    e.dataTransfer.setData("text/plain", item.id);
                  }}
                  onDragEnd={() => { drag.current = null; }}
                  onDragOver={(e) => { if (drag.current) e.preventDefault(); }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (drag.current) move(drag.current, { module: m, step: i });
                    drag.current = null;
                  }}>
                  <span aria-hidden="true" className={s.grip}>⠿</span>
                  <span>{item.title || "Untitled step"}
                    <span className={s.meta}>{kinds[item.kind]}{!item.required && " · Optional"}</span>
                  </span>
                </button>
              ))}
              <select className={s.add} value="" disabled={steps.length >= COURSE_LESSONS_MAX}
                aria-label={`Add step to ${group.title || "module " + (m + 1)}`}
                onChange={(e) => addStep(m, e.target.value as Kind)}>
                <option value="" disabled>+ Add step</option>
                {Object.entries(kinds).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
              </select>
            </div>
          ))}
          {addModule}
        </aside>
        <div className={s.panel} ref={panel}>
          {selection && module ? <>
            <div className={s.between}>
              <h2 className="t-h3">{step ? kinds[step.kind] : "Module details"}</h2>
              <div className={s.actions}>
                {[-1, 1].map((by) => {
                  const i = (selection.step ?? selection.module) + by;
                  const disabled = i < 0 || i >= (step ? module.steps.length : draft.modules.length);
                  return <Button size="sm" key={by} disabled={disabled}
                    onClick={() => move(selection, step ? { module: selection.module, step: i } : { module: i })}>
                    {by < 0 ? "↑ Move up" : "↓ Move down"}
                  </Button>;
                })}
              </div>
            </div>
            {step ? <StepEditor key={step.id} step={step} draft={draft}
              change={(edit: (step: GuidedStep) => void) => change(({ modules }) => edit(modules[selection.module]!.steps[selection.step!]!))} />
              : <label className={s.field}>Module title
                <input maxLength={200} value={module.title} onChange={(e) => change(({ modules }) => {
                  modules[selection.module]!.title = e.target.value;
                })} />
              </label>}
            {step && draft.modules.length > 1 && <label className={s.field}>Module
              <select value={selection.module} onChange={(e) => {
                const m = Number(e.target.value);
                move(selection, { module: m, step: draft.modules[m]!.steps.length });
              }}>
                {draft.modules.map((m, i) => <option key={i} value={i}>{i + 1}. {m.title}</option>)}
              </select>
            </label>}
            <div className={s.actions}><Button variant="ghost" onClick={remove}>Remove {step ? "step" : "module"}</Button></div>
          </> : <>
            <h2 className="t-h3">Course details</h2>
            <label className={s.field}>Course title
              <input maxLength={200} value={draft.title} onChange={(e) => change((d) => { d.title = e.target.value; })} />
            </label>
            <label className={s.field}>Course goal
              <textarea rows={5} maxLength={5000} value={draft.description} placeholder="What will learners be able to do?"
                onChange={(e) => change((d) => { d.description = e.target.value; })} />
            </label>
            {!draft.modules.length && <p className="t-small c-2">Add a module to the outline, then choose your first step.</p>}
          </>}
        </div>
      </div>}
    </fieldset>
  );
}
