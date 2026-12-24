/**
 * A channel's public listing (src/ingest/youtube/listing.ts): its Live and
 * Videos tabs and their continuations, members-only videos left out, and
 * anything else refused rather than read as a short listing.
 */
import { describe, expect, it } from "vitest";
import { channelListing, parsePage } from "../src/ingest/youtube/listing.js";
import { CHANNEL, lockup, more, page, serving } from "./helpers/youtube-listing.js";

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

  it("allows overlap and counts new raw IDs per tab even when they are members-only or on the other tab", async () => {
    const { fetch } = serving(
      {
        streams: page("streams", [lockup("live0000001"), more("live")], CHANNEL, ["videos"]),
        videos: page("videos", [lockup("upload00001"), more("uploads")], CHANNEL, ["streams"]),
      },
      {
        live: [lockup("live0000001"), lockup("members0001", "Members only")],
        uploads: [lockup("upload00001"), lockup("live0000001")],
      },
    );

    expect([...(await channelListing(CHANNEL, { fetch }))].sort()).toEqual(["live0000001", "upload00001"]);
  });

  it.each(["first", "last"])("excludes duplicate IDs when the members-only badge appears %s across pages", async (order) => {
    const copies = [lockup("live0000001", "Members only"), lockup("live0000001")];
    if (order === "last") copies.reverse();
    const { fetch } = serving(
      { streams: page("streams", [copies[0], more("next")]), videos: page("featured", []) },
      { next: [copies[1], lockup("live0000002")] },
    );

    expect([...(await channelListing(CHANNEL, { fetch }))]).toEqual(["live0000002"]);
  });

  it.each(["Members Only", "MEMBERS_ONLY"])("keeps a public video titled %s, on one tab or both", async (title) => {
    const { fetch } = serving({
      streams: page("streams", [lockup("live0000001", undefined, title), lockup("live0000002", undefined, title)], CHANNEL, ["videos"]),
      videos: page("videos", [lockup("live0000001")], CHANNEL, ["streams"]),
    });
    expect([...(await channelListing(CHANNEL, { fetch }))].sort()).toEqual(["live0000001", "live0000002"]);
  });

  it("recognizes advertised tab paths with a trailing slash or query string", async () => {
    const { fetch } = serving({
      streams: page("featured", []),
      videos: page("videos", [lockup("upload00001")], CHANNEL, ["streams/?view=2"]),
    });
    await expect(channelListing(CHANNEL, { fetch })).rejects.toThrow("streams: advertised tab was not read");
  });

  it("refuses a replay of an earlier page even with a new continuation token", async () => {
    const { fetch } = serving(
      { streams: page("streams", [lockup("live0000001"), more("t1")]), videos: page("featured", []) },
      {
        t1: [lockup("live0000002"), more("t2")],
        t2: [lockup("live0000001"), more("t3")],
        t3: [lockup("live0000003")],
      },
    );
    await expect(channelListing(CHANNEL, { fetch })).rejects.toThrow("streams, page 3: no new videos");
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
    const html = page("featured", [], CHANNEL, ["streams"]);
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
