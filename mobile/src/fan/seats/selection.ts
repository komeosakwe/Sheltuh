import {
  CHECKOUT_HOLD_MINUTES,
  CHECKOUT_PAY_MINUTES,
  formatAud,
  formatSeatLine,
  freeTicketsIn,
  MAX_FREE_TICKETS_PER_ORDER,
  MAX_SEATS_PER_ORDER,
  ownLimit,
  opensWhenText,
  ownLimitHint,
  seatOrderSummary,
  sortSeats,
  speakSeatLine,
  type FlatSeat,
  type OrderSummary,
  type Quantities,
  type SeatKind,
  type TicketType,
} from "~/shared";
import { loweredWords } from "../checkout/selection";
import { TICKETS_IN_BASKETS, ticketsHeld } from "../tickets-held";
import { isSeatUnavailable, tierPrice, type SeatModel } from "./model";

/**
 * The seat picker's selection rules (docs/design/seating.md §5.8; the web's components/seating/SeatPicker.tsx): at most
 * MAX_SEATS_PER_ORDER seats, the free-ticket cap shared with a mixed event's general admission, a confirmation before a
 * wheelchair space or companion seat, and seats taken meanwhile dropped with a message. The words are the web's, so a
 * screen-reader user hears the same thing on both. Pure: no React, no I/O. Prices come from the server's ticket types
 * through the shared lib/fees.ts (never a rate of the app's own), and the order is priced again by the server at
 * checkout.
 */

/** How long a paid checkout's seats are held at most (the web's SEAT_HOLD.holdMinutes: the pay deadline plus 5). */
export const SEAT_HOLD_MINUTES = CHECKOUT_HOLD_MINUTES;

export const LIMIT_MESSAGE = `That’s ${MAX_SEATS_PER_ORDER} seats, the most for one order. Remove one to choose another.`;
export const FREE_CAP_MESSAGE = `Up to ${MAX_FREE_TICKETS_PER_ORDER} free tickets per booking.`;
export const EMPTY_SUMMARY = `No seats chosen yet. Choose up to ${MAX_SEATS_PER_ORDER} seats.`;

