"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { formatDate, formatTimecode, youtubeUrl } from "@asklog-lms/design";
import { Button, ButtonTime } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Level } from "@/components/ui/Level";
import { Progress } from "@/components/ui/Progress";
import { RibbonLegend, SegmentRibbon, type RibbonSegment } from "@/components/ui/Ribbon";
import { Tag } from "@/components/ui/Tag";
import { VideoThumb } from "@/components/ui/VideoThumb";
import { courseStats, lessonLength, lessonRange, lessonsOf, lessonVideo, sourceName, type CourseStats } from "@/lib/course";
import { courseHref, lessonHref, sectionHref } from "@/lib/links";
import { chapterSegments, lessonPlace, nextInStream, startTime, type LessonPlace } from "@/lib/player";
import { sectionRange } from "@/lib/sections";
import type {
  CourseDetail,
  Lesson,
  LessonProgress,
  PlayableLesson,
  Section,
  SectionDetail,
  UnavailableLesson,
  TopicRef,
  Video,
  WatchState,
} from "@/lib/types";
import { Transcript } from "./Transcript";
import { YouTubeEmbed, type YouTubeEmbedHandle } from "./YouTubeEmbed";
import styles from "./Player.module.css";

export interface PlayerData {
  /** What plays: a course lesson, or a section opened on its own (as a section lesson). */
  lesson: Lesson;
  /** The section a stream lesson plays, with its transcript. */
  section?: SectionDetail;
  /** The sections of a stream lesson's stream, in order. */
  streamSections: Section[];
  related?: { topic: TopicRef; sections: Section[] };
  /** Ids of sections the learner has watched. */
  watched: string[];
  /** The course the lesson is in, with the learner's progress; absent for a section on its own. */
  course?: { detail: CourseDetail; progress: LessonProgress };
  /** Where to start, in seconds from the start of the video, from a shared link. */
  startAt?: number;
}

interface Props extends PlayerData {
  /** Marks the course lesson done or not; course lessons only. */
  onDone?: (lessonId: string, done: boolean) => Promise<boolean>;
  /** Where the learner is in a course lesson, in seconds from the start of the video. */
  onPosition?: (lessonId: string, positionSeconds: number) => Promise<boolean>;
}

/** What plays after this: the next lesson in the course, or the next section of the stream. */
interface NextUp {
  title: string;
  href: string;
  video: Video | null;
  /** "Stream, 18 Oct · 1:05:10 - 1:16:40" or "Course video · 7:50". */
  source: Lesson | Section;
}

/** Seconds of countdown before the next one plays on its own. */
const COUNTDOWN = 3;

/** A stream timecode with the hour always shown, so a long list lines up: "0:12:30". */
function streamTime(seconds: number): string {
  const text = formatTimecode(seconds);
  return seconds < 3600 ? `0:${text.padStart(5, "0")}` : text;
}

/** A stream's title without the live marker YouTube keeps on archives. */
export function PlayerView(props: Props) {
  const { lesson, course, streamSections } = props;
  const place = course ? lessonPlace(course.detail, lesson.id) : undefined;
  const stats = course && courseStats(course.detail, course.progress);
  const streamNext = !course && lesson.kind === "section" ? nextInStream(streamSections, lesson.section) : undefined;
  const next: NextUp | undefined = place?.next
    ? {
        title: place.next.lesson.title,
        href: lessonHref(course!.detail.slug, place.next.lesson.id),
        video: lessonVideo(place.next.lesson),
        source: place.next.lesson,
      }
    : streamNext && {
        title: streamNext.title,
        href: sectionHref(streamNext.id),
        video: streamNext.video,
        source: streamNext,
      };

  return (
    <div className={styles.page}>
      {course && place && stats && <CourseBar course={course.detail} place={place} stats={stats} />}
      {lesson.kind === "unavailable" ? (
        <div className={`container-wide ${styles.layout}`}>
          <div className={styles.main}>
            <Unavailable lesson={lesson} nextHref={next?.href} />
          </div>
          <aside className={styles.aside}>{next && <UpNextCard next={next} inCourse={Boolean(course)} />}</aside>
        </div>
      ) : (
        <Playing {...props} lesson={lesson} place={place} next={next} />
      )}
    </div>
  );
}

