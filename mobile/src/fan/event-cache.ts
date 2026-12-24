import { sameGroup, type SheltuhEvent } from "~/shared";

/**
 * `event` (a list's copy), with an older `detail`'s host bio and links, sections, extra photos and its group's dates: the only fields a list never sends. Everything
 * else is the list's, so a field it leaves out (sold out, seating, last entry) is gone rather than kept stale.
 */
function withDetailExtras(event: SheltuhEvent, detail: SheltuhEvent): SheltuhEvent {
  return {
    ...event,
    organiserBio: event.organiserBio ?? detail.organiserBio,
    organiserWebsiteUrl: event.organiserWebsiteUrl ?? detail.organiserWebsiteUrl,
    organiserSocialLinks: event.organiserSocialLinks ?? detail.organiserSocialLinks,
    sections: event.sections ?? detail.sections,
    extraPhotos: event.extraPhotos ?? detail.extraPhotos,
    ...(event.group && sameGroup(event, detail) ? { group: { ...event.group, dates: event.group.dates ?? detail.group?.dates } } : {}),
  };
}

/**
 * Events the app has already read, by slug, in memory only (nothing on disk in B1), so an event page opens at once
 * from the feed's copy and then checks for a fresher one. A list's copy lacks the event page's extras (the host's
 * links and bio), so it always counts as stale there; a detail goes stale after REVALIDATE_AFTER_MS, the event
 * endpoint's own `s-maxage`. A list read that started before a detail was read never replaces that detail.
 */

export const REVALIDATE_AFTER_MS = 15_000;

export interface CachedEvent {
  event: SheltuhEvent;
  /** When the read that brought it started (ms). */
  fetchedAt: number;
  /** From the event's own endpoint, rather than a list. */
  detail: boolean;
}

export class EventCache {
  private readonly entries = new Map<string, CachedEvent>();

  constructor(private readonly now: () => number = Date.now) {}

  get(slug: string): CachedEvent | undefined {
    return this.entries.get(slug);
  }

  /** A list's events, read by a request that started at `fetchedAt`. */
  seedFromList(events: readonly SheltuhEvent[], fetchedAt: number): void {
    for (const event of events) {
      const existing = this.entries.get(event.slug);
      if (existing && existing.fetchedAt > fetchedAt) continue;
      // An older detail is replaced by the list's copy (fresher: sold out, prices, seating), keeping only the host's
      // bio and links, the sections, the extra photos and the other dates, which a list never has, until the page reads it again.
      this.entries.set(event.slug, { event: existing ? withDetailExtras(event, existing.event) : event, fetchedAt, detail: false });
    }
  }

  /** The event's own endpoint answered, for a read that started at `fetchedAt`. */
  setDetail(event: SheltuhEvent, fetchedAt: number): void {
    const existing = this.entries.get(event.slug);
    if (existing && existing.fetchedAt > fetchedAt) return;
    this.entries.set(event.slug, { event, fetchedAt, detail: true });
  }

  /** It should be read again: a list's copy, or a detail older than REVALIDATE_AFTER_MS. */
  isStale(entry: CachedEvent): boolean {
    return !entry.detail || this.now() - entry.fetchedAt >= REVALIDATE_AFTER_MS;
  }

  clear(): void {
    this.entries.clear();
  }
}

/** The app's one cache, for this run of the app. */
export const eventCache = new EventCache();
