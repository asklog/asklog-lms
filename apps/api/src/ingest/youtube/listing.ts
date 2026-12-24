/**
 * The videos a channel lists publicly: what its public Live and Videos tabs
 * show to anyone, read from the pages themselves and their "show more"
 * continuations. It is evidence that a video is public and the channel's own:
 * oEmbed answers the same for unlisted videos, and the RSS feed lists only
 * the newest 15. Members-only videos are listed with a badge; they are left
 * out. The YouTube Data API is never used (vision.md).
 *
 * Anything but the channel's own pages in the shape expected is an error,
 * never a short listing: a missing video must not read as an unlisted one.
 * Every item of a listing must be a video or the "show more" marker; an
 * item of any other kind means YouTube changed its pages, and the listing
 * is unknown.
 */

const CHANNEL_URL = "https://www.youtube.com/channel";
const BROWSE_URL = "https://www.youtube.com/youtubei/v1/browse";
/** The tabs that list a channel's videos: live archives, and uploads. */
const TABS = ["streams", "videos"] as const;
type Tab = (typeof TABS)[number];
/** A stop for a continuation loop gone wrong; a page holds 30 videos. */
const MAX_PAGES = 200;
const REQUEST_TIMEOUT_MS = 15_000;

export interface ChannelListingOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** The ids of the videos `channelId` lists publicly, members-only ones left out. */
export async function channelListing(channelId: string, options: ChannelListingOptions = {}): Promise<Set<string>> {
  const get = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const signal = () => {
    const timeout = AbortSignal.timeout(timeoutMs);
    return options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  };
  const ids = new Set<string>();
  const membersOnly = new Set<string>();
  const advertised = new Set<Tab>();
  const read = new Set<Tab>();

  for (const tab of TABS) {
    const url = `${CHANNEL_URL}/${channelId}/${tab}`;
    const response = await get(url, { headers: { "Accept-Language": "en" }, signal: signal() });
    if (!response.ok) throw new Error(`YouTube channel page ${tab}: ${response.status}`);
    const page = parsePage(await response.text(), tab);
    if (page.channelId !== channelId) throw new Error(`YouTube channel page ${tab} is the page of ${page.channelId}`);
    // A redirect is evidence of an absent tab only if neither page offers it.
    for (const offered of page.advertised) advertised.add(offered);
    if (!page.tab) continue;

    const seen = new Set<string>();
    let items = gridItems(page.tab, `${tab}, page 1`);
    for (let pages = 1; ; pages++) {
      // Overlap is fine, but every continuation must advance this tab,
      // even when all the new videos are restricted to members.
      const before = seen.size;
      for (const video of items.videos) {
        seen.add(video.id);
        if (video.membersOnly) membersOnly.add(video.id);
        else ids.add(video.id);
      }
      if (seen.size === before) throw new Error(`YouTube channel page ${tab}, page ${pages}: no new videos`);
      if (!items.continuation) break;
      if (pages >= MAX_PAGES) throw new Error(`YouTube channel page ${tab}: more than ${MAX_PAGES} pages`);
      const more = await get(BROWSE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept-Language": "en" },
        body: JSON.stringify({
          context: { client: { clientName: "WEB", clientVersion: page.clientVersion, hl: "en" } },
          continuation: items.continuation,
        }),
        signal: signal(),
      });
      if (!more.ok) throw new Error(`YouTube channel page ${tab}, page ${pages + 1}: ${more.status}`);
      items = continuationItems(await more.json(), `${tab}, page ${pages + 1}`);
    }
    read.add(tab);
  }
  for (const tab of advertised) {
    if (!read.has(tab)) throw new Error(`YouTube channel page ${tab}: advertised tab was not read`);
  }
  // A badge on any copy wins over unbadged copies on other tabs or pages.
  for (const id of membersOnly) ids.delete(id);
  return ids;
}

interface Page {
  channelId: string;
  clientVersion: string;
  advertised: Tab[];
  /** The selected tab's content, or null when the channel has no such tab. */
  tab: unknown;
}

