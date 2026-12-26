/**
 * This phone's own changes to an account's going, by event, for the reads after them (the event page, back from
 * checkout). As the web's lib/api/going.ts: the public counts are shared at the CDN for at most a minute, so for that
 * long after a change their path carries when it was, and the CDN reads them fresh (the server ignores it). In
 * memory only.
 */

/** The longest the CDN keeps a count (lib/server/handlers/going.ts). */
const SHARED_FOR_MS = 60_000;

const changedAt = new Map<string, number>();
const underWay = new Map<string, Set<Promise<unknown>>>();

export const ownGoing = {
  /** Runs a change, noting when: after a failure too, since it may have gone through. */
  async change<T>(eventId: string, change: () => Promise<T>): Promise<T> {
    const running = change();
    const all = underWay.get(eventId) ?? new Set();
    underWay.set(eventId, all.add(running));
    try {
      return await running;
    } finally {
      changedAt.set(eventId, Date.now());
      all.delete(running);
      if (all.size === 0) underWay.delete(eventId);
    }
  },
  /** Once the changes under way have their answers (checkout's "Show me as going" may still be going out). */
  async settled(eventId: string): Promise<void> {
    await Promise.allSettled(underWay.get(eventId) ?? []);
  },
  /** A count's path, past the CDN's copy for a minute after a change here. */
  countPath(path: string, eventId: string): string {
    const at = changedAt.get(eventId);
    return at !== undefined && Date.now() - at < SHARED_FOR_MS ? `${path}?changed=${at}` : path;
  },
  /** Every event's (tests). */
  clearAll(): void {
    changedAt.clear();
    underWay.clear();
  },
};
