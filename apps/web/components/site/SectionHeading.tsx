import type { ReactNode } from "react";
import styles from "./SectionHeading.module.css";

/** A page section's h2, with a link or a mono note on the right. */
export function SectionHeading({ id, title, aside }: { id?: string; title: ReactNode; aside?: ReactNode }) {
  return (
    <div className={styles.heading}>
      <h2 id={id} className="t-h2">
        {title}
      </h2>
      {aside && <div className={styles.aside}>{aside}</div>}
    </div>
  );
}
