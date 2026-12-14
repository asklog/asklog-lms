import { formatRange, formatTimecode } from "@asklog-lms/design";
import type { Section } from "./types";

/*
 * Without a YouTube API key a video's length can be unknown, and a section
 * cut from the last chapter has no end of its own: it runs to the end of the
 * video. These say what is known and leave out what is not, so nothing shows
 * 0:00 for an unknown length.
 */

/** Where the section ends: its own end, or the end of its video. */
export function sectionEnd(s: Section): number | null {
  return s.endSeconds ?? s.video.durationSeconds ?? null;
}

/** The section's length in seconds, when its end is known. */
export function sectionLength(s: Section): number | null {
  const end = sectionEnd(s);
  return end === null ? null : end - s.startSeconds;
}

/** "2:14:30 - 2:23:10", or "from 2:14:30" when the end is not known. */
export function sectionRange(s: Section): string {
  const end = sectionEnd(s);
  return end === null ? `from ${formatTimecode(s.startSeconds)}` : formatRange(s.startSeconds, end);
}

/** Whether times inside this section's video pass an hour, so they print the hour. */
export function longVideo(s: Section): boolean {
  return (s.video.durationSeconds ?? sectionEnd(s) ?? s.startSeconds) >= 3600;
}

/** Newest first by publish date; videos whose date is not known yet go last. */
export function newestFirst(a: string | null, b: string | null): number {
  return (b ?? "").localeCompare(a ?? "");
}
