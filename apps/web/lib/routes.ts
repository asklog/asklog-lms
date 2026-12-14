/**
 * The public pages this build ships, for the sitemap. A page joins the list
 * in the same change that adds it under app/; test/seo.test.tsx checks that
 * each one has a page.
 */
export const PUBLIC_ROUTES: { path: string; changeFrequency: "daily" | "weekly"; priority: number }[] = [
  { path: "/", changeFrequency: "daily", priority: 1 },
  { path: "/topics", changeFrequency: "weekly", priority: 0.8 },
  { path: "/courses", changeFrequency: "weekly", priority: 0.8 },
  { path: "/privacy", changeFrequency: "weekly", priority: 0.2 },
];

/**
 * Pages that draw their own top bar on phones (the search field, a back
 * link, or the course bar over the player), so the site header and the tab
 * bar step aside there.
 */
export function ownsPhoneChrome(path: string): boolean {
  return path === "/search" || path === "/course" || path === "/learn";
}

/** The player runs wider than the other pages. */
export function isWidePage(path: string): boolean {
  return path === "/learn";
}
