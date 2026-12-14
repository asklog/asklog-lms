"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { formatDate, formatLength, formatTimecode, plural, youtubeUrl } from "@asklog-lms/design";
import { SectionHeading } from "@/components/site/SectionHeading";
import { buttonClass } from "@/components/ui/Button";
import { Chip, FilterChip } from "@/components/ui/Chip";
import { Icon } from "@/components/ui/Icon";
import { levelWord } from "@/components/ui/Level";
import { Progress } from "@/components/ui/Progress";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { streamModels } from "@/components/ui/SectionCard";
import { Timecode } from "@/components/ui/Timecode";
import { VideoThumb } from "@/components/ui/VideoThumb";
import { Button } from "@/components/ui/Button";
import { api } from "@/lib/api";
import { categoryHref, courseHref, sectionHref, topicHref } from "@/lib/links";
import { MaybeLink, SmartLink } from "@/components/ui/SmartLink";
import type { CourseProgress, LadderStep, Level, Section, TopicDetail } from "@/lib/types";
import { longVideo, newestFirst, sectionLength, sectionRange } from "@/lib/sections";
import { useLoad } from "@/lib/useLoad";
import styles from "./Topic.module.css";

const STAGES: Record<LadderStep["stage"], string> = {
  start: "Start here",
  build: "Build on it",
  deeper: "Go deeper",
};

const NUMBERS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

interface TopicData {
  topic: TopicDetail | null;
  watched: string[];
  progress: CourseProgress[];
}

async function loadTopic(slug: string): Promise<TopicData> {
  const [topic, watched, progress] = await Promise.all([api.topic(slug), api.watched(), api.progress()]);
  return { topic, watched, progress };
}

/** A topic: what it is, the streams that cover it, a ladder to learn it in order, and every section. */
export function Topic() {
  const slug = useSearchParams().get("slug") ?? "";
  const state = useLoad(() => loadTopic(slug), [slug]);
  const topic = state.status === "ready" ? state.data.topic : null;

  useEffect(() => {
    if (topic) document.title = `${topic.name} · asklog learn`;
  }, [topic]);

  if (state.status === "loading") return <TopicSkeleton />;
  if (state.status === "error") {
    return (
      <main className={`container ${styles.page}`}>
        <ErrorState
          title="This topic did not load"
          actions={
            <>
              <Button variant="ink" onClick={state.retry}>
                Try again
              </Button>
              <Button variant="outline" href="/topics">
                All topics
              </Button>
            </>
          }
        >
          That is on us. Try again in a moment; search still works.
        </ErrorState>
      </main>
    );
  }
  if (!topic) {
    return (
      <main className={`container ${styles.page}`}>
        <EmptyState
          title="No topic here"
          actions={
            <Button variant="outline" href="/topics">
              All topics
            </Button>
          }
        >
          There is no topic at this link. It may have been renamed or merged into another.
        </EmptyState>
      </main>
    );
  }
  return <TopicView topic={topic} watched={state.data.watched} progress={state.data.progress} />;
}

