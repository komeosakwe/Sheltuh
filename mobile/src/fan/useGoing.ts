import { useEffect, useState } from "react";
import type { ApiClient } from "~/api/client";
import { getGoingCount } from "~/api/events";
import type { GoingSummary, SheltuhEvent } from "~/shared";

/**
 * The number to show as "{n} going", or null for nothing: Who's Going is closed (ended, or the host switched it
 * off), the count is withheld (fewer than 3), or it isn't a whole number.
 */
export function shownGoingCount(summary: GoingSummary): number | null {
  if (summary.closed || summary.countHidden) return null;
  return Number.isInteger(summary.count) && summary.count > 0 ? summary.count : null;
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
