import { ApiError } from "~/api/client";
import type { CheckoutLine } from "~/api/checkout";
import type { DraftSelection } from "~/fan/checkout/checkout-draft";
import type { Outcome } from "~/fan/checkout/checkout-machine";
import {
  CHECKOUT_PAY_MINUTES,
  formatSeatLine,
  sortSeats,
  speakSeatLine,
  type CancelOrderResult,
  type CheckoutSeatsInput,
  type FlatSeat,
  type Quantities,
  type SeatKind,
} from "~/shared";
import type { SeatModel } from "./model";
import { SEAT_HOLD_MINUTES, takenAtCheckoutMessage } from "./selection";

/**
 * The seat picker's hand-off to the native checkout screen, and what the checkout hands back. In memory only, for the
 * run of the app (like src/fan/checkout/checkout-store.ts): never on disk, never in a route's params. Nothing here is a
 * credential and nothing is a price: the checkout sends `seats` and `lineItems` as they are (CheckoutInput in
 * src/api/checkout.ts) and shows the server's priced summary once the order exists.
 */

/** One chosen seat, for the checkout to list before the server has priced the order. */
export interface SeatCheckoutLine {
  id: string;
  /** "Stalls · Row F · Seat 12" (shown). */
  line: string;
  /** "Stalls, Row F, Seat 12" (said). */
  spoken: string;
  /** Its tier: for grouping only, never for a price. */
  ticketTypeId: string;
  kind: SeatKind;
}

/** What Continue hands the checkout screen for one event. */
export interface SeatCheckoutRequest {
  eventId: string;
  slug: string;
  /** POST /api/events/{eventId}/checkout's `seats`, exactly: the map version they were chosen on, the ids in map order. */
  seats: CheckoutSeatsInput;
  /** A mixed event's general admission beside the seats (they don't count towards the 10 seats); [] otherwise. */
  lineItems: CheckoutLine[];
  /** The chosen seats in the summary's order (section, row, seat). */
  seatLines: SeatCheckoutLine[];
}

/** The request for the chosen seats: ids in map order (the order the API reads them), general admission above 0 only. */
export function seatCheckoutRequest(
  model: Pick<SeatModel, "eventId" | "version" | "byId" | "gaTiers">,
  slug: string,
  selectedIds: readonly string[],
  gaQuantities: Quantities,
): SeatCheckoutRequest {
  const seats = selectedIds
    .map((id) => model.byId.get(id))
    .filter((seat): seat is FlatSeat => seat !== undefined)
    .sort((a, b) => a.position - b.position);
  const lineItems = model.gaTiers
    .filter((tier) => (gaQuantities[tier.id] ?? 0) > 0)
    .map((tier) => ({ ticketTypeId: tier.id, quantity: gaQuantities[tier.id] as number }));
  return {
    eventId: model.eventId,
    slug,
    seats: { mapVersion: model.version, seatIds: seats.map((seat) => seat.id) },
    lineItems,
    seatLines: sortSeats(seats).map((seat) => ({
      id: seat.id,
      line: formatSeatLine(seat),
      spoken: speakSeatLine(seat),
      ticketTypeId: seat.ticketTypeId,
      kind: seat.kind,
    })),
  };
}

/**
 * The one adapter between the picker's request and the native checkout's draft (src/fan/checkout/checkout-draft.ts
 * DraftSelection, which openNativeCheckout takes). The checkout sends `{mapVersion, seatIds}` (CheckoutSeatsInput, the
 * body lib/server/handlers/orders.ts createSeatedCheckout parses) from its ChosenSeat list, so the seats keep the
 * request's map order and every id the request sends; each carries its tier (for the summary's grouping, never a
 * price) and its shown line. General admission beside the seats becomes the draft's quantities.
 */
export function seatDraftSelection(request: SeatCheckoutRequest): DraftSelection {
  const lines = new Map(request.seatLines.map((line) => [line.id, line]));
  return {
    eventId: request.eventId,
    quantities: Object.fromEntries(request.lineItems.map((line) => [line.ticketTypeId, line.quantity])),
    seats: {
      mapVersion: request.seats.mapVersion,
      seats: request.seats.seatIds.map((seatId) => {
        const line = lines.get(seatId);
        // seatCheckoutRequest builds both lists from the same seats, so every id has its line.
        if (!line) throw new Error("A chosen seat has no line.");
        return { seatId, ticketTypeId: line.ticketTypeId, label: line.line };
      }),
    },
  };
}

/**
 * How a seated checkout ended without tickets, as the checkout screen hands it back to the picker (which says it and
 * acts on it). The picker keeps the buyer's seats in every case but `done`.
 */
export type SeatCheckoutReturn =
  /** 409 `seats_unavailable` (body `seatIds`): those seats leave the selection and show as taken. */
  | { kind: "seats_taken"; seatIds: string[] }
  /** 409 `seat_map_changed`: the picker reloads the map; seats no longer on it leave the selection. */
  | { kind: "map_changed" }
  /** 429 `hold_cap` or `rate_limited` (the event's), or `client_rate_limited` (this connection's). Nothing was held. */
  | { kind: "busy"; code: "hold_cap" | "rate_limited" | "client_rate_limited" }
  /** Back from the payment step: POST …/cancel answered `released`. Not charged. */
  | { kind: "released" }
  /** The pay deadline passed (the payment view's `closed`, reason expired): the seats went back. Not charged. */
  | { kind: "expired" }
  /** The cancel didn't get an answer: the hold lapses by itself within SEAT_HOLD_MINUTES. Not charged. */
  | { kind: "release_failed" }
  /** Tickets issued (paid, or a free order): the picker forgets the selection. */
  | { kind: "done" };

