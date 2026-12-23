import { checkoutAttempts, checkoutErrorCode, checkoutOrderId, getMyTickets } from "~/api/checkout";
import { ApiError, SignInNotRenewedError, type ApiClient } from "~/api/client";
import type { CheckoutResult, MyTicketOrderItem } from "~/shared";
import type { DraftEvent, SummaryFigures } from "./checkout-draft";
import type { LostBooking, LostBookings } from "./lost-bookings";

/**
 * Booking free tickets without booking them twice. The server makes a new order for every free checkout it gets (it
 * reads the Idempotency-Key for paid ones), so an answer that's lost on the way back can't simply be asked for again:
 * one ticket would be booked twice, four would be refused as over the limit, and the buyer's own seats would be "taken".
 *
 * So the account's orders are read (GET /api/me/tickets) just before the request, and again when its answer is lost.
 * An order for this event that wasn't there before, with these tickets, is the booking. With none, or any doubt, it's
 * `unknown`: the screen says so and to check Tickets, and the next press looks again before it sends anything, even
 * after a restart (lost-bookings.ts). If that look can't read them, it's `unchecked`: sending them to Tickets is no
 * help then, so they're asked to try again soon.
 *
 * A booking found that late is only this press's when the same tickets and seats are asked for on the same checkout:
 * trying again. With other tickets, or a checkout opened since (the buyer may have seen the booking in Tickets, and
 * want another), it's `already`: they're told what they have, nothing is sent, and one more press books these too.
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
  /** Tickets for this event are there from before this press: how many the account holds. Nothing was sent. */
  | { kind: "already"; have: number }
  /** An earlier press may have booked, and the account's tickets can't be read to see. Nothing was sent. */
  | { kind: "unchecked" }
  /** It may have been booked: not known. */
  | { kind: "unknown" };

type EventFields = Pick<DraftEvent, "slug" | "title">;

/** The basket exactly, to tell a second try from a different one: each ticket type's count, and the seats. */
function askedFor(figures: SummaryFigures, seatIds: readonly string[]): string {
  return JSON.stringify([figures.lines.map((line) => `${line.key}:${line.quantity}`).sort(), [...seatIds].sort()]);
}

function isForEvent(order: MyTicketOrderItem, event: EventFields): boolean {
  return order.eventSlug !== undefined ? order.eventSlug === event.slug : order.eventTitle === event.title;
}

function isBasket(order: MyTicketOrderItem, asked: LostBooking): boolean {
  return order.status === "paid" && order.totalCents === 0 && order.ticketCount === asked.people && order.ticketTypeName === asked.ticketTypeName;
}

/**
 * The account's orders for `event`, all of them; `null` when they can't be read in full. Throws only with no answer at
 * all (ApiError 0): nothing else would get through either.
 */
async function ordersFor(api: ApiClient, event: EventFields): Promise<MyTicketOrderItem[] | null> {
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
function look(orders: readonly MyTicketOrderItem[], lost: LostBooking): Look {
  // Not known what was there before: any order for the event could be an older one.
  if (lost.before === null) return { kind: orders.length === 0 ? "none" : "doubt" };
  const before = new Set(lost.before);
  const added = orders.filter((order) => !before.has(order.orderId));
  const [only] = added;
  if (!only) return { kind: "none" };
  return added.length === 1 && !lost.unsure && isBasket(only, lost) ? { kind: "booked", orderId: only.orderId } : { kind: "doubt" };
}

const idsOf = (orders: readonly MyTicketOrderItem[]) => orders.map((order) => order.orderId);
const heldIn = (orders: readonly MyTicketOrderItem[]) => orders.reduce((sum, order) => sum + (order.status === "paid" ? order.heldCount : 0), 0);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface FreeRequest {
  account: string;
  eventId: string;
  event: DraftEvent;
  figures: SummaryFigures;
  seatIds: readonly string[];
  /** The checkout screen this is pressed on: a new one each time it's opened. */
  visit: symbol;
}

/**
 * Books a free basket with `send` (POST …/checkout, once): see the top of this file. Rejects as `send` does when the
 * tickets certainly weren't booked, and with ApiError 0 when there's no connection to begin with (nothing was sent).
 */
export async function bookFree(api: ApiClient, lost: LostBookings, request: FreeRequest, send: () => Promise<CheckoutResult>): Promise<FreeBooking> {
  const { account, eventId, event, figures, seatIds, visit } = request;
  const since = lost.epoch();
  // Not kept, or not read, on the disk: this run's memory still has it.
  const keep = (booking: LostBooking) => lost.save(booking, since).catch(() => undefined);
  /** Accounted for. Its Idempotency-Key goes too, so asking for the same again is a new booking to any server. */
  const settle = () => {
    checkoutAttempts.reset(eventId);
    return lost.remove(account, eventId).catch(() => undefined);
  };
  const asked = askedFor(figures, seatIds);
  const earlier = await lost.find(account, eventId).catch(() => undefined);
  let orders: MyTicketOrderItem[] | null;
  try {
    orders = await ordersFor(api, event);
  } catch (err) {
    if (earlier) return { kind: "unchecked" };
    throw err;
  }
  if (earlier) {
    if (!orders) return { kind: "unchecked" };
    const found = look(orders, earlier);
    if (found.kind === "booked" && earlier.asked === asked && earlier.visit === visit) {
      await settle();
      return found;
    }
    if (found.kind !== "none") {
      // Told what they have: pressing again after that is the buyer's own decision.
      if (found.kind === "booked") await settle();
      else {
        checkoutAttempts.reset(eventId);
        await keep({ ...earlier, before: idsOf(orders) });
      }
      const have = heldIn(orders);
      return have > 0 ? { kind: "already", have } : { kind: "unknown" };
    }
  }

  const [only] = figures.lines;
  const people = figures.lines.reduce((sum, line) => sum + line.quantity * (line.admits ?? 1), 0);
  const ticketTypeName = figures.lines.length === 1 ? only?.name : undefined;
  const mine: LostBooking = {
    account,
    eventId,
    asked,
    people,
    ticketTypeName,
    before: orders && idsOf(orders),
    unsure: earlier !== undefined && earlier.people === people && earlier.ticketTypeName === ticketTypeName && (earlier.unsure || earlier.asked !== asked),
    visit,
  };
  // Before it's sent, so it's there if the app is killed waiting.
  await keep(mine);
  try {
    const result = await send();
    if ("status" in result || checkoutOrderId(result)) {
      await settle();
      return { kind: "answered", result };
    }
  } catch (err) {
    if (!mayHaveBooked(err)) {
      // This one's settled; an earlier one still isn't.
      if (earlier) await keep(earlier);
      else await lost.remove(account, eventId).catch(() => undefined);
      throw err;
    }
  }

  for (let attempt = 1; mine.before !== null && !mine.unsure && attempt <= FREE_CHECK.tries; attempt += 1) {
    if (attempt > 1) await sleep(FREE_CHECK.everyMs);
    const after = await ordersFor(api, event).catch(() => null);
    const found = after && look(after, mine);
    if (found?.kind === "booked") {
      await settle();
      return found;
    }
  }
  return { kind: "unknown" };
}
