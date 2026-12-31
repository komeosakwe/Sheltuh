"use client";

import { useEffect } from "react";
import { rememberTrackingRefFrom } from "@/lib/tracking-ref";

/**
 * Keeps a tracking link's `?ref=` for `eventId` on a page other than the event's own (which EventViewBeacon
 * covers): the seat page, which the app's Get tickets and a seated event's quick buy open directly. Checkout
 * then passes it on (lib/tracking-ref.ts). Counts no view; renders nothing; never breaks the page.
 */
export default function TrackingRefFromUrl({ eventId }: { eventId: string }) {
  useEffect(() => {
    try {
      rememberTrackingRefFrom(eventId, window.location.search);
    } catch {
      // Remembering the code must never break the page: the sale just isn't attributed.
    }
  }, [eventId]);
  return null;
}
