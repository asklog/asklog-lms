export const CHANNEL = "UCtestchannel0000000000a";

export const lockup = (id: string, badge?: string, title = `Stream ${id}`) => ({
  richItemRenderer: {
    content: {
      lockupViewModel: {
        contentId: id,
        contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
        // Where YouTube puts a badge in a listing.
        metadata: {
          lockupMetadataViewModel: {
            title: { content: title },
            metadata: {
              contentMetadataViewModel: {
                metadataRows: badge ? [{ badges: [{ badgeViewModel: { badgeText: badge, badgeStyle: "BADGE_MEMBERS_ONLY" } }] }] : [],
              },
            },
          },
        },
      },
    },
  },
});
export const more = (token: string) => ({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } });

/** A channel page with `tab` selected, listing `items`. */
export function page(tab: string, items: unknown[], channelId = CHANNEL, otherTabs: string[] = []): string {
  const data = {
    metadata: { channelMetadataRenderer: { externalId: channelId } },
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          ...["featured", ...otherTabs].map((name) => ({
            tabRenderer: { selected: false, endpoint: { commandMetadata: { webCommandMetadata: { url: `/@test/${name}` } } } },
          })),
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

export function serving(pages: Record<string, string>, continuations: Record<string, unknown[]> = {}) {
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
