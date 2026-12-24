import {
  calculateOrderSummary,
  formatAud,
  formatAudExact,
  isGroupTicket,
  opensWhenText,
  peopleFor,
  stepperLimit,
  sumOrderSummaries,
  type OrderSummary,
  type PromoCodeLookup,
  type Quantities,
  type StepperLimit,
  type TicketType,
} from "~/shared";
import { TICKETS_IN_BASKETS, ticketsHeld } from "../tickets-held";
import { checkoutLook, PRESELECT_SINGLE } from "./options";

/**
 * The buy panel's selection (docs/design/app-fan-b4.md §5.2): how many of each general admission ticket type the
 * buyer has chosen, keyed by ticket type id, and every word and figure the panel shows or says about it. Pure: the
 * limits are the web selector's (the shared lib/ticket-limits stepperLimit), the money is lib/fees.ts's, and the
 * announcements are the web selector's words (components/TicketSelector.tsx; §7.1).
 */

/** What Checkout hands on: the event and the quantities chosen (each above 0). Never a price: the server prices it. */
export interface CheckoutSelection {
  eventId: string;
  quantities: Quantities;
  /** The promo code in use, when it makes these tickets cheaper, with the server's prices for it. */
  promo?: PromoCodeLookup;
}

/** Said when Checkout is pressed with nothing chosen (focus moves to the first on-sale row's +). */
export const CHOOSE_FIRST_MESSAGE = "Choose a ticket first.";

/**
 * Can be chosen in the panel: not sold out, not waiting for the tier above to sell out, not seated, and not all in
 * other people's checkouts right now (ticketsHeld).
 */
export function isOnSale(ticket: TicketType): boolean {
  return ticket.soldOut !== true && !ticket.opensAfter && !ticket.seated && !ticketsHeld(ticket);
}

/** Why a type that's no longer on sale can't stay chosen (said when a reload drops it). */
function notOnSaleReason(ticket: TicketType): string {
  const opens = ticket.soldOut === true ? null : opensWhenText(ticket);
  if (opens) return `${opens}.`;
  return ticket.soldOut !== true && ticketsHeld(ticket) ? TICKETS_IN_BASKETS : "Sold out.";
}

/**
 * How many of `ticket` `quantities` can hold, and why no more: the shared stepperLimit (a paid type's own limit; a
 * free type's room under the free-ticket cap across every free type). A type that isn't on sale holds none.
 */
export function selectionLimit(ticket: TicketType, ticketTypes: TicketType[], quantities: Quantities): StepperLimit {
  if (!isOnSale(ticket)) return { cap: 0, reason: notOnSaleReason(ticket) };
  const limit = stepperLimit(ticket, ticketTypes, quantities);
  return { cap: Math.max(0, limit.cap), reason: limit.reason };
}

/**
 * Where the panel starts (§0 P1): 1 of the only type on sale when exactly one is (and it has room), so Checkout is
 * live at once; otherwise nothing chosen.
 */
export function initialQuantities(ticketTypes: TicketType[], preselectSingle: boolean = PRESELECT_SINGLE): Quantities {
  const onSale = ticketTypes.filter(isOnSale);
  const [only] = onSale;
  if (!preselectSingle || onSale.length !== 1 || !only) return {};
  return selectionLimit(only, ticketTypes, {}).cap > 0 ? { [only.id]: 1 } : {};
}

/** How many tickets are chosen, counting a group as one (what the steppers show). */
export function chosenCount(quantities: Quantities): number {
  return Object.values(quantities).reduce((n, quantity) => n + quantity, 0);
}

/** The selection's money (lib/fees.ts, per line then summed) and the people it admits (groups count their people). */
export interface SelectionTotals extends OrderSummary {
  people: number;
}

export function selectionTotals(ticketTypes: TicketType[], quantities: Quantities): SelectionTotals {
  const summary = sumOrderSummaries(
    ticketTypes.map((ticket) => calculateOrderSummary(ticket.priceCents, quantities[ticket.id] ?? 0, ticket.feePolicy)),
  );
  const people = ticketTypes.reduce((n, ticket) => n + peopleFor(ticket, quantities[ticket.id] ?? 0), 0);
  return { ...summary, people };
}

/** A count as a screen reader says it: "2", or for a group ticket "1 group" / "2 groups". */
export function quantityWords(ticket: TicketType, quantity: number): string {
  if (!isGroupTicket(ticket)) return String(quantity);
  return `${quantity} ${quantity === 1 ? "group" : "groups"}`;
}

/** "Early × 1, Group of 4 × 1 group": what the order holds, in the event's order. */
export function orderWords(ticketTypes: TicketType[], quantities: Quantities): string {
  return ticketTypes
    .filter((ticket) => (quantities[ticket.id] ?? 0) > 0)
    .map((ticket) => {
      const units = quantities[ticket.id] ?? 0;
      return `${ticket.name} × ${units}${isGroupTicket(ticket) ? (units === 1 ? " group" : " groups") : ""}`;
    })
    .join(", ");
}

/**
 * "Total A$51.88 incl. booking fees." or "Total: Free.": exactly the web selector's words (components/TicketSelector.tsx,
 * `formatAud`, the same when the host absorbs the fee), so a screen-reader user hears the same total on both.
 */
