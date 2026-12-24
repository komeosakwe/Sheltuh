import type { useRouter } from "expo-router";
import { withRef } from "~/fan/checkout-link";
import { selectionTotals } from "~/fan/checkout/selection";
import {
  getTicketBuyerTotalCents,
  isGroupTicket,
  promoDiscountCents,
  quickBuyHref,
  withPromoPrices,
  type CheckoutSeatsInput,
  type PromoCodeLookup,
  type Quantities,
  type SheltuhEvent,
  type TicketType,
} from "~/shared";
import { siteUrl } from "~/ui/legal";
import type { CheckoutLine } from "~/api/checkout";

/**
 * What the event page hands the checkout screen (docs/design/app-fan-b4.md §6.2: "It reads the draft"): the event as
 * the page had it, what was chosen, and the tracking code. In memory only, never in route params (the screen takes
 * none), and dropped when the checkout closes.
 */

/** One chosen seat, as the in-app seat map hands it over: the seat's id, its tier, and its label to show. */
export interface ChosenSeat {
  seatId: string;
  /** The seated ticket type (tier) the seat is sold as. */
  ticketTypeId: string;
  /** "Stalls · Row F · Seat 12" (lib/seating/format formatSeatLine), shown before the order exists. */
  label?: string;
}

/**
 * A reserved-seating selection (the seat map's hand-over): the map version the seats were chosen on and the seats, at
 * most 10 (POST …/checkout `seats`: CheckoutSeatsInput; a different map version is a 409 the screen reports).
 */
export interface SeatsSelection {
  mapVersion: number;
  seats: readonly ChosenSeat[];
}

/** What Checkout hands on (BuyBar's CheckoutSelection, plus seats from the seat map). Never a price. */
export interface DraftSelection {
  eventId: string;
  /** General admission: ticket type id → how many (each above 0). */
  quantities: Quantities;
  seats?: SeatsSelection;
  /** The promo code in use, with the server's prices for it. */
  promo?: PromoCodeLookup;
}

/** The event fields the checkout shows: its block, the refund line, and the names and prices of what was chosen. */
export type DraftEvent = Pick<
  SheltuhEvent,
  | "id"
  | "slug"
  | "title"
  | "startsAt"
  | "endsAt"
  | "timeZone"
  | "state"
  | "venueName"
  | "suburb"
  | "imageUrl"
  | "imageFocus"
  | "poster"
  | "refundPolicy"
  | "refundDays"
  | "ticketTypes"
>;

export interface CheckoutDraft {
  event: DraftEvent;
  quantities: Quantities;
  seats?: SeatsSelection;
  promo?: PromoCodeLookup;
  /** The event's tracking-link code the fan arrived with (attribution only). */
  trackingCode?: string;
  /** The web's checkout for this event (with `?ref=`), opened when paying in the app is switched off (503). */
  webCheckoutUrl: string;
}

let current: CheckoutDraft | null = null;

export const checkoutDraft = {
  get(): CheckoutDraft | null {
    return current;
  },
  set(draft: CheckoutDraft): void {
    current = draft;
  },
  clear(): void {
    current = null;
    opening = null;
  },
};

/**
 * A checkout on its way to the screen (when openNativeCheckout pushed it), until the screen is up (checkoutOpened), the
 * draft is dropped, or OPEN_GUARD_MS have gone (the screen never came). A double tap's second press opens nothing, so
 * two checkouts never stack (the route is also `dangerouslySingular`: src/app/(fan)/_layout.tsx).
 */
let opening: number | null = null;
export const OPEN_GUARD_MS = 1_500;

/** The checkout screen is up: Checkout can open one again. */
export function checkoutOpened(): void {
  opening = null;
}

/** The most seats one checkout can hold (CheckoutSeatsInput: 1 to 10). */
export const MAX_SEATS = 10;

/** Where the native checkout opens. */
export const CHECKOUT_ROUTE = "/checkout";

/**
 * Checkout from the event page (BuyBar's onCheckout, and the seat map's): keeps the draft and opens the checkout
 * screen. Resolves at once (BuyBar's button isn't busy: the screen is instant). The sign-in and email gates are the
 * screen's own, at Pay, so a selection survives them. A second call while one is on its way does nothing (a double tap).
 */
export async function openNativeCheckout(router: Pick<ReturnType<typeof useRouter>, "push">, event: SheltuhEvent, selection: DraftSelection, trackingCode?: string | null): Promise<void> {
  const now = Date.now();
  if (opening !== null && now - opening < OPEN_GUARD_MS) return;
  opening = now;
  const quantities = Object.fromEntries(Object.entries(selection.quantities).filter(([, quantity]) => quantity > 0));
  const seats = selection.seats && selection.seats.seats.length > 0 ? { mapVersion: selection.seats.mapVersion, seats: selection.seats.seats.slice(0, MAX_SEATS) } : undefined;
  checkoutDraft.set({
    event: {
      id: event.id,
      slug: event.slug,
      title: event.title,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      timeZone: event.timeZone,
      state: event.state,
      venueName: event.venueName,
      suburb: event.suburb,
      imageUrl: event.imageUrl,
      imageFocus: event.imageFocus,
      poster: event.poster,
      refundPolicy: event.refundPolicy,
      refundDays: event.refundDays,
      ticketTypes: event.ticketTypes,
    },
    quantities,
    ...(seats ? { seats } : {}),
    ...(selection.promo ? { promo: selection.promo } : {}),
    ...(trackingCode ? { trackingCode } : {}),
    webCheckoutUrl: withRef(siteUrl(""), quickBuyHref(event), trackingCode ?? null),
  });
  router.push(CHECKOUT_ROUTE);
}

