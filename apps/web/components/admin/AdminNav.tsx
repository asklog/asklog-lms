"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./Admin.module.css";

const SECTIONS = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/topics", label: "Topics" },
  { href: "/admin/courses", label: "Courses" },
  { href: "/admin/videos", label: "Videos" },
];

/** The admin's own tabs; the learner navigation has no way in. */
export function AdminNav() {
  const path = usePathname().replace(/\/$/, "") || "/";
  // The course editor belongs to Courses.
  const current = path === "/admin/course" ? "/admin/courses" : path;
  return (
    <nav aria-label="Admin" className={styles.nav}>
      {SECTIONS.map((section) => (
        <Link
          key={section.href}
          href={section.href}
          className={styles.navLink}
          aria-current={current === section.href ? "page" : undefined}
        >
          {section.label}
        </Link>
      ))}
    </nav>
  );
}