export function totalWords(totals: OrderSummary): string {
  if (totals.totalCents === 0) return "Total: Free.";
  return `Total ${formatAud(totals.totalCents)} incl. booking fees.`;
}

/** The line above Checkout, once something is chosen: the fee stated once, as an inclusion, never added on. */
export function feeInclusionLine(totals: Pick<OrderSummary, "buyerFeeCents">): string {
  return totals.buyerFeeCents > 0 ? `Includes ${formatAudExact(totals.buyerFeeCents)} in booking fees.` : "No booking fee.";
}

/** Shown under Checkout while it opens the web's checkout (checkoutLook.opensWeb), where the buyer chooses again. */
export const CHOOSE_AGAIN_ON_WEB = "You’ll choose tickets again on sheltuh.com.au.";

/**
 * The panel's one orange button: the total is the button (§1.1, §5.3). While Checkout opens the web's checkout
 * (`opensWeb`), whose selection starts afresh, it's plain "Checkout": the total can't carry over, so the button
 * doesn't promise it (the page shows CHOOSE_AGAIN_ON_WEB under it).
 */
export function checkoutButton(
  ticketTypes: TicketType[],
  quantities: Quantities,
  opensWeb: boolean = checkoutLook.opensWeb,
): { label: string; hint: string } {
  if (chosenCount(quantities) === 0) return { label: "Checkout", hint: "Choose tickets first" };
  const totals = selectionTotals(ticketTypes, quantities);
  if (opensWeb) return { label: "Checkout", hint: `${feeInclusionLine(totals)} Opens checkout in a browser` };
  const hint = `${feeInclusionLine(totals)} Opens checkout`;
  if (totals.totalCents === 0) return { label: "Checkout · Free", hint };
  return { label: `Checkout · ${formatAudExact(totals.totalCents)}`, hint };
}

/** The result of a press on a stepper: the new quantities (null when nothing changed) and what to say. */
export interface StepResult {
  quantities: Quantities | null;
  announcement: string;
}

/**
 * Sets `ticket` to `value` in `quantities`, within its limit, and words the change as the web selector does (§7.1).
 * A press at a limit changes nothing: at the top it says why ("Early: 8. Up to 8 per booking."), at 0 the count.
 */
export function stepTo(ticket: TicketType, ticketTypes: TicketType[], quantities: Quantities, value: number): StepResult {
  const current = quantities[ticket.id] ?? 0;
  const { cap, reason } = selectionLimit(ticket, ticketTypes, quantities);
  const clamped = Math.max(0, Math.min(value, cap));
  if (clamped === current) {
    const words = `${ticket.name}: ${quantityWords(ticket, current)}.`;
    return { quantities: null, announcement: value > current ? `${words} ${reason}` : words };
  }
  const next: Quantities = { ...quantities, [ticket.id]: clamped };
  if (clamped === 0) delete next[ticket.id];
  const total = totalWords(selectionTotals(ticketTypes, next));
  const chosenTypes = ticketTypes.filter((type) => (next[type.id] ?? 0) > 0).length;
  const what =
    chosenTypes > 1
      ? `${clamped > current ? "Added" : "Removed"} ${Math.abs(clamped - current)} ${ticket.name}. Your order: ${orderWords(ticketTypes, next)}. ${total}`
      : chosenTypes === 0
        ? `${ticket.name}: 0. No tickets chosen.`
        : `${ticket.name}: ${quantityWords(ticket, clamped)}. ${total}`;
  const after = selectionLimit(ticket, ticketTypes, next);
  const reachedLimit = clamped > current && clamped >= after.cap;
  return { quantities: next, announcement: reachedLimit ? `${what} ${after.reason}` : what };
}

/** A count a reload lowered, and why. */
export interface Lowered {
  ticket: TicketType;
  count: number;
  reason: string;
}

/**
 * `quantities` held to the reloaded event's limits (§5.2: pull to refresh, foreground, back from checkout): each type
 * within its new cap, in the event's order (so the free-ticket cap counts the types above first); a type that's gone
 * from the event is dropped quietly. `lowered` lists each count that went down, for "{name}: now {n}. {reason}".
 */
export function clampQuantities(ticketTypes: TicketType[], quantities: Quantities): { quantities: Quantities; lowered: Lowered[] } {
  const next: Quantities = {};
  const lowered: Lowered[] = [];
  for (const ticket of ticketTypes) {
    const wanted = quantities[ticket.id] ?? 0;
    if (wanted <= 0) continue;
    const { cap, reason } = selectionLimit(ticket, ticketTypes, next);
    const count = Math.min(wanted, cap);
    if (count > 0) next[ticket.id] = count;
    if (count < wanted) lowered.push({ ticket, count, reason });
  }
  return { quantities: next, lowered };
}

/** "Early: now 3. Only 3 left.": a count a reload lowered (said politely). */
export function loweredWords({ ticket, count, reason }: Lowered): string {
  return `${ticket.name}: now ${quantityWords(ticket, count)}. ${reason}`;
}

/** The selection Checkout hands on: the chosen types alone. */
export function checkoutSelection(eventId: string, quantities: Quantities): CheckoutSelection {
  return { eventId, quantities: Object.fromEntries(Object.entries(quantities).filter(([, quantity]) => quantity > 0)) };
}
