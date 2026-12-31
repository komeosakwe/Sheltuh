import type { ApiClient } from "~/api/client";
import { recordView, type ViewBeacon } from "~/api/events";

/**
 * The event page's view beacon (plan §2.4): once per event per run of the app, as the web counts a page view.
 * Always `direct`, with a tracking link's code when there is one, as the web's EventViewBeacon sends it: the
 * server decides whether the code makes it a `tracking` view (lib/view-source.ts). The client names the app in
 * the user-agent and sends JSON, so the server counts it as a real view.
 * It's a count, not something the person did: a failure is never shown and never retried.
 */
export class ViewBeacons {
  private readonly sent = new Set<string>();

  /** Counts a view of `eventId`, unless this run already has. `ref`: an already-checked code (parseTrackingRef). */
  record(api: ApiClient, eventId: string, ref: string | null): void {
    if (this.sent.has(eventId)) return;
    this.sent.add(eventId);
    const beacon: ViewBeacon = ref ? { source: "direct", code: ref } : { source: "direct" };
    // Fire and forget: a lost beacon is one view uncounted, and nothing the person can act on.
    recordView(api, eventId, beacon).catch(() => undefined);
  }

  /** Forgets what was sent (tests: a new run of the app). */
  clear(): void {
    this.sent.clear();
  }
}

/** The app's one set, for this run of the app. */
export const viewBeacons = new ViewBeacons();
