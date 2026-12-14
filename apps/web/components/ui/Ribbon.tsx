import { SmartLink } from "./SmartLink";
import { formatRange, formatTimecode } from "@asklog-lms/design";
import type { LessonState, WatchState } from "@/lib/types";
import styles from "./Ribbon.module.css";

interface SpanRibbonProps {
  /** Length of the whole stream. */
  duration: number;
  start: number;
  end: number;
  /** Print the range under the span as well as the stream's ends. */
  showRange?: boolean;
}

/**
 * A search result's ribbon: the whole stream as an outlined track with the
 * section span drawn as "now", and the range printed under it.
 */
export function SpanRibbon({ duration, start, end, showRange = false }: SpanRibbonProps) {
  const left = pct(start, duration);
  const width = pct(end - start, duration);
  return (
    <div className={styles.spanRibbon}>
      <div className={styles.track} aria-hidden="true">
        <span className={styles.span} style={{ left: `${left}%`, width: `${width}%` }} />
      </div>
      <div className={styles.axis}>
        <span aria-hidden="true">0:00</span>
        {showRange && (
          <span aria-hidden="true" className={styles.axisMid}>
            {formatRange(start, end)}
          </span>
        )}
        <span aria-hidden="true">{formatTimecode(duration)}</span>
        <span className="sr-only">
          {formatRange(start, end)} of {formatTimecode(duration)}
        </span>
      </div>
    </div>
  );
}

export interface RibbonSegment {
  id: string;
  start: number;
  end: number;
  title: string;
  state: WatchState;
  href?: string;
}

interface SegmentRibbonProps {
  duration: number;
  segments: RibbonSegment[];
  /** Makes segments without an `href` buttons that play from their start. */
  onPlay?: (segment: RibbonSegment) => void;
  /** Hour ticks under the ribbon (player) instead of only its ends. */
  ticks?: boolean;
  /** What a segment is called in its accessible name. */
  noun?: string;
  /** Thin bars for an overview with no "now" (the home page's latest stream). */
  size?: "sm" | "md";
}

/**
 * Every section (or chapter) of a stream as a segment, in three states and
 * three shapes: now (amber, outlined, NOW marker), watched (teal), not
 * watched (hollow). Each segment is a link named in words.
 */
export function SegmentRibbon({
  duration,
  segments,
  onPlay,
  ticks = false,
  noun = "Section",
  size = "md",
}: SegmentRibbonProps) {
  return (
    <div className={`${styles.segmentRibbon} ${size === "sm" ? styles.small : ""}`}>
      <ol className={styles.segments}>
        {withGaps(segments, duration).map((item) => {
          if ("gap" in item) {
            // A stretch no segment covers yet: bare track, so each segment sits at its real place.
            return (
              <li
                key={`gap-${item.start}`}
                className={styles.gap}
                style={{ flexGrow: item.end - item.start, flexBasis: 0 }}
                aria-hidden="true"
              />
            );
          }
          const seg = item;
          const i = segments.indexOf(seg);
          const name = `${noun} ${i + 1}, ${formatTimecode(seg.start)}, ${seg.title}, ${STATE_WORDS[seg.state]}`;
          const body = <span className={`${styles.bar} ${styles[seg.state]}`} />;
          return (
            <li
              key={seg.id}
              className={`${styles.segment} ${seg.href || onPlay ? "" : styles.still}`}
              style={{ flexGrow: Math.max(seg.end - seg.start, 1), flexBasis: 0 }}
            >
              {seg.state === "now" && (
                <span className={`${styles.nowMarker} t-mono`} aria-hidden="true">
                  NOW ▾
                </span>
              )}
              {seg.href ? (
                <SmartLink
                  href={seg.href}
                  className={styles.hitbox}
                  aria-label={name}
                  aria-current={seg.state === "now" ? "true" : undefined}
                >
                  {body}
                </SmartLink>
              ) : onPlay ? (
                <button
                  type="button"
                  className={styles.hitbox}
                  aria-label={name}
                  aria-current={seg.state === "now" ? "true" : undefined}
                  onClick={() => onPlay(seg)}
                >
                  {body}
                </button>
              ) : (
                <span className={styles.hitbox} role="img" aria-label={name}>
                  {body}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {ticks ? <Ticks duration={duration} /> : null}
    </div>
  );
}

/** The segments in order, with the uncovered stretches between them. */
function withGaps(segments: RibbonSegment[], duration: number): (RibbonSegment | { gap: true; start: number; end: number })[] {
  const items: (RibbonSegment | { gap: true; start: number; end: number })[] = [];
  let at = 0;
  for (const seg of [...segments].sort((a, b) => a.start - b.start)) {
    if (seg.start - at > 1) items.push({ gap: true, start: at, end: seg.start });
    items.push(seg);
    at = Math.max(at, seg.end);
  }
  if (duration - at > 1) items.push({ gap: true, start: at, end: duration });
  return items;
}

function Ticks({ duration }: { duration: number }) {
  const hours = Math.floor(duration / 3600);
  const marks = Array.from({ length: hours + 1 }, (_, h) => h * 3600).filter(
    (t) => duration - t > duration * 0.06 || t === 0,
  );
  return (
    <div className={styles.ticks} aria-hidden="true">
      {marks.map((t) => (
        <span key={t} style={{ left: `${pct(t, duration)}%` }}>
          {formatTimecode(t)}
        </span>
      ))}
      <span className={styles.tickEnd}>{formatTimecode(duration)}</span>
    </div>
  );
}

const STATE_WORDS: Record<WatchState, string> = {
  now: "playing now",
  watched: "watched",
  unwatched: "not watched",
};

/** Names the three shapes. */
export function RibbonLegend({ nowLabel = "This section (outlined, marked NOW)" }: { nowLabel?: string }) {
  return (
    <ul className={styles.legend}>
      <li>
        <span className={`${styles.swatch} ${styles.now}`} aria-hidden="true" />
        {nowLabel}
      </li>
      <li>
        <span className={`${styles.swatch} ${styles.watched}`} aria-hidden="true" />
        Watched (solid)
      </li>
      <li>
        <span className={`${styles.swatch} ${styles.unwatched}`} aria-hidden="true" />
        Not watched (hollow)
      </li>
    </ul>
  );
}

interface LessonCellsProps {
  cells: LessonState[];
  label: string;
  size?: "sm" | "md";
}

/**
 * One cell per lesson (or per module on a course card): done is teal, up
 * next is amber and outlined, not started is hollow, unavailable is dashed.
 */
export function LessonCells({ cells, label, size = "md" }: LessonCellsProps) {
  return (
    <div className={`${styles.cells} ${styles[`cells-${size}`]}`} role="img" aria-label={label}>
      {cells.map((state, i) => (
        <span key={i} className={`${styles.cell} ${styles[`cell-${state}`]}`} />
      ))}
    </div>
  );
}

function pct(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.min(100, Math.max(0, (part / whole) * 100));
}