/**
 * The picker's return for a seated checkout's error, if it's one the picker handles (the checkout screen shows the
 * rest itself: buyer details, payments off, an ended event).
 */
export function seatReturnFromError(err: unknown): SeatCheckoutReturn | null {
  if (!(err instanceof ApiError)) return null;
  const body = err.body ?? {};
  const code = typeof body.code === "string" ? body.code : undefined;
  if (err.status === 409 && code === "seats_unavailable") {
    const ids = Array.isArray(body.seatIds) ? body.seatIds.filter((id): id is string => typeof id === "string") : [];
    return { kind: "seats_taken", seatIds: ids };
  }
  if (err.status === 409 && (code === "seat_map_changed" || err.fieldErrors?.seatMapVersion)) return { kind: "map_changed" };
  if (err.status === 429 && (code === "hold_cap" || code === "rate_limited" || code === "client_rate_limited")) return { kind: "busy", code };
  return null;
}

/** What the picker hears from a checkout outcome screen: tickets issued, or the pay deadline passed. Null otherwise. */
export function seatReturnFromOutcome(outcome: Outcome): SeatCheckoutReturn | null {
  if (outcome.kind === "done") return { kind: "done" };
  if (outcome.kind === "time_up") return { kind: "expired" };
  return null;
}

/**
 * What the picker hears after Close cancelled the order: `released` (not charged), `paid` (Stripe already had it:
 * tickets, so the picker forgets the seats), or nothing for `processing` (the order may still complete: the picker's
 * own availability read shows those seats as they are). No answer is `release_failed` (the hold lapses by itself).
 */
export function seatReturnFromCancel(result: CancelOrderResult | null): SeatCheckoutReturn | null {
  if (result === null) return { kind: "release_failed" };
  if (result.status === "released") return { kind: "released" };
  if (result.status === "paid") return { kind: "done" };
  return null;
}

export const BUSY_MESSAGE = "A lot of people are checking out for this event right now. Try again in a minute.";
export const CLIENT_BUSY_MESSAGE = "You’ve tried to hold seats a lot in a short time. Wait a few minutes and try again.";
export const MAP_CHANGED_MESSAGE = "The seat map has just been updated. Check your seats, then continue again.";
export const RELEASED_MESSAGE = "You left checkout, so the seats held for you have been released. You weren’t charged.";
export const EXPIRED_MESSAGE = `Your ${CHECKOUT_PAY_MINUTES} minutes to pay ran out, so the seats held for you have been released. You weren’t charged. Check your seats, then continue again.`;
export const RELEASE_FAILED_MESSAGE = `We couldn’t release the seats held for your last checkout just now. They’re released automatically within ${SEAT_HOLD_MINUTES} minutes. You weren’t charged.`;

/** What the picker says for a return (and whether it's an alert: something stopped the buyer). */
export function returnMessage(
  outcome: SeatCheckoutReturn,
  model: Pick<SeatModel, "byId">,
  selectedIds: readonly string[],
): { text: string; alert: boolean } | null {
  switch (outcome.kind) {
    case "seats_taken":
      return { text: takenAtCheckoutMessage(model, selectedIds, outcome.seatIds), alert: true };
    case "map_changed":
      return { text: MAP_CHANGED_MESSAGE, alert: true };
    case "busy":
      return { text: outcome.code === "client_rate_limited" ? CLIENT_BUSY_MESSAGE : BUSY_MESSAGE, alert: true };
    case "released":
      return { text: RELEASED_MESSAGE, alert: false };
    case "expired":
      return { text: EXPIRED_MESSAGE, alert: true };
    case "release_failed":
      return { text: RELEASE_FAILED_MESSAGE, alert: true };
    case "done":
      return null;
  }
}

/** A buyer's seats for one event, kept while they go to checkout and back. */
export interface KeptSeats {
  mapVersion: number;
  selectedIds: string[];
  gaQuantities: Quantities;
}

const requests = new Map<string, SeatCheckoutRequest>();
const returns = new Map<string, SeatCheckoutReturn>();
const kept = new Map<string, KeptSeats>();

export const seatCheckout = {
  /** Continue: the request the checkout screen reads for `eventId` (replacing any earlier one). */
  put(request: SeatCheckoutRequest): void {
    requests.set(request.eventId, request);
  },
  /** The checkout screen reads its request (undefined when there's none: send the buyer back to the picker). */
  get(eventId: string): SeatCheckoutRequest | undefined {
    return requests.get(eventId);
  },
  /** The checkout screen hands back how it ended (it doesn't navigate the picker itself: Back does). */
  finish(eventId: string, outcome: SeatCheckoutReturn): void {
    requests.delete(eventId);
    if (outcome.kind === "done") kept.delete(eventId);
    returns.set(eventId, outcome);
  },
  /** The picker takes the outcome once, as it comes back into view. */
  takeReturn(eventId: string): SeatCheckoutReturn | undefined {
    const outcome = returns.get(eventId);
    returns.delete(eventId);
    return outcome;
  },
  keep(eventId: string, seats: KeptSeats): void {
    kept.set(eventId, seats);
  },
  kept(eventId: string): KeptSeats | undefined {
    return kept.get(eventId);
  },
  /** Every event's (tests, sign-out). */
  clearAll(): void {
    requests.clear();
    returns.clear();
    kept.clear();
  },
};
