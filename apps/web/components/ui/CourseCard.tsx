import { formatLength } from "@asklog-lms/design";
import type { LessonState } from "@/lib/types";
import { LessonCells } from "./Ribbon";
import { MaybeLink } from "./SmartLink";
import { VideoThumb } from "./VideoThumb";
import styles from "./CourseCard.module.css";

export interface CourseCardData {
  slug: string;
  title: string;
  summary: string;
  coverYoutubeId: string | null;
  coverUrl?: string | null;
  lessonCount: number;
  durationSeconds: number | null;
  streamCount: number;
  videoCount: number;
  /** One state per module, for the strip under the cover. */
  modules: LessonState[];
  /** Lessons done, or undefined when signed out. */
  done?: number;
  total: number;
}

/** A course with its cover, module strip, sources and progress in words. */
/** `href` is null while this build has no course page: the card shows without a link. */
export function CourseCard({ course, href }: { course: CourseCardData; href: string | null }) {
  const started = course.done !== undefined && course.done > 0;
  const finished = started && course.done === course.total;
  const status = finished
    ? `Done · ${course.total} of ${course.total}`
    : started
      ? `In progress · ${course.done} of ${course.total}`
      : "Not started";
  return (
    <article className={styles.card}>
      <VideoThumb
        youtubeId={course.coverYoutubeId}
        src={course.coverUrl}
        badge={[`${course.lessonCount} lessons`, course.durationSeconds && formatLength(course.durationSeconds)]
          .filter(Boolean)
          .join(" · ")}
        className={styles.cover}
      />
      <div className={styles.body}>
        <LessonCells cells={course.modules} size="sm" label={status} />
        <h3 className={`${styles.title} t-h3`}>
          <MaybeLink href={href} className={href ? styles.stretch : undefined}>
            {course.title}
          </MaybeLink>
        </h3>
        <p className={`${styles.summary} t-small`}>{course.summary}</p>
        <p className={`${styles.sources} t-mono`}>{sources(course.streamCount, course.videoCount)}</p>
        <p className={started ? styles.statusOn : styles.status}>{status}</p>
      </div>
    </article>
  );
}

function sources(streams: number, videos: number): string {
  const s = `${streams} ${streams === 1 ? "stream" : "streams"}`;
  return videos > 0 ? `${s} + ${videos} ${videos === 1 ? "video" : "videos"}` : s;
}
