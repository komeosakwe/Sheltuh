"use client";

import { useEffect, useState } from "react";
import { isApiConfigured } from "@/lib/api/client";
import { getPublicEventBySlug } from "@/lib/api/public-events";
import { adaptPublicEvent } from "@/lib/live/adapt";
import type { SheltuhEvent } from "@/lib/types";

/**
 * The public event behind a ticket, by its slug: what its own page shows
 * (image, street address, map pin), for the My ticket page to add to what
 * the order already says. Null when there's no slug, and until the event
 * loads or if it can't be loaded; if a later reload of the same event fails,
 * the earlier details stay (it's the same event, and its details beat none).
 * Another slug's event is never shown. The ticket page is complete without it
 * (the order carries the event's name, date, venue and suburb), so a failure
 * here isn't an error to show, only less decoration.
 */
export function useTicketEvent(slug: string | null | undefined): SheltuhEvent | null {
  return useTicketEventStatus(slug).event;
}

/** The same, with whether the answer is in (the event, or that it can't be had): what's drawn from its photo can wait for it. */
export function useTicketEventStatus(slug: string | null | undefined): { event: SheltuhEvent | null; settled: boolean } {
  const [loaded, setLoaded] = useState<{ slug: string; event: SheltuhEvent } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!slug || !isApiConfigured) return;
    let cancelled = false;
    getPublicEventBySlug(slug)
      .then((event) => {
        if (!cancelled) setLoaded({ slug, event: adaptPublicEvent(event) });
      })
      .catch(() => {
        // See above: the page shows the order's own details.
        if (!cancelled) setFailed(slug);
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);
  const event = loaded && loaded.slug === slug ? loaded.event : null;
  return { event, settled: !slug || !isApiConfigured || event !== null || failed === slug };
}
