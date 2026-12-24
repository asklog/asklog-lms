"use client";

import {
  ADMIN_VIDEO_FILTERS,
  type AdminVideo,
  type AdminVideoFilter,
  type AdminVideosOutput,
} from "@asklog-lms/contracts";
import { formatTimecode } from "@asklog-lms/design";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { FilterChip } from "@/components/ui/Chip";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { adminCall, failureText } from "@/lib/admin";
import { useLoad } from "@/lib/useLoad";
import styles from "./Admin.module.css";
import { useReviewDecisions, type DecisionState } from "./useReviewDecisions";
import { Status } from "./TopicReview";

const LABELS: Record<AdminVideoFilter, string> = {
  flagged: "Flagged",
  unconfirmed: "To confirm",
  all: "All videos",
};

const EMPTY: Record<AdminVideoFilter, [string, string]> = {
  flagged: ["No flags", "Every lesson's video plays, or its flag is resolved."],
  unconfirmed: ["Nothing to confirm", "Every available video is confirmed or hidden."],
  all: ["No videos yet", "The ingest has not found any videos."],
};

const PAGE = 50;

function isFilter(value: string | null): value is AdminVideoFilter {
  return (ADMIN_VIDEO_FILTERS as readonly string[]).includes(value ?? "");
}

/** Videos for the streamer's attention: flags to resolve and playback to confirm. */
export function VideoReview() {
  const params = useSearchParams();
  const asked = params.get("filter");
  const filter: AdminVideoFilter = isFilter(asked) ? asked : "flagged";
  return <VideoList key={filter} filter={filter} />;
}

function hasOpenFlag(video: AdminVideo) {
  return video.flaggedAt !== null && video.flagResolvedAt === null;
}

function VideoList({ filter }: { filter: AdminVideoFilter }) {
  const router = useRouter();
  const path = usePathname();
  const [after, setAfter] = useState<AdminVideosOutput["nextCursor"]>(null);
  const loaded = useLoad(
    () => adminCall<AdminVideosOutput>("videos", { filter, limit: PAGE, after: after ?? undefined }),
    [filter, after],
  );
  const [videos, setVideos] = useState<AdminVideo[]>([]);
  const [flaggedCount, setFlaggedCount] = useState(0);
  const decisions = useReviewDecisions(loaded.status === "loading");
  const answer = loaded.status === "ready" ? loaded.data : undefined;
  useEffect(() => {
    if (!answer) return;
    setVideos((shown) => [...shown, ...answer.videos.filter((x) => !shown.some((s) => s.id === x.id))]);
    setFlaggedCount(answer.flaggedCount);
  }, [answer]);

  const replace = (video: AdminVideo) => {
    const before = videos.find((v) => v.id === video.id);
    if (before && hasOpenFlag(before) && !hasOpenFlag(video)) setFlaggedCount((n) => Math.max(0, n - 1));
    setVideos((all) => all.map((v) => (v.id === video.id ? video : v)));
  };
  const choose = (next: AdminVideoFilter) => {
    if (next !== filter) router.replace(next === "flagged" ? path : `${path}?filter=${next}`);
  };

  return (
    <>
      <div className={styles.toolbar} role="group" aria-label="Show videos">
        {ADMIN_VIDEO_FILTERS.map((f) => (
          <FilterChip key={f} selected={filter === f} onClick={() => choose(f)}>
            {LABELS[f]}
            {f === "flagged" && flaggedCount > 0 && <span className={styles.count}>{flaggedCount}</span>}
          </FilterChip>
        ))}
      </div>
      {loaded.status === "loading" && videos.length === 0 && <LoadingState label="Loading videos" />}
      {loaded.status === "error" && (
        <ErrorState title="The videos could not load" actions={<Button onClick={loaded.retry} disabled={!decisions.canPage}>Try again</Button>}>
          {failureText(loaded.error)}
        </ErrorState>
      )}
      {answer?.videos.length === 0 && videos.length === 0 && <EmptyState title={EMPTY[filter][0]}>{EMPTY[filter][1]}</EmptyState>}
      {videos.length > 0 && (
        <ul className={styles.list} aria-label={LABELS[filter]}>
          {videos.map((video) => (
            <VideoCard key={video.id} video={video} onChange={replace} {...decisions.card(video.id)} />
          ))}
        </ul>
      )}
      {answer?.page.hasMore && !answer.nextCursor && (
        <p className={styles.error} role="alert">The admin is updating. Reload in a moment to see more videos.</p>
      )}
      {answer?.nextCursor && (
        <div className={styles.toolbar} style={{ marginTop: 20 }}>
          <Button onClick={() => setAfter(answer.nextCursor)} disabled={!decisions.canPage}>
            Show more videos
          </Button>
        </div>
      )}
    </>
  );
}

const REASONS: Record<string, string> = {
  removed: "Removed from YouTube",
  unlisted: "Unlisted or private",
  not_embeddable: "Cannot be embedded",
  not_ready: "Not ready yet",
  other_channel: "From another channel",
};

