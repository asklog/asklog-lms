import { thumbnailUrl } from "@asklog-lms/design";
import type { ReactNode } from "react";
import styles from "./VideoThumb.module.css";

interface VideoThumbProps {
  /** The YouTube video whose thumbnail to show. */
  youtubeId?: string | null;
  /** An image of its own instead, such as a course cover. */
  src?: string | null;
  /** Mono badge in the corner: the length or the time range. */
  badge?: string;
  /** A different badge on a phone, such as the range instead of the length. */
  badgeNarrow?: string;
  size?: "md" | "lg";
  faded?: boolean;
  className?: string;
  /** Empty for a decorative thumbnail next to its own title. */
  alt?: string;
}

/** The video's own YouTube thumbnail, 16:9, with a mono badge on a dark plate. */
export function VideoThumb({
  youtubeId,
  src,
  badge,
  badgeNarrow,
  size = "lg",
  faded,
  className,
  alt = "",
  children,
}: VideoThumbProps & { children?: ReactNode }) {
  return (
    <div className={[styles.thumb, faded && styles.faded, className].filter(Boolean).join(" ")}>
      {(src || youtubeId) && (
        <img src={src || thumbnailUrl(youtubeId ?? "", size)} alt={alt} loading="lazy" decoding="async" />
      )}
      {badge && (
        <span className={`${styles.badge} ${badgeNarrow ? styles.wide : ""} t-mono`}>{badge}</span>
      )}
      {badgeNarrow && <span className={`${styles.badge} ${styles.narrow} t-mono`}>{badgeNarrow}</span>}
      {children}
    </div>
  );
}
