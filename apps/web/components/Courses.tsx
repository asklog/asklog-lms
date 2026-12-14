"use client";

import { Button } from "@/components/ui/Button";
import { CourseCard } from "@/components/ui/CourseCard";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { api } from "@/lib/api";
import { courseCard } from "@/lib/courses";
import { courseHref } from "@/lib/links";
import { useLoad } from "@/lib/useLoad";
import styles from "./Courses.module.css";

/** Every published course, with the learner's progress when signed in. */
export function Courses() {
  const state = useLoad(() => Promise.all([api.courses(), api.progress()]), []);
  return (
    <main className={`container ${styles.page}`}>
      <h1 className="t-h1">Courses</h1>
      <p className={`${styles.lede} c-2`}>
        Sections from different streams, put in order by Subham. Sign in to keep your place across them.
      </p>
      {state.status === "loading" && (
        <div className={styles.grid} aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className={styles.placeholder}>
              <Skeleton width="100%" height={180} />
              <Skeleton width="70%" height={18} />
            </div>
          ))}
        </div>
      )}
      {state.status === "error" && (
        <ErrorState
          title="Courses did not load"
          actions={
            <Button variant="ink" onClick={state.retry}>
              Try again
            </Button>
          }
        >
          That is on us. Try again in a moment; search still works.
        </ErrorState>
      )}
      {state.status === "ready" && state.data[0].length === 0 && (
        <div className={styles.empty}>
          <EmptyState
            title="No courses yet"
            actions={
              <>
                <Button variant="ink" href="/search">
                  Search a topic
                </Button>
                <Button href="/topics">Browse topics</Button>
              </>
            }
          >
            Subham is putting the first ones together from the streams. Until then, search drops you on the exact minute a
            topic is taught, and every topic lines its sections up in order.
          </EmptyState>
        </div>
      )}
      {state.status === "ready" && state.data[0].length > 0 && (
        <ul className={styles.grid}>
          {state.data[0].map((course) => (
            <li key={course.slug}>
              <CourseCard
                course={courseCard(course, state.data[1].find((p) => p.slug === course.slug))}
                href={courseHref(course.slug)}
              />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
