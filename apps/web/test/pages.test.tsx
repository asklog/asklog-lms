import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Courses } from "@/components/Courses";
import { Home } from "@/components/Home";
import { Search } from "@/components/Search";
import { Topic } from "@/components/Topic";
import { api } from "@/lib/api";
import { router } from "./helpers/navigation";

function at(url: string) {
  window.history.replaceState(null, "", url);
}

afterEach(() => {
  vi.restoreAllMocks();
  at("/");
});

describe("Home", () => {
  it("offers the course in progress, courses and topics", async () => {
    render(<Home />);
    expect(await screen.findByText("Continue your course")).toBeTruthy();
    // The lesson resumes in the player, which picks up the saved place.
    expect(screen.getByRole("link", { name: /Resume lesson/ }).getAttribute("href")).toBe(
      "/learn?course=postgres-in-production&lesson=lesson-6",
    );
    expect(screen.getByRole("heading", { name: "Courses" })).toBeTruthy();
    // ...and each course links to its page.
    for (const link of screen.getAllByRole("link", { name: "Run Postgres in production on your own server" })) {
      expect(link.getAttribute("href")).toBe("/course?slug=postgres-in-production");
    }
    expect(screen.getByRole("link", { name: "Databases" }).getAttribute("href")).toBe("/topics#databases");
  });

  it("starts a first visit somewhere when no course is under way", async () => {
    vi.spyOn(api, "progress").mockResolvedValue([]);
    render(<Home />);
    expect(await screen.findByText("New here? Pick a course, or just search.")).toBeTruthy();
  });

  it("points at search and topics, with no empty Courses block, before any course exists", async () => {
    vi.spyOn(api, "courses").mockResolvedValue([]);
    vi.spyOn(api, "progress").mockResolvedValue([]);
    render(<Home />);
    expect(await screen.findByText("New here? Search, or browse by topic.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Browse all topics" }).getAttribute("href")).toBe("/topics");
    expect(screen.queryByRole("heading", { name: "Courses" })).toBeNull();
  });

  it("looks past the recent streams for one with sections to show as just indexed", async () => {
    const all = await api.streams({ limit: 20 });
    const waiting = all.slice(0, 6).map((s) => ({ ...s, sectionCount: 0 }));
    const indexed = { ...all[6]!, sectionCount: 12 };
    const streams = vi
      .spyOn(api, "streams")
      .mockImplementation(async ({ offset = 0 }) => (offset === 0 ? waiting : [{ ...all[7]!, sectionCount: 0 }, indexed]));
    const stream = vi.spyOn(api, "stream");
    render(<Home />);
    await screen.findByRole("heading", { name: "Just indexed" });
    expect(streams).toHaveBeenCalledWith(expect.objectContaining({ offset: 6 }));
    expect(stream).toHaveBeenCalledWith(indexed.id);
  });

  it("shows the newest stream that has sections as just indexed", async () => {
    const streams = await api.streams({ limit: 6 });
    const [waiting, ...rest] = streams;
    vi.spyOn(api, "streams").mockResolvedValue([{ ...waiting!, sectionCount: 0 }, ...rest]);
    const stream = vi.spyOn(api, "stream");
    render(<Home />);
    await screen.findByRole("heading", { name: "Just indexed" });
    expect(stream).toHaveBeenCalledWith(rest.find((s) => s.sectionCount > 0)!.id);
  });
});

