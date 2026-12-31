"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { isApiConfigured } from "@/lib/api/client";
import { useOptionalAuth } from "@/lib/auth/useOptionalAuth";
import { loadHomeFeed, loadHomeFollowing, loadHomeTrending, type HomeInitial } from "@/lib/home-events";
import { isUpcomingEvent } from "@/lib/data";
import { bySoonest, preferState, selectHomeSections, type HomeSections, type TrendingItem } from "@/lib/home-sections";
import { readStoredNearState, subscribeStoredNear } from "@/lib/near-storage";
import type { StateCode } from "@/lib/time-zones";
import type { SheltuhEvent } from "@/lib/types";

export type HomeEventsState =
  | { status: "loading" }
  /** `retrying`: Try again is loading; the error stays on screen (and its button keeps focus) until it settles. */
  | { status: "error"; retrying: boolean }
  | {
      status: "ready";
      sections: HomeSections;
      now: Date;
      /** Every loaded upcoming event, soonest first (the saved suburb's state first): All events. */
      events: SheltuhEvent[];
      /** `events` is every upcoming event there is, so its count is the whole number. */
      complete: boolean;
      /**
       * The trending list as loaded (live: the server's order and its thresholded going counts;
       * demo: the sample events with the most people going). Empty when trending failed.
       */
      trending: TrendingItem[];
      /** The followed organisers' upcoming events as loaded, to split the sections again under the home's filters. */
      following: SheltuhEvent[];
      /** The saved suburb's state the sections were split for, or null (none, or the server render). */
      preferredState: StateCode | null;
    };

export interface HomeEventsValue {
  mode: "demo" | "live";
  state: HomeEventsState;
  retry: () => void;
}

const HomeEventsContext = createContext<HomeEventsValue | null>(null);

/** What the loads returned, kept so the sections can be split again when the saved suburb changes. */
interface HomeLoaded {
  feed: Awaited<ReturnType<typeof loadHomeFeed>>;
  trending: Awaited<ReturnType<typeof loadHomeTrending>>;
  following: Awaited<ReturnType<typeof loadHomeFollowing>>;
  now: Date;
}

type LoadState = Exclude<HomeEventsState, { status: "ready" }> | { status: "ready"; loaded: HomeLoaded };

const serverNull = () => null;

/**
 * Loads the home page's events once and splits them into sections, for the
 * event sections below the hero (docs/design/home.md §5.9): the featured
 * carousel (Popular right now, else Coming up), This weekend, From organisers
 * you follow, and All events (every loaded event, with `complete` saying
 * whether that's all there are). A trending failure only changes the
 * carousel to Coming up; an events failure is the page's one error, shown in
 * the first section's place with Try again.
 *
 * Live and signed in, it also loads the followed organisers' events for "From
 * organisers you follow" (a failure only hides that rail). It waits for the
 * session to be known first, so sections are split once and events don't
 * jump between them; signing in or out splits them again.
 *
 * With `initial` (live only: the public feed and trending the server read
 * for the page's HTML, lib/server/home-page.ts; null in the demo, or when
 * that read failed), the sections are on the page from the first paint with
 * no loading state: split against the clock the server rendered with
 * (`renderedAt`, so the browser's first render matches the HTML however old
 * the page is) and with no followed organisers (the server doesn't know the
 * visitor, so that rail isn't there yet). Once the session is known the
 * browser loads as it does without `initial`, and its answer replaces the
 * server's copy: anything newer, the browser's own clock, and a member's
 * followed organisers. If that load fails the server's copy stays and no
 * error is shown; Try again only ever shows on a page with no events.
 *
 * With a saved "near" suburb, This weekend shows only its state's events and
 * every other section lists them first (owner decisions D5 and Round 2 B1): the state saved with the suburb (lib/near-storage.ts
 * readStoredNearState), read in the browser and never sent. The suburb table
 * is never loaded here, so nothing waits on it; a suburb saved without a
 * state it can be read from leaves the order Australia-wide. A place chosen
 * in the search bar's location menu (or Nearby) re-orders the sections at
 * once, without loading again (subscribeStoredNear, as useMapLocate does).
 */
export function HomeEventsProvider({ children, initial }: { children: ReactNode; initial?: HomeInitial | null }) {
  const mode = isApiConfigured ? "live" : "demo";
  const auth = useOptionalAuth();
  const authStatus = mode === "live" ? (auth?.status ?? "signed-out") : "signed-out";
  const getToken = authStatus === "signed-in" ? auth?.getAccessToken : undefined;
  // null while the session is still being read: nothing is split until it's known.
  const viewer = authStatus === "loading" ? null : authStatus === "signed-in" ? `member:${auth?.email ?? ""}` : "anonymous";
  const [attempt, setAttempt] = useState(0);
  // With the server's read (live: app/page.tsx), the events are on the page from its HTML on, split against the
  // clock that render used, so the browser's first render matches it whatever the page's age.
  const [load, setState] = useState<LoadState>(() =>
    initial
      ? { status: "ready", loaded: { feed: initial.feed, trending: initial.trending, following: [], now: new Date(initial.renderedAt) } }
      : { status: "loading" },
  );
  const preferredState = useSyncExternalStore(subscribeStoredNear, readStoredNearState, serverNull);
  const state = useMemo<HomeEventsState>(() => {
    if (load.status !== "ready") return load;
    const { feed, trending, following, now } = load.loaded;
    return {
      status: "ready",
      sections: selectHomeSections(feed.events, trending, now, following, preferredState),
      now,
      events: preferState(
        feed.events.filter((event) => isUpcomingEvent(event, now)).sort(bySoonest),
        preferredState,
        (event) => event,
      ),
      complete: feed.complete,
      trending,
      following,
      preferredState,
    };
  }, [load, preferredState]);

  useEffect(() => {
    if (viewer === null) return;
    let cancelled = false;
    const now = new Date();
    Promise.all([
      loadHomeFeed(now),
      loadHomeTrending(now).catch(() => []),
      getToken ? loadHomeFollowing(getToken, now).catch(() => []) : Promise.resolve([]),
    ]).then(
      ([feed, trending, following]) => {
        if (!cancelled) setState({ status: "ready", loaded: { feed, trending, following, now } });
      },
      () => {
        // Events already on the page (the server's copy, or an earlier load) stay: the error is for a page with none.
        if (!cancelled) setState((prev) => (prev.status === "ready" ? prev : { status: "error", retrying: false }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, viewer, getToken]);

  // The error box stays mounted while retrying: replacing it with the loading
  // box would unmount the focused Try again button and drop focus to the page.
  const retry = useCallback(() => {
    setState((prev) => (prev.status === "error" ? { status: "error", retrying: true } : { status: "loading" }));
    setAttempt((n) => n + 1);
  }, []);

  return <HomeEventsContext.Provider value={{ mode, state, retry }}>{children}</HomeEventsContext.Provider>;
}

export function useHomeEvents(): HomeEventsValue {
  const value = useContext(HomeEventsContext);
  if (!value) throw new Error("useHomeEvents must be used inside HomeEventsProvider");
  return value;
}

/** The same, or null outside a HomeEventsProvider (a section that can show without the events). */
export function useOptionalHomeEvents(): HomeEventsValue | null {
  return useContext(HomeEventsContext);
}
