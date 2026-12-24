/**
 * Ingest runs (src/ingest/ingest.ts) against an in-memory store: sync and
 * reconcile from the channel's RSS feed and oEmbed, idempotency,
 * and how a run is recorded, including when it fails.
 */
import { describe, expect, it, vi } from "vitest";
import { parseChapters, type ParsedChapter } from "../src/ingest/chapters.js";
import {
  runIngest,
  startIngestRun,
  type Availability,
  type IngestContext,
  type IngestCounts,
  type IngestStore,
  type VideoSnapshot,
} from "../src/ingest/ingest.js";
import { FEED_SIZE, YouTubeFeed, type EmbedStatus, type FeedVideo } from "../src/ingest/youtube/feed.js";

const CHANNEL = "UCchannel";
const NOW = new Date("2026-12-07T03:00:00Z");

/**
 * The store as plain maps, with the same semantics the Postgres one has,
 * except that a video of unknown length stays available here (the Postgres
 * store's not_ready rule is tested in ingest-store.test.ts).
 */
class MemoryStore implements IngestStore {
  channels = new Map<string, { handle: string | null; title: string }>();
  videos = new Map<string, VideoSnapshot & { lastSeenAt: Date }>();
  sections = new Map<string, ParsedChapter[]>();
  runs: { id: string; kind: string; trigger: string; finished?: { counts: IngestCounts; error: string | null } }[] = [];

  async upsertChannel(_run: string, channel: { externalId: string; handle: string | null; title: string }) {
    this.channels.set(channel.externalId, { handle: channel.handle, title: channel.title });
  }
  async knownVideos() {
    return [...this.videos.values()].map((v) => ({
      externalId: v.externalId,
      channelId: CHANNEL,
    }));
  }
  async saveVideo(_run: string, _channel: string, video: VideoSnapshot, at: Date) {
    const stored = this.videos.get(video.externalId);
    this.videos.set(video.externalId, {
      ...video,
      durationSeconds: video.durationSeconds ?? stored?.durationSeconds ?? null,
      kind: video.kind ?? stored?.kind ?? null,
      lastSeenAt: at,
    });
    return video.availability;
  }
  async reconcileVideo(_run: string, id: string, status: Availability) {
    this.videos.get(id)!.availability = status;
    return status.available ? "available" as const : "unavailable" as const;
  }
  async saveChapterSections(_run: string, id: string) {
    const video = this.videos.get(id)!;
    const chapters = parseChapters(video.description, video.durationSeconds);
    this.sections.set(id, chapters);
    return chapters.length;
  }
  async startRun(run: { kind: string; trigger: string }) {
    if (this.runs.some((r) => !r.finished)) throw new Error("a run is already running");
    const id = `run-${this.runs.length + 1}`;
    this.runs.push({ id, ...run });
    return id;
  }
  async finishRun(id: string, outcome: { counts: IngestCounts; error: string | null }) {
    const run = this.runs.find((r) => r.id === id);
    if (run) run.finished = outcome;
  }
}

function feedVideo(id: string, publishedAt = new Date("2026-12-01T18:00:00Z")): FeedVideo {
  return {
    id,
    channelId: CHANNEL,
    title: `Stream ${id}`,
    description: "0:00 Intro\n5:00 Setup\n20:00 Deploy",
    publishedAt,
    thumbnailUrl: null,
    viewCount: null,
  };
}

function fakeFeed(videos: FeedVideo[], embed: Record<string, EmbedStatus> = {}) {
  return {
    getChannel: async () => ({ channelId: CHANNEL, title: "Asklog", videos }),
    embedStatus: async (id: string) => embed[id] ?? "embeddable",
  } as unknown as YouTubeFeed;
}

function context(store: MemoryStore, feed = fakeFeed([])): IngestContext {
  return {
    store, channelId: CHANNEL, feed, now: () => NOW,
    listPublic: async () => new Set(["other", ...(await feed.getChannel(CHANNEL)).videos.map((v) => v.id)]),
  };
}

const nightly = { kind: "reconcile", trigger: "nightly", triggeredBy: null } as const;
const manualSync = { kind: "sync", trigger: "manual", triggeredBy: "user-1" } as const;

