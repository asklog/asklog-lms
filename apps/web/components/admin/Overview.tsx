"use client";

import {
  ADMIN_TOPICS_PAGE_SIZE_MAX,
  ADMIN_VIDEOS_PAGE_SIZE_MAX,
  type AdminCoursesOutput,
  type AdminIngestOutput,
  type AdminTopicsOutput,
  type AdminVideosOutput,
} from "@asklog-lms/contracts";
import { formatDate } from "@asklog-lms/design";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { ErrorState, LoadingState } from "@/components/ui/States";
import { adminCall, failureText } from "@/lib/admin";
import { useLoad } from "@/lib/useLoad";
import styles from "./Admin.module.css";

/** What waits for the streamer, each a way into its list. */
export function Overview() {
  const counts = useLoad(async () => {
    const [topics, videos, courses, ingest] = await Promise.all([
      adminCall<AdminTopicsOutput>("topics", { status: "proposed", limit: ADMIN_TOPICS_PAGE_SIZE_MAX }),
      adminCall<AdminVideosOutput>("videos", { filter: "unconfirmed", limit: ADMIN_VIDEOS_PAGE_SIZE_MAX }),
      adminCall<AdminCoursesOutput>("courses"),
      adminCall<AdminIngestOutput>("ingest"),
    ]);
    return {
      ingest,
      proposed: `${topics.topics.length}${topics.page.hasMore ? "+" : ""}`,
      flagged: videos.flaggedCount,
      unconfirmed: `${videos.videos.length}${videos.page.hasMore ? "+" : ""}`,
      drafts: courses.courses.filter((course) => course.status === "draft").length,
      brokenLessons: courses.courses.reduce((sum, course) => sum + course.unavailableCount, 0),
    };
  }, []);

  if (counts.status === "loading") return <LoadingState label="Counting what is waiting" rows={1} />;
  if (counts.status === "error") {
    return (
      <ErrorState title="The overview could not load" actions={<Button onClick={counts.retry}>Try again</Button>}>
        {failureText(counts.error)}
      </ErrorState>
    );
  }
  const { ingest, proposed, flagged, unconfirmed, drafts, brokenLessons } = counts.data;
  return (
    <>
      {ingest.overdue && (
        <p className={styles.error} role="alert" style={{ marginBottom: 16 }}>
          The nightly check of videos on YouTube has not succeeded {ingest.lastSuccessAt ? `since ${formatDate(ingest.lastSuccessAt)}` : "yet"}. A
          stream removed there may still be visible here.
          {ingest.lastError && ` The last run failed: ${ingest.lastError}`}
        </p>
      )}
      <div className={styles.overview}>
        <Stat href="/admin/topics" value={proposed} label="Topics to review" />
        <Stat href="/admin/videos" value={flagged} label="Flagged videos" />
        <Stat href="/admin/videos?filter=unconfirmed" value={unconfirmed} label="Videos to confirm" />
        <Stat href="/admin/courses" value={brokenLessons} label="Course lessons not playing" />
        <Stat href="/admin/courses" value={drafts} label="Video course drafts" />
      </div>
    </>
  );
}

function Stat({ href, value, label }: { href: string; value: string | number; label: string }) {
  return (
    <Link href={href} className={styles.stat}>
      <span className={styles.statValue}>{value}</span>
      <span className="c-2">{label}</span>
    </Link>
  );
}
