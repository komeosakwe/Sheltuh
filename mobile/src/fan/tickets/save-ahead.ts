import { ApiError, type ApiClient } from "~/api/client";
import type { MyTicketItem } from "~/shared";
import { keepsCache, readTicket } from "./read-ticket";
import type { TicketsCache } from "./tickets-cache";
import { itemKey } from "./ticket-view";

/**
 * Saving tickets before they're opened (docs/design/app-fan-b4.md §5.10): as the list loads, the next events' tickets
 * go into the encrypted cache, so their QR codes show at a door with no signal. `freshMs`: a copy saved this
 * recently isn't read again, so coming back to the list asks for nothing. `pauseMs`: how long a 429 without a
 * Retry-After stops it.
 */
export const SAVE_AHEAD = { withinMs: 7 * 24 * 60 * 60_000, most: 5, freshMs: 60 * 60_000, pauseMs: 60_000 } as const;

/** The upcoming tickets still held whose event starts within 7 days (or is on now), soonest first, at most 5. */
export function ticketsAhead(items: readonly MyTicketItem[], now: number): MyTicketItem[] {
  return items
    .flatMap((item) => {
      const held = item.kind === "received" ? item.status === "valid" : item.status === "paid" && item.heldCount > 0;
      const starts = Date.parse(item.eventStartsAt ?? "");
      return held && item.section === "upcoming" && starts - now <= SAVE_AHEAD.withinMs ? [{ item, starts }] : [];
    })
    .sort((a, b) => a.starts - b.starts)
    .slice(0, SAVE_AHEAD.most)
    .map(({ item }) => item);
}

/** The accounts being saved for now: two lists loading at once ask once. */
const saving = new Set<string>();
/** Nothing is asked for before this (epoch ms): the server said too many. */
let pausedUntil = 0;

/**
 * Reads and saves them one at a time. `since` is the cache's epoch when the list was asked for: a sign-out or an
 * account change wipes the cache and moves it on, which stops this and drops an answer still on its way. It's extra to
 * the screen, so a failure is never shown: too many (429) waits out Retry-After, and any other (no connection, signed
 * out) ends this go; the next list load tries again.
 */
export async function saveTicketsAhead(api: ApiClient, account: string, items: readonly MyTicketItem[], cache: TicketsCache, since: number): Promise<void> {
  if (saving.has(account) || Date.now() < pausedUntil) return;
  const ahead = ticketsAhead(items, Date.now());
  if (ahead.length === 0) return;
  saving.add(account);
  try {
    for (const item of ahead) {
      const key = itemKey(item);
      const saved = await cache.readView(account, key);
      if (cache.epoch() !== since) return;
      if (saved && Date.now() - saved.savedAt < SAVE_AHEAD.freshMs) continue;
      try {
        const read = await readTicket(api, item);
        if (read === "pending") continue;
        if (keepsCache(read.view)) await cache.writeView(account, key, read.view, since);
        else await cache.dropView(account, key, since);
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        if (error.status === 429) pausedUntil = Date.now() + (error.retryAfterMs ?? SAVE_AHEAD.pauseMs);
        if (error.status !== 404) return;
        await cache.dropView(account, key, since);
      }
    }
  } finally {
    saving.delete(account);
  }
}

/** For tests: forgets a pause. */
export function forgetSaveAheadPause(): void {
  pausedUntil = 0;
}