function CourseBar({ course, place, stats }: { course: CourseDetail; place: LessonPlace; stats: CourseStats }) {
  return (
    <nav className={styles.courseBar} aria-label="Course">
      <div className={`container-wide ${styles.courseBarInner}`}>
        <Link href={courseHref(course.slug)} className={`${styles.courseLink} hit`}>
          <Icon name="chevronLeft" size={16} strokeWidth={2} />
          <span className={styles.courseTitle}>{course.title}</span>
        </Link>
        <span className={`t-mono ${styles.lessonOf}`}>
          <span className={styles.wideOnly}>Module {place.moduleNumber} · </span>lesson {place.current.number} of{" "}
          {place.total}
          <span className={styles.narrowOnly}>
            {" "}
            · {stats.done} / {stats.available} done
          </span>
        </span>
        <span className={styles.courseProgress}>
          <Progress done={stats.done} total={stats.available} />
        </span>
      </div>
    </nav>
  );
}

function UpNextCard({ next, inCourse }: { next: NextUp; inCourse: boolean }) {
  return (
    <section className={`${styles.card} ${styles.upNext} ${styles.wideOnlyBlock}`} aria-labelledby="next-heading">
      <h2 id="next-heading" className={`t-eyebrow ${styles.eyebrow}`}>
        {inCourse ? "Up next in course" : "Up next in this stream"}
      </h2>
      <VideoThumb youtubeId={next.video?.externalId} />
      <p className={styles.nextTitle}>{next.title}</p>
      <p className={styles.nextMeta}>
        <Source of={next.source} />
      </p>
      <Button variant="ink" iconEnd="arrowRight" block href={next.href}>
        {inCourse ? "Next lesson" : "Next section"}
      </Button>
    </section>
  );
}

interface PlayingProps extends Props {
  lesson: PlayableLesson;
  place?: LessonPlace;
  next?: NextUp;
}

