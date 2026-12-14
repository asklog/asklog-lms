import Link from "next/link";
import styles from "./Logo.module.css";

/**
 * The mark is the asklog prompt with an amber cursor over a course's teal
 * progress (public/brand/asklog-learn-mark-*.svg). "learn" is a placeholder
 * wordmark until the public name is settled.
 */
export function Logo() {
  return (
    <Link href="/" className={styles.logo} aria-label="asklog learn, home">
      <svg className={styles.mark} viewBox="0 0 1024 1024" aria-hidden="true">
        <rect width="1024" height="1024" rx="230" className={styles.tile} />
        <path
          d="M244 276Q230 269 230 286L230 354Q230 365 242 371L390 444L242 517Q230 523 230 534L230 602Q230 619 244 612L505 482Q518 475 518 460L518 428Q518 413 505 406Z"
          fill="#0E7C7B"
        />
        <rect x="612" y="316" width="188" height="296" rx="38" fill="#F2A93B" />
        <rect x="144" y="704" width="736" height="96" rx="48" className={styles.track} />
        <rect x="144" y="704" width="442" height="96" rx="48" fill="#0E7C7B" />
      </svg>
      <span className={styles.word}>
        ask<span className={styles.prompt}>&gt;</span>log
      </span>
      <span className={styles.word}>learn</span>
    </Link>
  );
}