function TopicView({ topic, watched, progress }: { topic: TopicDetail; watched: string[]; progress: CourseProgress[] }) {
  const done = new Set(watched);
  const nextId = topic.ladder.find((step) => !done.has(step.section.id))?.section.id;
  const ladderSeconds = topic.ladder.reduce((n, s) => n + (sectionLength(s.section) ?? 0), 0);
  return (
    <main className={styles.page}>
      <div className="container">
        <nav aria-label="Breadcrumb" className={`${styles.crumbs} t-small`}>
          <ol>
            <li>
              <Link href="/topics" className="link">
                Topics
              </Link>
            </li>
            {topic.category && (
              <li>
                <Link href={categoryHref(topic.category.slug)} className="link">
                  {topic.category.name}
                </Link>
              </li>
            )}
            <li aria-current="page">{topic.name}</li>
          </ol>
        </nav>

        <header className={styles.header}>
          <div className={styles.intro}>
            <h1 className="t-display">{topic.name}</h1>
            <p className={styles.description}>{topic.description}</p>
            {topic.prerequisites.length > 0 && (
              <div className={styles.prereqs}>
                <span className="t-small c-2">Know these first</span>
                <ul>
                  {topic.prerequisites.map((t) => (
                    <li key={t.slug}>
                      <Chip href={topicHref(t.slug)}>{t.name}</Chip>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <dl className={styles.stats}>
            <Stat value={String(topic.sectionCount)} label="sections" />
            <Stat value={String(topic.streamCount)} label="streams" />
            <Stat value={formatLength(topic.totalSeconds)} label="in total" />
            {topic.lastCoveredAt && <Stat value={formatDate(topic.lastCoveredAt, { short: true })} label="last covered" />}
          </dl>
        </header>

        {topic.streams.length > 0 && (
          <ul className={styles.streams} aria-label="Streams that cover it">
            {topic.streams.map((s) => (
              <li key={s.id}>
                <a href={youtubeUrl(s.externalId)} target="_blank" rel="noreferrer" aria-label={[s.title, formatDate(s.publishedAt), "on YouTube"].filter(Boolean).join(", ")}>
                  <VideoThumb youtubeId={s.externalId} size="md" className={styles.streamThumb} />
                </a>
                <p className="t-mono c-2">
                  {[formatDate(s.publishedAt, { short: true }), plural(s.sectionCount, "section")]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </li>
            ))}
          </ul>
        )}

        <div className={styles.columns}>
          <section aria-labelledby="ladder">
            <h2 id="ladder" className="t-h2">
              Learn it in order
            </h2>
            <p className={`${styles.ladderNote} c-2`}>
              {topic.ladder.length === 0
                ? "Subham has not picked an order for this topic yet. Its sections are below."
                : `${NUMBERS[topic.ladder.length] ?? topic.ladder.length} sections, ${formatLength(ladderSeconds)}. Picked by Subham from the ${topic.sectionCount}.`}
            </p>
            <ol className={styles.ladder}>
              {topic.ladder.map((step, i) => {
                const firstOfStage = topic.ladder[i - 1]?.stage !== step.stage;
                const state = done.has(step.section.id) ? "done" : step.section.id === nextId ? "next" : "todo";
                return (
                  <li key={step.section.id} className={styles[`step-${state}`]}>
                    <span className={styles.marker} aria-hidden="true">
                      {state === "done" ? <Icon name="check" size={13} strokeWidth={2.6} /> : i + 1}
                    </span>
                    {firstOfStage && <p className={`${styles.stage} t-eyebrow`}>{STAGES[step.stage]}</p>}
                    <LadderCard section={step.section} state={state} />
                  </li>
                );
              })}
            </ol>
          </section>
          <aside className={styles.side}>
            {topic.courses.length > 0 && (
              <section className={styles.card}>
                <h2 className={styles.cardTitle}>Courses with {topic.name}</h2>
                <ul className={styles.courses}>
                  {topic.courses.map((c) => {
                    const p = progress.find((x) => x.slug === c.slug);
                    return (
                      <li key={c.slug}>
                        <MaybeLink href={courseHref(c.slug)} className={styles.course}>
                          <VideoThumb youtubeId={c.coverVideoId} src={c.coverUrl} size="md" className={styles.courseThumb} />
                          <span className={styles.courseBody}>
                            <span className={styles.courseTitle}>{c.title}</span>
                            {p && p.done > 0 ? (
                              <Progress done={p.done} total={p.total} />
                            ) : (
                              <span className="t-mono c-2">
                                {plural(c.lessonCount, "lesson")}
                                {c.durationSeconds !== null && ` · ${formatLength(c.durationSeconds)}`}
                              </span>
                            )}
                          </span>
                        </MaybeLink>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {topic.related.length > 0 && (
              <section className={styles.card}>
                <h2 className={styles.cardTitle}>Related topics</h2>
                <ul className={styles.chips}>
                  {topic.related.map((t) => (
                    <li key={t.slug}>
                      <Chip href={topicHref(t.slug)} size="sm">
                        {t.name}
                      </Chip>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </aside>
        </div>

        <AllSections slug={topic.slug} first={topic.sections} firstNext={topic.sectionsNextOffset} total={topic.sectionCount} />
      </div>
    </main>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function LadderCard({ section, state }: { section: Section; state: "done" | "next" | "todo" }) {
  const seconds = sectionLength(section);
  const href = sectionHref(section.id);
  return (
    <div className={styles.step}>
      <VideoThumb youtubeId={section.video.externalId} size="md" className={styles.stepThumb} />
      <div className={styles.stepBody}>
        <h3 className={styles.stepTitle}>
          <SmartLink href={href} className={styles.stretch}>
            {section.title}
          </SmartLink>
        </h3>
        <p className={`${styles.stepMeta} t-small`}>
          {["Stream", formatDate(section.video.publishedAt, { short: true })].filter(Boolean).join(", ")} ·{" "}
          <span className="t-mono">{sectionRange(section)}</span>
        </p>
        {state === "done" && <p className={styles.watched}>Watched</p>}
        {state === "next" && <p className={styles.upNext}>Up next</p>}
      </div>
      <span
        className={`${buttonClass({ variant: state === "next" ? "amber" : "outline", size: "sm" })} ${styles.stepPlay}`}
        aria-hidden="true"
      >
        <Icon name="play" size={12} />
        {seconds !== null && <span className="t-mono">{formatTimecode(seconds)}</span>}
      </span>
    </div>
  );
}

type Order = "newest" | "easiest" | "longest";
const ORDERS: [Order, string][] = [
  ["newest", "Newest"],
  ["easiest", "Easiest first"],
  ["longest", "Longest"],
];
const LEVEL_ORDER: Record<Level, number> = { beginner: 0, intermediate: 1, advanced: 2 };

function sortSections(sections: Section[], order: Order): Section[] {
  const length = (s: Section) => sectionLength(s) ?? 0;
  return [...sections].sort((a, b) => {
    // A section without a level yet sorts after the advanced ones.
    const rank = (s: Section) => (s.level ? LEVEL_ORDER[s.level] : 3);
    if (order === "easiest") return rank(a) - rank(b) || length(a) - length(b);
    if (order === "longest") return length(b) - length(a);
    return newestFirst(a.video.publishedAt, b.video.publishedAt) || a.startSeconds - b.startSeconds;
  });
}

interface AllSectionsProps {
  slug: string;
  /** The first page, with the topic. */
  first: Section[];
  firstNext: number | null;
  total: number;
}

/** Every section of the topic: the first page, and the rest a page at a time on request. */
function AllSections({ slug, first, firstNext, total }: AllSectionsProps) {
  const [order, setOrder] = useState<Order>("newest");
  const [sections, setSections] = useState(first);
  const [next, setNext] = useState(firstNext);
  const [more, setMore] = useState<"idle" | "loading" | "failed">("idle");
  const sorted = sortSections(sections, order);

  async function showMore() {
    if (next === null) return;
    setMore("loading");
    try {
      const page = await api.topicSections(slug, next);
      // A section the first pages already hold (the catalog moved meanwhile) is not shown twice.
      setSections((held) => {
        const seen = new Set(held.map((s) => s.id));
        return [...held, ...page.sections.filter((s) => !seen.has(s.id))];
      });
      setNext(page.nextOffset);
      setMore("idle");
    } catch {
      setMore("failed");
    }
  }
  return (
    <section className={styles.all} aria-labelledby="all-sections">
      <SectionHeading
        id="all-sections"
        title={sections.length < total ? `${sections.length} of ${total} sections` : `All ${sections.length} sections`}
        aside={
          <div className={styles.orders} role="group" aria-label="Order">
            {ORDERS.map(([value, label]) => (
              <FilterChip key={value} selected={order === value} onClick={() => setOrder(value)}>
                {label}
              </FilterChip>
            ))}
          </div>
        }
      />
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Section</th>
              <th scope="col">Stream</th>
              <th scope="col">Level</th>
              <th scope="col">Play from</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((s) => (
              <tr key={s.id}>
                <td>
                  <SmartLink href={sectionHref(s.id)} className={styles.rowLink}>
                    <VideoThumb youtubeId={s.video.externalId} size="md" className={styles.rowThumb} />
                    <span>{s.title}</span>
                  </SmartLink>
                </td>
                <td className="c-2">
                  {streamModels(s.video.title)}
                  {s.video.publishedAt && (
                    <>
                      {" · "}
                      <span className="t-mono">{formatDate(s.video.publishedAt, { short: true })}</span>
                    </>
                  )}
                </td>
                <td className="c-2">{s.level ? levelWord(s.level) : ""}</td>
                <td className={styles.play}>
                  <Timecode
                    seconds={s.startSeconds}
                    href={sectionHref(s.id)}
                    label={s.title}
                    hours={longVideo(s)}
                  />
                  {sectionLength(s) !== null && (
                    <span className="t-mono c-2">{formatTimecode(sectionLength(s) ?? 0)}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {next !== null && (
        <div className={styles.more}>
          <Button onClick={showMore} disabled={more === "loading"}>
            {more === "loading" ? "Loading sections" : "Show more sections"}
          </Button>
          {more === "failed" && (
            <p className="t-small c-2" role="alert">
              The next sections did not load. Try again.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function TopicSkeleton() {
  return (
    <main className={`container ${styles.page}`} aria-busy="true">
      <p className="sr-only" role="status">
        Loading the topic
      </p>
      <div className={styles.skeleton} aria-hidden="true">
        <Skeleton width={180} height={14} />
        <Skeleton width={320} height={48} />
        <Skeleton width="60%" height={16} />
        <Skeleton width="50%" height={16} />
      </div>
    </main>
  );
}
