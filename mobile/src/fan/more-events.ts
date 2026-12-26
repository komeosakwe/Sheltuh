import { useCallback, useEffect, useState } from "react";
import type { ApiClient } from "~/api/client";
import { listUpcomingEvents } from "~/api/events";
import { EVENT_ROW_MAX, hasEnded, similarNearby, type SheltuhEvent } from "~/shared";
import { eventCache } from "./event-cache";
import { isAbort } from "./load-errors";

/** The soonest of `upcoming` that isn't over and isn't `event` itself: an ended event's "Next one" (App v8 G1). */
export function soonestOther(upcoming: readonly SheltuhEvent[], event: Pick<SheltuhEvent, "id">, now: Date): SheltuhEvent | null {
  const others = upcoming.filter((other) => other.id !== event.id && !hasEnded(other, now));
  return others.reduce<SheltuhEvent | null>((first, other) => (first && Date.parse(first.startsAt) <= Date.parse(other.startsAt) ? first : other), null);
}

/** Events of the category read a page (the API's maximum), and the most pages: the web's SimilarNearby. */
const CANDIDATES = 50;
export const SIMILAR_MAX_PAGES = 4;

async function readSimilar(api: ApiClient, event: SheltuhEvent, signal: AbortSignal): Promise<SheltuhEvent[]> {
  const startedAt = Date.now();
  const candidates: SheltuhEvent[] = [];
  let found: SheltuhEvent[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < SIMILAR_MAX_PAGES; page++) {
    const read = await listUpcomingEvents(api, { category: event.category, limit: CANDIDATES, cursor }, signal);
    candidates.push(...read.events);
    // The public list has no place filter, so nearness is worked out here (lib/similar-events.ts).
    found = similarNearby(event, candidates, new Date(startedAt));
    if (!read.nextCursor || found.length >= EVENT_ROW_MAX) break;
    cursor = read.nextCursor;
  }
  eventCache.seedFromList(found, startedAt);
  return found;
}

export type SimilarState = { status: "loading" } | { status: "error" } | { status: "ready"; events: SheltuhEvent[] };

const LOADING: SimilarState = { status: "loading" };

/**
 * "Similar nearby": upcoming events of the same category within 25 km of `event`, soonest first, at most four. Read
 * once per event (not again as the page refreshes); `event` null reads nothing.
 */
export function useSimilarNearby(api: ApiClient | null, event: SheltuhEvent | null): { state: SimilarState; retry: () => void } {
  const [subject, setSubject] = useState(event);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<SimilarState>(LOADING);
  if (subject?.id !== event?.id) {
    setSubject(event);
    setState(LOADING);
  }
  useEffect(() => {
    if (!api || !subject) return;
    const controller = new AbortController();
    readSimilar(api, subject, controller.signal).then(
      (events) => {
        if (!controller.signal.aborted) setState({ status: "ready", events });
      },
      (error: unknown) => {
        if (!controller.signal.aborted && !isAbort(error)) setState({ status: "error" });
      },
    );
    return () => controller.abort();
  }, [api, subject, attempt]);
  const retry = useCallback(() => {
    setState(LOADING);
    setAttempt((n) => n + 1);
  }, []);
  return { state, retry };
}
