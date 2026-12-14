"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/ui/Icon";
import { ownsPhoneChrome } from "@/lib/routes";
import styles from "./TabBar.module.css";

const TABS: { href: string; label: string; icon: IconName; match: (p: string) => boolean }[] = [
  { href: "/", label: "Search", icon: "search", match: (p) => p === "/" || p.startsWith("/search") },
  { href: "/topics", label: "Topics", icon: "grid", match: (p) => p.startsWith("/topics") },
  { href: "/courses", label: "Courses", icon: "book", match: (p) => p.startsWith("/courses") },
];

/** The bottom tab bar on phones. */
export function TabBar() {
  const path = usePathname();
  // Pages with their own phone bar (lib/routes.ts) get the whole screen.
  if (ownsPhoneChrome(path)) return null;
  // Admin has its own Topics and Courses. Keep the learner tabs out of the editor.
  if (path === "/admin" || path.startsWith("/admin/")) return null;
  // The sign-in page is a screen of its own.
  if (path === "/sign-in") return null;
  return (
    <nav aria-label="Main" className={styles.bar}>
      {TABS.map((tab) => {
        const current = tab.match(path);
        return (
          <Link key={tab.href} href={tab.href} className={styles.tab} aria-current={current ? "page" : undefined}>
            <Icon name={tab.icon} size={22} strokeWidth={current ? 2.2 : 1.7} />
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
