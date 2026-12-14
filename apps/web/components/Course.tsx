"use client";

import { useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { CourseView, type AccountState } from "@/components/course/CourseView";
import styles from "@/components/course/CourseView.module.css";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { api } from "@/lib/api";
import type { LessonProgress } from "@/lib/types";
import { useLoad } from "@/lib/useLoad";
import { useViewer } from "@/lib/viewer";

const NO_PROGRESS: LessonProgress = { done: [], resume: null };

/** A course: its goal, progress, modules of lessons, and the streams it draws from. */
export function Course() {
  const slug = useSearchParams().get("slug") ?? "";
  // The outline is the catalog's and shows to everyone; progress is the
  // account's and loads on its own, so sign-in being down leaves the outline.
  const state = useLoad(() => api.course(slug), [slug]);
  const course = state.status === "ready" ? state.data : null;
  const session = useViewer();
  const viewer = session.status === "signed-in" ? session.viewer : null;
  const progress = useLoad(
    async () => ({ slug, userId: viewer?.id, progress: course && viewer ? await api.courseProgress(slug) : NO_PROGRESS }),
    [slug, course !== null, viewer?.id],
  );
  // Only the answer for this course and this account counts, never one loaded
  // for an earlier session (signed out, or another account) or course.
  const mine =
    progress.status === "ready" && progress.data.slug === slug && progress.data.userId === viewer?.id
      ? progress.data.progress
      : null;
  const account: AccountState =
    session.status === "unknown"
      ? { status: "error", retry: session.retry }
      : progress.status === "error"
        ? { status: "error", retry: progress.retry }
        : session.status === "loading" || (viewer && !mine)
          ? { status: "loading" }
          : { status: "ready" };

  useEffect(() => {
    if (course) document.title = `${course.title} · asklog learn`;
  }, [course]);

  if (state.status === "loading") {
    return (
      <main className={`container ${styles.page}`}>
        <LoadingState label="Loading the course" />
      </main>
    );
  }
  if (state.status === "error") {
    return (
      <main className={`container ${styles.page}`}>
        <ErrorState
          title="This course did not load"
          actions={
            <>
              <Button variant="ink" onClick={state.retry}>
                Try again
              </Button>
              <Button variant="outline" href="/courses">
                All courses
              </Button>
            </>
          }
        >
          That is on us. Try again in a moment; search and topics still work.
        </ErrorState>
      </main>
    );
  }
  if (!state.data) {
    return (
      <main className={`container ${styles.page}`}>
        <EmptyState title="No course here" actions={<Button href="/courses">See all courses</Button>}>
          There is no course at this link. It may have been renamed or taken down.
        </EmptyState>
      </main>
    );
  }
  return (
    <main>
      <CourseView course={state.data} progress={mine ?? NO_PROGRESS} viewer={viewer} account={account} />
    </main>
  );
}
