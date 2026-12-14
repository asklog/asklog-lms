import Link from "next/link";
import { formatDate, formatLength, formatTimecode, plural, youtubeUrl } from "@asklog-lms/design";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { LessonRow } from "@/components/ui/LessonRow";
import { Level, levelWord } from "@/components/ui/Level";
import { LessonCells } from "@/components/ui/Ribbon";
import { VideoThumb } from "@/components/ui/VideoThumb";
import type { Viewer } from "@/lib/api";
import {
  courseStats,
  lessonLength,
  lessonRange,
  lessonsOf,
  lessonState,
  lessonVideo,
  moduleStatus,
  playable,
  sourceStreams,
  upNext,
} from "@/lib/course";
import { signInHref } from "@/lib/auth";
import { courseHref, lessonHref } from "@/lib/links";
import { SAMPLE_DATA } from "@/lib/site";
import { sectionRange } from "@/lib/sections";
import type { CourseDetail, LessonProgress, PlayableLesson } from "@/lib/types";
import { SourceStreams } from "./SourceStreams";
import styles from "./CourseView.module.css";

/** Where the learner's own part of the page stands: who is signed in, and their progress. */
export type AccountState = { status: "ready" } | { status: "loading" } | { status: "error"; retry: () => void };

interface Props {
  course: CourseDetail;
  progress: LessonProgress;
  viewer: Viewer | null;
  account?: AccountState;
}

