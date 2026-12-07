"use client";

import {
  LEVELS,
  type AdminCourse,
  type AdminCourseOutlineInput,
  type AdminCourseUpdateInput,
  type AdminLibraryOutput,
  type AdminLibrarySection,
  type AdminLibraryVideo,
  type Level,
} from "@asklog-lms/contracts";
import { formatTimecode } from "@asklog-lms/design";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { FilterChip } from "@/components/ui/Chip";
import { Icon } from "@/components/ui/Icon";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { AdminError, adminCall, failureText } from "@/lib/admin";
import { useLoad } from "@/lib/useLoad";
import styles from "./Admin.module.css";
import { Status } from "./TopicReview";

/** A lesson in the outline being edited; `id` is set once saved. */
export interface DraftLesson {
  key: string;
  id?: string;
  kind: "section" | "video";
  /** The section's id for a section lesson, the video's for a whole video. */
  targetId: string;
  title: string;
  sourceTitle: string;
  detail: string;
  available: boolean;
}

export interface DraftModule {
  key: string;
  id?: string;
  title: string;
  lessons: DraftLesson[];
}

let keys = 0;
const nextKey = () => `k${++keys}`;

function span(start: number | null, end: number | null): string {
  if (start === null) return "";
  return `${formatTimecode(start)}${end !== null ? `-${formatTimecode(end)}` : ""}`;
}

/** The saved outline as the editor holds it. */
export function toDraft(course: AdminCourse): DraftModule[] {
  return course.modules.map((module) => ({
    key: nextKey(),
    id: module.id,
    title: module.title,
    lessons: module.lessons.map((lesson) => ({
      key: nextKey(),
      id: lesson.id,
      kind: lesson.kind,
      targetId: lesson.kind === "section" ? lesson.sectionId! : lesson.videoId,
      title: lesson.title ?? "",
      sourceTitle: lesson.sourceTitle,
      detail:
        lesson.kind === "section"
          ? `${lesson.videoTitle} · ${span(lesson.startSeconds, lesson.endSeconds)}`
          : "Whole video",
      available: lesson.available,
    })),
  }));
}

/** The outline in the shape `admin/course-outline` takes. */
export function toOutline(courseId: string, modules: DraftModule[]): AdminCourseOutlineInput {
  return {
    courseId,
    modules: modules.map((module) => ({
      ...(module.id && { id: module.id }),
      title: module.title.trim() || "Untitled module",
      lessons: module.lessons.map((lesson) => {
        const common = { ...(lesson.id && { id: lesson.id }), title: lesson.title.trim() || null };
        return lesson.kind === "section"
          ? { ...common, kind: "section" as const, sectionId: lesson.targetId }
          : { ...common, kind: "video" as const, videoId: lesson.targetId };
      }),
    })),
  };
}

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** The course editor, for the course named by `?id=`. */
export function CourseEditor() {
  const id = useSearchParams().get("id") ?? "";
  const loaded = useLoad(() => adminCall<AdminCourse>("course", { courseId: id }), [id]);
  const [course, setCourse] = useState<AdminCourse | null>(null);
  // The answer itself, not the hook's result (a new object each render), says when it arrived.
  const answer = loaded.status === "ready" ? loaded.data : undefined;
  useEffect(() => {
    if (answer) setCourse(answer);
  }, [answer]);

  if (loaded.status === "error") {
    const missing = loaded.error instanceof AdminError && ["NOT_FOUND", "INVALID_INPUT"].includes(loaded.error.code);
    return missing ? (
      <EmptyState title="There is no course here" actions={<Button href="/admin/courses">All courses</Button>}>
        It may have been deleted.
      </EmptyState>
    ) : (
      <ErrorState title="The course could not load" actions={<Button onClick={loaded.retry}>Try again</Button>}>
        {failureText(loaded.error)}
      </ErrorState>
    );
  }
  if (!course) return <LoadingState label="Loading the course" />;
  return <Editor course={course} onSaved={setCourse} />;
}

