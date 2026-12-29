import { recordEventShare } from "@/lib/api/analytics";
import type { ShareMethod } from "@/lib/api/types";
import { track } from "@/lib/analytics";

/** The event being shared: its public slug, and its id when known (the share count is keyed on it). */
export interface SharedEvent {
  slug: string;
  eventId?: string;
}

/**
 * Notes that an event was just shared, and how (docs/architecture.md, "Share counts"): the share count
 * (POST /api/events/{id}/shares, only with an id) and, where usage analytics is on, PostHog's
 * `event_shared`. Call it once the share has happened, never for a share that was cancelled or failed.
 * Fire-and-forget: it never throws and never holds the share up.
 */
export function countShare(event: SharedEvent, method: ShareMethod): void {
  try {
    if (event.eventId) recordEventShare(event.eventId, method);
    track("event_shared", { event_slug: event.slug, method });
  } catch {
    // Counting must never break sharing.
  }
}
