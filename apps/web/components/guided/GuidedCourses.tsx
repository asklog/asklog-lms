"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { slugify } from "@/components/admin/CourseList";
import { Button } from "@/components/ui/Button";
import { ErrorState, LoadingState } from "@/components/ui/States";
import { adminCall, failureText } from "@/lib/admin";
import { useSession } from "@/lib/auth";
import { adminCourseHref } from "@/lib/links";
import { useLoad } from "@/lib/useLoad";
import { Version, type Course, type List } from "./Version";
import { Editor } from "./Editor";
import s from "./Builder.module.css";

export function GuidedCourses() {
  const slug = useSearchParams().get("slug");
  return slug ? <LoadCourse key={slug} slug={slug} /> : <Directory />;
}

function LoadCourse({ slug }: { slug: string }) {
  const session = useSession();
  const course = useLoad(() => adminCall<Course>("guided-course", { slug }), [slug]);
  if (course.status === "loading") return <LoadingState label="Loading draft" />;
  if (course.status === "error") {
    return (
      <ErrorState title="Could not open this draft" actions={<Button onClick={course.retry}>Try again</Button>}>
        {failureText(course.error)}
      </ErrorState>
    );
  }
  if (session.status !== "signed-in") return null;
  return <Editor key={session.user.id} adminId={session.user.id} initial={course.data} reload={course.retry} />;
}

function Directory() {
  const router = useRouter();
  const list = useLoad(() => adminCall<List>("guided-courses"), []);
  const [title, setTitle] = useState("");
  const [address, setAddress] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const slug = address ?? slugify(title);

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await adminCall<Course>("guided-create", { title, slug });
      router.push(adminCourseHref({ guided: true, slug: result.slug }));
    } catch (e) {
      setBusy(false);
      setError(failureText(e));
    }
  }

  return (
    <div className={s.stack}>
      <header>
        <h1 className="t-h2">Guided courses</h1>
        <p className="c-2">Build a path of exercises and choose what unlocks each step.</p>
      </header>
      <form className={s.panel} onSubmit={create}>
        <h2 className="t-h3">New course</h2>
        <div className={s.create}>
          <label className={s.field}>Course title
            <input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className={s.field}>Permanent slug
            <input required pattern="[a-z0-9]+(-[a-z0-9]+)*" title="Use lowercase letters, numbers and single hyphens."
              maxLength={100} value={slug} onChange={(e) => setAddress(e.target.value)} />
          </label>
          <Button type="submit" variant="ink" disabled={busy || !title.trim() || !slug} iconEnd="arrowRight">
            {busy ? "Creating…" : "Create draft"}
          </Button>
        </div>
        {error && <p role="alert" className={s.error}>{error}</p>}
      </form>
      {list.status === "loading" && <LoadingState label="Loading guided courses" />}
      {list.status === "error" && (
        <ErrorState title="Could not load guided courses" actions={<Button onClick={list.retry}>Try again</Button>}>
          {failureText(list.error)}
        </ErrorState>
      )}
      {list.status === "ready" && (
        <section className={s.stack}>
          <h2 className="t-eyebrow c-3">Your courses · {list.data.courses.length}</h2>
          {list.data.courses.length === 0 && <p className="c-2">Your drafts and published courses will appear here.</p>}
          {list.data.courses.map((course) => (
            <div className={s.panel} key={course.slug}>
              <div className={s.between}>
                <div>
                  <h3 className="t-h3">{course.title}</h3>
                  <span className="t-small c-2">{course.slug} · <Version course={course} /></span>
                </div>
                <Button href={adminCourseHref({ guided: true, slug: course.slug })} iconEnd="arrowRight" aria-label={`Edit ${course.title}`}>Edit</Button>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
