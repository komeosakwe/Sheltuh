import { checkoutErrorCode, checkoutOrderId, getMyTickets } from "~/api/checkout";
import { ApiError, SignInNotRenewedError, type ApiClient } from "~/api/client";
import type { CheckoutResult, MyTicketOrderItem } from "~/shared";
import type { DraftEvent, SummaryFigures } from "./checkout-draft";

/**
 * Booking free tickets without booking them twice. The server makes a new order for every free checkout it gets (it
 * reads the Idempotency-Key for paid ones), so an answer that's lost on the way back can't simply be asked for again:
 * one ticket would be booked twice, four would be refused as over the limit, and the buyer's own seats would be "taken".
 *
 * So the account's orders are read (GET /api/me/tickets) just before the request, and again when its answer is lost.
 * An order for this event that wasn't there before, with these tickets, is the booking. With none, or any doubt, it's
 * `unknown`: the screen says so and to check Tickets, and the next press looks again before it sends anything.
 */

/** How long one look at the account's tickets may take; and after a lost answer, how often and how many times. */
export const FREE_CHECK = { timeoutMs: 5_000, everyMs: 2_000, tries: 3 } as const;
/** The account's upcoming tickets are read this many pages deep at most (soonest first). */
const MAX_PAGES = 10;

export type FreeBooking =
  /** The server's own answer. */
  | { kind: "answered"; result: CheckoutResult }
  /** The answer was lost, now or on an earlier press, and the booking is in the account's tickets. */
  | { kind: "booked"; orderId: string }
  /** It may have been booked: not known. */
  | { kind: "unknown" };

/** What was asked for, to know its order by. */
interface Basket {
  event: Pick<DraftEvent, "slug" | "title" | "startsAt">;
  people: number;
  /** The one ticket type's name; undefined with several (as MyTicketOrderItem). */
  ticketTypeName: string | undefined;
}

/** A request whose answer was lost: what it asked for, and the event's orders before it (null: couldn't be read). */
interface Lost {
  basket: Basket;
  before: ReadonlySet<string> | null;
}

/** By account and event, for the run of the app: closing the checkout doesn't forget that a booking may be there. */
const lost = new Map<string, Lost>();

export const lostFreeBookings = { clearAll: () => lost.clear() };

function basketOf(event: DraftEvent, figures: SummaryFigures): Basket {
  const [only] = figures.lines;
  return {
    event,
    people: figures.lines.reduce((sum, line) => sum + line.quantity * (line.admits ?? 1), 0),
    ticketTypeName: figures.lines.length === 1 ? only?.name : undefined,
  };
}

function isForEvent(order: MyTicketOrderItem, event: Basket["event"]): boolean {
  return order.eventSlug !== undefined ? order.eventSlug === event.slug : order.eventTitle === event.title;
}

function isBasket(order: MyTicketOrderItem, basket: Basket): boolean {
  return order.status === "paid" && order.totalCents === 0 && order.ticketCount === basket.people && order.ticketTypeName === basket.ticketTypeName;
}

/**
 * The account's orders for `event`, all of them; `null` when they can't be read in full. Throws only with no answer at
 * all (ApiError 0): nothing else would get through either.
 */
async function ordersFor(api: ApiClient, event: Basket["event"]): Promise<MyTicketOrderItem[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FREE_CHECK.timeoutMs);
  try {
    const orders: MyTicketOrderItem[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const { items, nextCursor } = await getMyTickets(api, { cursor, signal: controller.signal });
      for (const item of items) if (item.kind === "order" && isForEvent(item, event)) orders.push(item);
      // Upcoming ones come first; a booking made now is one of them.
      if (!nextCursor || items.some((item) => item.section === "past")) return orders;
      cursor = nextCursor;
    }
    return null;
  } catch (err) {
    if (err instanceof ApiError && err.status === 0) throw err;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Whether a failed request may still have booked the tickets: no answer, or one that isn't the API's own refusal. */
export function mayHaveBooked(err: unknown): boolean {
  // The account's token couldn't be had: never sent.
  if (err instanceof SignInNotRenewedError) return false;
  if (!(err instanceof ApiError)) return true;
  if (err.status === 0 || err.status === 408) return true;
  const code = checkoutErrorCode(err);
  if (err.status === 409) return code === "checkout_in_progress" || code === "checkout_completed";
  // The API's own 503 is a refusal; a gateway's isn't the API's.
  return err.status >= 500 && (err.status !== 503 || err.bodyMissing);
}

type Look = { kind: "booked"; orderId: string } | { kind: "none" } | { kind: "doubt" };

/** What's new for the event since the lost request: its booking, nothing, or something that can't be told apart. */
function look(orders: readonly MyTicketOrderItem[], { basket, before }: Lost): Look {
  // Not known what was there before: any order for the event could be an older one.
  if (before === null) return { kind: orders.length === 0 ? "none" : "doubt" };
  const added = orders.filter((order) => !before.has(order.orderId));
  const [only] = added;
  if (!only) return { kind: "none" };
  return added.length === 1 && isBasket(only, basket) ? { kind: "booked", orderId: only.orderId } : { kind: "doubt" };
}

const idsOf = (orders: readonly MyTicketOrderItem[]): ReadonlySet<string> => new Set(orders.map((order) => order.orderId));
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Books a free basket with `send` (POST …/checkout, once): see the top of this file. Rejects as `send` does when the
 * tickets certainly weren't booked, and with ApiError 0 when there's no connection to begin with (nothing was sent).
 */
export async function bookFree(
  api: ApiClient,
  { account, eventId, event, figures }: { account: string; eventId: string; event: DraftEvent; figures: SummaryFigures },
  send: () => Promise<CheckoutResult>,
): Promise<FreeBooking> {
  const key = `${account}:${eventId}`;
  const earlier = lost.get(key);
  let orders: MyTicketOrderItem[] | null;
  try {
    orders = await ordersFor(api, event);
  } catch (err) {
    if (earlier) return { kind: "unknown" };
    throw err;
  }
  if (earlier) {
    if (!orders) return { kind: "unknown" };
    const found = look(orders, earlier);
    if (found.kind === "booked") {
      lost.delete(key);
      return found;
    }
    if (found.kind === "doubt") {
      // Told to check Tickets, where these are: pressing again after that is the buyer's own decision.
      lost.set(key, { ...earlier, before: idsOf(orders) });
      return { kind: "unknown" };
    }
  }

  const mine: Lost = { basket: basketOf(event, figures), before: orders && idsOf(orders) };
  lost.set(key, mine);
  try {
    const result = await send();
    if ("status" in result || checkoutOrderId(result)) {
      lost.delete(key);
      return { kind: "answered", result };
    }
  } catch (err) {
    if (!mayHaveBooked(err)) {
      lost.delete(key);
      throw err;
    }
  }

  for (let attempt = 1; mine.before !== null && attempt <= FREE_CHECK.tries; attempt += 1) {
    if (attempt > 1) await sleep(FREE_CHECK.everyMs);
    const after = await ordersFor(api, event).catch(() => null);
    const found = after && look(after, mine);
    if (found?.kind === "booked") {
      lost.delete(key);
      return found;
    }
  }
  return { kind: "unknown" };
}