describe("Home's streams", () => {
  it("names each stream by date and models, and says what it covers from its sections", async () => {
    render(<Home />);
    const latest = await screen.findByRole("heading", { level: 3, name: "Stream, 5 Dec · Opus 5.5" });
    const card = latest.parentElement!;
    const covers = within(card).getByRole("list", { name: "Covers" });
    expect(within(covers).getAllByRole("listitem").length).toBeGreaterThan(0);
    // Not the channel's YouTube title.
    expect(screen.queryByText(/Vibe coding an app like a senior engineer/)).toBeNull();
  });

  it("leaves streams with no public sections out of recent streams", async () => {
    const streams = await api.streams({ limit: 6 });
    const [newest, waiting, ...rest] = streams;
    vi.spyOn(api, "streams").mockResolvedValue([newest!, { ...waiting!, publishedAt: "2026-12-06T18:00:00Z", sectionCount: 0 }, ...rest]);
    render(<Home />);
    const recent = (await screen.findByRole("heading", { name: "Recent streams" })).closest("section")!;
    const names = within(recent).getAllByRole("listitem").map((li) => li.textContent);
    expect(names.length).toBeGreaterThan(0);
    expect(names.some((n) => n?.includes("Stream, 6 Dec"))).toBe(false);
    expect(within(recent).queryByText("0 sections")).toBeNull();
  });

  it("fills recent streams from the next page when the first has too few with sections", async () => {
    const [first] = await api.streams({ limit: 1 });
    const waiting = Array.from({ length: 6 }, (_, i) => ({ ...first!, id: `waiting-${i}`, sectionCount: 0 }));
    // The first is opened as just indexed; the rest only need cards.
    const later = [first!, ...Array.from({ length: 4 }, (_, i) => ({ ...first!, id: `later-${i}` }))].map((s) => ({ ...s, sectionCount: 3 }));
    const streams = vi.spyOn(api, "streams").mockImplementation(async ({ offset = 0 }) => (offset === 0 ? waiting : later));
    render(<Home />);
    const recent = (await screen.findByRole("heading", { name: "Recent streams" })).closest("section")!;
    expect(streams).toHaveBeenCalledWith(expect.objectContaining({ offset: 6 }));
    expect(within(recent).getAllByRole("listitem")).toHaveLength(4);
  });

  it("keeps what loaded when reading on for recent streams fails", async () => {
    const [first] = await api.streams({ limit: 1 });
    const page = [{ ...first!, sectionCount: 3 }, ...Array.from({ length: 5 }, (_, i) => ({ ...first!, id: `waiting-${i}`, sectionCount: 0 }))];
    const streams = vi
      .spyOn(api, "streams")
      .mockImplementation(async ({ offset = 0 }) => (offset === 0 ? page : Promise.reject(new Error("502"))));
    render(<Home />);
    expect(await screen.findByRole("heading", { name: "Just indexed" })).toBeTruthy();
    expect(streams).toHaveBeenCalledWith(expect.objectContaining({ offset: 6 }));
    expect(screen.getByRole("heading", { name: "Browse by topic" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Recent streams" })).toBeNull();
  });

  it("links the just-indexed card to every section of its stream", async () => {
    render(<Home />);
    const latest = (await screen.findByRole("heading", { name: "Just indexed" })).closest("section")!;
    const all = within(latest).getByRole("link", { name: /^All \d+ sections$/ });
    const [newest] = (await api.streams({ limit: 6 })).filter((s) => s.sectionCount > 0);
    const stream = await api.stream(newest!.id);
    expect(all.textContent).toBe(`All ${stream!.sections.length} sections`);
    // The player lists the whole stream beside its first section.
    expect(all.getAttribute("href")).toBe(`/learn?section=${stream!.sections[0]!.id}`);
  });

  it("links to every section even when the stream's length is unknown", async () => {
    const [newest] = (await api.streams({ limit: 6 })).filter((s) => s.sectionCount > 0);
    const stream = (await api.stream(newest!.id))!;
    vi.spyOn(api, "stream").mockResolvedValue({ ...stream, durationSeconds: null });
    render(<Home />);
    const latest = (await screen.findByRole("heading", { name: "Just indexed" })).closest("section")!;
    const all = within(latest).getByRole("link", { name: `All ${stream.sections.length} sections` });
    expect(all.getAttribute("href")).toBe(`/learn?section=${stream.sections[0]!.id}`);
    // The design's 44 px target, from the shared hit rule.
    expect(all.classList.contains("hit")).toBe(true);
  });

  it("draws the just-indexed ribbon as a picture, with its moments as the links", async () => {
    render(<Home />);
    const latest = (await screen.findByRole("heading", { name: "Just indexed" })).closest("section")!;
    // A whole stream at its real proportions leaves short sections too narrow to pick.
    expect(within(latest).queryAllByRole("link", { name: /^Section \d+,/ })).toHaveLength(0);
    expect(within(latest).queryAllByRole("img", { name: /^Section \d+,/ })).toHaveLength(0);
    expect(within(latest).getAllByRole("link").some((a) => a.getAttribute("href")?.startsWith("/learn?section="))).toBe(true);
  });
});

describe("Courses", () => {
  it("says there are no courses yet, and offers search and topics", async () => {
    vi.spyOn(api, "courses").mockResolvedValue([]);
    render(<Courses />);
    expect(await screen.findByRole("heading", { name: "No courses yet" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Search a topic" }).getAttribute("href")).toBe("/search");
    expect(screen.getByRole("link", { name: "Browse topics" }).getAttribute("href")).toBe("/topics");
  });
});

function pageOf(ids: string[], query = "postgres") {
  return {
    query,
    total: ids.length,
    streamCount: 1,
    totalSeconds: 60 * ids.length,
    related: [],
    suggestions: [],
    hits: ids.map((id) => ({
      section: {
        id,
        video: { id: "v", externalId: "pBhwsd6CHpM", title: "t", kind: "live" as const, publishedAt: "2026-10-23", durationSeconds: 30083 },
        startSeconds: 60,
        endSeconds: 120,
        title: `Section ${id}`,
        level: null,
        topics: [],
      },
      quote: { at: null, parts: [{ text: query, matched: true }] },
    })),
  };
}

describe("Search", () => {
  it("shows ranked sections for the query", async () => {
    at("/search?q=postgres+connections");
    render(<Search />);
    const results = await screen.findAllByRole("article");
    expect(results.length).toBe(5);
    const first = within(results[0]!).getByRole("link", { name: /^Why serverless runs Postgres out of connections/ });
    // A section plays in the section player, in the same tab.
    expect(first.getAttribute("href")).toBe("/learn?section=oct23-serverless");
    expect(first.getAttribute("target")).toBeNull();
    expect(screen.getByRole("button", { name: /more sections/ })).toBeTruthy();
  });

  it("changes a filter in the address, so the result can be shared", async () => {
    at("/search?q=postgres");
    render(<Search />);
    await screen.findAllByRole("article");
    const levels = screen.getAllByRole("group").find((g) => g.getAttribute("aria-labelledby") === "level-label")!;
    await userEvent.click(within(levels).getByRole("button", { name: "Advanced" }));
    expect(router.replace).toHaveBeenCalledWith("/search?q=postgres&level=advanced", { scroll: false });
  });

  it("reads the api's next page when the matches in hand are all shown", async () => {
    at("/search?q=postgres");
    const hit = (id: string) => ({
      section: {
        id,
        video: { id: "v", externalId: "pBhwsd6CHpM", title: "t", kind: "live" as const, publishedAt: "2026-10-23", durationSeconds: 30083 },
        startSeconds: 60,
        endSeconds: 120,
        title: `Section ${id}`,
        level: null,
        topics: [],
      },
      quote: { at: null, parts: [{ text: "postgres", matched: true }] },
    });
    const answer = (ids: string[], nextOffset: number | null) => ({
      query: "postgres",
      total: ids.length,
      streamCount: 1,
      totalSeconds: 60 * ids.length,
      hits: ids.map(hit),
      related: [],
      suggestions: [],
      nextOffset,
    });
    const search = vi
      .spyOn(api, "search")
      .mockResolvedValueOnce(answer(["a", "b"], 50))
      .mockResolvedValueOnce(answer(["c"], null));
    render(<Search />);
    expect(await screen.findAllByRole("article")).toHaveLength(2);
    expect(screen.getByText(/^2\+$/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Show more sections" }));
    expect(await screen.findAllByRole("article")).toHaveLength(3);
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ q: "postgres" }), 50);
    expect(screen.queryByRole("button", { name: /more sections/ })).toBeNull();
  });

  it("keeps searching when the first batch holds no matches but more are left", async () => {
    at("/search?q=postgres&length=short");
    const empty = { query: "postgres", total: 0, streamCount: 0, totalSeconds: 0, hits: [], related: [], suggestions: [] };
    const search = vi
      .spyOn(api, "search")
      .mockResolvedValueOnce({ ...empty, nextOffset: 200 })
      .mockResolvedValueOnce({ ...pageOf(["found"]), nextOffset: null });
    render(<Search />);
    expect(await screen.findByText(/Nothing yet for/)).toBeTruthy();
    expect(screen.queryByText(/No stream covers/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Keep searching" }));
    expect(await screen.findAllByRole("article")).toHaveLength(1);
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ length: "short" }), 200);
  });

  it("drops a load-more answer for an earlier search", async () => {
    at("/search?q=alpha");
    let finishA: (value: Awaited<ReturnType<typeof api.search>>) => void = () => undefined;
    vi.spyOn(api, "search").mockImplementation(async (query, offset) => {
      if (query.q === "alpha" && offset === undefined) return { ...pageOf(["a1"], "alpha"), nextOffset: 50 };
      if (query.q === "alpha") return new Promise((resolve) => (finishA = resolve));
      if (offset === undefined) return { ...pageOf(["b1"], "beta"), nextOffset: 50 };
      return { ...pageOf(["b2"], "beta"), nextOffset: null };
    });
    const view = render(<Search />);
    await screen.findAllByRole("article");
    await userEvent.click(screen.getByRole("button", { name: "Show more sections" }));
    // Switch to another search before alpha's next page answers, and load beta's.
    at("/search?q=beta");
    view.rerender(<Search />);
    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(1));
    await userEvent.click(screen.getByRole("button", { name: "Show more sections" }));
    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(2));
    finishA({ ...pageOf(["a2"], "alpha"), nextOffset: null });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getAllByRole("article").map((a) => within(a).getByRole("heading").textContent)).toEqual([
      expect.stringContaining("Section b1"),
      expect.stringContaining("Section b2"),
    ]);
  });

  it("does not promise close searches it does not have", async () => {
    at("/search?q=nothing");
    vi.spyOn(api, "search").mockResolvedValue({
      query: "nothing",
      total: 0,
      streamCount: 0,
      totalSeconds: 0,
      hits: [],
      related: [],
      suggestions: [],
      nextOffset: null,
    });
    render(<Search />);
    expect(await screen.findByText("Nothing in the streams matches it yet.")).toBeTruthy();
    expect(screen.queryByText(/These are close/)).toBeNull();
  });

  it("says when nothing matches", async () => {
    at("/search?q=terraform+drift");
    render(<Search />);
    expect(await screen.findByText("No stream covers “terraform drift” yet")).toBeTruthy();
  });

  it("owns a failed search and offers a retry", async () => {
    at("/search?q=postgres");
    const search = vi.spyOn(api, "search").mockRejectedValueOnce(new Error("down"));
    render(<Search />);
    expect(await screen.findByText("Search did not answer")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findAllByRole("article")).not.toHaveLength(0);
    expect(search).toHaveBeenCalledTimes(2);
  });
});

describe("Topic", () => {
  it("lines the topic up in order and marks what is watched", async () => {
    at("/topic?slug=postgres");
    render(<Topic />);
    expect(await screen.findByRole("heading", { level: 1, name: "Postgres" })).toBeTruthy();
    expect(screen.getAllByText("Watched")).toHaveLength(2);
    expect(screen.getByText("Up next")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /^All \d+ sections$/ })).toBeTruthy();
  });

  it("says how many of a big topic's sections it shows, and when no order is picked yet", async () => {
    at("/topic?slug=postgres");
    const real = await api.topic("postgres");
    vi.spyOn(api, "topic").mockResolvedValue({ ...real!, ladder: [], sectionCount: real!.sections.length + 290 });
    render(<Topic />);
    expect(await screen.findByText("Subham has not picked an order for this topic yet. Its sections are below.")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: `${real!.sections.length} of ${real!.sections.length + 290} sections` }),
    ).toBeTruthy();
  });

  it("shows a big topic's further sections a page at a time", async () => {
    at("/topic?slug=postgres");
    const real = (await api.topic("postgres"))!;
    const [firstPage, rest] = [real.sections.slice(0, 2), real.sections.slice(2)];
    vi.spyOn(api, "topic").mockResolvedValue({ ...real, sections: firstPage, sectionsNextOffset: 2 });
    const pages = vi.spyOn(api, "topicSections").mockResolvedValue({ sections: rest, nextOffset: null });
    render(<Topic />);
    expect(await screen.findByRole("heading", { name: `2 of ${real.sectionCount} sections` })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Show more sections" }));
    expect(await screen.findByRole("heading", { name: `All ${real.sectionCount} sections` })).toBeTruthy();
    expect(pages).toHaveBeenCalledWith("postgres", 2);
    expect(screen.queryByRole("button", { name: "Show more sections" })).toBeNull();
  });

  it("keeps the sections it has when the next page fails, and lets the reader try again", async () => {
    at("/topic?slug=postgres");
    const real = (await api.topic("postgres"))!;
    vi.spyOn(api, "topic").mockResolvedValue({ ...real, sections: real.sections.slice(0, 2), sectionsNextOffset: 2 });
    vi.spyOn(api, "topicSections").mockRejectedValue(new Error("offline"));
    render(<Topic />);
    await userEvent.click(await screen.findByRole("button", { name: "Show more sections" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("heading", { name: `2 of ${real.sectionCount} sections` })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show more sections" })).toBeTruthy();
  });

  it("says when there is no such topic", async () => {
    at("/topic?slug=nope");
    render(<Topic />);
    expect(await screen.findByText("No topic here")).toBeTruthy();
  });
});
