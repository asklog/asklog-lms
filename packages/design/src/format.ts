/**
 * Formats seconds as a timecode: "0:00", "8:40", "2:14:30". With `hours`,
 * always shows the hour ("0:09:40"), so times inside a stream longer than an
 * hour line up.
 */
export function formatTimecode(totalSeconds: number, { hours = false } = {}): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const ss = String(sec).padStart(2, "0");
  return h > 0 || hours ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Formats a range of seconds: "2:14:30 - 2:23:10". */
export function formatRange(start: number, end: number): string {
  return `${formatTimecode(start)} - ${formatTimecode(end)}`;
}

/** Formats a length for people: "2h 25m", "1h", "48m". */
export function formatLength(totalSeconds: number): string {
  const minutes = Math.round(totalSeconds / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, "0")}m`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Formats an ISO date as "23 Oct 2026", or "23 Oct" with `short`; nothing for an unknown date. */
export function formatDate(iso: string | null, { short = false } = {}): string {
  if (!iso) return "";
  const [y = 0, mo = 1, d = 1] = iso.slice(0, 10).split("-").map(Number);
  const day = `${d} ${MONTHS[mo - 1] ?? ""}`;
  return short ? day : `${day} ${y}`;
}

/** Formats a view count as YouTube does: "950", "1.1K", "2.3M". */
export function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${trim(n / 1000)}K`;
  return `${trim(n / 1_000_000)}M`;
}

function trim(n: number): string {
  return n >= 10 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, "");
}

/** "1 section", "12 sections". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export interface TextPart {
  text: string;
  match: boolean;
}

/**
 * Splits `text` into parts, marking every word that starts with one of
 * `terms` (case-insensitive), so "connections" matches the term "connection".
 */
export function highlight(text: string, terms: readonly string[]): TextPart[] {
  const words = terms.map((t) => t.trim()).filter(Boolean).map(escapeRegExp);
  if (words.length === 0) return [{ text, match: false }];
  const re = new RegExp(`\\b(?:${words.join("|")})[\\p{L}\\p{N}_-]*`, "giu");
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at), match: false });
    parts.push({ text: m[0], match: true });
    last = at + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), match: false });
  return parts;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The YouTube thumbnail for a video, 16:9. */
export function thumbnailUrl(youtubeId: string, size: "md" | "lg" = "lg"): string {
  return `https://i.ytimg.com/vi/${youtubeId}/${size === "lg" ? "hq720" : "mqdefault"}.jpg`;
}

/** A YouTube watch link, optionally from a second. */
export function youtubeUrl(youtubeId: string, start?: number): string {
  const t = start ? `&t=${Math.floor(start)}s` : "";
  return `https://www.youtube.com/watch?v=${youtubeId}${t}`;
}