/** The draft's general admission lines, as POST …/checkout takes them (ids and counts: the server prices them). */
export function draftLines(draft: CheckoutDraft): CheckoutLine[] {
  return draft.event.ticketTypes
    .filter((ticket) => (draft.quantities[ticket.id] ?? 0) > 0)
    .map((ticket) => ({ ticketTypeId: ticket.id, quantity: draft.quantities[ticket.id] ?? 0 }));
}

/** The draft's seats, as POST …/checkout takes them. */
export function draftSeats(draft: CheckoutDraft): CheckoutSeatsInput | undefined {
  return draft.seats ? { mapVersion: draft.seats.mapVersion, seatIds: draft.seats.seats.map((seat) => seat.seatId) } : undefined;
}

/** The promo code POST …/checkout takes: only one that makes these tickets cheaper (the server refuses any other). */
export function draftPromoCode(draft: CheckoutDraft): string | undefined {
  if (!draft.promo) return undefined;
  const full = draft.event.ticketTypes;
  return promoDiscountCents(full, withPromoPrices(full, draft.promo), draft.quantities) > 0 ? draft.promo.code : undefined;
}

/** One line of the order summary, before or after the order exists. */
export interface SummaryLine {
  key: string;
  name: string;
  quantity: number;
  /** One, all-inclusive (0: free). */
  unitTotalCents: number;
  lineTotalCents: number;
  /** A group ticket's people each. */
  admits?: number;
  /** Seat labels, when there are some. */
  seats?: string[];
  /** The booking fee inside `lineTotalCents`, when it's known (the draft's own figures: lib/fees.ts). */
  feeCents?: number;
  /** What the promo code takes off this line, when it's known (the draft's own figures). */
  discountCents?: number;
  /** The server's word on whether the line's amounts include a booking fee (its `…/payment` lines). */
  buyerPaysFee?: boolean;
}

export interface SummaryFigures {
  lines: SummaryLine[];
  totalCents: number;
  buyerFeeCents: number;
  /** The promo code the amounts already allow for. */
  promoCode?: string;
}

/** Each chosen type's count, at the promo code's price: general admission's quantities and seats counted by tier. */
function chosenCounts(draft: CheckoutDraft): Map<TicketType, { quantity: number; seats: string[] }> {
  const counts = new Map<TicketType, { quantity: number; seats: string[] }>();
  for (const ticket of withPromoPrices(draft.event.ticketTypes, draft.promo ?? null)) {
    const quantity = draft.quantities[ticket.id] ?? 0;
    const seats = (draft.seats?.seats ?? []).filter((seat) => seat.ticketTypeId === ticket.id);
    if (quantity + seats.length > 0) {
      counts.set(ticket, { quantity: quantity + seats.length, seats: seats.flatMap((seat) => (seat.label ? [seat.label] : [])) });
    }
  }
  return counts;
}

/**
 * The summary before the order exists: the buy panel's own figures (checkout/selection.ts selectionTotals, over the
 * shared lib/fees.ts the server prices with), so the screen opens on the total the panel's button said. Once the
 * server has answered, its summary replaces this, and the sheet's button only ever says the server's total.
 */
export function draftFigures(draft: CheckoutDraft): SummaryFigures {
  const counts = [...chosenCounts(draft)];
  const discounts = counts.map(([ticket, { quantity }]) => promoDiscountCents(draft.event.ticketTypes.filter((full) => full.id === ticket.id), [ticket], { [ticket.id]: quantity }));
  const lines = counts.map(([ticket, { quantity, seats }], index) => ({
    key: ticket.id,
    name: ticket.name,
    quantity,
    unitTotalCents: getTicketBuyerTotalCents(ticket),
    lineTotalCents: selectionTotals([ticket], { [ticket.id]: quantity }).totalCents,
    feeCents: selectionTotals([ticket], { [ticket.id]: quantity }).buyerFeeCents,
    ...(discounts[index] ? { discountCents: discounts[index] } : {}),
    ...(isGroupTicket(ticket) && ticket.admits ? { admits: ticket.admits } : {}),
    ...(seats.length > 0 ? { seats } : {}),
  }));
  const all = selectionTotals(
    counts.map(([ticket]) => ticket),
    Object.fromEntries(counts.map(([ticket, { quantity }]) => [ticket.id, quantity])),
  );
  const promoCode = draftPromoCode(draft);
  return { lines, totalCents: all.totalCents, buyerFeeCents: all.buyerFeeCents, ...(promoCode ? { promoCode } : {}) };
}

/** Nothing was chosen (a stale draft): the screen closes. */
export function isEmptyDraft(draft: CheckoutDraft): boolean {
  return chosenCounts(draft).size === 0;
}
