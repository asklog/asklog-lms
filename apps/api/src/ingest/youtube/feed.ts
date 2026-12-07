import { XMLParser, XMLValidator } from "fast-xml-parser";

/** A video as the channel's public RSS feed lists it. */
export interface FeedVideo {
  id: string;
  channelId: string;
  title: string;
  description: string;
  publishedAt: Date;
  thumbnailUrl: string | null;
  viewCount: number | null;
}

/** What oEmbed says about playing a video in our embed. */
export type EmbedStatus = "embeddable" | "not_embeddable" | "removed";

const FEED_URL = "https://www.youtube.com/feeds/videos.xml";
const OEMBED_URL = "https://www.youtube.com/oembed";
/** The feed lists at most this many of a channel's newest videos. */
export const FEED_SIZE = 15;
/** How long one request may take, reading its body included. */
export const REQUEST_TIMEOUT_MS = 15_000;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  // Keep every value a string: a video id such as "1234567e890" must not
  // become a number.
  parseTagValue: false,
  isArray: (name) => name === "entry",
});

/**
 * The key-free way to see a channel: its RSS feed and oEmbed. It is a first
 * pass only. The feed lists just the newest 15 videos, without duration or
 * live/upload kind, and oEmbed tells only whether a video can be embedded.
 * The YouTube Data API (`YouTubeClient`) replaces it once a key is set.
 */
export class YouTubeFeed {
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(options: { fetch?: typeof fetch; timeoutMs?: number } = {}) {
    this.#fetch = options.fetch ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  /**
   * The channel's title and newest videos (up to FEED_SIZE), newest first.
   * Anything but a YouTube feed for that channel is an error, never an empty
   * channel.
   */
  async getChannel(channelId: string, signal?: AbortSignal): Promise<Feed> {
    const url = `${FEED_URL}?${new URLSearchParams({ channel_id: channelId })}`;
    const response = await this.#fetch(url, { signal: this.#signal(signal) });
    if (!response.ok) throw new Error(`YouTube feed for ${channelId}: ${response.status}`);
    const feed = parseFeed(await response.text());
    // Checked at the root too: a feed with no entries must still be this channel's.
    if (feed.channelId !== channelId) throw new Error(`YouTube feed for ${channelId} is the feed of ${feed.channelId}`);
    const stranger = feed.videos.find((video) => video.channelId !== channelId);
    if (stranger) throw new Error(`YouTube feed for ${channelId} lists ${stranger.id} from ${stranger.channelId}`);
    return feed;
  }

  /**
   * Whether a video can play in an embed, from oEmbed's status code: 200 when
   * it can, 401 when the owner turned embedding off, 403 when it is private,
   * 400 or 404 when it does not exist.
   */
  async embedStatus(videoId: string, signal?: AbortSignal): Promise<EmbedStatus> {
    const params = new URLSearchParams({ format: "json", url: `https://www.youtube.com/watch?v=${videoId}` });
    const response = await this.#fetch(`${OEMBED_URL}?${params}`, { signal: this.#signal(signal) });
    // Only the status matters; the body is not read.
    await response.body?.cancel();
    switch (response.status) {
      case 200:
        return "embeddable";
      case 401:
        return "not_embeddable";
      case 400:
      case 403:
      case 404:
        return "removed";
      default:
        throw new Error(`YouTube oEmbed for ${videoId}: ${response.status}`);
    }
  }

  /** This request's deadline, and the run's when there is one. */
  #signal(run: AbortSignal | undefined): AbortSignal {
    const own = AbortSignal.timeout(this.#timeoutMs);
    return run ? AbortSignal.any([own, run]) : own;
  }
}

export interface Feed {
  /** The channel's id ("UC..."). */
  channelId: string;
  title: string;
  videos: FeedVideo[];
}

/**
 * A YouTube channel feed's channel, title and entries. Throws for any other
 * document, and for a feed cut short: a missing entry must never read as a
 * video gone from the channel.
 */
export function parseFeed(xml: string): Feed {
  // The parser forgives unclosed tags; the validator does not.
  const valid = XMLValidator.validate(xml);
  if (valid !== true) throw new Error(`The YouTube feed is not complete XML: ${valid.err.msg} (line ${valid.err.line})`);
  let document: { feed?: { "yt:channelId"?: unknown; title?: unknown; entry?: Partial<FeedEntry>[] } };
  try {
    document = parser.parse(xml) as typeof document;
  } catch (error) {
    throw new Error("The YouTube feed is not XML", { cause: error });
  }
  const feed = document.feed;
  const root = feed?.["yt:channelId"];
  if (!feed || typeof feed.title !== "string" || typeof root !== "string" || root === "") {
    throw new Error("The YouTube feed is not a channel feed");
  }
  const entries = (feed.entry ?? []).map((entry, i) => {
    const missing = (["yt:videoId", "yt:channelId", "title", "published"] as const).filter((key) => typeof entry[key] !== "string");
    if (missing.length > 0 || Number.isNaN(Date.parse(entry.published!))) {
      throw new Error(`The YouTube feed's entry ${i + 1} is incomplete: ${missing.join(", ") || "published"}`);
    }
    return entry as FeedEntry;
  });
  const videos = entries.map((entry) => ({
    id: entry["yt:videoId"],
    channelId: entry["yt:channelId"],
    title: entry.title,
    description: entry["media:group"]?.["media:description"] ?? "",
    publishedAt: new Date(entry.published),
    thumbnailUrl: entry["media:group"]?.["media:thumbnail"]?.["@_url"] ?? null,
    viewCount: count(entry["media:group"]?.["media:community"]?.["media:statistics"]?.["@_views"]),
  }));
  // The feed's root writes the id without its "UC" prefix; entries keep it.
  return { channelId: root.startsWith("UC") ? root : `UC${root}`, title: feed.title, videos };
}

interface FeedEntry {
  "yt:videoId": string;
  "yt:channelId": string;
  title: string;
  published: string;
  "media:group"?: {
    "media:description"?: string;
    "media:thumbnail"?: { "@_url"?: string };
    "media:community"?: { "media:statistics"?: { "@_views"?: string } };
  };
}

function count(text: string | undefined): number | null {
  const value = Number(text);
  return text !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
