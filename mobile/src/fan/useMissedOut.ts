import { useEffect, useState } from "react";
import type { ApiClient } from "~/api/client";
import { getMyTickets } from "~/api/checkout";
import type { SheltuhEvent } from "~/shared";

/**
 * Whether an ended event's photo may say "You missed out" (App v8 G1): only once the account's tickets are read to the end and none is
 * for it. Never for an event sold elsewhere (Sheltüh can't know who went), nor while that isn't known (more pages
 * than one, or a read that failed): the page says it's over either way. `event` null: not ended, nothing is read.
 */
export function useMissedOut(api: ApiClient | null, event: Pick<SheltuhEvent, "id" | "slug" | "ticketingMode"> | null): boolean {
  const slug = event && event.ticketingMode !== "external" ? event.slug : null;
  const [missed, setMissed] = useState<string | null>(null);
  useEffect(() => {
    if (!api || !slug) return;
    const controller = new AbortController();
    getMyTickets(api, { signal: controller.signal }).then(
      (page) => {
        if (controller.signal.aborted) return;
        const known = !page.nextCursor && page.items.every((item) => item.eventSlug !== undefined || !item.eventListed);
        setMissed(known && !page.items.some((item) => item.eventSlug === slug) ? slug : null);
      },
      // An extra on the page: without it there's simply no tag.
      () => undefined,
    );
    return () => controller.abort();
  }, [api, slug]);
  return slug !== null && missed === slug;
}
