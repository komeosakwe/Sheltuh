import { useEffect, useState } from "react";
import type { ApiClient } from "~/api/client";
import { getGoingCount } from "~/api/events";
import type { GoingSummary, SheltuhEvent } from "~/shared";

/** The going summary, with the ticketless count the server branch claude/interested-going adds (null below 3). */
export type GoingSummaryWithInterest = GoingSummary & { interestedCount?: number | null };

/** A whole count above 0, or null. */
function wholeCount(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * The number to show as "{n} going", or null for nothing. Who's Going's count when it's shown (not closed: ended or
 * switched off by the host; not withheld below 3), plus the ticketless "I'm going" count (`interestedCount`, null
 * below 3). The server counts every tap, ticket holders included, so the app withdraws a buyer's tap once they join
 * Who's Going at checkout; someone who tapped, bought on the web and joined there may still be in both (a small
 * overcount, never a name). Either one shown is enough for a number; neither, and there's none.
 */
export function shownGoingCount(summary: GoingSummaryWithInterest): number | null {
  const whos = summary.closed || summary.countHidden ? null : wholeCount(summary.count);
  const interested = wholeCount(summary.interestedCount);
  if (whos === null && interested === null) return null;
  return (whos ?? 0) + (interested ?? 0);
}

/**
 * How many are going to `event` (plan §2.4): Who's Going for a Sheltüh-ticketed event, the count-only external one
 * for an event sold elsewhere. Read once per event, and again after the account says it's going or not (`changes`).
 * The count is an extra beside the event's own facts: while it loads, or if it can't be read, there's simply no line (the page's own load says when Sheltüh can't be reached).
 */
export function useGoing(api: ApiClient | null, event: Pick<SheltuhEvent, "id" | "ticketingMode"> | null, changes = 0): number | null {
  const id = event?.id ?? null;
  const mode = event?.ticketingMode;
  const [shown, setShown] = useState<{ id: string; count: number | null } | null>(null);
  useEffect(() => {
    if (!api || !id) return;
    const controller = new AbortController();
    getGoingCount(api, { id, ticketingMode: mode }, controller.signal).then(
      (summary) => {
        if (!controller.signal.aborted) setShown({ id, count: shownGoingCount(summary) });
      },
      () => {
        if (!controller.signal.aborted) setShown({ id, count: null });
      },
    );
    return () => controller.abort();
  }, [api, id, mode, changes]);
  return shown && shown.id === id ? shown.count : null;
}