/** A lesson or section that can play: the video, its place in the stream or its chapters, and what is around it. */
function Playing({ lesson, section, streamSections, related, watched, course, startAt, onDone, onPosition, place, next }: PlayingProps) {
  const router = useRouter();
  const isSection = lesson.kind === "section";
  const video = lesson.kind === "section" ? lesson.section.video : lesson.video;
  const range = lessonRange(lesson);
  const done = course?.progress.done.includes(lesson.id) ?? false;
  const saved = course?.progress.resume?.lessonId === lesson.id ? course.progress.resume.positionSeconds : undefined;
  const [start] = useState(() => startTime(lesson, { shared: startAt, saved }));
  const [time, setTime] = useState(start);
  const [furthest, setFurthest] = useState(start);
  const [ended, setEnded] = useState(false);
  const [released, setReleased] = useState(false);
  const [countdown, setCountdown] = useState<number | undefined>(undefined);
  const [copied, setCopied] = useState(false);
  /** Saving done or not done: `saving` while the api has not answered, `failed` when it refused. */
  const [marking, setMarking] = useState<{ done: boolean; status: "saving" | "failed" } | undefined>();
  const embed = useRef<YouTubeEmbedHandle>(null);
  // Where the place was last sent from. The writer above the player keeps
  // saves in order; here they are only paced, so a failed one waits for the
  // next ten seconds of play rather than retrying on every tick.
  const lastSent = useRef(start);
  // Set by Keep watching: the learner stays, whatever a pending save does.
  const staying = useRef(false);

  const handleTime = (seconds: number) => {
    setTime(seconds);
    setFurthest((f) => Math.max(f, seconds));
    if (!onPosition || Math.abs(seconds - lastSent.current) < 10) return;
    if (range.end !== null && seconds >= range.end) return;
    lastSent.current = seconds;
    void onPosition(lesson.id, seconds);
  };

  /** Marks the lesson done or not; true once the api has it. */
  // The latest Mark done or Undo still saving, and what it asked for.
  const pendingMark = useRef<{ done: boolean; saved: Promise<boolean> } | null>(null);
  // What the learner last asked for: an Undo at any point keeps them here.
  const lastAsked = useRef<boolean | null>(null);

  const mark = async (value: boolean): Promise<boolean> => {
    if (!onDone) return false;
    // An Undo keeps the learner on this lesson: whatever was counting down to the next stops.
    if (!value) setCountdown(undefined);
    lastAsked.current = value;
    setMarking({ done: value, status: "saving" });
    const entry = { done: value, saved: onDone(lesson.id, value) };
    pendingMark.current = entry;
    const ok = await entry.saved;
    if (pendingMark.current === entry) pendingMark.current = null;
    setMarking(ok ? undefined : { done: value, status: "failed" });
    return ok;
  };

  /**
   * Reaching the end counts as done; the next one plays only once that is
   * saved, unless the learner stays. A Mark done or Undo still saving decides
   * first: after an Undo the learner stays on the lesson.
   */
  const finish = async () => {
    const pending = pendingMark.current;
    if (pending) {
      if (!(await pending.saved) || !pending.done) return;
    } else if (course && !done && !(await mark(true))) {
      return;
    }
    if (next && !staying.current && lastAsked.current !== false) setCountdown(COUNTDOWN);
  };

  const handleEnded = () => {
    if (released) return;
    setEnded(true);
    void finish();
  };

  useEffect(() => {
    if (countdown === undefined || !next) return;
    if (countdown === 0) {
      router.push(next.href);
      return;
    }
    const timer = window.setTimeout(() => setCountdown(countdown - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown, next, router]);

  const keepWatching = () => {
    staying.current = true;
    setEnded(false);
    setCountdown(undefined);
    setReleased(true);
    embed.current?.release();
  };

  const copyLink = async () => {
    const at = Math.floor(time);
    const path = course
      ? `${lessonHref(course.detail.slug, lesson.id)}&t=${at}`
      : sectionHref(lesson.kind === "section" ? lesson.section.id : lesson.id, at);
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).toString());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard refused (insecure context or permissions): nothing to show.
    }
  };

  const sectionState = (s: Section): WatchState =>
    s.id === section?.id ? "now" : watched.includes(s.id) ? "watched" : "unwatched";
  const length = video.durationSeconds;
  const segments: RibbonSegment[] =
    length === null
      ? []
      : lesson.kind === "section"
        ? streamSections.map((s) => ({
            id: s.id,
            start: s.startSeconds,
            end: s.endSeconds ?? length,
            title: s.title,
            state: sectionState(s),
          }))
        : chapterSegments(lesson.chapters, length, time, furthest);
  const nowNumber = segments.findIndex((s) => s.state === "now") + 1;
  const watchedCount = segments.filter((s) => s.state === "watched").length;
  const level = section?.level ?? (lesson.kind === "video" ? lesson.level : undefined);
  const summary = section?.summary ?? (lesson.kind === "video" ? lesson.summary : undefined);

  return (
    <>
      {!course && (
        // On phones the site header steps aside on /learn; a section on its own still needs a way back.
        <nav className={`${styles.courseBar} ${styles.narrowOnlyBlock}`} aria-label="Back">
          <div className={`container-wide ${styles.courseBarInner}`}>
            <Link href="/" className={`${styles.courseLink} hit`}>
              <Icon name="chevronLeft" size={16} strokeWidth={2} />
              <span className={styles.courseTitle}>Search</span>
            </Link>
            <span className={`t-mono ${styles.lessonOf}`}>
              {sourceName(video)}
              {video.kind !== "live" && video.publishedAt && ` · ${formatDate(video.publishedAt, { short: true })}`}
            </span>
          </div>
        </nav>
      )}

      <div className={`container-wide ${styles.layout}`}>
        <div className={styles.main}>
          <div className={styles.stage}>
                <YouTubeEmbed
                  ref={embed}
                  youtubeId={video.externalId}
                  title={lesson.title}
                  start={start}
                  from={isSection ? range.start : 0}
                  to={isSection ? (range.end ?? undefined) : undefined}
                  onTime={handleTime}
                  onEnded={handleEnded}
                />
                {ended && (
                  <div className={styles.endCard} role="status">
                    <p className={`t-eyebrow ${styles.endLabel}`}>
                      {isSection ? "Section done" : "Video done"}
                      {range.end !== null && ` · ${formatTimecode(range.end)}`}
                    </p>
                    <p className={styles.endTitle}>{next ? `Next: ${next.title}` : "That was the last one."}</p>
                    {marking?.status === "failed" && (
                      <p className={styles.endError} role="alert">
                        {marking.done
                          ? "Could not save that this lesson is done, so the next one waits."
                          : "Could not undo done. The lesson stays done until that is saved."}
                      </p>
                    )}
                    <div className={styles.endActions}>
                      {marking?.status === "failed" ? (
                        // Tries the same thing again: done goes on to the next lesson, an Undo stays here.
                        <Button variant="amber" onClick={() => void (marking.done ? finish() : mark(false))}>
                          Try again
                        </Button>
                      ) : marking?.status === "saving" ? (
                        <p className={styles.endSaving} role="status">
                          Saving your progress…
                        </p>
                      ) : next ? (
                        <Button variant="amber" href={next.href}>
                          Play next{countdown !== undefined && countdown > 0 ? ` in ${countdown}` : ""}
                        </Button>
                      ) : (
                        course && (
                          <Button variant="amber" href={courseHref(course.detail.slug)}>
                            Back to the course
                          </Button>
                        )
                      )}
                      {isSection && (
                        <button type="button" className={styles.keepWatching} onClick={keepWatching}>
                          Keep watching the stream
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <h1 className={`t-h2 ${styles.title}`}>{lesson.title}</h1>
              <p className={styles.meta}>
                {lesson.kind === "section" ? (
                  <>
                    <a className={`link ${styles.streamLink}`} href={youtubeUrl(video.externalId)} target="_blank" rel="noreferrer">
                      {sourceName(video)}
                    </a>
                    {/* A stream's name carries its date; an upload's title does not. */}
                    {video.kind !== "live" && (
                      <>
                        <span className={`t-mono ${styles.wideOnly}`}>{formatDate(video.publishedAt)}</span>
                        <span className={styles.narrowOnly}>· {formatDate(video.publishedAt, { short: true })}</span>
                      </>
                    )}
                    <a
                      className={`t-mono hit ${styles.pill}`}
                      href={youtubeUrl(video.externalId, range.start)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {sectionRange(lesson.section)}
                    </a>
                  </>
                ) : (
                  <>
                    <Tag tone="ink">Course video</Tag>
                    <span>YouTube · asklog</span>
                    <span className="t-mono">
                      {formatDate(video.publishedAt)}
                      {length !== null && ` · ${formatTimecode(length)}`}
                    </span>
                  </>
                )}
                {level && (
                  <span className={styles.wideOnly}>
                    <Level level={level} />
                  </span>
                )}
              </p>
              {summary && <p className={styles.summary}>{summary}</p>}

              <div className={styles.actions}>
                {course &&
                  (done ? (
                    <Button
                      variant="soft"
                      icon="check"
                      aria-pressed="true"
                      className={styles.doneToggle}
                      disabled={marking?.status === "saving"}
                      onClick={() => void mark(false)}
                    >
                      Done · undo
                    </Button>
                  ) : (
                    <Button
                      variant="teal"
                      icon="check"
                      aria-pressed="false"
                      disabled={marking?.status === "saving"}
                      onClick={() => void mark(true)}
                    >
                      Mark done
                    </Button>
                  ))}
                {next && (
                  <Button
                    variant="ink"
                    iconEnd="arrowRight"
                    href={next.href}
                    className={`${styles.narrowOnlyFlex} ${course ? "" : styles.fullRow}`}
                  >
                    {course ? "Next lesson" : "Next section"}
                  </Button>
                )}
                {isSection && (
                  <Button icon="link" className={styles.wideOnlyFlex} onClick={copyLink}>
                    {copied ? (
                      "Link copied"
                    ) : (
                      <>
                        Copy link at <ButtonTime>{formatTimecode(time)}</ButtonTime>
                      </>
                    )}
                  </Button>
                )}
                <Button variant="ghost" iconEnd="external" href={youtubeUrl(video.externalId, time)} className={styles.wideOnlyFlex}>
                  Watch on YouTube
                </Button>
              </div>
              {marking?.status === "failed" && !ended && (
                <p className={styles.markError} role="alert">
                  {marking.done ? "Could not mark this lesson done." : "Could not undo done."}{" "}
                  <button type="button" className={`link hit ${styles.inlineRetry}`} onClick={() => void mark(marking.done)}>
                    Try again
                  </button>
                </p>
              )}

              {length !== null && segments.length > 0 && (
                <section className={`${styles.card} ${styles.ribbonCard}`} aria-labelledby="ribbon-heading">
                  <div className={styles.cardHead}>
                    <h2 id="ribbon-heading">
                      {isSection ? (
                        <>
                          <span className={styles.wideOnly}>Where this sits in the stream</span>
                          <span className={styles.narrowOnly}>In the stream</span>
                        </>
                      ) : (
                        "Chapters"
                      )}
                    </h2>
                    <span className={`t-mono ${styles.ribbonText}`}>
                      {isSection ? (
                        <>
                          section {nowNumber} of {segments.length} · {watchedCount} watched
                          <span className={styles.wideOnly}> · {formatTimecode(length)}</span>
                        </>
                      ) : (
                        <>
                          chapter {nowNumber} of {segments.length}
                          <span className={styles.wideOnly}> · from the video&rsquo;s YouTube description</span>
                        </>
                      )}
                    </span>
                  </div>
                  <SegmentRibbon
                    duration={length}
                    segments={segments}
                    ticks
                    noun={isSection ? "Section" : "Chapter"}
                    onPlay={(segment) => {
                      // Inside the lesson it seeks; another section of the stream opens in the player.
                      const inside = segment.start >= range.start && (range.end === null || segment.start < range.end);
                      if (inside) embed.current?.seekTo(segment.start);
                      else if (isSection) router.push(sectionHref(segment.id));
                    }}
                  />
                  {isSection && (
                    <div className={`${styles.legend} ${styles.wideOnly}`}>
                      <RibbonLegend />
                    </div>
                  )}
                  {!isSection && (
                    <ol className={styles.chapters}>
                      {segments.map((segment) => (
                        <li key={segment.id}>
                          <button
                            type="button"
                            className={styles.chapter}
                            aria-current={segment.state === "now" ? "true" : undefined}
                            onClick={() => embed.current?.seekTo(segment.start)}
                          >
                            <span className={`t-mono ${styles.rowTime}`}>{formatTimecode(segment.start)}</span>
                            <span className={styles.rowTitle}>{segment.title}</span>
                            <StateWord state={segment.state} />
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              )}

              {section && (
                <Transcript transcript={section.transcript} time={time} onPlay={(seconds) => embed.current?.seekTo(seconds)} />
              )}
        </div>

        <aside className={styles.aside}>
          {next && <UpNextCard next={next} inCourse={Boolean(course)} />}

          {isSection && streamSections.length > 0 && (
            <section className={`${styles.card} ${styles.listCard}`} aria-labelledby="stream-heading">
              <h2 id="stream-heading">
                <span className={styles.wideOnly}>In this stream</span>
                <span className={styles.narrowOnly}>Other sections of this stream</span>
              </h2>
              <ol>
                {streamSections.map((s) => (
                  <li key={s.id}>
                    <Link
                      className={styles.streamRow}
                      href={sectionHref(s.id)}
                      aria-current={sectionState(s) === "now" ? "true" : undefined}
                    >
                      <span className={`t-mono ${styles.rowTime}`}>{streamTime(s.startSeconds)}</span>
                      <span className={styles.rowTitle}>{s.title}</span>
                      <StateWord state={sectionState(s)} />
                    </Link>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {course && place && lesson.kind === "video" && (
            <section className={`${styles.card} ${styles.listCard}`} aria-labelledby="module-heading">
              <h2 id="module-heading">
                Module {place.moduleNumber} · {place.current.module.title}
              </h2>
              <ol>
                {place.current.module.lessons.map((l) => {
                  const number = lessonsOf(course.detail).find((entry) => entry.lesson.id === l.id)?.number ?? 0;
                  const playing = l.id === lesson.id;
                  const seconds = lessonLength(l);
                  return (
                    <li key={l.id}>
                      <Link
                        href={lessonHref(course.detail.slug, l.id)}
                        className={styles.mediaRow}
                        aria-current={playing ? "page" : undefined}
                      >
                        <VideoThumb
                          youtubeId={lessonVideo(l)?.externalId}
                          size="md"
                          faded={l.kind === "unavailable"}
                          className={styles.smallThumb}
                        />
                        <span>
                          <span className={styles.mediaTitle}>
                            {String(number).padStart(2, "0")} · {l.title}
                          </span>
                          <span className={styles.mediaMeta}>
                            {l.kind === "video" ? "Course video" : l.kind === "section" ? "Stream section" : "Unavailable"}
                            {seconds !== null && ` · ${formatTimecode(seconds)}`}
                            {course.progress.done.includes(l.id) && " · done"}
                            {playing && " · playing"}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {lesson.kind === "video" && lesson.cutFrom && (
            <section className={`${styles.card} ${styles.listCard}`} aria-labelledby="cut-heading">
              <h2 id="cut-heading">Where this was cut from</h2>
              <a className={styles.mediaRow} href={youtubeUrl(lesson.cutFrom.externalId)} target="_blank" rel="noreferrer">
                <VideoThumb youtubeId={lesson.cutFrom.externalId} size="md" className={styles.smallThumb} />
                <span>
                  <span className={styles.mediaTitle}>{sourceName(lesson.cutFrom)}</span>
                  {lesson.cutFrom.durationSeconds !== null && (
                    <span className={`t-mono ${styles.mediaMeta}`}>{formatTimecode(lesson.cutFrom.durationSeconds)}</span>
                  )}
                </span>
              </a>
            </section>
          )}

          {related && related.sections.length > 0 && (
            <section className={`${styles.card} ${styles.listCard}`} aria-labelledby="related-heading">
              <h2 id="related-heading">{related.topic.name} in other streams</h2>
              <ul>
                {related.sections.map((s) => (
                  <li key={s.id}>
                    <Link className={styles.mediaRow} href={sectionHref(s.id)}>
                      <VideoThumb youtubeId={s.video.externalId} size="md" className={styles.smallThumb} />
                      <span>
                        <span className={styles.mediaTitle}>{s.title}</span>
                        <span className={styles.mediaMeta}>
                          Stream, {formatDate(s.video.publishedAt, { short: true })} ·{" "}
                          <span className="t-mono">{formatTimecode(s.startSeconds)}</span>
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}

/** Where the next one comes from: "Stream, 18 Oct · 1:05:10 - 1:16:40", or "Course video · 7:50". */
function Source({ of }: { of: Lesson | Section }) {
  if ("kind" in of && of.kind === "unavailable") return null;
  if ("kind" in of && of.kind === "video") {
    const seconds = of.video.durationSeconds;
    return <>Course video{seconds !== null && ` · ${formatTimecode(seconds)}`}</>;
  }
  const section = "kind" in of ? of.section : of;
  return (
    <>
      Stream, {formatDate(section.video.publishedAt, { short: true })} ·{" "}
      <span className="t-mono">{sectionRange(section)}</span>
    </>
  );
}

function StateWord({ state }: { state: WatchState }) {
  if (state === "now") return <span className={styles.nowWord}>Now</span>;
  if (state === "watched") return <span className={styles.watchedWord}>Watched</span>;
  return null;
}

function Unavailable({ lesson, nextHref }: { lesson: UnavailableLesson; nextHref?: string }) {
  return (
    <div className={styles.unavailable}>
      <div className={styles.unavailableFrame}>
        <VideoThumb faded className={styles.unavailableThumb} />
        <div className={styles.unavailableText}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="5" width="18" height="13" rx="2" />
            <path d="m3 3 18 18" />
          </svg>
          <h1 className={styles.unavailableTitle}>{lesson.title}</h1>
          <p>Unavailable: {lesson.reason}, so it cannot play here.</p>
        </div>
      </div>
      {nextHref && (
        <Button variant="ink" href={nextHref}>
          Skip to next lesson
        </Button>
      )}
      <p className={styles.unavailableNote}>It will not count against your progress.</p>
    </div>
  );
}
