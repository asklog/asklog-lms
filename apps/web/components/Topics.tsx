"use client";

import Link from "next/link";
import { plural } from "@asklog-lms/design";
import { Button } from "@/components/ui/Button";
import { ErrorState, Skeleton } from "@/components/ui/States";
import { api } from "@/lib/api";
import { topicHref } from "@/lib/links";
import { useLoad } from "@/lib/useLoad";
import styles from "./Topics.module.css";

/** Every category and its topics. A category's id is its anchor, for links from home. */
export function Topics() {
  const state = useLoad(() => api.categories(), []);
  return (
    <main className={`container ${styles.page}`}>
      <h1 className="t-h1">Topics</h1>
      <p className={`${styles.lede} c-2`}>Every topic the streams teach, by area. Each one lines its sections up in order.</p>
      {state.status === "loading" && (
        <div className={styles.grid} aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className={styles.card}>
              <Skeleton width="50%" height={20} />
              <Skeleton width="80%" />
            </div>
          ))}
        </div>
      )}
      {state.status === "error" && (
        <ErrorState
          title="Topics did not load"
          actions={
            <Button variant="ink" onClick={state.retry}>
              Try again
            </Button>
          }
        >
          That is on us. Try again in a moment; search still works.
        </ErrorState>
      )}
      {state.status === "ready" && (
        // One group (no categories yet) takes the full width, its topics in columns.
        <div className={`${styles.grid} ${state.data.length === 1 ? styles.single : ""}`}>
          {state.data.map((c) => (
            <section key={c.slug} id={c.slug} className={styles.card} aria-labelledby={`${c.slug}-title`}>
              <div className={styles.head}>
                <h2 id={`${c.slug}-title`} className="t-h3">
                  {c.name}
                </h2>
                <span className="t-mono c-2">{plural(c.topics.length, "topic")}</span>
              </div>
              <ul className={styles.topics}>
                {c.topics.map((t) => (
                  <li key={t.slug}>
                    <Link href={topicHref(t.slug)} className={styles.topic}>
                      {t.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </main>
  );
}