describe("ingest from the RSS feed", () => {
  /** A full feed: the channel's FEED_SIZE newest videos, one a day back from Dec 1. */
  const fullFeed = (prefix: string) =>
    Array.from({ length: FEED_SIZE }, (_, i) => feedVideo(`${prefix}${i}`, new Date(Date.UTC(2026, 11, 1 - i, 18))));

  it("stores the feed's videos with oEmbed's verdict, and open-ended last chapters", async () => {
    const store = new MemoryStore();
    const feed = fakeFeed([feedVideo("a"), feedVideo("b")], { b: "not_embeddable" });

    const { counts } = await runIngest(manualSync, context(store, feed));

    expect(counts).toEqual({ checked: 2, available: 1, unavailable: 1, sections: 3 });
    expect(store.videos.get("a")?.availability).toEqual({ available: true, confirmed: false });
    expect(store.videos.get("a")?.durationSeconds).toBeNull();
    expect(store.videos.get("b")?.availability).toEqual({ available: false, reason: "not_embeddable" });
    // The feed has no length, so the last chapter plays to the video's end.
    expect(store.sections.get("a")?.map((s) => [s.startSeconds, s.endSeconds])).toEqual([
      [0, 300],
      [300, 1200],
      [1200, null],
    ]);
    expect(store.sections.has("b")).toBe(false);
  });

  it("is idempotent", async () => {
    const store = new MemoryStore();
    const feed = fakeFeed([feedVideo("a"), feedVideo("b")]);

    await runIngest(manualSync, context(store, feed));
    const first = structuredClone([...store.videos, ...store.sections]);
    await runIngest(manualSync, context(store, feed));

    expect([...store.videos, ...store.sections]).toEqual(first);
  });

  it("keeps what is stored that the feed does not know", async () => {
    const store = new MemoryStore();
    await runIngest(manualSync, context(store, fakeFeed([feedVideo("a")])));
    const stored = store.videos.get("a")!;
    stored.durationSeconds = 3600;
    stored.kind = "live";

    await runIngest(manualSync, context(store, fakeFeed([feedVideo("a")])));

    expect(store.videos.get("a")?.durationSeconds).toBe(3600);
    expect(store.videos.get("a")?.kind).toBe("live");
  });

  it("sync does not recheck videos outside the feed", async () => {
    const store = new MemoryStore();
    await runIngest(manualSync, context(store, fakeFeed([feedVideo("a"), feedVideo("b")])));

    await runIngest(manualSync, context(store, fakeFeed([feedVideo("a")], { b: "removed" })));

    expect(store.videos.get("b")?.availability).toEqual({ available: true, confirmed: false });
  });

  it("reconcile flags stored videos oEmbed can no longer play", async () => {
    const store = new MemoryStore();
    await runIngest(manualSync, context(store, fakeFeed([feedVideo("a"), feedVideo("b"), feedVideo("c")])));

    // Only a is still listed publicly, though c still embeds.
    const later = fakeFeed([feedVideo("a")], { b: "removed", c: "embeddable" });
    await runIngest(nightly, context(store, later));

    expect(store.videos.get("b")?.availability).toEqual({ available: false, reason: "removed" });
    expect(store.videos.get("c")?.availability).toEqual({ available: false, reason: "unlisted" });
  });

  it("checks older videos against the public listing beyond the feed window", async () => {
    const store = new MemoryStore();
    // Stored earlier: one inside today's window (Nov 20 .. Dec 1), one older.
    await runIngest(manualSync, context(store, fakeFeed([feedVideo("inside", new Date("2026-11-25T18:00:00Z")), feedVideo("older", new Date("2026-11-01T18:00:00Z"))])));

    // Both are gone from a full feed, and oEmbed still embeds both.
    const fresh = fullFeed("new");
    const current = context(store, fakeFeed(fresh));
    current.listPublic = async () => new Set(["inside", ...fresh.map((v) => v.id)]);
    await runIngest(nightly, current);

    expect(store.videos.get("inside")?.availability).toEqual({ available: true, confirmed: false });
    expect(store.videos.get("older")?.availability).toEqual({ available: false, reason: "unlisted" });
  });

  it("leaves the catalog alone on an empty public listing", async () => {
    const store = new MemoryStore();
    const current = context(store, fakeFeed([feedVideo("a")]));
    await runIngest(manualSync, current);
    current.listPublic = async () => new Set();
    await expect(runIngest(nightly, current)).rejects.toThrow("Empty public listing");
    expect(store.videos.get("a")?.availability).toEqual({ available: true, confirmed: false });
  });
});

