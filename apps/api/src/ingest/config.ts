/**
 * What an ingest run talks to, from the environment:
 *
 * - YOUTUBE_CHANNEL_ID: the channel to index (default youtube.com/@asklogai).
 *
 * The ingest reads the channel's public RSS feed and Live and Videos tabs, then
 * checks each with oEmbed; it never uses the YouTube Data API.
 */
import { ingestStore } from "./store.js";
import type { IngestContext } from "./ingest.js";
import { channelListing } from "./youtube/listing.js";
import { YouTubeFeed } from "./youtube/feed.js";

/** youtube.com/@asklogai */
export const ASKLOG_CHANNEL_ID = "UCuSGmiNKS2yBPbCWfh3SG3w";

export function ingestContext(env: NodeJS.ProcessEnv = process.env): IngestContext {
  return {
    store: ingestStore(),
    channelId: env.YOUTUBE_CHANNEL_ID?.trim() || ASKLOG_CHANNEL_ID,
    feed: new YouTubeFeed(),
    listPublic: (id, signal) => channelListing(id, { signal }),
  };
}
