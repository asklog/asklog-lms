import { formatDate, formatTimecode, plural, youtubeUrl } from "@asklog-lms/design";
import { VideoThumb } from "@/components/ui/VideoThumb";
import { streamTag, type SourceStream } from "@/lib/course";
import styles from "./SourceStreams.module.css";

/**
 * "Drawn from": each stream with the spans the course uses drawn on its
 * ribbon. A stream whose length is not known yet has no ribbon.
 */
export function SourceStreams({ streams }: { streams: SourceStream[] }) {
  return (
    <ul className={styles.list}>
      {streams.map(({ video, lessons, spans }) => {
        const length = video.durationSeconds;
        return (
          <li key={video.id} className={styles.item}>
            <VideoThumb youtubeId={video.externalId} size="md" className={styles.thumb} />
            <div className={styles.text}>
              <a className={styles.title} href={youtubeUrl(video.externalId)} target="_blank" rel="noreferrer">
                Stream, {formatDate(video.publishedAt, { short: true })} · {streamTag(video.title)}
              </a>
              {length !== null && (
                <span className={styles.ribbon} aria-hidden="true">
                  {spans.map((span) => (
                    <span
                      key={span.start}
                      className={styles.span}
                      style={{
                        left: `${(span.start / length) * 100}%`,
                        width: `${((span.end - span.start) / length) * 100}%`,
                      }}
                    />
                  ))}
                </span>
              )}
              <span className={`t-mono ${styles.meta}`}>
                {plural(lessons, "lesson")}
                {length !== null && ` · ${formatTimecode(length)}`}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