describe("runs", () => {
  it("startIngestRun returns the run id before the run finishes", async () => {
    const store = new MemoryStore();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const feed = fakeFeed([feedVideo("a")]);
    const slow = Object.assign(Object.create(feed), {
      getChannel: async () => {
        await gate;
        return feed.getChannel(CHANNEL);
      },
    }) as YouTubeFeed;

    const runId = await startIngestRun(manualSync, context(store, slow));

    expect(runId).toBe("run-1");
    expect(store.runs[0]?.finished).toBeUndefined();
    release();
    await vi.waitFor(() => expect(store.runs[0]?.finished).toBeDefined());
    expect(store.runs[0]?.finished).toEqual({
      counts: { checked: 1, available: 1, unavailable: 0, sections: 3 },
      error: null,
    });
  });

  it("records a failed run's error and its counts so far", async () => {
    const store = new MemoryStore();
    const broken = {
      getChannel: async () => {
        throw new Error("YouTube feed for UCchannel: 500");
      },
    } as unknown as YouTubeFeed;

    await expect(runIngest(nightly, context(store, broken))).rejects.toThrow(/500/);

    expect(store.runs[0]?.finished).toEqual({
      counts: { checked: 0, available: 0, unavailable: 0, sections: 0 },
      error: "YouTube feed for UCchannel: 500",
    });
  });

  it("a background run's failure is recorded, not thrown", async () => {
    const store = new MemoryStore();
    const broken = { getChannel: async () => Promise.reject(new Error("down")) } as unknown as YouTubeFeed;

    await startIngestRun(manualSync, context(store, broken));
    await vi.waitFor(() => expect(store.runs[0]?.finished).toBeDefined());

    expect(store.runs[0]?.finished?.error).toBe("down");
  });

  it("stops a run at its deadline, records why, and frees the slot for the next one", async () => {
    const store = new MemoryStore();
    const hanging = {
      getChannel: async () => ({ channelId: CHANNEL, title: "Asklog", videos: [{ id: "a", channelId: CHANNEL, title: "A", description: "", publishedAt: NOW, thumbnailUrl: null, viewCount: null }] }),
      // Never answers; gives up only when the run's signal fires.
      embedStatus: (_id: string, signal: AbortSignal) =>
        new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    } as unknown as YouTubeFeed;

    await expect(runIngest(nightly, { ...context(store, hanging), runDeadlineMs: 50 })).rejects.toThrow("deadline");

    expect(store.runs[0]?.finished).toEqual({
      counts: { checked: 0, available: 0, unavailable: 0, sections: 0 },
      error: "Run stopped at its 0.05 s deadline",
    });
    await expect(runIngest(manualSync, context(store, fakeFeed([])))).resolves.toMatchObject({ runId: "run-2" });
  });

  it("fails a run at its deadline even when the last write is what ran late", async () => {
    const store = new MemoryStore();
    const saveVideo = store.saveVideo.bind(store);
    store.saveVideo = async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 80));
      return saveVideo(...args);
    };

    const feed = fakeFeed([{ id: "a", channelId: CHANNEL, title: "A", description: "", publishedAt: NOW, thumbnailUrl: null, viewCount: null }]);
    await expect(runIngest(manualSync, { ...context(store, feed), runDeadlineMs: 40 })).rejects.toThrow("deadline");

    expect(store.runs[0]?.finished?.error).toBe("Run stopped at its 0.04 s deadline");
  });

  it("on a failed check, starts no more and cancels the rest before recording the failure", async () => {
    const store = new MemoryStore();
    const events: string[] = [];
    const finishRun = store.finishRun.bind(store);
    store.finishRun = async (...args) => {
      events.push("finished");
      return finishRun(...args);
    };
    const feed = {
      getChannel: async () => ({
        channelId: CHANNEL,
        title: "Asklog",
        videos: Array.from({ length: 10 }, (_, i) => ({ id: `v${i}`, channelId: CHANNEL, title: "V", description: "", publishedAt: NOW, thumbnailUrl: null, viewCount: null })),
      }),
      embedStatus: (id: string, signal: AbortSignal) => {
        events.push(`start ${id}`);
        if (id === "v0") return Promise.reject(new Error("oEmbed for v0: 500"));
        // The others answer only when cancelled.
        return new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => {
            events.push(`cancelled ${id}`);
            reject(signal.reason);
          }),
        );
      },
    } as unknown as YouTubeFeed;

    await expect(runIngest(manualSync, context(store, feed))).rejects.toThrow("oEmbed for v0: 500");

    expect(events).toEqual(["start v0", "start v1", "start v2", "start v3", "cancelled v1", "cancelled v2", "cancelled v3", "finished"]);
    expect(store.runs[0]?.finished?.error).toBe("oEmbed for v0: 500");
    expect(store.videos.size).toBe(0);
  });

  it("fails a reconcile on a feed cut short, and changes nothing", async () => {
    const store = new MemoryStore();
    const stored: VideoSnapshot = {
      externalId: "a",
      title: "A",
      description: "",
      publishedAt: NOW,
      durationSeconds: null,
      thumbnailUrl: null,
      viewCount: null,
      kind: null,
      privacyStatus: "public",
      embeddable: true,
      availability: { available: true, confirmed: false },
    };
    await store.saveVideo("run-0", CHANNEL, stored, NOW);
    // A 200 that stops after the channel and title, before any entry.
    const cut = `<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><yt:channelId>${CHANNEL}</yt:channelId><title>Asklog</title>`;
    const feed = new YouTubeFeed({ fetch: (async () => new Response(cut, { status: 200 })) as typeof fetch });

    await expect(runIngest(nightly, context(store, feed))).rejects.toThrow("not complete XML");

    expect(store.runs[0]?.finished?.error).toMatch(/not complete XML/);
    expect(store.channels.size).toBe(0);
    expect(store.videos.get("a")).toEqual({ ...stored, lastSeenAt: NOW });
  });

  it("checks at most four embeds at a time", async () => {
    let inFlight = 0;
    let most = 0;
    const feed = {
      getChannel: async () => ({
        title: "Asklog",
        videos: Array.from({ length: 10 }, (_, i) => ({ id: `v${i}`, channelId: CHANNEL, title: "V", description: "", publishedAt: NOW, thumbnailUrl: null, viewCount: null })),
      }),
      embedStatus: async () => {
        most = Math.max(most, ++inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight--;
        return "embeddable";
      },
    } as unknown as YouTubeFeed;

    const { counts } = await runIngest(manualSync, context(new MemoryStore(), feed));

    expect(counts.checked).toBe(10);
    expect(most).toBe(4);
  });
});