function VideoCard({ video, onChange, busy, setBusy }: DecisionState & {
  video: AdminVideo;
  onChange: (video: AdminVideo) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [resolution, setResolution] = useState("");
  const flagOpen = hasOpenFlag(video);

  async function act(fn: string, input: object) {
    setBusy(true);
    setError(null);
    try {
      onChange(await adminCall<AdminVideo>(fn, { videoId: video.id, ...input }));
    } catch (e) {
      setError(failureText(e));
    } finally {
      setBusy(false);
    }
  }

  function resolve(e: FormEvent) {
    e.preventDefault();
    // The flag as listed: the api refuses it if the video was flagged again since.
    if (resolution.trim() && video.flaggedAt) void act("video-resolve", { flaggedAt: video.flaggedAt, resolution });
  }

  const facts = [
    video.kind === "live" ? "Stream" : video.kind === "upload" ? "Upload" : null,
    video.publishedAt && new Date(video.publishedAt).toLocaleDateString("en", { dateStyle: "medium" }),
    video.durationSeconds !== null && formatTimecode(video.durationSeconds),
  ].filter(Boolean);

  return (
    <li className={styles.card}>
      <div className={styles.videoRow}>
        {video.thumbnailUrl ? (
          <img className={styles.thumb} src={video.thumbnailUrl} alt="" loading="lazy" />
        ) : (
          <span className={styles.thumb} aria-hidden="true">
            <Icon name={video.availability === "available" ? "play" : "videoOff"} size={22} />
          </span>
        )}
        <div style={{ minWidth: 0 }}>
          <div className={styles.cardHead}>
            <div style={{ minWidth: 0 }}>
              <h2 className={`t-h3 ${styles.cardTitle}`}>{video.title}</h2>
              <p className={styles.meta}>{facts.join(" · ")}</p>
              <p className={styles.cardTitle} style={{ marginTop: 8 }}>
                {video.visible ? (
                  <Status status="visible" label="Viewers see it" />
                ) : (
                  <Status status="draft" label="Hidden from viewers" />
                )}
                {video.availability === "unavailable" && (
                  <Status status="rejected" label={REASONS[video.unavailableReason ?? ""] ?? "Unavailable"} />
                )}
                {video.excluded && <Status status="rejected" label="Hidden by you" />}
                {video.availability === "available" && !video.playbackConfirmedAt && !video.excluded && (
                  <Status status="proposed" label="Playback not confirmed" />
                )}
                {flagOpen && <Status status="flagged" label="Flagged" />}
              </p>
            </div>
            <div className={styles.actions}>
              <Button size="sm" variant="ghost" iconEnd="external" href={`https://www.youtube.com/watch?v=${video.externalId}`}>
                YouTube
              </Button>
              {video.playbackConfirmedAt ? (
                <Button size="sm" onClick={() => act("video-update", { playbackConfirmed: false })} disabled={busy}>
                  Withdraw confirmation
                </Button>
              ) : (
                // Only a video YouTube serves can be confirmed to play.
                video.availability === "available" && (
                  <Button
                    size="sm"
                    variant="teal"
                    icon="check"
                    onClick={() => act("video-update", { playbackConfirmed: true })}
                    disabled={busy}
                  >
                    Confirm it plays
                  </Button>
                )
              )}
              <Button size="sm" variant="ghost" onClick={() => act("video-update", { excluded: !video.excluded })} disabled={busy}>
                {video.excluded ? "Show" : "Hide"}
              </Button>
            </div>
          </div>
          {video.courses.length > 0 && (
            <p className={styles.meta}>
              In{" "}
              {video.courses.map((course, i) => (
                <span key={course.id}>
                  {i > 0 && ", "}
                  {course.guided ? (
                    // The course editor cannot open a guided course.
                    course.title
                  ) : (
                    <Link href={`/admin/course?id=${course.id}`} className="link">
                      {course.title}
                    </Link>
                  )}
                  {course.status === "draft" && " (draft)"}
                </span>
              ))}
            </p>
          )}
          {flagOpen && (
            <form className={styles.inline} style={{ marginTop: 12 }} onSubmit={resolve}>
              <label className="sr-only" htmlFor={`resolution-${video.id}`}>
                How it was resolved
              </label>
              <input
                id={`resolution-${video.id}`}
                className={styles.input}
                placeholder="How you resolved it"
                maxLength={1000}
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
              />
              <Button type="submit" size="sm" variant="ink" disabled={busy || !resolution.trim()}>
                Resolve
              </Button>
            </form>
          )}
          {video.flagResolvedAt && video.resolution && <p className={styles.meta}>Resolved: {video.resolution}</p>}
          {error && (
            <p className={styles.error} role="alert" style={{ marginTop: 8 }}>
              {error}
            </p>
          )}
        </div>
      </div>
    </li>
  );
}
