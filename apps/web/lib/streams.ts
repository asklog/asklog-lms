// Finding the newest streams with something to show, for the home page's
// "Just indexed" and recent streams, and the sign-in page's example.

import { PAGE_OFFSET_MAX, PAGE_SIZE_MAX } from "@asklog-lms/contracts";
import { api } from "./api";
import type { Stream } from "./types";

/**
 * The newest live stream with public sections. `recent` is the first page
 * of live streams (of `pageSize`); when none of them has sections yet (they
 * are still being cut), it reads on, a page at a time, as far as the api
 * serves.
 */
export async function newestWithSections(recent: Stream[], pageSize: number): Promise<Stream | undefined> {
  const found = recent.find((s) => s.sectionCount > 0);
  if (found || recent.length < pageSize) return found;
  for (let offset = recent.length; offset <= PAGE_OFFSET_MAX; ) {
    const page = await api.streams({ limit: PAGE_SIZE_MAX, offset });
    const hit = page.find((s) => s.sectionCount > 0);
    if (hit || page.length < PAGE_SIZE_MAX) return hit;
    offset += page.length;
  }
  return undefined;
}

/**
 * Up to `count` live streams with public sections, newest first. `recent` is
 * the first page of live streams (of `pageSize`); when it holds too few, it
 * reads on, a page at a time, as far as the api serves.
 */
export async function withSections(recent: Stream[], pageSize: number, count: number): Promise<Stream[]> {
  const found = recent.filter((s) => s.sectionCount > 0);
  if (found.length >= count || recent.length < pageSize) return found.slice(0, count);
  for (let offset = recent.length; offset <= PAGE_OFFSET_MAX; ) {
    // Reading on only fills in: a page that fails keeps what was found.
    const page = await api.streams({ limit: PAGE_SIZE_MAX, offset }).catch(() => null);
    if (!page) break;
    found.push(...page.filter((s) => s.sectionCount > 0));
    if (found.length >= count || page.length < PAGE_SIZE_MAX) break;
    offset += page.length;
  }
  return found.slice(0, count);
}
