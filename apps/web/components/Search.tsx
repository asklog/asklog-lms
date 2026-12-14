"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { formatLength, plural, youtubeUrl } from "@asklog-lms/design";
import { Button } from "@/components/ui/Button";
import { Chip, FilterChip, SelectChip } from "@/components/ui/Chip";
import { Icon } from "@/components/ui/Icon";
import { SearchField } from "@/components/ui/SearchField";
import { MaybeLink } from "@/components/ui/SmartLink";
import { SectionCard } from "@/components/ui/SectionCard";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { VideoThumb } from "@/components/ui/VideoThumb";
import { api } from "@/lib/api";
import { categoryHref, courseHref, searchHref, sectionHref, topicHref } from "@/lib/links";
import { popularSearches } from "@/lib/popular";
import { searchResponse } from "@/lib/catalog";
import type { LengthFilter, Level, SearchHit, SearchQuery, SearchResponse, SearchSort, TimeFilter } from "@/lib/types";
import { useLoad } from "@/lib/useLoad";
import styles from "./Search.module.css";

const PAGE = 5;

const LEVELS: [Level | undefined, string][] = [
  [undefined, "Any"],
  ["beginner", "Beginner"],
  ["intermediate", "Intermediate"],
  ["advanced", "Advanced"],
];
const LENGTHS: [LengthFilter, string][] = [
  ["any", "Any length"],
  ["short", "Under 10 min"],
  ["medium", "10 to 20 min"],
  ["long", "Over 20 min"],
];
const TIMES: [TimeFilter, string][] = [
  ["any", "Any time"],
  ["month", "Past month"],
  ["quarter", "Past 3 months"],
  ["year", "Past year"],
];
const SORTS: [SearchSort, string][] = [
  ["best", "Best match"],
  ["newest", "Newest"],
  ["shortest", "Shortest"],
];

function pick<T extends string>(value: string | null, options: [T | undefined, string][]): T | undefined {
  return options.find(([v]) => v === value)?.[0];
}

/** Ranked sections for a query, with filters, the topic it is about and what to try next. */
export function Search() {
  const params = useSearchParams();
  const router = useRouter();
  const query: SearchQuery = {
    q: (params.get("q") ?? "").trim(),
    level: pick(params.get("level"), LEVELS),
    length: pick(params.get("length"), LENGTHS) ?? "any",
    time: pick(params.get("time"), TIMES) ?? "any",
    sort: pick(params.get("sort"), SORTS) ?? "best",
  };
  const key = searchHref(query);
  const state = useLoad(() => (query.q ? api.search(query) : Promise.resolve(null)), [key]);
  const [shown, setShown] = useState({ key, count: PAGE });
  const count = shown.key === key ? shown.count : PAGE;
  // Matches read after the first answer, from the api's next pages.
  const [later, setLater] = useState<Later>({ key, hits: [], nextOffset: undefined, status: "idle" });
  const more = later.key === key ? later : NO_LATER;
  const first = state.status === "ready" ? state.data : null;
  const data = first && withLater(query, first, more);
  // Counts load-more requests, so only the latest one for this search lands.
  const request = useRef(0);

  function showMore() {
    if (!data) return;
    setShown({ key, count: count + PAGE * 3 });
    // Read the next page only once the matches in hand are all shown.
    if (count + PAGE * 3 <= data.total || data.nextOffset === null || more.status === "loading") return;
    const offset = data.nextOffset;
    const id = ++request.current;
    setLater({ ...more, key, status: "loading" });
    // An answer for an earlier search, or an earlier request, is dropped.
    const land = (update: (prev: Later) => Later) =>
      setLater((prev) => (request.current === id && prev.key === key ? update(prev) : prev));
    api.search(query, offset).then(
      (next) => land((prev) => ({ key, hits: [...prev.hits, ...next.hits], nextOffset: next.nextOffset, status: "idle" })),
      () => land((prev) => ({ ...prev, status: "failed" })),
    );
  }

  const change = (next: Partial<SearchQuery>) => router.replace(searchHref({ ...query, ...next }), { scroll: false });

  return (
    <main className={styles.page}>
      <div className={styles.phoneBar}>
        <Link href="/" className={`${styles.back} hit`} aria-label="Back to home">
          <Icon name="chevronLeft" size={22} strokeWidth={2} />
        </Link>
        <SearchField defaultValue={query.q} className={styles.phoneField} />
      </div>
      <div className={`container ${styles.layout}`}>
        <div className={styles.main}>
          {!query.q ? (
            <EmptyState title="Search any topic">
              <p>Type what you want to learn, or start from one of these.</p>
              <Suggestions items={popularSearches} />
            </EmptyState>
          ) : (
            <>
              <div className={styles.top}>
                {data && data.total > 0 ? (
                  <Summary data={data} />
                ) : (
                  <span />
                )}
                <SortRow query={query} onChange={change} />
              </div>
              <Filters query={query} onChange={change} />
              {state.status === "loading" && <LoadingState label={`Searching every section for "${query.q}"`} />}
              {state.status === "error" && (
                <ErrorState
                  title="Search did not answer"
                  actions={
                    <>
                      <Button variant="ink" onClick={state.retry}>
                        Try again
                      </Button>
                      <Button variant="outline" href="/topics">
                        Browse topics
                      </Button>
                    </>
                  }
                >
                  That is on us, not your query. Try again in a moment; topics and courses still work.
                </ErrorState>
              )}
              {data && (
                <Results
                  data={data}
                  count={count}
                  loadingMore={more.status === "loading"}
                  moreFailed={more.status === "failed"}
                  filtered={Boolean(query.level || query.length !== "any" || query.time !== "any")}
                  onMore={showMore}
                  onClearFilters={() => change({ level: undefined, length: "any", time: "any" })}
                />
              )}
            </>
          )}
        </div>
        {data && data.total > 0 && <Sidebar data={data} />}
      </div>
    </main>
  );
}

