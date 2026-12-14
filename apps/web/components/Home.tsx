"use client";

import Link from "next/link";
import { formatDate, formatLength, formatRange, formatTimecode, formatCount, plural } from "@asklog-lms/design";
import { SectionHeading } from "@/components/site/SectionHeading";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { CourseCard } from "@/components/ui/CourseCard";
import { Progress } from "@/components/ui/Progress";
import { SegmentRibbon } from "@/components/ui/Ribbon";
import { SearchField } from "@/components/ui/SearchField";
import { Skeleton } from "@/components/ui/States";
import { Timecode } from "@/components/ui/Timecode";
import { VideoThumb } from "@/components/ui/VideoThumb";
import { api } from "@/lib/api";
import { streamName } from "@/lib/course";
import { courseCard } from "@/lib/courses";
import { popularSearches } from "@/lib/popular";
import { categoryHref, courseHref, lessonHref, searchHref, sectionHref, topicHref } from "@/lib/links";
import { MaybeLink, SmartLink } from "@/components/ui/SmartLink";
import type { Category, CourseProgress, CourseSummary, Overview, Stream, StreamDetail } from "@/lib/types";
import { withSections } from "@/lib/streams";
import { useLoad } from "@/lib/useLoad";
import styles from "./Home.module.css";

interface HomeData {
  overview: Overview;
  courses: CourseSummary[];
  progress: CourseProgress[];
  latest: StreamDetail | null;
  recent: Stream[];
  categories: Category[];
}

const RECENT = 6;
/** Recent streams shown, after the one just indexed. */
const RECENT_SHOWN = 4;

/**
 * The newest streams that have sections, looking past `recent` a page at a time when too few
 * of them do yet: one still waiting for its transcript would show an empty ribbon or card.
 */
async function loadHome(): Promise<HomeData> {
  const [overview, courses, progress, recent, categories] = await Promise.all([
    api.overview(),
    api.courses(),
    api.progress(),
    api.streams({ limit: RECENT }),
    api.categories(),
  ]);
  const [newest, ...others] = await withSections(recent, RECENT, 1 + RECENT_SHOWN);
  const latest = newest ? await api.stream(newest.id) : null;
  return { overview, courses, progress, latest, recent: others, categories };
}

