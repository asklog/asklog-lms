import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

// A site address of the tests' own, so a deploy's variables never change them.
const SITE = "https://site.test";
type Modules = {
  layout: typeof import("@/app/layout");
  notFound: typeof import("@/app/not-found");
  serverError: typeof import("@/app/500/page");
  pageError: typeof import("@/app/error");
  robots: typeof import("@/app/robots");
  sitemap: typeof import("@/app/sitemap");
  routes: typeof import("@/lib/routes");
};
let m: Modules;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
  vi.resetModules();
  m = {
    layout: await import("@/app/layout"),
    notFound: await import("@/app/not-found"),
    serverError: await import("@/app/500/page"),
    pageError: await import("@/app/error"),
    robots: await import("@/app/robots"),
    sitemap: await import("@/app/sitemap"),
    routes: await import("@/lib/routes"),
  };
});

// Tests run from apps/web.
const appDir = join(process.cwd(), "app/");

describe("search engines", () => {
  it("names the site and its canonical address", () => {
    const meta = m.layout.metadata;
    expect(String(meta.metadataBase)).toBe(`${SITE}/`);
    expect(meta.openGraph).toMatchObject({ siteName: "asklog learn", type: "website" });
    expect(meta.description).toMatch(/exact minute/);
  });

  it("gives each page its own address and none to the rest", async () => {
    const [home, topics, courses, privacy, search, topic] = await Promise.all([
      import("@/app/page"),
      import("@/app/topics/page"),
      import("@/app/courses/page"),
      import("@/app/privacy/page"),
      import("@/app/search/page"),
      import("@/app/topic/page"),
    ]);
    expect(m.layout.metadata.alternates).toBeUndefined();
    expect(m.layout.metadata.openGraph).not.toHaveProperty("url");
    for (const [page, path] of [
      [home, "/"],
      [topics, "/topics"],
      [courses, "/courses"],
      [privacy, "/privacy"],
    ] as const) {
      expect(page.metadata.alternates).toEqual({ canonical: path });
      expect(page.metadata.openGraph).toMatchObject({ url: path });
    }
    expect(search.metadata.robots).toEqual({ index: false, follow: true });
    expect(topic.metadata.alternates).toBeUndefined();
  });

  it("keeps error pages out of the index, and lets crawlers read that", () => {
    expect(m.notFound.metadata.robots).toEqual({ index: false, follow: true });
    expect(m.serverError.metadata.robots).toEqual({ index: false, follow: true });
    const rules = m.robots.default().rules;
    expect(rules).toEqual({ userAgent: "*", allow: "/" });
    expect(m.robots.default().sitemap).toBe(`${SITE}/sitemap.xml`);
  });

  it("lists only pages this build ships", () => {
    const urls = m.sitemap.default().map((e) => e.url);
    expect(urls).toEqual(m.routes.PUBLIC_ROUTES.map((r) => `${SITE}${r.path}`));
    for (const { path } of m.routes.PUBLIC_ROUTES) {
      expect(existsSync(`${appDir}${path === "/" ? "" : path.slice(1) + "/"}page.tsx`), path).toBe(true);
    }
  });
});

describe("status pages", () => {
  it("offers search and home on a missing page", () => {
    render(<m.notFound.default />);
    expect(screen.getByRole("heading", { name: "Nothing at this link" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Search any topic" }).getAttribute("href")).toBe("/search");
    expect(screen.getByRole("link", { name: "Go to the home page" }).getAttribute("href")).toBe("/");
  });

  it("owns a server error", () => {
    render(<m.serverError.default />);
    expect(screen.getByRole("heading", { name: "Something went wrong on our side" })).toBeTruthy();
  });

  it("lets a broken page try again", async () => {
    const reset = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const PageError = m.pageError.default;
    render(<PageError error={new Error("boom")} reset={reset} />);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledOnce();
  });
});