/** The channel and the listing tab of a channel page. Throws for any other page. */
export function parsePage(html: string, tab: Tab): Page {
  const data = /var ytInitialData = (\{.*?\});<\/script>/s.exec(html)?.[1];
  const clientVersion = /"INNERTUBE_CLIENT_VERSION":"([^"]+)"/.exec(html)?.[1];
  if (!data || !clientVersion) throw new Error(`YouTube channel page ${tab} is not a channel page`);
  let initial: InitialData;
  try {
    initial = JSON.parse(data) as InitialData;
  } catch {
    throw new Error(`YouTube channel page ${tab} is not a channel page`);
  }
  const channelId = initial.metadata?.channelMetadataRenderer?.externalId;
  const tabs = initial.contents?.twoColumnBrowseResultsRenderer?.tabs;
  if (typeof channelId !== "string" || !Array.isArray(tabs)) throw new Error(`YouTube channel page ${tab} is not a channel page`);
  const links = tabs.map(({ tabRenderer }) => {
    const url = tabRenderer?.endpoint?.commandMetadata?.webCommandMetadata?.url;
    const path = url && new URL(url, CHANNEL_URL).pathname.replace(/\/$/, "");
    return { path, selected: tabRenderer?.selected, content: tabRenderer?.content };
  });
  const selected = links.find((link) => link.selected);
  if (!selected?.path) throw new Error(`YouTube channel page ${tab}: no tab is selected`);
  const advertised = TABS.filter((name) => links.some((link) => link.path?.endsWith(`/${name}`)));
  if (!selected.path.endsWith(`/${tab}`)) {
    // A channel without this tab shows another one instead. One that offers
    // it but shows another is a page we do not understand.
    if (advertised.includes(tab)) throw new Error(`YouTube channel page ${tab}: the channel offers the tab, but another one is shown`);
    return { channelId, clientVersion, advertised, tab: null };
  }
  // Selected but empty is a page we do not understand, not an empty listing.
  if (!selected.content) throw new Error(`YouTube channel page ${tab}: the tab has no content`);
  return { channelId, clientVersion, advertised, tab: selected.content };
}

interface Items {
  videos: { id: string; membersOnly: boolean }[];
  continuation: string | null;
}

/** The items of a tab's grid. */
function gridItems(tab: unknown, where: string): Items {
  const contents = (tab as { richGridRenderer?: { contents?: unknown } } | null)?.richGridRenderer?.contents;
  if (!Array.isArray(contents)) throw new Error(`YouTube channel page ${where}: not a video grid`);
  return items(contents, where);
}

/** The items a "show more" request appended. */
function continuationItems(body: unknown, where: string): Items {
  const actions = (body as { onResponseReceivedActions?: unknown } | null)?.onResponseReceivedActions;
  const appended = Array.isArray(actions)
    ? actions.map((action) => (action as { appendContinuationItemsAction?: { continuationItems?: unknown } })?.appendContinuationItemsAction?.continuationItems)
    : [];
  if (appended.length !== 1 || !Array.isArray(appended[0])) throw new Error(`YouTube channel page ${where}: not a continuation`);
  return items(appended[0], where);
}

/** Videos and the "show more" token; any other item makes the listing unknown. */
function items(list: unknown[], where: string): Items {
  const found: Items = { videos: [], continuation: null };
  for (const [i, item] of list.entries()) {
    const lockup = (item as { richItemRenderer?: { content?: { lockupViewModel?: { contentId?: unknown; contentType?: unknown } } } })
      ?.richItemRenderer?.content?.lockupViewModel;
    const token = (item as { continuationItemRenderer?: { continuationEndpoint?: { continuationCommand?: { token?: unknown } } } })
      ?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
    if (lockup && lockup.contentType === "LOCKUP_CONTENT_TYPE_VIDEO" && typeof lockup.contentId === "string" && /^[A-Za-z0-9_-]{11}$/.test(lockup.contentId)) {
      found.videos.push({ id: lockup.contentId, membersOnly: isMembersOnly(lockup) });
    } else if (typeof token === "string" && token && i === list.length - 1) {
      found.continuation = token;
    } else {
      throw new Error(`YouTube channel page ${where}: item ${i + 1} is not a video`);
    }
  }
  // Only an absent tab may be skipped. An empty grid or continuation
  // cannot establish that older videos have disappeared.
  if (found.videos.length === 0) throw new Error(`YouTube channel page ${where}: empty video page`);
  return found;
}

/**
 * Whether an item carries YouTube's members-only badge. Only badges count,
 * wherever they sit in the item: a title may say "Members only" too.
 */
function isMembersOnly(item: unknown): boolean {
  if (typeof item !== "object" || item === null) return false;
  return Object.entries(item).some(([key, value]) => (/badge/i.test(key) && marksMembers(value)) || isMembersOnly(value));
}

function marksMembers(badge: unknown): boolean {
  if (typeof badge !== "object" || badge === null) return false;
  return Object.values(badge).some((field) => typeof field === "string" && (field.includes("MEMBERS_ONLY") || /^members only$/i.test(field)));
}

// The parts of ytInitialData that are read above.
interface InitialData {
  metadata?: { channelMetadataRenderer?: { externalId?: unknown } };
  contents?: {
    twoColumnBrowseResultsRenderer?: {
      tabs?: {
        tabRenderer?: {
          selected?: boolean;
          content?: unknown;
          endpoint?: { commandMetadata?: { webCommandMetadata?: { url?: string } } };
        };
      }[];
    };
  };
}
