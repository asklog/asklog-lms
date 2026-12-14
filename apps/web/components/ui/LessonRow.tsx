import { SmartLink } from "./SmartLink";
import type { ReactNode } from "react";
import type { LessonState } from "@/lib/types";
import { Icon } from "./Icon";
import { Tag } from "./Tag";
import { VideoThumb } from "./VideoThumb";
import styles from "./LessonRow.module.css";

const STATE_WORDS: Record<LessonState, string> = {
  done: "Done",
  next: "Up next",
  todo: "Not started",
  unavailable: "Unavailable",
};

/** The state ring: shape plus hidden words, never colour alone. */
export function StateRing({ state }: { state: LessonState }) {
  return (
    <span className={`${styles.ring} ${styles[`ring-${state}`]}`}>
      {state === "done" && <Icon name="check" size={14} strokeWidth={2.6} />}
      {state === "next" && <Icon name="play" size={10} />}
      <span className="sr-only">{STATE_WORDS[state]}</span>
    </span>
  );
}

interface LessonRowProps {
  state: LessonState;
  title: string;
  href?: string;
  number?: number;
  youtubeId?: string;
  /** Source line: "Stream, 23 Oct · 2:38:45 - 2:46:20" or the reason it is unavailable. */
  meta?: ReactNode;
  /** "Course video" for a whole YouTube video. */
  courseVideo?: boolean;
  length?: string;
  /** Show the state as a word on the right (compact lists). */
  stateWord?: boolean;
}

/** A lesson in a course: number, thumbnail, title, source, length and state. */
export function LessonRow({
  state,
  title,
  href,
  number,
  youtubeId,
  meta,
  courseVideo,
  length,
  stateWord,
}: LessonRowProps) {
  const unavailable = state === "unavailable";
  const titleNode =
    href && !unavailable ? (
      <SmartLink href={href} className={styles.stretch}>
        {title}
      </SmartLink>
    ) : (
      title
    );
  return (
    <div className={`${styles.row} ${styles[state]}`} aria-current={state === "next" ? "step" : undefined}>
      <StateRing state={state} />
      {number !== undefined && <span className={`${styles.number} t-mono`}>{String(number).padStart(2, "0")}</span>}
      {youtubeId && <VideoThumb youtubeId={youtubeId} size="md" faded={unavailable} className={styles.thumb} />}
      <div className={styles.text}>
        <p className={styles.title}>{titleNode}</p>
        {(meta || courseVideo || state === "next") && (
          <p className={styles.meta}>
            {state === "next" && !stateWord && <Tag tone="amber">Up next</Tag>}
            {courseVideo && <Tag tone="ink">Course video</Tag>}
            {meta && <span>{meta}</span>}
          </p>
        )}
      </div>
      {stateWord && state === "done" && <span className={styles.wordDone}>Done</span>}
      {stateWord && state === "next" && <Tag tone="amber">Up next</Tag>}
      {length && <span className={`${styles.length} t-mono`}>{length}</span>}
    </div>
  );
}