function Editor({ course, onSaved }: { course: AdminCourse; onSaved: (course: AdminCourse) => void }) {
  const [modules, setModules] = useState<DraftModule[]>(() => toDraft(course));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [target, setTarget] = useState(0);
  const published = course.course.status === "published";

  function change(next: DraftModule[]) {
    setModules(next);
    setDirty(true);
    setNotice(null);
    setTarget((t) => Math.min(t, Math.max(0, next.length - 1)));
  }

  async function run(work: () => Promise<AdminCourse>, done: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await work();
      onSaved(saved);
      setModules(toDraft(saved));
      setDirty(false);
      setNotice(done);
    } catch (e) {
      setError(failureText(e));
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(() => adminCall<AdminCourse>("course-outline", toOutline(course.course.id, modules)), "Outline saved.");
  const publish = (on: boolean) =>
    run(
      () => adminCall<AdminCourse>("course-publish", { courseId: course.course.id, published: on }),
      on ? "Published: learners can find it now." : "Back to draft: learners no longer see it.",
    );

  function add(lesson: Omit<DraftLesson, "key">) {
    const existing = modules.length ? modules : [{ key: nextKey(), title: "Module 1", lessons: [] }];
    const at = Math.min(target, existing.length - 1);
    change(existing.map((m, i) => (i === at ? { ...m, lessons: [...m.lessons, { ...lesson, key: nextKey() }] } : m)));
  }

  const inCourse = new Set(modules.flatMap((m) => m.lessons.map((l) => `${l.kind}:${l.targetId}`)));
  const lessonCount = modules.reduce((n, m) => n + m.lessons.length, 0);

  return (
    <>
      <div className={styles.head}>
        <div style={{ minWidth: 0 }}>
          <h1 className={`t-h2 ${styles.cardTitle}`}>
            {course.course.title} <Status status={course.course.status} />
          </h1>
          <p className={styles.meta}>
            /courses/{course.course.slug} · {lessonCount} {lessonCount === 1 ? "lesson" : "lessons"}
          </p>
        </div>
        <div className={styles.actions}>
          {published ? (
            <Button onClick={() => publish(false)} disabled={busy}>
              Back to draft
            </Button>
          ) : (
            <Button
              variant="ink"
              onClick={() => publish(true)}
              disabled={busy || dirty || lessonCount === 0}
              title={dirty ? "Save the outline first" : undefined}
            >
              Publish
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p className={styles.error} role="alert" style={{ marginBottom: 16 }}>
          {error}
        </p>
      )}
      {notice && (
        <p className={styles.notice} role="status" style={{ marginBottom: 16 }}>
          {notice}
        </p>
      )}

      <div className={styles.grid2}>
        <section aria-labelledby="outline" className={styles.card}>
          <div className={styles.cardHead}>
            <h2 id="outline" className="t-h3">
              Outline
            </h2>
            <div className={styles.actions}>
              <Button
                size="sm"
                variant="ghost"
                icon="grid"
                onClick={() => change([...modules, { key: nextKey(), title: `Module ${modules.length + 1}`, lessons: [] }])}
              >
                Add module
              </Button>
              <Button size="sm" variant="ink" onClick={save} disabled={busy || !dirty}>
                Save outline
              </Button>
            </div>
          </div>
          {dirty && <p className={styles.meta}>Unsaved changes.</p>}
          <div style={{ marginTop: 16 }}>
            {modules.length === 0 && <p className="c-2">No lessons yet. Find sections or videos on the right to add them.</p>}
            {modules.map((module, m) => (
              <ModuleEditor
                key={module.key}
                module={module}
                index={m}
                count={modules.length}
                targeted={m === Math.min(target, modules.length - 1)}
                onTarget={() => setTarget(m)}
                onChange={(next) => change(modules.map((x, i) => (i === m ? next : x)))}
                onMove={(to) => change(move(modules, m, to))}
                onRemove={() => change(modules.filter((_, i) => i !== m))}
                others={modules.map((x, i) => ({ index: i, title: x.title })).filter((x) => x.index !== m)}
                onMoveLesson={(l, to) => {
                  const lesson = module.lessons[l]!;
                  change(
                    modules.map((x, i) =>
                      i === m
                        ? { ...x, lessons: x.lessons.filter((_, j) => j !== l) }
                        : i === to
                          ? { ...x, lessons: [...x.lessons, lesson] }
                          : x,
                    ),
                  );
                }}
              />
            ))}
          </div>
        </section>

        <div className={styles.sticky}>
          <Library inCourse={inCourse} onAdd={add} target={modules[Math.min(target, modules.length - 1)]?.title} />
        </div>
      </div>

      <Details course={course} onSaved={onSaved} />
      {!published && <DeleteDraft courseId={course.course.id} />}
    </>
  );
}

interface ModuleEditorProps {
  module: DraftModule;
  index: number;
  count: number;
  targeted: boolean;
  onTarget: () => void;
  onChange: (module: DraftModule) => void;
  onMove: (to: number) => void;
  onRemove: () => void;
  others: { index: number; title: string }[];
  onMoveLesson: (lesson: number, toModule: number) => void;
}

function ModuleEditor({ module, index, count, targeted, onTarget, onChange, onMove, onRemove, others, onMoveLesson }: ModuleEditorProps) {
  const setLessons = (lessons: DraftLesson[]) => onChange({ ...module, lessons });
  return (
    <section className={styles.module} aria-label={`Module ${index + 1}: ${module.title}`}>
      <div className={styles.inline}>
        <label className="sr-only" htmlFor={`module-${module.key}`}>
          Module {index + 1} title
        </label>
        <input
          id={`module-${module.key}`}
          className={styles.input}
          value={module.title}
          maxLength={200}
          onChange={(e) => onChange({ ...module, title: e.target.value })}
        />
        <IconButton label="Move module up" icon="up" disabled={index === 0} onClick={() => onMove(index - 1)} />
        <IconButton label="Move module down" icon="down" disabled={index === count - 1} onClick={() => onMove(index + 1)} />
        <IconButton label="Remove module and its lessons" icon="close" onClick={onRemove} />
      </div>
      <div className={styles.inline} style={{ marginTop: 8 }}>
        <FilterChip selected={targeted} onClick={onTarget}>
          {targeted ? "New lessons go here" : "Add new lessons here"}
        </FilterChip>
      </div>
      <ol className={styles.lessons}>
        {module.lessons.map((lesson, l) => (
          <li key={lesson.key} className={styles.lesson}>
            <div className={styles.rowText}>
              <label className="sr-only" htmlFor={`lesson-${lesson.key}`}>
                Title for {lesson.sourceTitle}
              </label>
              <input
                id={`lesson-${lesson.key}`}
                className={styles.input}
                value={lesson.title}
                placeholder={lesson.sourceTitle}
                maxLength={200}
                onChange={(e) =>
                  setLessons(module.lessons.map((x, j) => (j === l ? { ...x, title: e.target.value } : x)))
                }
              />
              <p className={styles.meta}>
                {lesson.detail}
                {!lesson.available && (
                  <>
                    {" "}
                    <Status status="flagged" label="Not playing" />
                  </>
                )}
              </p>
            </div>
            <div className={styles.actions}>
              <IconButton
                label={`Move ${lesson.sourceTitle} up`}
                icon="up"
                disabled={l === 0}
                onClick={() => setLessons(move(module.lessons, l, l - 1))}
              />
              <IconButton
                label={`Move ${lesson.sourceTitle} down`}
                icon="down"
                disabled={l === module.lessons.length - 1}
                onClick={() => setLessons(move(module.lessons, l, l + 1))}
              />
              {others.length > 0 && (
                <select
                  aria-label={`Move ${lesson.sourceTitle} to another module`}
                  className={styles.iconButton}
                  style={{ width: "auto", paddingInline: 6 }}
                  value=""
                  onChange={(e) => onMoveLesson(l, Number(e.target.value))}
                >
                  <option value="" disabled>
                    Move to
                  </option>
                  {others.map((o) => (
                    <option key={o.index} value={o.index}>
                      {o.title || `Module ${o.index + 1}`}
                    </option>
                  ))}
                </select>
              )}
              <IconButton
                label={`Remove ${lesson.sourceTitle}`}
                icon="close"
                onClick={() => setLessons(module.lessons.filter((_, j) => j !== l))}
              />
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function IconButton({
  label,
  icon,
  onClick,
  disabled,
}: {
  label: string;
  icon: "up" | "down" | "close";
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button type="button" className={styles.iconButton} aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      {icon === "close" ? (
        <Icon name="close" size={14} strokeWidth={2} />
      ) : (
        <Icon name="chevronDown" size={16} strokeWidth={2} style={icon === "up" ? { transform: "rotate(180deg)" } : undefined} />
      )}
    </button>
  );
}

function Library({
  inCourse,
  onAdd,
  target,
}: {
  inCourse: Set<string>;
  onAdd: (lesson: Omit<DraftLesson, "key">) => void;
  target: string | undefined;
}) {
  const [kind, setKind] = useState<"sections" | "videos">("sections");
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const results = useLoad(
    () => adminCall<AdminLibraryOutput>("library", { kind, ...(query && { query }), limit: 30 }),
    [kind, query],
  );

  function search(e: FormEvent) {
    e.preventDefault();
    setQuery(typed.trim());
  }

  const addSection = (s: AdminLibrarySection) =>
    onAdd({
      kind: "section",
      targetId: s.id,
      title: "",
      sourceTitle: s.title,
      detail: `${s.video.title} · ${span(s.startSeconds, s.endSeconds)}`,
      available: s.video.available,
    });
  const addVideo = (v: AdminLibraryVideo) =>
    onAdd({ kind: "video", targetId: v.id, title: "", sourceTitle: v.title, detail: "Whole video", available: v.available });

  return (
    <section aria-labelledby="library" className={styles.card}>
      <h2 id="library" className="t-h3">
        Add lessons
      </h2>
      <p className={styles.meta}>{target ? `Adding to “${target}”.` : "Adding starts a first module."}</p>
      <div className={styles.toolbar} style={{ marginTop: 12 }} role="group" aria-label="Find">
        <FilterChip selected={kind === "sections"} onClick={() => setKind("sections")}>
          Sections
        </FilterChip>
        <FilterChip selected={kind === "videos"} onClick={() => setKind("videos")}>
          Whole videos
        </FilterChip>
      </div>
      <form className={styles.inline} role="search" onSubmit={search}>
        <label className="sr-only" htmlFor="library-query">
          Words in the title
        </label>
        <input
          id="library-query"
          type="search"
          className={styles.input}
          placeholder="Words in the title"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <Button type="submit" size="sm">
          Find
        </Button>
      </form>
      <div className={styles.rows}>
        {results.status === "loading" && <p className={`${styles.meta} ${styles.row}`}>Searching…</p>}
        {results.status === "error" && (
          <p className={styles.error} role="alert">
            {failureText(results.error)}
          </p>
        )}
        {results.status === "ready" &&
          (kind === "sections" ? results.data.sections : results.data.videos).length === 0 && (
            <p className={`${styles.meta} ${styles.row}`}>Nothing matches.</p>
          )}
        {results.status === "ready" && (
          <ul>
            {kind === "sections"
              ? results.data.sections.map((s) => (
                  <LibraryRow
                    key={s.id}
                    title={s.title}
                    detail={`${s.video.title} · ${span(s.startSeconds, s.endSeconds)}`}
                    available={s.video.available}
                    added={inCourse.has(`section:${s.id}`)}
                    onAdd={() => addSection(s)}
                  />
                ))
              : results.data.videos.map((v) => (
                  <LibraryRow
                    key={v.id}
                    title={v.title}
                    detail={v.durationSeconds !== null ? formatTimecode(v.durationSeconds) : "Length unknown"}
                    available={v.available}
                    added={inCourse.has(`video:${v.id}`)}
                    onAdd={() => addVideo(v)}
                  />
                ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function LibraryRow(props: { title: string; detail: string; available: boolean; added: boolean; onAdd: () => void }) {
  return (
    <li className={styles.row}>
      <div className={styles.rowText}>
        {props.title}
        <p className={styles.meta}>
          {props.detail}
          {!props.available && (
            <>
              {" "}
              <Status status="flagged" label="Not playing" />
            </>
          )}
        </p>
      </div>
      <Button size="sm" variant="soft" onClick={props.onAdd} disabled={props.added} aria-label={`Add ${props.title}`}>
        {props.added ? "Added" : "Add"}
      </Button>
    </li>
  );
}

function Details({ course, onSaved }: { course: AdminCourse; onSaved: (course: AdminCourse) => void }) {
  const c = course.course;
  const initial = {
    title: c.title,
    slug: c.slug,
    goal: c.goal,
    description: c.description,
    level: c.level ?? "",
    coverUrl: c.coverUrl ?? "",
  };
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const field = (name: keyof typeof initial) => ({
    value: form[name],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [name]: e.target.value }),
  });

  async function save(e: FormEvent) {
    e.preventDefault();
    const change: AdminCourseUpdateInput = { courseId: c.id };
    if (form.title !== initial.title) change.title = form.title;
    if (form.slug !== initial.slug) change.slug = form.slug;
    if (form.goal !== initial.goal) change.goal = form.goal;
    if (form.description !== initial.description) change.description = form.description;
    if (form.level !== initial.level) change.level = (form.level || null) as Level | null;
    if (form.coverUrl !== initial.coverUrl) change.coverUrl = form.coverUrl.trim() || null;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      onSaved(await adminCall<AdminCourse>("course-update", change));
      setNotice("Details saved.");
    } catch (err) {
      setError(failureText(err));
    } finally {
      setBusy(false);
    }
  }

  const changed = (Object.keys(initial) as (keyof typeof initial)[]).some((k) => form[k] !== initial[k]);
  return (
    <form className={`${styles.card} ${styles.form}`} style={{ marginTop: 24 }} onSubmit={save} aria-labelledby="details">
      <h2 id="details" className="t-h3">
        Details
      </h2>
      <div className={styles.fields}>
        <label className={styles.field}>
          Title
          <input className={styles.input} required maxLength={200} {...field("title")} />
        </label>
        <label className={styles.field}>
          Address
          <input
            className={styles.input}
            required
            maxLength={100}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            title="Lower-case words joined by single hyphens"
            disabled={c.status === "published"}
            {...field("slug")}
          />
        </label>
        <label className={styles.field}>
          Level
          <select className={styles.input} {...field("level")}>
            <option value="">Any level</option>
            {LEVELS.map((level) => (
              <option key={level} value={level}>
                {level[0]!.toUpperCase() + level.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          Cover image (https)
          <input className={styles.input} type="url" maxLength={2000} {...field("coverUrl")} />
        </label>
      </div>
      <label className={styles.field}>
        Goal
        <input className={styles.input} maxLength={500} {...field("goal")} />
      </label>
      <label className={styles.field}>
        Description
        <textarea className={styles.input} maxLength={5000} {...field("description")} />
      </label>
      {c.status === "published" && <p className={styles.meta}>A published course keeps its address. Take it back to draft to change it.</p>}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      )}
      <div className={styles.actions}>
        <Button type="submit" variant="ink" disabled={busy || !changed}>
          Save details
        </Button>
      </div>
    </form>
  );
}

function DeleteDraft({ courseId }: { courseId: string }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setError(null);
    try {
      await adminCall("course-delete", { courseId });
      router.push("/admin/courses");
    } catch (e) {
      setError(failureText(e));
    }
  }

  return (
    <div className={styles.actions} style={{ marginTop: 24 }}>
      {asking ? (
        <>
          <span className="c-2">Delete this draft and its outline?</span>
          <Button size="sm" onClick={remove}>
            Delete draft
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
            Keep it
          </Button>
        </>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>
          Delete draft
        </Button>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
