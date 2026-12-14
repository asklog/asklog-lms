"use client";

import { useEffect, useRef, useState } from "react";
import { formatTimecode } from "@asklog-lms/design";
import { currentIndex } from "@/lib/player";
import type { SectionTranscript, TranscriptLine } from "@/lib/types";
import styles from "./Player.module.css";

interface Props {
  transcript: SectionTranscript;
  time: number;
  onPlay: (seconds: number) => void;
}

/**
 * The section's transcript. With times, the line playing now is marked and a
 * click plays from a line; without, it reads as text; with none, it says so.
 */
export function Transcript({ transcript, time, onPlay }: Props) {
  if (transcript.kind === "lines" && transcript.lines.length > 0) {
    return <TimedTranscript lines={transcript.lines} time={time} onPlay={onPlay} />;
  }
  return (
    <section className={`${styles.card} ${styles.transcript}`} aria-labelledby="transcript-heading">
      <div className={styles.cardHead}>
        <h2 id="transcript-heading">Transcript</h2>
        {transcript.kind === "text" && <span className={styles.hint}>No timestamps yet</span>}
      </div>
      {transcript.kind === "text" ? (
        <p className={styles.plainTranscript}>{transcript.text}</p>
      ) : (
        <p className={styles.noTranscript}>No transcript for this section yet.</p>
      )}
    </section>
  );
}

function TimedTranscript({ lines, time, onPlay }: { lines: TranscriptLine[]; time: number; onPlay: (seconds: number) => void }) {
  const current = currentIndex(lines, time);
  const [follow, setFollow] = useState(false);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (!follow || current < 0) return;
    const row = list.current?.children[current] as HTMLElement | undefined;
    const box = list.current;
    if (row && box) box.scrollTo({ top: row.offsetTop - box.offsetTop - 8, behavior: "smooth" });
  }, [follow, current]);

  return (
    <section className={`${styles.card} ${styles.transcript}`} aria-labelledby="transcript-heading">
      <div className={styles.cardHead}>
        <h2 id="transcript-heading">Transcript</h2>
        <span className={`${styles.hint} ${styles.wideOnly}`}>Click a line to play from there</span>
        <button
          type="button"
          className={`${styles.follow} ${styles.narrowOnly} hit`}
          aria-pressed={follow}
          onClick={() => setFollow(!follow)}
        >
          Follow along
        </button>
      </div>
      <ol ref={list} className={styles.lines}>
        {lines.map((line, i) => (
          <li key={line.startSeconds}>
            <button
              type="button"
              className={styles.line}
              aria-current={i === current ? "true" : undefined}
              onClick={() => onPlay(line.startSeconds)}
            >
              <span className={`t-mono ${styles.lineTime}`}>{formatTimecode(line.startSeconds)}</span>
              <span>{line.text}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