/** Under Continue, before it's pressed: nothing is held while choosing (§5.11, with the app's pay window). */
export function holdCopy(free: boolean): string {
  return free
    ? "Seats aren’t held while you choose. Getting free tickets books them straight away."
    : `Seats aren’t held while you choose. Continue holds them for ${CHECKOUT_PAY_MINUTES} minutes while you pay. If you don’t finish, they’re released.`;
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Stalls · Row F · Seat 12, Stalls · Row F · Seat 13" for notices. */
export const seatList = (seats: FlatSeat[]) => sortSeats(seats).map(formatSeatLine).join(", ");

/** The chosen seats, in the summary's order (section, row, seat); ids no longer on the map are left out. */
export function chosenSeats(model: Pick<SeatModel, "byId">, selectedIds: readonly string[]): FlatSeat[] {
  return sortSeats(selectedIds.map((id) => model.byId.get(id)).filter((seat): seat is FlatSeat => seat !== undefined));
}

/** A mixed event's general admission lines as chosen (each above 0). */
export function gaLinesOf(model: Pick<SeatModel, "gaTiers">, quantities: Quantities) {
  return model.gaTiers.map((ticket) => ({ ticket, quantity: quantities[ticket.id] ?? 0 })).filter((line) => line.quantity > 0);
}

/** The selection's money, from lib/fees.ts only (seat by seat at its tier, plus any general admission). */
export function seatTotals(model: Pick<SeatModel, "byId" | "tierById" | "gaTiers">, selectedIds: readonly string[], quantities: Quantities): OrderSummary {
  return seatOrderSummary(chosenSeats(model, selectedIds), new Map(model.tierById), gaLinesOf(model, quantities));
}

/** "2 seats, total A$130.60 incl. booking fees." (the web's words). */
export function totalWords(model: Pick<SeatModel, "byId" | "tierById" | "gaTiers">, selectedIds: readonly string[], quantities: Quantities): string {
  const total = seatTotals(model, selectedIds, quantities).totalCents;
  return `${plural(selectedIds.length, "seat", "seats")}, total ${formatAud(total)}${total > 0 ? " incl. booking fees" : ""}.`;
}

/** Free seats chosen plus free general admission: what the free-ticket cap counts. */
export function freeTicketsChosen(model: Pick<SeatModel, "byId" | "tierById" | "gaTiers">, selectedIds: readonly string[], quantities: Quantities): number {
  const freeSeats = chosenSeats(model, selectedIds).filter((seat) => (model.tierById.get(seat.ticketTypeId)?.priceCents ?? 0) === 0).length;
  return freeSeats + freeTicketsIn(model.gaTiers, quantities);
}

export interface SelectionContext {
  model: SeatModel;
  unavailable: ReadonlySet<number>;
  selectedIds: readonly string[];
  gaQuantities: Quantities;
  /** The kinds already confirmed this visit (asked once per kind, §5.8). */
  confirmedKinds: ReadonlySet<SeatKind>;
}

export type ToggleResult =
  | { kind: "changed"; selectedIds: string[]; announcement: string }
  /** Nothing changed: at the 10-seat limit, the free cap, or the seat can't be chosen. Say why. */
  | { kind: "refused"; message: string }
  /** A wheelchair space or companion seat not yet confirmed this visit: ask first (then `toggleSeat(…, true)`). */
  | { kind: "confirm"; seat: FlatSeat };

/** A press on a seat (map or list): remove it if chosen, otherwise add it if the rules allow. */
export function toggleSeat(ctx: SelectionContext, seat: FlatSeat, confirmed = false): ToggleResult {
  const { model, selectedIds, gaQuantities } = ctx;
  if (selectedIds.includes(seat.id)) {
    const next = selectedIds.filter((id) => id !== seat.id);
    return { kind: "changed", selectedIds: next, announcement: `Removed ${speakSeatLine(seat)}. ${totalWords(model, next, gaQuantities)}` };
  }
  if (isSeatUnavailable(seat, ctx.unavailable, model.tierById)) {
    return { kind: "refused", message: `${speakSeatLine(seat)} is unavailable.` };
  }
  if (selectedIds.length >= MAX_SEATS_PER_ORDER) return { kind: "refused", message: LIMIT_MESSAGE };
  const tier = model.tierById.get(seat.ticketTypeId);
  if (tier && tier.priceCents === 0 && freeTicketsChosen(model, selectedIds, gaQuantities) >= MAX_FREE_TICKETS_PER_ORDER) {
    return { kind: "refused", message: FREE_CAP_MESSAGE };
  }
  if (seat.kind !== "standard" && !confirmed && !ctx.confirmedKinds.has(seat.kind)) return { kind: "confirm", seat };
  const next = [...selectedIds, seat.id];
  return {
    kind: "changed",
    selectedIds: next,
    announcement: `Added ${speakSeatLine(seat)}, ${tierPrice(tier) || formatAud(0)}. ${totalWords(model, next, gaQuantities)}`,
  };
}

/** The confirmation asked before a wheelchair space or companion seat (decision 6; the web's words). */
export const KIND_CONFIRM: Record<Exclude<SeatKind, "standard">, { title: string; body: string }> = {
  wheelchair: {
    title: "Wheelchair space",
    body: "This space is kept for a wheelchair user. Book it only if you or someone in your group needs it.",
  },
  companion: {
    title: "Companion seat",
    body: "This seat is next to a wheelchair space, for someone going with a wheelchair user. Book it only if that’s you.",
  },
};

/**
 * Seats taken while choosing (a poll's bitmap, or the API's 409 at checkout): they leave the selection. `message` is
 * null when none of the chosen seats were taken.
 */
export function dropTaken(
  model: Pick<SeatModel, "byId">,
  selectedIds: readonly string[],
  isTaken: (seat: FlatSeat) => boolean,
): { selectedIds: string[]; taken: FlatSeat[]; message: string | null } {
  const taken = chosenSeats(model, selectedIds).filter(isTaken);
  if (taken.length === 0) return { selectedIds: [...selectedIds], taken, message: null };
  const ids = new Set(taken.map((seat) => seat.id));
  const message =
    taken.length === 1
      ? `${speakSeatLine(taken[0] as FlatSeat)} was just taken and has been removed from your seats.`
      : `${taken.map(speakSeatLine).join("; ")} were just taken and have been removed from your seats.`;
  return { selectedIds: selectedIds.filter((id) => !ids.has(id)), taken, message };
}

/** The checkout's 409 `seats_unavailable` (body `seatIds`): the web's notice, naming the seats. */
export function takenAtCheckoutMessage(model: Pick<SeatModel, "byId">, selectedIds: readonly string[], takenIds: readonly string[]): string {
  const gone = takenIds.map((id) => model.byId.get(id)).filter((seat): seat is FlatSeat => seat !== undefined);
  const goneIds = new Set(gone.map((seat) => seat.id));
  const all = selectedIds.length > 0 && selectedIds.every((id) => goneIds.has(id));
  const lines = seatList(gone);
  return all
    ? `Your seats were taken while you were choosing: ${lines}. Choose other seats, then continue again.`
    : `Some seats were taken while you were choosing: ${lines}. We’ve removed them. Choose other seats, then continue again.`;
}

/**
 * A new map version (an admin replaced it while the picker was open): chosen seats no longer on it leave the selection,
 * saying which. `previous` is the old map's seats by id.
 */
export function keepSeatsOnNewMap(
  previous: ReadonlyMap<string, FlatSeat>,
  next: Pick<SeatModel, "byId">,
  selectedIds: readonly string[],
): { selectedIds: string[]; message: string | null } {
  const gone = selectedIds.filter((id) => !next.byId.has(id)).map((id) => previous.get(id)).filter((seat): seat is FlatSeat => seat !== undefined);
  const kept = selectedIds.filter((id) => next.byId.has(id));
  if (gone.length === 0) return { selectedIds: kept, message: null };
  const message =
    gone.length === 1
      ? `The seat map has been updated. ${speakSeatLine(gone[0] as FlatSeat)} is no longer on it and has been removed from your seats.`
      : `The seat map has been updated. ${sortSeats(gone).map(speakSeatLine).join("; ")} are no longer on it and have been removed from your seats.`;
  return { selectedIds: kept, message };
}

/** A general admission tier's cap beside the seats: its own limit, and the free cap shared with free seats (the web's gaCapFor). */
export function gaCap(
  model: Pick<SeatModel, "byId" | "tierById" | "gaTiers">,
  ticket: TicketType,
  selectedIds: readonly string[],
  quantities: Quantities,
): { cap: number; reason: string } {
  if (ticket.soldOut === true) return { cap: 0, reason: "Sold out." };
  const opens = opensWhenText(ticket);
  if (opens) return { cap: 0, reason: `${opens}.` };
  if (ticketsHeld(ticket)) return { cap: 0, reason: TICKETS_IN_BASKETS };
  const own = ownLimit(ticket);
  if (ticket.priceCents !== 0) return { cap: own, reason: ownLimitHint(ticket) };
  const room = MAX_FREE_TICKETS_PER_ORDER - (freeTicketsChosen(model, selectedIds, quantities) - (quantities[ticket.id] ?? 0));
  return room < own ? { cap: Math.max(room, 0), reason: FREE_CAP_MESSAGE } : { cap: own, reason: ownLimitHint(ticket) };
}

/**
 * The general admission chosen, held to the event's limits when it's read again (a checkout refused as what's on sale
 * had changed): each type within its cap, with the event page's words for each count that went down (useSelection).
 */
export function clampGa(
  model: Pick<SeatModel, "byId" | "tierById" | "gaTiers">,
  selectedIds: readonly string[],
  quantities: Quantities,
): { quantities: Quantities; message: string | null } {
  const next: Quantities = {};
  const lowered: string[] = [];
  for (const ticket of model.gaTiers) {
    const wanted = quantities[ticket.id] ?? 0;
    if (wanted <= 0) continue;
    const { cap, reason } = gaCap(model, ticket, selectedIds, next);
    const count = Math.min(wanted, Math.max(cap, 0));
    if (count > 0) next[ticket.id] = count;
    if (count < wanted) lowered.push(loweredWords({ ticket, count, reason }));
  }
  return { quantities: next, message: lowered.length > 0 ? lowered.join(" ") : null };
}

/** A general admission stepper press: the new quantities (null when nothing changed) and what to say. */
export function stepGa(
  model: Pick<SeatModel, "byId" | "tierById" | "gaTiers">,
  ticket: TicketType,
  selectedIds: readonly string[],
  quantities: Quantities,
  delta: 1 | -1,
): { quantities: Quantities | null; announcement: string } {
  const current = quantities[ticket.id] ?? 0;
  const { cap, reason } = gaCap(model, ticket, selectedIds, quantities);
  const value = Math.max(0, Math.min(current + delta, cap));
  if (value === current) return { quantities: null, announcement: delta > 0 ? `${ticket.name}: ${current}. ${reason}` : `${ticket.name}: ${current}.` };
  const next: Quantities = { ...quantities, [ticket.id]: value };
  if (value === 0) delete next[ticket.id];
  const total = seatTotals(model, selectedIds, next).totalCents;
  return { quantities: next, announcement: `${ticket.name}: ${value}. Total ${formatAud(total)}${total > 0 ? " incl. booking fees" : ""}.` };
}
