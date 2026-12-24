import { getMyTickets } from "~/api/checkout";
import type { ApiClient } from "~/api/client";
import type { ListPage } from "~/api/profile";
import type { MyTicketItem } from "~/shared";

/** An event the account went to, as its own ticket says it. */
export type BeenToTicket = MyTicketItem & { eventSlug: string; eventStartsAt: string };

/** How many pages of tickets one read goes through (the upcoming ones come first), before it offers the rest. */
export const BEEN_TO_TICKET_PAGES = 5;

/** Been to's own rule (GET /me/been-to): a ticket scanned at the door, for an event that's over and still on the site. */
function wasThere(item: MyTicketItem, now: number): item is BeenToTicket {
  if (item.section !== "past" || !item.eventListed || !item.eventSlug || !item.eventStartsAt) return false;
  if (Date.parse(item.eventEndsAt ?? item.eventStartsAt) > now) return false;
  return item.kind === "order" ? item.status === "paid" && item.checkedInCount > 0 : item.status === "valid" && item.checkedInAt !== undefined;
}

/**
 * Been to from the account's tickets (GET /me/tickets), for a server that has no GET /me/been-to yet: the past events a
 * ticket of theirs was scanned into, each once, latest first.
 */
export async function beenToFromTickets(api: ApiClient, cursor: string | null, signal: AbortSignal, now = Date.now()): Promise<ListPage<BeenToTicket>> {
  const events = new Map<string, BeenToTicket>();
  let next = cursor;
  for (let page = 0; page < BEEN_TO_TICKET_PAGES; page += 1) {
    const read = await getMyTickets(api, { ...(next ? { cursor: next } : {}), signal });
    for (const item of read.items) if (wasThere(item, now) && !events.has(item.eventSlug)) events.set(item.eventSlug, item);
    next = read.nextCursor ?? null;
    if (next === null || events.size > 0) break;
  }
  return { items: [...events.values()], nextCursor: next };
}
