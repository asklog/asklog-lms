import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function withApi(answer: (url: string, init: RequestInit) => unknown, status = 200) {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://learn-api.example/");
  vi.stubEnv("NEXT_PUBLIC_SAMPLE_DATA", "0");
  const fetch = vi.fn(async (url: string, init: RequestInit) => new Response(JSON.stringify(answer(url, init)), { status }));
  vi.stubGlobal("fetch", fetch);
  const { api } = await import("@/lib/api");
  return { api, fetch };
}

describe("api client", () => {
  it("reads a learner function the api does not offer yet as empty", async () => {
    const { api } = await withApi(() => ({ status: "error", errorMessage: "No function", errorCode: "UNKNOWN_FUNCTION" }));
    expect(await api.progress()).toEqual([]);
  });

  it("calls an unreachable api an error, not empty data", async () => {
    const { api } = await withApi(() => "<html>bad gateway</html>", 502);
    await expect(api.courses()).rejects.toMatchObject({ code: "unreachable" });
  });

  it("posts a search as catalog/search's input and reads its results", async () => {
    const section = {
      id: "s1",
      title: "Why serverless runs Postgres out of connections",
      summary: null,
      level: "intermediate",
      startSeconds: 8070,
      endSeconds: null,
      isPick: true,
      video: {
        id: "v1",
        externalId: "pBhwsd6CHpM",
        kind: "live",
        title: "Vibe coding | Opus 5.5",
        publishedAt: "2026-10-23T12:00:00.000Z",
        durationSeconds: 30083,
        thumbnailUrl: null,
      },
      topics: [{ slug: "postgres", name: "Postgres" }],
    };
    const { api, fetch } = await withApi(() => ({
      status: "ok",
      output: {
        results: [{ section, match: [{ text: "Postgres", matched: true }, { text: " runs out", matched: false }] }],
        page: { limit: 50, offset: 0, hasMore: false },
      },
    }));
    const result = await api.search({ q: "pg", level: "advanced", sort: "best" });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://learn-api.example/catalog/search");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ query: "pg", level: "advanced", limit: 50, offset: 0 });
    expect(init.credentials).toBe("omit");
    expect(result.total).toBe(1);
    expect(result.hits[0]?.section.endSeconds).toBeNull();
    expect(result.hits[0]?.quote).toEqual({
      at: null,
      parts: [
        { text: "Postgres", matched: true },
        { text: " runs out", matched: false },
      ],
    });
  });

  it("reads on through the api's pages until a filtered search has enough, and says where more start", async () => {
    const row = (id: string, length: number) => ({
      section: {
        id,
        title: id,
        summary: null,
        level: null,
        startSeconds: 0,
        endSeconds: length,
        isPick: false,
        video: { id: "v", externalId: "x", kind: "live", title: "t", publishedAt: null, durationSeconds: null, thumbnailUrl: null },
        topics: [],
      },
      match: [],
    });
    // Page 1 holds only long sections; the short ones are on page 2.
    const pages = [
      { results: Array.from({ length: 50 }, (_, i) => row(`long${i}`, 3000)), page: { limit: 50, offset: 0, hasMore: true } },
      { results: Array.from({ length: 50 }, (_, i) => row(`short${i}`, 300)), page: { limit: 50, offset: 50, hasMore: true } },
    ];
    let call = 0;
    const { api, fetch } = await withApi(() => ({ status: "ok", output: pages[call++] }));
    const result = await api.search({ q: "pg", length: "short" });
    expect(result.total).toBe(50);
    expect(result.nextOffset).toBe(100);
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body as string).offset)).toEqual([0, 50]);
  });

  it("reads home's counts and newest streams from catalog/stats and catalog/videos", async () => {
    const { api, fetch } = await withApi((url) =>
      url.endsWith("/catalog/stats")
        ? { status: "ok", output: { streams: 29, totalSeconds: 514800, sections: 412 } }
        : {
            status: "ok",
            output: {
              videos: [
                {
                  id: "v1",
                  externalId: "yXexD_tbW-c",
                  kind: "live",
                  title: "Vibe coding | Opus 5.5",
                  publishedAt: "2026-12-05T12:00:00.000Z",
                  durationSeconds: 18875,
                  thumbnailUrl: null,
                  sectionCount: 12,
                },
              ],
              page: { limit: 5, offset: 0, hasMore: true },
            },
          },
    );
    expect(await api.overview()).toEqual({ streams: 29, totalSeconds: 514800, sections: 412 });
    const streams = await api.streams({ limit: 5 });
    expect(streams).toEqual([expect.objectContaining({ externalId: "yXexD_tbW-c", sectionCount: 12, durationSeconds: 18875 })]);
    expect(JSON.parse(fetch.mock.calls[1]![1].body as string)).toEqual({ kind: "live", limit: 5 });
    await api.streams({ limit: 50, offset: 6 });
    expect(JSON.parse(fetch.mock.calls[2]![1].body as string)).toEqual({ kind: "live", limit: 50, offset: 6 });
  });

  it("reads a further page of a topic's sections, and where the next starts", async () => {
    const section = {
      id: "s51",
      title: "Older section",
      summary: null,
      level: null,
      startSeconds: 60,
      endSeconds: 120,
      isPick: false,
      video: { id: "v9", externalId: "abcdefghijk", kind: "live", title: "Old stream", publishedAt: "2026-10-01T12:00:00.000Z", durationSeconds: 3600, thumbnailUrl: null },
      topics: [],
    };
    const { api, fetch } = await withApi((_url, init) => {
      const { offset } = JSON.parse(init.body as string) as { offset: number };
      return {
        status: "ok",
        output: {
          topic: { slug: "postgres", name: "Postgres", description: null, aliases: [], category: null, parent: null },
          stats: { sections: 101, videos: 9, totalSeconds: 9000, lastCoveredAt: null },
          prerequisites: [],
          ladder: [],
          sections: [section],
          sectionsPage: { limit: 50, offset, hasMore: offset < 100 },
          related: [],
          courses: [],
        },
      };
    });
    expect(await api.topicSections("postgres", 50)).toEqual({ sections: [expect.objectContaining({ id: "s51" })], nextOffset: 51 });
    expect(JSON.parse(fetch.mock.calls[0]![1].body as string)).toEqual({ slug: "postgres", limit: 50, offset: 50 });
    expect((await api.topicSections("postgres", 100)).nextOffset).toBeNull();
  });

  it("reads NOT_FOUND as no record", async () => {
    const { api } = await withApi(() => ({ status: "error", errorMessage: "No such topic", errorCode: "NOT_FOUND" }));
    expect(await api.topic("nope")).toBeNull();
  });

  it("reads a section from catalog/section, and a malformed id as nothing to play", async () => {
    const video = { id: "v1", externalId: "yt1", kind: "live", title: "Stream", publishedAt: null, durationSeconds: 3600, thumbnailUrl: null };
    const section = { id: "s1", title: "Pooling", summary: null, level: null, startSeconds: 60, endSeconds: 120, isPick: false, video, topics: [] };
    const found = await withApi((url) => {
      expect(String(url)).toContain("/catalog/section");
      return { status: "ok", output: { section, previous: null, next: null, transcript: "we add a pool" } };
    });
    expect(await found.api.section("s1")).toMatchObject({
      id: "s1",
      startSeconds: 60,
      video: { externalId: "yt1" },
      transcript: { kind: "text", text: "we add a pool" },
      previous: null,
      next: null,
    });

    vi.resetModules();
    const bad = await withApi(() => ({ status: "error", errorMessage: "Not a uuid", errorCode: "INVALID_INPUT" }));
    expect(await bad.api.section("nope")).toBeNull();
  });

  it("throws other errors, with their code", async () => {
    const { api } = await withApi(() => ({ status: "error", errorMessage: "Down", errorCode: "FORBIDDEN" }), 200);
    await expect(api.categories()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("reads a signed-out learner as empty, with credentials sent", async () => {
    const { api, fetch } = await withApi(() => ({ status: "error", errorMessage: "Sign in", errorCode: "UNAUTHENTICATED" }));
    expect(await api.progress()).toEqual([]);
    expect(fetch.mock.calls[0]![1].credentials).toBe("include");
  });

  it("asks sign-in's session who the viewer is", async () => {
    const user = { id: "u1", email: "learner@example.com", name: "", emailVerified: true, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" };
    const session = { id: "s1", userId: "u1", token: "t", expiresAt: "2027-01-01T00:00:00Z", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" };
    const signedIn = await withApi((url) => (String(url).includes("/auth/get-session") ? { user, session } : null));
    expect(await signedIn.api.viewer()).toEqual({ id: "u1", name: "learner@example.com" });
    expect(String(signedIn.fetch.mock.calls[0]![0])).toContain("https://learn-api.example/auth/get-session");

    vi.resetModules();
    const signedOut = await withApi(() => null);
    expect(await signedOut.api.viewer()).toBeNull();

    vi.resetModules();
    const down = await withApi(() => ({ message: "Down" }), 503);
    await expect(down.api.viewer()).rejects.toMatchObject({ code: "unreachable" });
  });
});
