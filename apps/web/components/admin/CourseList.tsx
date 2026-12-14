"use client";

import type { AdminCourse, AdminCoursesOutput } from "@asklog-lms/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { adminCall, failureText } from "@/lib/admin";
import { courseHref } from "@/lib/links";
import { useLoad } from "@/lib/useLoad";
import styles from "./Admin.module.css";
import { Status } from "./TopicReview";

/** A slug from a title: lower-case words joined by hyphens. */
export function slugify(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100)
    .replace(/-+$/, "");
}

/** Every course, drafts first by last change, and a way to start a new one. */
export function CourseList() {
  const courses = useLoad(() => adminCall<AdminCoursesOutput>("courses"), []);
  return (
    <>
      <NewCourse />
      {courses.status === "loading" && <LoadingState label="Loading courses" />}
      {courses.status === "error" && (
        <ErrorState title="The courses could not load" actions={<Button onClick={courses.retry}>Try again</Button>}>
          {failureText(courses.error)}
        </ErrorState>
      )}
      {courses.status === "ready" && courses.data.courses.length === 0 && (
        <EmptyState title="No courses yet">Start one above, then add sections and videos to it.</EmptyState>
      )}
      {courses.status === "ready" && courses.data.courses.length > 0 && (
        <ul className={styles.list} aria-label="Courses">
          {courses.data.courses.map((course) => (
            <li key={course.id} className={styles.card}>
              <div className={styles.cardHead}>
                <div style={{ minWidth: 0 }}>
                  <h2 className={`t-h3 ${styles.cardTitle}`}>
                    <Link href={`/admin/course?id=${course.id}`} className="link">
                      {course.title}
                    </Link>
                    <Status status={course.status} />
                    {course.unavailableCount > 0 && (
                      <Status status="flagged" label={`${course.unavailableCount} not playing`} />
                    )}
                  </h2>
                  <p className={styles.meta}>
                    {courseHref(course.slug)} · {course.lessonCount} {course.lessonCount === 1 ? "lesson" : "lessons"}
                  </p>
                </div>
                <Button size="sm" href={`/admin/course?id=${course.id}`}>
                  Edit
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function NewCourse() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await adminCall<AdminCourse>("course-create", { title, slug });
      router.push(`/admin/course?id=${created.course.id}`);
    } catch (err) {
      setError(failureText(err));
      setBusy(false);
    }
  }

  return (
    <form className={`${styles.card} ${styles.form}`} style={{ marginBottom: 24 }} onSubmit={create}>
      <h2 className="t-h3">New course</h2>
      <div className={styles.fields}>
        <label className={styles.field}>
          Title
          <input
            className={styles.input}
            value={title}
            required
            maxLength={200}
            onChange={(e) => {
              setTitle(e.target.value);
              if (!slugEdited) setSlug(slugify(e.target.value));
            }}
          />
        </label>
        <label className={styles.field}>
          Address
          <input
            className={styles.input}
            value={slug}
            required
            maxLength={100}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            title="Lower-case words joined by single hyphens"
            onChange={(e) => {
              setSlug(e.target.value);
              setSlugEdited(true);
            }}
          />
        </label>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <div className={styles.actions}>
        <Button type="submit" variant="ink" disabled={busy || !title.trim() || !slug}>
          Create draft
        </Button>
      </div>
    </form>
  );
}
