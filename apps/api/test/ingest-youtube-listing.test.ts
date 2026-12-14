/**
 * A channel's public listing (src/ingest/youtube/listing.ts): its Live and
 * Videos tabs and their continuations, members-only videos left out, and
 * anything else refused rather than read as a short listing.
 */
import { describe, expect, it } from "vitest";
import { channelListing, parsePage } from "../src/ingest/youtube/listing.js";

const CHANNEL = "UCtestchannel0000000000a";

const lockup = (id: string, badge?: string) => ({
  richItemRenderer: {
    content: {
      lockupViewModel: {
        contentId: id,
        contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
        ...(badge && { metadata: { badges: [{ badgeViewModel: { badgeText: badge, badgeStyle: "BADGE_MEMBERS_ONLY" } }] } }),
      },
    },
  },
});
const more = (token: string) => ({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } });

/** A channel page with `tab` selected, listing `items`. */
function page(tab: string, items: unknown[], channelId = CHANNEL): string {
  const data = {
    metadata: { channelMetadataRenderer: { externalId: channelId } },
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          { tabRenderer: { selected: false, endpoint: { commandMetadata: { webCommandMetadata: { url: "/@test/featured" } } } } },
          {
            tabRenderer: {
              selected: true,
              endpoint: { commandMetadata: { webCommandMetadata: { url: `/@test/${tab}` } } },
              content: { richGridRenderer: { contents: items } },
            },
          },
        ],
      },
    },
  };
  return `<html><script>ytcfg.set({"INNERTUBE_CLIENT_VERSION":"2.1"});</script><script>var ytInitialData = ${JSON.stringify(data)};</script></html>`;
}

function serving(pages: Record<string, string>, continuations: Record<string, unknown[]> = {}) {
  const requests: string[] = [];
  const fake = (async (url: string, init?: RequestInit) => {
    if (url.endsWith("/youtubei/v1/browse")) {
      const token = (JSON.parse(String(init?.body)) as { continuation: string }).continuation;
      requests.push(`browse ${token}`);
      const items = continuations[token];
      return items
        ? Response.json({ onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: items } }] })
        : new Response("", { status: 404 });
    }
    const tab = url.split("/").at(-1)!;
    requests.push(tab);
    return pages[tab] ? new Response(pages[tab]) : new Response("", { status: 404 });
  }) as typeof fetch;
  return { fetch: fake, requests };
}

describe("channelListing", () => {
  it("reads both tabs and every continuation, leaving out members-only videos", async () => {
    const { fetch, requests } = serving(
      {
        streams: page("streams", [lockup("live0000001"), lockup("members0001", "Members only"), more("t1")]),
        videos: page("videos", [lockup("upload00001")]),
      },
      { t1: [lockup("live0000002"), more("t2")], t2: [lockup("live0000003")] },
    );

    const ids = await channelListing(CHANNEL, { fetch });

    expect([...ids].sort()).toEqual(["live0000001", "live0000002", "live0000003", "upload00001"]);
    expect(requests).toEqual(["streams", "browse t1", "browse t2", "videos"]);
  });

  it("skips a tab the channel does not have", async () => {
    // Without uploads, /videos shows the home tab.
    const { fetch } = serving({ streams: page("streams", [lockup("live0000001")]), videos: page("featured", [lockup("featured001")]) });

    expect([...(await channelListing(CHANNEL, { fetch }))]).toEqual(["live0000001"]);
  });

  it("refuses another channel's page, a page that is not a channel page, and a failed request", async () => {
    const other = serving({ streams: page("streams", [], "UCsomeoneelse0000000000a") });
    await expect(channelListing(CHANNEL, { fetch: other.fetch })).rejects.toThrow("is the page of UCsomeoneelse");

    const consent = serving({ streams: "<html><body>Before you continue to YouTube</body></html>" });
    await expect(channelListing(CHANNEL, { fetch: consent.fetch })).rejects.toThrow("not a channel page");

    const broken = serving({ streams: page("streams", [lockup("live0000001"), more("gone")]) });
    await expect(channelListing(CHANNEL, { fetch: broken.fetch })).rejects.toThrow("page 2: 404");
  });
});

describe("an unrecognized listing is unknown, never empty", () => {
  it("refuses a tab whose content is not a video grid", async () => {
    const html = page("streams", []).replace('"richGridRenderer"', '"sectionListRenderer"');
    const { fetch } = serving({ streams: html });

    await expect(channelListing(CHANNEL, { fetch })).rejects.toThrow("streams, page 1: not a video grid");
  });

  it("refuses the tab selected without content, and a page with no tab selected", async () => {
    const empty = page("streams", []).replace(/,"content":\{"richGridRenderer":\{"contents":\[\]\}\}/, "");
    expect(empty).not.toContain("richGridRenderer");
    await expect(channelListing(CHANNEL, { fetch: serving({ streams: empty }).fetch })).rejects.toThrow("streams: the tab has no content");

    const none = page("streams", []).replaceAll('"selected":true', '"selected":false');
    await expect(channelListing(CHANNEL, { fetch: serving({ streams: none }).fetch })).rejects.toThrow("streams: no tab is selected");
  });

  it("refuses a page that offers the tab but shows another", async () => {
    // The Live tab is listed, but Featured comes back selected.
    const html = page("featured", []).replace('"tabs":[', '"tabs":[{"tabRenderer":{"selected":false,"endpoint":{"commandMetadata":{"webCommandMetadata":{"url":"/@test/streams"}}}}},');
    const { fetch } = serving({ streams: html });

    await expect(channelListing(CHANNEL, { fetch })).rejects.toThrow("streams: the channel offers the tab, but another one is shown");
  });

  it("refuses an item of an unknown kind", async () => {
    const { fetch } = serving({ streams: page("streams", [lockup("live0000001"), { richItemRenderer: { content: { shortsLockupViewModel: {} } } }]) });

    await expect(channelListing(CHANNEL, { fetch })).rejects.toThrow("streams, page 1: item 2 is not a video");
  });

  it("refuses a continuation that answers 200 without the appended items", async () => {
    const odd = (async (url: string) =>
      url.endsWith("/youtubei/v1/browse")
        ? Response.json({ responseContext: {} })
        : new Response(page("streams", [lockup("live0000001"), more("t1")]))) as typeof fetch;

    await expect(channelListing(CHANNEL, { fetch: odd })).rejects.toThrow("streams, page 2: not a continuation");
  });
});

describe("parsePage", () => {
  it("reads the channel, the client version and the selected tab", () => {
    const parsed = parsePage(page("streams", [lockup("live0000001")]), "streams");

    expect(parsed.channelId).toBe(CHANNEL);
    expect(parsed.clientVersion).toBe("2.1");
    expect(parsed.tab).not.toBeNull();
  });
});
