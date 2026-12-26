import { useEffect, useState } from "react";
import type { ApiClient } from "~/api/client";
import { getGoingCount } from "~/api/events";
import { ownGoing } from "~/api/own-going";
import type { GoingSummary, SheltuhEvent } from "~/shared";

/**
 * What the page may say about who's going, as two numbers that are never added together, and never shown as a
 * difference (docs/architecture.md, "Interested (going without a ticket)": a person can be in both, and a combined
 * number would give away a single person's tap). Each is null for nothing to show.
 */
export interface GoingCounts {
  /** Who's Going's count: ticket holders who chose to be shown; for an event sold elsewhere, its count-only going. */
  going: number | null;
  /** Everyone who said "I'm going" without a ticket check (`interestedCount`). */
  saying: number | null;
  /** Who's Going has a list to open: on for this event and not over (whatever the counts). */
  list?: boolean;
}

export const NO_GOING_COUNTS: GoingCounts = { going: null, saying: null };

/** A whole count above 0, or null. */
function wholeCount(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * The two counts to show. Who's Going's only when it isn't closed (ended, or switched off by the host) or withheld
 * (below 3); the ticketless one as the server sends it (null below 3), whatever Who's Going's state.
 */
export function shownGoingCounts(summary: Pick<GoingSummary, "count" | "closed" | "countHidden" | "interestedCount">): GoingCounts {
  return {
    going: summary.closed || summary.countHidden ? null : wholeCount(summary.count),
    saying: wholeCount(summary.interestedCount),
    ...(summary.closed ? {} : { list: true }),
  };
}

/**
 * How many are going to `event` (plan §2.4): Who's Going and the ticketless count for a Sheltüh-ticketed event, the
 * count-only external one for an event sold elsewhere. Read once per event, and again after the account says it's
 * going or not, or the page is back from checkout (`changes`): one of those that fails keeps the numbers shown. The counts are an extra beside the event's own facts: while they load, or if they can't
 * be read, there's simply no number (the page's own load says when Sheltüh can't be reached).
 */
export function useGoing(api: ApiClient | null, event: Pick<SheltuhEvent, "id" | "ticketingMode"> | null, changes = 0): GoingCounts {
  const id = event?.id ?? null;
  const mode = event?.ticketingMode;
  const [shown, setShown] = useState<{ id: string; counts: GoingCounts } | null>(null);
  useEffect(() => {
    if (!api || !id) return;
    const controller = new AbortController();
    ownGoing
      .settled(id)
      .then(() => getGoingCount(api, { id, ticketingMode: mode }, controller.signal))
      .then(
        (summary) => {
          if (!controller.signal.aborted) setShown({ id, counts: shownGoingCounts(summary) });
        },
        () => {
          if (!controller.signal.aborted) setShown((was) => (was && was.id === id ? was : { id, counts: NO_GOING_COUNTS }));
        },
      );
    return () => controller.abort();
  }, [api, id, mode, changes]);
  return shown && shown.id === id ? shown.counts : NO_GOING_COUNTS;
}
