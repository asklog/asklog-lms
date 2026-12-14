import { formatTimecode } from "@asklog-lms/design";
import type { Quote as QuoteData } from "@/lib/types";
import styles from "./Quote.module.css";

/** A transcript line with its matched words marked in amber-soft. */
export function Quote({ quote, showTime = true }: { quote: QuoteData; showTime?: boolean }) {
  return (
    <p className={styles.quote}>
      {showTime && quote.at !== null && <span className={`${styles.time} t-mono`}>{formatTimecode(quote.at)}</span>}
      &quot;
      {quote.parts.map((part, i) => (part.matched ? <mark key={i}>{part.text}</mark> : part.text))}
      &quot;
    </p>
  );
}
