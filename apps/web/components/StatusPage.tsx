import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./StatusPage.module.css";

interface StatusPageProps {
  /** The status in mono over the title, such as "404". */
  code: string;
  title: string;
  children: ReactNode;
  /** The main action in place of search, such as "Try again". */
  action?: ReactNode;
}

/**
 * A page that stands in for one that is missing or broken: the empty stream
 * ribbon, what happened in words, and a way on. Self-contained, so it still
 * draws when the rest of the app's styles or scripts did not load.
 */
export function StatusPage({ code, title, children, action }: StatusPageProps) {
  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <div className={styles.ribbon} aria-hidden="true">
          <span />
        </div>
        <p className={styles.code}>{code}</p>
        <h1 className={styles.title}>{title}</h1>
        <div className={styles.body}>{children}</div>
        <div className={styles.actions}>
          {action ?? (
            <Link href="/search" className={styles.primary}>
              Search any topic
            </Link>
          )}
          <Link href="/" className={styles.secondary}>
            Go to the home page
          </Link>
        </div>
      </div>
    </main>
  );
}

/** A button drawn as the page's main action. */
export function StatusButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={styles.primary}>
      {children}
    </button>
  );
}
