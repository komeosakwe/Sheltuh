/**
 * Events whose tickets on sale are known to differ from the CDN's copy: a checkout was refused as they'd changed
 * (`tickets_held`, `ticket_locked`), or the buyer's own checkout ended (what it held is free again, or it's bought).
 * The event is then read past that copy (useEvent.ts), as the web does (LiveEventDetails' refresh), so the buyer
 * chooses from what can be booked now. By slug, in memory only.
 */

/** The longest the CDN keeps an event's copy (PUBLIC_EVENT_CACHE_CONTROL: 15 s, then up to 45 s while it asks again). */
export const FRESH_FOR_MS = 60_000;

interface Change {
  at: number;
  /** What the event waits for before it's read: a checkout being cancelled still holds its tickets. */
  released: Promise<void>;
}

const changes = new Map<string, Change>();

export const saleChanged = {
  /** `released`: the buyer's own checkout letting its tickets go, when one is. */
  mark(slug: string, released: Promise<void> = Promise.resolve()): void {
    const change: Change = { at: Date.now(), released };
    change.released = released.then(() => {
      change.at = Date.now();
    });
    changes.set(slug, change);
  },
  /** Within FRESH_FOR_MS of a change: a shared copy may still be from before it. */
  recently(slug: string): boolean {
    const change = changes.get(slug);
    if (!change) return false;
    if (Date.now() - change.at < FRESH_FOR_MS) return true;
    changes.delete(slug);
    return false;
  },
  async settled(slug: string): Promise<void> {
    await changes.get(slug)?.released;
  },
  /** Every event's (tests). */
  clearAll(): void {
    changes.clear();
  },
};