function Filters({ query, onChange }: { query: SearchQuery; onChange: (next: Partial<SearchQuery>) => void }) {
  return (
    <>
      <div className={styles.filters} role="group" aria-label="Filters">
        <span className={`${styles.filterLabel} t-small`} id="level-label">
          Level
        </span>
        <div className={styles.levels} role="group" aria-labelledby="level-label">
          {LEVELS.map(([value, label]) => (
            <FilterChip key={label} selected={query.level === value} onClick={() => onChange({ level: value })}>
              {label}
            </FilterChip>
          ))}
        </div>
        <span className={styles.divider} aria-hidden="true" />
        <SelectChip
          label="Length"
          value={query.length}
          onChange={(e) => onChange({ length: e.target.value as LengthFilter })}
        >
          {LENGTHS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectChip>
        <SelectChip label="Date" value={query.time} onChange={(e) => onChange({ time: e.target.value as TimeFilter })}>
          {TIMES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectChip>
      </div>
      <div className={styles.phoneFilters} role="group" aria-label="Sort and filters">
        <SelectChip
          label="Sort"
          value={query.sort}
          className={styles.sortChip}
          onChange={(e) => onChange({ sort: e.target.value as SearchSort })}
        >
          {SORTS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectChip>
        <SelectChip
          label="Level"
          value={query.level ?? ""}
          onChange={(e) => onChange({ level: (e.target.value || undefined) as Level | undefined })}
        >
          {LEVELS.map(([value, label]) => (
            <option key={label} value={value ?? ""}>
              {value ? label : "Level"}
            </option>
          ))}
        </SelectChip>
        <SelectChip
          label="Length"
          value={query.length}
          onChange={(e) => onChange({ length: e.target.value as LengthFilter })}
        >
          {LENGTHS.map(([value, label]) => (
            <option key={value} value={value}>
              {value === "any" ? "Length" : label}
            </option>
          ))}
        </SelectChip>
        <SelectChip label="Date" value={query.time} onChange={(e) => onChange({ time: e.target.value as TimeFilter })}>
          {TIMES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectChip>
      </div>
    </>
  );
}

/** Desktop: the sort sits on the summary line, which Results fills in. */
function SortRow({ query, onChange }: { query: SearchQuery; onChange: (next: Partial<SearchQuery>) => void }) {
  return (
    <label className={styles.sort}>
      <span className="t-small c-2">Sort</span>
      <span className={styles.sortSelect}>
        <select value={query.sort} onChange={(e) => onChange({ sort: e.target.value as SearchSort })}>
          {SORTS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <Icon name="chevronDown" size={16} strokeWidth={2} />
      </span>
    </label>
  );
}

interface ResultsProps {
  data: SearchResponse;
  count: number;
  loadingMore: boolean;
  moreFailed: boolean;
  filtered: boolean;
  onMore: () => void;
  onClearFilters: () => void;
}

function Results({ data, count, loadingMore, moreFailed, filtered, onMore, onClearFilters }: ResultsProps) {
  if (data.total === 0 && data.nextOffset !== null) {
    // Nothing yet in the part of the ranked list read so far, but more of it is left.
    return (
      <EmptyState
        title={`Nothing yet for “${data.query}”${filtered ? " with these filters" : ""}`}
        actions={
          <Button variant="outline" onClick={onMore} disabled={loadingMore} aria-busy={loadingMore}>
            {loadingMore ? "Searching further…" : moreFailed ? "Try again" : "Keep searching"}
          </Button>
        }
      >
        <p>The first matches did not fit{filtered ? " these filters" : ""}; there are more to look through.</p>
        {moreFailed && (
          <p className="t-small" role="alert">
            The next results did not load.
          </p>
        )}
      </EmptyState>
    );
  }
  if (data.total === 0) {
    return (
      <EmptyState
        title={`No stream covers “${data.query}”${filtered ? " with these filters" : " yet"}`}
        actions={
          filtered ? (
            <Button variant="outline" onClick={onClearFilters}>
              Clear filters
            </Button>
          ) : undefined
        }
        note={filtered ? undefined : "Searches with no answer are counted, so Subham can see what to stream next."}
      >
        {!filtered && (
          <>
            <p>Nothing in the streams matches it yet.{hasSuggestions(data) && " These are close:"}</p>
            {hasSuggestions(data) && <Suggestions items={data.suggestions} topic={data.topic} />}
          </>
        )}
      </EmptyState>
    );
  }
  const more = data.total - count;
  return (
    <>
      {data.topic && (
        <Link href={topicHref(data.topic.slug)} className={styles.phoneTopic}>
          <span>
            <span className="t-small c-2">Topic</span>
            <span className={styles.phoneTopicName}>{data.topic.name} · learn it in order</span>
          </span>
          <Icon name="chevronDown" size={18} strokeWidth={2} className={styles.chevronRight} />
        </Link>
      )}
      <ol className={styles.results}>
        {data.hits.slice(0, count).map(({ section, quote }) => (
          <li key={section.id}>
            <SectionCard
              section={section}
              quote={quote}
              href={sectionHref(section.id)}
              streamHref={youtubeUrl(section.video.externalId)}
              topicHref={topicHref}
              pickLabel={data.topic && section.topics.some((t) => t.slug === data.topic?.slug) ? " for this topic" : ""}
            />
          </li>
        ))}
      </ol>
      {(more > 0 || data.nextOffset !== null) && (
        <div className={styles.more}>
          {moreFailed && (
            <p className="t-small c-2" role="alert">
              The next results did not load.
            </p>
          )}
          <Button variant="outline" onClick={onMore} disabled={loadingMore} aria-busy={loadingMore}>
            {loadingMore
              ? "Loading more sections…"
              : moreFailed
                ? "Try again"
                : more > 0
                  ? `Show ${Math.min(more, PAGE * 3)} more ${Math.min(more, PAGE * 3) === 1 ? "section" : "sections"}`
                  : "Show more sections"}
          </Button>
        </div>
      )}
    </>
  );
}

function Summary({ data }: { data: SearchResponse }) {
  return (
    <p className={styles.summary} aria-live="polite">
      <b>
        {data.total}
        {data.nextOffset !== null && "+"}
      </b>{" "}
      {data.total === 1 && data.nextOffset === null ? "section" : "sections"} from <b>{data.streamCount}</b>{" "}
      {data.streamCount === 1 ? "stream" : "streams"}
      <span className={styles.wide}> · {formatLength(data.totalSeconds)} of material</span>
    </p>
  );
}

function hasSuggestions(data: SearchResponse): boolean {
  return data.suggestions.length > 0 || Boolean(data.topic?.category);
}

interface Later {
  key: string;
  hits: SearchHit[];
  /** Where the page after these starts; undefined until a later page is read. */
  nextOffset: number | null | undefined;
  status: "idle" | "loading" | "failed";
}

const NO_LATER: Later = { key: "", hits: [], nextOffset: undefined, status: "idle" };

/** The first answer with the later pages' matches after it, once each. */
function withLater(query: SearchQuery, first: SearchResponse, later: Later): SearchResponse {
  if (later.hits.length === 0 && later.nextOffset === undefined) return first;
  const seen = new Set(first.hits.map((h) => h.section.id));
  const added = later.hits.filter((h) => !seen.has(h.section.id) && seen.add(h.section.id));
  const nextOffset = later.nextOffset === undefined ? first.nextOffset : later.nextOffset;
  return {
    ...searchResponse(query, [...first.hits, ...added], nextOffset),
    topic: first.topic,
    course: first.course,
    related: first.related,
    suggestions: first.suggestions,
  };
}

function Suggestions({ items, topic }: { items: string[]; topic?: SearchResponse["topic"] }) {
  return (
    <ul className={styles.suggestions}>
      {items.map((q) => (
        <li key={q}>
          <Chip href={searchHref({ q })}>{q}</Chip>
        </li>
      ))}
      {topic?.category && (
        <li>
          <Chip href={categoryHref(topic.category.slug)}>Topic: {topic.category.name}</Chip>
        </li>
      )}
    </ul>
  );
}

function Sidebar({ data }: { data: SearchResponse }) {
  return (
    <aside className={styles.sidebar} aria-label="About this search">
      {data.topic && (
        <section className={styles.card}>
          <p className={`${styles.eyebrow} t-eyebrow`}>Topic</p>
          <h2 className={styles.topicName}>{data.topic.name}</h2>
          <p className="t-small c-2">{data.topic.description}</p>
          <dl className={styles.stats}>
            <div>
              <dt>sections</dt>
              <dd>{data.topic.sectionCount}</dd>
            </div>
            <div>
              <dt>in total</dt>
              <dd>{formatLength(data.topic.totalSeconds)}</dd>
            </div>
          </dl>
          <Button href={topicHref(data.topic.slug)} variant="outline" block>
            Learn it in order
          </Button>
        </section>
      )}
      {data.course && (
        <MaybeLink href={courseHref(data.course.slug)} className={`${styles.card} ${styles.course}`}>
          <VideoThumb youtubeId={data.course.coverVideoId} src={data.course.coverUrl} className={styles.courseCover} />
          <span className={styles.courseBody}>
            <span className={`${styles.eyebrow} t-eyebrow`}>Course</span>
            <span className={styles.courseTitle}>{data.course.title}</span>
            <span className="t-mono c-2">
              {plural(data.course.lessonCount, "lesson")}
              {data.course.durationSeconds !== null && ` · ${formatLength(data.course.durationSeconds)}`}
            </span>
          </span>
        </MaybeLink>
      )}
      {data.related.length > 0 && (
        <section className={styles.card}>
          <h2 className={styles.relatedTitle}>Related</h2>
          <ul className={styles.related}>
            {data.related.map((q) => (
              <li key={q}>
                <Chip href={searchHref({ q })} size="sm">
                  {q}
                </Chip>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className={`${styles.footnote} t-small`}>
        Results are parts of streams. Each one plays inside its stream on YouTube, from the start to the end of the
        part.
      </p>
    </aside>
  );
}
