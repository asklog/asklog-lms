import { SmartLink } from "./SmartLink";
import { formatDate, formatTimecode } from "@asklog-lms/design";
import { sectionEnd, sectionLength, sectionRange } from "@/lib/sections";
import type { Quote as QuoteData, Section } from "@/lib/types";
import { Button, ButtonTime } from "./Button";
import { Chip } from "./Chip";
import { Level } from "./Level";
import { PickBadge } from "./Tag";
import { Quote } from "./Quote";
import { SpanRibbon } from "./Ribbon";
import { VideoThumb } from "./VideoThumb";
import styles from "./SectionCard.module.css";

interface SectionCardProps {
  section: Section;
  quote?: QuoteData;
  /** Where "Play from" goes: the section player. */
  href: string;
  /** Where "Whole stream" goes. */
  streamHref: string;
  topicHref: (slug: string) => string;
  pickLabel?: string;
}

/**
 * The search result: a section of a stream, never the whole stream. Thumbnail
 * with the section length, title, stream and date, level, the matched line,
 * the ribbon, Play from, topics and a link to the whole stream. On a phone
 * the thumbnail runs full width with the range on it and the ribbon under it.
 */
export function SectionCard({ section, quote, href, streamHref, topicHref, pickLabel }: SectionCardProps) {
  const { video } = section;
  const range = sectionRange(section);
  const length = sectionLength(section);
  const end = sectionEnd(section);
  // The ribbon needs the stream's length; without it the card leaves it out.
  const duration = video.durationSeconds;
  const left = duration ? (section.startSeconds / duration) * 100 : 0;
  const width = duration && end !== null ? ((end - section.startSeconds) / duration) * 100 : 0;
  return (
    <article className={styles.card}>
      <SmartLink href={href} className={styles.thumbLink} tabIndex={-1} aria-hidden="true">
        <VideoThumb
          youtubeId={video.externalId}
          badge={length === null ? undefined : formatTimecode(length)}
          badgeNarrow={range}
          className={styles.thumb}
        >
          {duration ? (
            <span className={styles.miniTrack}>
              <span style={{ left: `${left}%`, width: `max(${width}%, 10px)` }} />
            </span>
          ) : null}
        </VideoThumb>
      </SmartLink>
      <div className={styles.body}>
        {section.isPick && <PickBadge suffix={pickLabel} />}
        <h3 className={`${styles.title} t-h3`}>
          <SmartLink href={href}>{section.title}</SmartLink>
        </h3>
        <p className={`${styles.meta} ${styles.wide}`}>
          <span className={styles.stream}>{streamName(video.title)}</span>
          {video.publishedAt && <span className="t-mono c-3">{formatDate(video.publishedAt)}</span>}
          {section.level && <Level level={section.level} />}
        </p>
        <p className={`${styles.meta} ${styles.narrow}`}>
          {[video.kind === "live" ? `Stream, ${streamModels(video.title)}` : "YouTube", formatDate(video.publishedAt, { short: true })]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {quote && (
          <div className={styles.quote}>
            <Quote quote={quote} />
          </div>
        )}
        {duration && end !== null ? (
          <div className={styles.ribbon}>
            <SpanRibbon duration={duration} start={section.startSeconds} end={end} />
          </div>
        ) : null}
        <div className={styles.actions}>
          <Button href={href} variant="amber" icon="play" className={styles.play}>
            Play from <ButtonTime>{formatTimecode(section.startSeconds)}</ButtonTime>
          </Button>
          <span className={`${styles.range} t-mono`}>
            <span className="sr-only">Section runs </span>
            {range}
          </span>
          {section.topics.length > 0 && (
            <ul className={styles.topics} aria-label="Topics">
              {section.topics.map((t) => (
                <li key={t.slug}>
                  <Chip href={topicHref(t.slug)} size="sm">
                    {t.name}
                  </Chip>
                </li>
              ))}
            </ul>
          )}
          <SmartLink href={streamHref} className={`${styles.whole} link hit`}>
            Whole stream
          </SmartLink>
        </div>
      </div>
    </article>
  );
}

/**
 * Stream titles repeat with the models in a suffix ("... | Opus 5.5 🔴 LIVE");
 * cards show the name before the bar and let the date tell streams apart.
 */
export function streamName(title: string): string {
  return (title.split(" | ")[0] ?? title).trim();
}

/** The models in a stream's title: "GPT Astra + Opus 5.5". */
export function streamModels(title: string): string {
  const suffix = title.split(" | ")[1];
  return suffix ? suffix.replace(/\s*🔴\s*LIVE\s*$/u, "").trim() : streamName(title);
}
