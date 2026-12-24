import { parseTrackingRef } from "~/shared";

/**
 * The tracking-link code (`?ref=`) an event was opened with, kept for this run of the app so a later visit to the
 * same event (back from its host's page, say) still passes it on to checkout, as the web's lib/tracking-ref.ts does.
 * One code per event, so one event's link is never credited with another's sale; a newer valid code replaces the
 * old, and a malformed one is ignored. Kept in memory only, never in storage, and never put in a Share address.
 */
export class TrackingRefs {
  private readonly codes = new Map<string, string>();

  /** Remembers `raw` for `eventId`, if it's a well-formed code (parseTrackingRef). */
  remember(eventId: string, raw: unknown): void {
    const code = parseTrackingRef(raw);
    if (eventId && code) this.codes.set(eventId, code);
  }

  /** The code remembered for `eventId` this run, or null. */
  get(eventId: string): string | null {
    return this.codes.get(eventId) ?? null;
  }

  /** Forgets every code (tests: a new run of the app). */
  clear(): void {
    this.codes.clear();
  }
}

/** The app's one set, for this run of the app. */
export const trackingRefs = new TrackingRefs();
