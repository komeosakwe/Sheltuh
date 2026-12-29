import { cache } from "react";
import type { ListPublicEventsParams, PublicEvent } from "@/lib/api/public-events";
import type { Paginated } from "@/lib/api/types";
import type { TrendingResponse } from "@/lib/api/trending";
import { loadHomeFeed, loadHomeTrending, type HomeInitial } from "@/lib/home-events";
import { getDeps, type Deps } from "./deps";
import { redactForLog } from "./email-address";
import { listPublicEvents } from "./handlers/public-events";
import { getTrendingEvents } from "./handlers/trending";

/**
 * Live mode's server-side read for the home page's own HTML (app/page.tsx),
 * so the first screen (the banner's featured events, This weekend, All
 * events) is in the document the browser gets, not loaded by a second
 * request after the script has run. As the event page's (event-page.ts):
 *
 *   - it runs the two public handlers themselves, GET /api/events (upcoming,
 *     the home's pages: lib/home-events.ts loadHomeFeed) and
 *     GET /api/events/trending, in process, and reads their JSON answers, so
 *     the HTML holds exactly what those routes send anyone, signed in or not:
 *     published events' public fields, nothing about the visitor;
 *   - what depends on the visitor (their session, followed organisers, saved
 *     events, a saved suburb) still loads in the browser, and so do the
 *     events once more, so the page is as fresh as the API's answer, never
 *     only this copy (components/home/HomeEventsProvider.tsx);
 *   - a read that fails (a database error, or no database configured) is
 *     null, logged without details: the page then renders as it did before
 *     this read, loading in the browser, never a 500.
 */

/** What the read needs from the outside world. */
export type HomeReadDeps = Pick<Deps, "db" | "defer">;

/** Names the read (the handlers take a request); no host of ours, and no caller to read. */
function pageRequest(path: string): Request {
  return new Request(new URL(path, "http://page.invalid"));
}

/** A handler's 200 answer as the browser would parse it; anything else fails the read. */
async function answer<T>(response: Response): Promise<T> {
  if (response.status !== 200) throw new Error(`status ${response.status}`);
  return (await response.json()) as T;
}

/** The home's events for its server render, or null when they couldn't be read. */
export async function readHomePage(deps: () => HomeReadDeps = getDeps): Promise<HomeInitial | null> {
  try {
    // The handlers read `db` and `defer` only for these requests (no search, so no rate limit and no caller).
    const d = deps() as Deps;
    const now = new Date();
    const list = async (params: ListPublicEventsParams = {}) => {
      // The query the browser's client builds for the same call (lib/api/public-events.ts listPublicEvents).
      const qs = new URLSearchParams();
      if (params.upcoming) qs.set("upcoming", "1");
      if (params.limit !== undefined) qs.set("limit", String(params.limit));
      if (params.cursor) qs.set("cursor", params.cursor);
      return answer<Paginated<PublicEvent>>(await listPublicEvents(pageRequest(`/api/events?${qs}`), {}, d));
    };
    const trending = async () => answer<TrendingResponse>(await getTrendingEvents(pageRequest("/api/events/trending"), {}, d));
    // As the browser: a trending failure only changes the banner to Coming up.
    const [feed, trendingItems] = await Promise.all([loadHomeFeed(now, list), loadHomeTrending(now, trending).catch(() => [])]);
    // As sent (JSON): plain data a client component can take as a prop, nothing else.
    return JSON.parse(JSON.stringify({ feed, trending: trendingItems, renderedAt: now.getTime() })) as HomeInitial;
  } catch (err) {
    console.error("Home page rendered without its events:", redactForLog(err instanceof Error ? err.message : "unknown error"));
    return null;
  }
}

/** readHomePage, once per server render (React `cache`). */
export const readLiveHomePage = cache(() => readHomePage());