export function CourseView({ course, progress, viewer, account = { status: "ready" } }: Props) {
  const lessons = lessonsOf(course);
  const next = upNext(course, progress);
  const stats = courseStats(course, progress);
  const states = lessons.map(({ lesson }) => lessonState(lesson, progress, next));
  const nextNumber = lessons.find((entry) => entry.lesson.id === next?.id)?.number;
  const started = stats.done > 0 || progress.resume !== null;
  const percent = stats.available ? Math.round((stats.done / stats.available) * 100) : 0;
  const unavailable = stats.lessons - stats.available;
  const from = course.level;
  const to = course.levelTo;

  // The player picks up the saved place of the lesson to resume.
  const playHref = (lesson: PlayableLesson) => lessonHref(course.slug, lesson.id);

  /** A lesson on YouTube from its start: what plays when no account can be asked. */
  const watchHref = (lesson: PlayableLesson) => {
    const video = lesson.kind === "section" ? lesson.section.video : lesson.video;
    return youtubeUrl(video.externalId, lessonRange(lesson).start);
  };

  // Signed out, starting the course (from the card or any lesson) asks to sign in first.
  const startHref = signInHref(courseHref(course.slug), "start-course");
  // When sign-in cannot be asked, the lessons play on YouTube, without saving progress.
  const rowHref = (lesson: PlayableLesson) =>
    viewer ? playHref(lesson) : account.status === "error" ? watchHref(lesson) : startHref;

  const action =
    stats.available === 0 ? (
      <p className={styles.finished}>No lesson in this course can play right now.</p>
    ) : account.status === "loading" ? (
      <p className={styles.note} role="status">
        Checking your progress…
      </p>
    ) : account.status === "error" ? (
      <div className={styles.accountError}>
        <p className={styles.note}>
          {viewer
            ? "Your progress could not be loaded. The lessons below still play."
            : "Sign-in cannot be reached right now, so progress will not be saved. The lessons below play on YouTube."}
        </p>
        <Button variant="outline" block onClick={account.retry}>
          Try again
        </Button>
      </div>
    ) : !viewer ? (
      <Button variant="ink" size="lg" block href={startHref}>
        Sign in to start
      </Button>
    ) : next && playable(next) ? (
      <Button variant={started ? "amber" : "ink"} size="lg" block icon={started ? "play" : undefined} href={playHref(next)}>
      {started ? (
        <>
          <span className={styles.wideOnly}>Resume: lesson {nextNumber}</span>
          <span className={styles.narrowOnly}>Resume lesson {nextNumber}</span>
        </>
      ) : (
        "Start course"
      )}
    </Button>
  ) : (
    <p className={styles.finished}>Course finished. Every lesson is done.</p>
  );

  return (
    <div className={`container ${styles.page}`}>
      <nav className={styles.mobileBar} aria-label="Back">
        <Link href="/courses" className={styles.back}>
          <Icon name="chevronLeft" size={18} strokeWidth={2} />
          Course
        </Link>
      </nav>

      <div className={styles.layout}>
        <header className={styles.hero}>
          <VideoThumb youtubeId={course.coverVideoId} src={course.coverUrl} className={styles.cover} />
          <div className={styles.heading}>
            <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
              <Link href="/courses" className="link">
                Courses
              </Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">{course.shortTitle ?? course.title}</span>
            </nav>
            <h1 className={`t-h1 ${styles.title}`}>{course.title}</h1>
            <p className={`${styles.goal} ${styles.wideOnly}`}>{course.goal}</p>
            <p className={`${styles.goal} ${styles.narrowOnly}`}>{course.summary}</p>
            <p className={`t-mono ${styles.stats}`}>
              <span>{plural(stats.lessons, "lesson")}</span>
              {(stats.length > 0 || !stats.partialLength) && (
                <span title={stats.partialLength ? "Some lessons' lengths are not known yet" : undefined}>
                  {formatLength(stats.length)}
                  {stats.partialLength && "+"}
                </span>
              )}
              <span>
                {plural(stats.streams, "stream")}
                {stats.courseVideos > 0 && (
                  <>
                    {" "}
                    + {stats.courseVideos} <span className={styles.wideOnly}>course </span>
                    {stats.courseVideos === 1 ? "video" : "videos"}
                  </>
                )}
              </span>
            </p>
            <p className={`t-mono ${styles.stats} ${styles.wideOnly}`}>
              {from && (
                <span className={styles.level}>
                  <Level level={to ?? from} showWord={false} />
                  {to && to !== from ? `${levelWord(from)} to ${levelWord(to).toLowerCase()}` : levelWord(from)}
                </span>
              )}
              <span>
                {course.updatedAt ? `updated ${formatDate(course.updatedAt)}` : `published ${formatDate(course.publishedAt)}`}
              </span>
            </p>
          </div>
        </header>

        <section className={styles.progress} aria-labelledby="progress-heading">
          <div className={styles.progressHead}>
            <h2 id="progress-heading">Your progress</h2>
            <span className={`t-mono ${styles.percent}`} aria-hidden="true">
              <span className={styles.wideOnly}>{percent}%</span>
              <span className={styles.narrowOnly}>
                {stats.done} / {stats.available}
              </span>
            </span>
          </div>
          <LessonCells cells={states} label={`${stats.done} of ${stats.available} lessons done`} />
          <p className={`t-mono ${styles.count} ${styles.wideOnly}`}>
            {stats.done} of {stats.available} done
            {stats.remaining > 0 && (
              <>
                {" "}
                · {stats.partialLength ? "at least" : "about"} {formatLength(stats.remaining)} left
              </>
            )}
          </p>
          {unavailable > 0 && (
            <p className={styles.note}>
              {unavailable === 1 ? "1 lesson is" : `${unavailable} lessons are`} unavailable and{" "}
              {unavailable === 1 ? "does" : "do"} not count.
            </p>
          )}
          <div className={styles.actionSlot}>{action}</div>
          {SAMPLE_DATA ? (
            <p className={styles.note}>Sample data: this progress belongs to a made-up learner.</p>
          ) : (
            viewer && <p className={`${styles.note} ${styles.wideOnly}`}>Saved to your account, on every device.</p>
          )}
        </section>

        <div className={styles.modules}>
          {course.modules.map((module, i) => {
            const status = moduleStatus(module, progress);
            return (
              <section key={module.id} aria-labelledby={`module-${module.id}`}>
                <div className={styles.moduleHead}>
                  <h2 id={`module-${module.id}`} className="t-h3">
                    <span className={`t-mono ${styles.moduleNumber}`}>{String(i + 1).padStart(2, "0")}</span>
                    {module.title}
                  </h2>
                  <span className={`t-mono ${styles.moduleMeta}`}>
                    <span className={styles.wideOnly}>
                      {plural(module.lessons.length, "lesson")}
                      {status && " · "}
                    </span>
                    {status}
                  </span>
                </div>
                <ol className={styles.lessons}>
                  {module.lessons.map((lesson) => {
                    const state = lessonState(lesson, progress, next);
                    const length = lessonLength(lesson);
                    return (
                      <li key={lesson.id}>
                        <LessonRow
                          state={state}
                          title={lesson.title}
                          href={playable(lesson) ? rowHref(lesson) : undefined}
                          number={lessons.find((entry) => entry.lesson.id === lesson.id)?.number}
                          youtubeId={lessonVideo(lesson)?.externalId}
                          courseVideo={lesson.kind === "video"}
                          meta={lesson.kind === "unavailable" ? `Unavailable: ${lesson.reason}` : <LessonSource lesson={lesson} />}
                          length={length === null ? undefined : formatTimecode(length)}
                        />
                      </li>
                    );
                  })}
                </ol>
              </section>
            );
          })}
        </div>

        <aside className={styles.aside}>
          {course.outcomes.length > 0 && (
            <section className={styles.card} aria-labelledby="outcomes-heading">
              <h2 id="outcomes-heading">What you will have at the end</h2>
              <ul className={styles.outcomes}>
                {course.outcomes.map((outcome) => (
                  <li key={outcome}>{outcome}</li>
                ))}
              </ul>
            </section>
          )}
          <section className={styles.card} aria-labelledby="sources-heading">
            <h2 id="sources-heading">Drawn from</h2>
            <SourceStreams streams={sourceStreams(course)} />
          </section>
        </aside>
      </div>
    </div>
  );
}

/** Where a lesson comes from: a stream and its time range, or the course video itself. */
function LessonSource({ lesson }: { lesson: PlayableLesson }) {
  if (lesson.kind === "video") {
    return (
      <>
        <span className={styles.wideOnly}>YouTube · {formatDate(lesson.video.publishedAt)} · whole video</span>
        <span className={styles.narrowOnly}>whole</span>
      </>
    );
  }
  const { section } = lesson;
  return (
    <>
      Stream, {formatDate(section.video.publishedAt, { short: true })} ·{" "}
      <span className={styles.wideOnly}>{sectionRange(section)}</span>
      <span className={styles.narrowOnly}>{formatTimecode(section.startSeconds)}</span>
    </>
  );
}