/** Search first; then the course in progress, courses, the newest stream, recent streams and topics. */
export function Home() {
  const state = useLoad(loadHome, []);
  const data = state.status === "ready" ? state.data : null;

  return (
    <main className={styles.home}>
      <div className="container">
        <section className={styles.hero} aria-labelledby="hero-title">
          <div className={styles.heroMain}>
            <h1 id="hero-title" className="t-display">
              Search any topic.
              <br className={styles.wide} />{" "}
              Land on the minute<span className={styles.wide}> it is taught</span>.
            </h1>
            <SearchField
              variant="hero"
              placeholder="Try postgres connections, cursor pagination, codex worktrees"
              placeholderShort="Try postgres connections"
              shortcut
              className={styles.search}
            />
            <div className={styles.popular}>
              <span className={`${styles.popularLabel} t-small`}>People search for</span>
              <ul className={styles.chips}>
                {popularSearches.map((q) => (
                  <li key={q}>
                    <Chip href={searchHref({ q })}>{q}</Chip>
                  </li>
                ))}
              </ul>
            </div>
            <Stats overview={data?.overview} />
          </div>
          <aside className={styles.continue}>
            {data ? <Continue courses={data.courses} progress={data.progress} /> : <ContinueSkeleton />}
          </aside>
        </section>

        {state.status === "error" && (
          <p className={styles.failed} role="alert">
            The rest of this page did not load. Search still works.{" "}
            <button type="button" className="link" onClick={state.retry}>
              Try again
            </button>
          </p>
        )}

        {data && (
          <>
            {data.courses.length > 0 && (
              <section className={styles.block} aria-labelledby="courses">
                <SectionHeading
                  id="courses"
                  title="Courses"
                  aside={
                    <Link href="/courses" className="link">
                      <span className={styles.wide}>All courses</span>
                      <span className={styles.narrow}>All</span>
                    </Link>
                  }
                />
                <ul className={styles.courses}>
                  {data.courses.map((course) => (
                    <li key={course.slug}>
                      <CourseCard
                        course={courseCard(course, data.progress.find((p) => p.slug === course.slug))}
                        href={courseHref(course.slug)}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {data.latest && <JustIndexed stream={data.latest} />}

            {data.recent.length > 0 && (
              <section className={`${styles.block} ${styles.desktopOnly}`} aria-labelledby="recent">
                <SectionHeading
                  id="recent"
                  title="Recent streams"
                  aside={
                    <a href="https://www.youtube.com/@asklogai" className="t-mono c-2" target="_blank" rel="noreferrer">
                      youtube.com/@asklogai
                    </a>
                  }
                />
                <ul className={styles.recent}>
                  {data.recent.map((s) => (
                    <li key={s.id}>
                      <a href={`https://www.youtube.com/watch?v=${s.externalId}`} target="_blank" rel="noreferrer" className={styles.recentLink}>
                        <VideoThumb
                          youtubeId={s.externalId}
                          badge={s.durationSeconds === null ? undefined : formatTimecode(s.durationSeconds)}
                        />
                        <span className={styles.recentTitle}>{streamName(s)}</span>
                        {s.digest && s.digest.highlights.length > 0 && (
                          <span className={`${styles.recentHighlight} c-2`}>{s.digest.highlights.join(" · ")}</span>
                        )}
                      </a>
                      <p className="t-mono c-2">
                        {/* The date is in the name already. */}
                        {plural(s.sectionCount, "section")}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className={styles.block} aria-labelledby="browse">
              <SectionHeading
                id="browse"
                title="Browse by topic"
                aside={
                  <Link href="/topics" className={`link ${styles.wide}`}>
                    All topics
                  </Link>
                }
              />
              <ul className={`${styles.categories} ${data.categories.length === 1 ? styles.single : ""}`}>
                {data.categories.map((c) => (
                  <li key={c.slug} className={styles.category}>
                    <div className={styles.categoryHead}>
                      <h3 className="t-h3">
                        <Link href={categoryHref(c.slug)} className={styles.categoryLink}>
                          {c.name}
                        </Link>
                      </h3>
                      <span className="t-mono c-2">{plural(c.topics.length, "topic")}</span>
                    </div>
                    <ul className={styles.topicChips}>
                      {c.topics.map((t) => (
                        <li key={t.slug}>
                          <Chip href={topicHref(t.slug)}>{t.name}</Chip>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>
    </main>
  );
}

function Stats({ overview }: { overview?: Overview }) {
  if (!overview) return <p className={`${styles.stats} t-mono`}>&nbsp;</p>;
  const hours = Math.round(overview.totalSeconds / 3600);
  return (
    <p className={`${styles.stats} t-mono`}>
      <b>{overview.streams}</b> live streams, <b>{hours}</b> hours
      <span className={styles.wide}>
        {" "}
        of building with coding agents, cut into searchable sections. New streams are added after each broadcast.
      </span>
    </p>
  );
}

function Continue({ courses, progress }: { courses: CourseSummary[]; progress: CourseProgress[] }) {
  const current = progress.find((p) => p.next && p.done < p.total);
  const course = current && courses.find((c) => c.slug === current.slug);
  if (!current?.next || !course) return <FirstVisit course={courses[0]} />;
  const next = current.next;
  const moduleIndex = course.modules.findIndex((m) => m.title === next.module);
  const range =
    next.startSeconds !== undefined && next.endSeconds != null
      ? formatRange(next.startSeconds, next.endSeconds)
      : next.durationSeconds !== null
        ? formatTimecode(next.durationSeconds)
        : undefined;
  return (
    <div className={styles.card}>
      <p className={`${styles.eyebrow} t-eyebrow`}>Continue your course</p>
      <VideoThumb youtubeId={next.videoId} badge={range} className={styles.continueThumb} />
      <h2 className={`${styles.continueTitle} t-h3`}>
        <MaybeLink href={courseHref(course.slug)}>{course.title}</MaybeLink>
      </h2>
      <p className={`${styles.wide} t-small c-2`}>
        Module {moduleIndex + 1} · {next.module}
      </p>
      <div className={styles.continueProgress}>
        <Progress done={current.done} total={current.total} suffix="done" />
      </div>
      <div className={styles.upNext}>
        <p className={`${styles.wide} t-small c-2`}>Up next · lesson {next.number}</p>
        <p className={styles.nextTitle}>
          <span className={styles.narrow}>Next: </span>
          {next.title}
        </p>
        <p className={`${styles.wide} t-mono c-2`}>
          {[
            next.kind === "section" ? "stream" : "video",
            formatDate(next.publishedAt),
            next.durationSeconds !== null && formatTimecode(next.durationSeconds),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <Button href={lessonHref(course.slug, next.id)} variant="amber" icon="play" block className={styles.resume}>
        Resume lesson
      </Button>
    </div>
  );
}

/** Signed out, or no course started yet. */
function FirstVisit({ course }: { course?: CourseSummary }) {
  if (!course) {
    // No course published yet: point at what there is.
    return (
      <div className={styles.card}>
        <p className={`${styles.eyebrow} t-eyebrow`}>Start somewhere</p>
        <h2 className={`${styles.firstTitle} t-h3`}>New here? Search, or browse by topic.</h2>
        <p className="t-small c-2">
          Search drops you on the exact minute a topic is taught. Every topic lines its sections up, newest first.
        </p>
        <Link href="/topics" className={`${styles.allCourses} link`}>
          Browse all topics
        </Link>
      </div>
    );
  }
  return (
    <div className={styles.card}>
      <p className={`${styles.eyebrow} t-eyebrow`}>Start somewhere</p>
      <h2 className={`${styles.firstTitle} t-h3`}>New here? Pick a course, or just search.</h2>
      <p className="t-small c-2">Courses keep your place across streams. Search drops you on the exact minute. Both are free.</p>
      <MaybeLink href={courseHref(course.slug)} className={styles.firstCourse}>
        <VideoThumb youtubeId={course.coverVideoId} src={course.coverUrl} size="md" className={styles.firstThumb} />
        <span>
          <span className={styles.firstCourseTitle}>{course.title}</span>
          <span className="t-mono c-2">
            {course.lessonCount} lessons
            {course.durationSeconds !== null && ` · ${formatLength(course.durationSeconds)}`}
          </span>
        </span>
      </MaybeLink>
      <Link href="/courses" className={`${styles.allCourses} link`}>
        See all courses
      </Link>
    </div>
  );
}

function ContinueSkeleton() {
  return (
    <div className={styles.card} aria-hidden="true">
      <Skeleton width="50%" height={12} />
      <div className={styles.skeletonThumb} />
      <Skeleton width="90%" height={18} />
      <Skeleton width="40%" />
    </div>
  );
}

function JustIndexed({ stream }: { stream: StreamDetail }) {
  const duration = stream.durationSeconds;
  const hours = (duration ?? stream.sections.at(-1)?.startSeconds ?? 0) >= 3600;
  const shown = (stream.sections.some((s) => s.isPick) ? stream.sections.filter((s) => s.isPick) : stream.sections).slice(0, 6);
  const first = stream.sections[0];
  const highlights = stream.digest?.highlights ?? [];
  const topicNames = stream.digest?.topics.map((t) => t.name).join(" · ");
  return (
    <section className={`${styles.block} ${styles.desktopOnly}`} aria-labelledby="latest">
      <SectionHeading
        id="latest"
        title="Just indexed"
        aside={
          <span className="t-mono">
            {[
              stream.publishedAt && `streamed ${formatDate(stream.publishedAt)}`,
              duration !== null && formatTimecode(duration),
              plural(stream.sections.length, "section"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        }
      />
      <div className={`${styles.card} ${styles.latest}`}>
        <div className={styles.latestHead}>
          <VideoThumb
            youtubeId={stream.externalId}
            badge={duration === null ? undefined : formatTimecode(duration)}
            className={styles.latestThumb}
          />
          <div>
            <h3 className={styles.latestTitle}>{streamName(stream)}</h3>
            {/* What it covers, from its own sections: its YouTube description is the channel's template. */}
            {highlights.length > 0 && (
              <ul className={`${styles.latestHighlights} c-2`} aria-label="Covers">
                {highlights.map((title) => (
                  <li key={title}>{title}</li>
                ))}
              </ul>
            )}
            {topicNames && <p className={`t-mono c-2 ${styles.latestTopics}`}>{topicNames}</p>}
            {stream.viewCount !== undefined && (
              <p className="t-mono c-2">{formatCount(stream.viewCount)} views on YouTube</p>
            )}
          </div>
        </div>
        {/* The ribbon is the whole stream, so it needs the stream's length. It is a
            picture: a whole stream at its real proportions leaves short sections too
            narrow to pick, so the moments below and "All sections" are the links. */}
        {duration !== null && (
          <div aria-hidden="true">
            <SegmentRibbon
              size="sm"
              duration={duration}
              segments={stream.sections.map((s) => ({
                id: s.id,
                start: s.startSeconds,
                end: s.endSeconds ?? duration,
                title: s.title,
                state: "unwatched",
              }))}
            />
          </div>
        )}
        <div className={`${styles.latestAxis} ${duration === null ? styles.axisOnly : ""} t-mono`}>
          {duration !== null && <span aria-hidden="true">0:00</span>}
          {/* The player lists every section of the stream, from its first. */}
          {first ? (
            <SmartLink href={sectionHref(first.id)} className={`${styles.allSections} hit`}>
              All {plural(stream.sections.length, "section")}
            </SmartLink>
          ) : (
            <span aria-hidden="true">{plural(stream.sections.length, "section")}</span>
          )}
          {duration !== null && <span aria-hidden="true">{formatTimecode(duration)}</span>}
        </div>
        <ul className={styles.moments}>
          {shown.map((s) => (
            <li key={s.id}>
              <Timecode
                seconds={s.startSeconds}
                href={sectionHref(s.id)}
                label={s.title}
                hours={hours}
              />
              <SmartLink href={sectionHref(s.id)} className={styles.momentTitle}>
                {s.title}
              </SmartLink>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
