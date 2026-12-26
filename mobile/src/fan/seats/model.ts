import {
  flattenSeats,
  formatAud,
  generalAdmissionTiers,
  getTicketBuyerTotalCents,
  seatBounds,
  seatedTiers,
  SEAT_SIZE,
  tierTreatments,
  unavailablePositions,
  type Bounds,
  type FlatSeat,
  type SeatAvailability,
  type SeatMapRecord,
  type SeatMapTemplate,
  type SeatTreatment,
  type TicketType,
} from "~/shared";

/**
 * The seat picker's model of one event's map (docs/design/seating.md, the web's components/seating/SeatPicker.tsx):
 * the seats in map order (their `position` is their bit in the availability bitmap), the tiers they're priced at, the
 * pattern each tier is drawn with, and the map's sections and rows. Pure: built once per map version. Every rule
 * comes from the web's shared lib/seating/* (the same code the API runs), so the app and the web never disagree on
 * which seat a position is or which pattern a tier gets.
 */

export interface SeatSectionInfo {
  id: string;
  label: string;
  /** Every seat in the section, in map order. */
  seats: FlatSeat[];
  /** Around the seats' centres, padded by a seat: where "show this section" fits the view. */
  bounds: Bounds | null;
}

export interface SeatRowInfo {
  /** Unique in the map: the section id and the row's index in it. */
  key: string;
  sectionId: string;
  section: string;
  /** Empty when the row has no name ("Box A · Seat 3"). */
  label: string;
  seats: FlatSeat[];
}

export interface SeatModel {
  eventId: string;
  version: number;
  seatCount: number;
  template: SeatMapTemplate;
  seats: FlatSeat[];
  byId: ReadonlyMap<string, FlatSeat>;
  /** The tiers with seats on the map, cheapest (all-inclusive) first: the legend's order. */
  tiers: TicketType[];
  /** Every ticket type of the event, by id (a seat whose tier isn't one can't be bought). */
  tierById: ReadonlyMap<string, TicketType>;
  /** Each seated tier's fill (outline, dots, hatch, cross, solid), as the web gives them out. */
  treatments: ReadonlyMap<string, SeatTreatment>;
  /** A mixed event's general admission tiers (no seats on the map), bought as quantities beside the seats. */
  gaTiers: TicketType[];
  sections: SeatSectionInfo[];
  rows: SeatRowInfo[];
}

export function buildSeatModel(eventId: string, record: SeatMapRecord, ticketTypes: TicketType[]): SeatModel {
  const template = record.template;
  const seats = flattenSeats(template);
  const tiers = seatedTiers(ticketTypes, template);
  const sections: SeatSectionInfo[] = [];
  const rows: SeatRowInfo[] = [];
  let position = 0;
  for (const section of template.sections) {
    const sectionSeats: FlatSeat[] = [];
    section.rows.forEach((row, index) => {
      const rowSeats = seats.slice(position, position + row.seats.length);
      position += row.seats.length;
      sectionSeats.push(...rowSeats);
      rows.push({ key: `${section.id}\u0000${index}`, sectionId: section.id, section: section.label, label: row.label, seats: rowSeats });
    });
    sections.push({ id: section.id, label: section.label, seats: sectionSeats, bounds: seatBounds(sectionSeats, SEAT_SIZE) });
  }
  return {
    eventId,
    version: record.version,
    seatCount: record.seatCount,
    template,
    seats,
    byId: new Map(seats.map((seat) => [seat.id, seat])),
    tiers,
    tierById: new Map(ticketTypes.map((tier) => [tier.id, tier])),
    treatments: tierTreatments(tiers),
    gaTiers: generalAdmissionTiers(ticketTypes, template),
    sections,
    rows,
  };
}

/** `model` with the event's ticket types as last read: the same seats, with today's prices and what's on sale. */
export function withTicketTypes(model: SeatModel, ticketTypes: TicketType[]): SeatModel {
  const tiers = seatedTiers(ticketTypes, model.template);
  return {
    ...model,
    tiers,
    tierById: new Map(ticketTypes.map((tier) => [tier.id, tier])),
    treatments: tierTreatments(tiers),
    gaTiers: generalAdmissionTiers(ticketTypes, model.template),
  };
}

/** What the availability answer means for the map on screen. */
export type AvailabilityRead =
  | { kind: "ok"; unavailable: ReadonlySet<number> }
  /** The map was replaced: reload it at `version`. */
  | { kind: "other-version"; version: number }
  /** Not a bitmap for this map (a damaged answer): every seat counts as taken until the next good one. */
  | { kind: "unreadable" };

export function readAvailability(result: SeatAvailability, model: Pick<SeatModel, "version" | "seatCount">): AvailabilityRead {
  if (result.version !== model.version) return { kind: "other-version", version: result.version };
  const positions = typeof result.unavailable === "string" ? unavailablePositions(result.unavailable, model.seatCount) : null;
  return positions ? { kind: "ok", unavailable: new Set(positions) } : { kind: "unreadable" };
}

/** Every seat taken: what the map shows before availability is known, never every seat free. */
export function allUnavailable(seatCount: number): ReadonlySet<number> {
  return new Set(Array.from({ length: seatCount }, (_, i) => i));
}

/** A seat as the map and the list draw it. Sold, held and blocked are one state on purpose (the public sees no split). */
export type SeatState = "available" | "selected" | "unavailable";

/** Whether a seat can't be chosen: blocked, sold or held (the bitmap), or priced at a tier the event doesn't have. */
export function isSeatUnavailable(seat: FlatSeat, unavailable: ReadonlySet<number>, tierById: ReadonlyMap<string, TicketType>): boolean {
  return seat.blocked || unavailable.has(seat.position) || !tierById.has(seat.ticketTypeId);
}

export function seatState(
  seat: FlatSeat,
  unavailable: ReadonlySet<number>,
  selected: ReadonlySet<string>,
  tierById: ReadonlyMap<string, TicketType>,
): SeatState {
  if (selected.has(seat.id)) return "selected";
  return isSeatUnavailable(seat, unavailable, tierById) ? "unavailable" : "available";
}

/** How many of `seats` can be chosen now. */
export function availableCount(seats: FlatSeat[], unavailable: ReadonlySet<number>, tierById: ReadonlyMap<string, TicketType>): number {
  let n = 0;
  for (const seat of seats) if (!isSeatUnavailable(seat, unavailable, tierById)) n += 1;
  return n;
}

/** A tier's all-inclusive price as the legend and the list say it: "A$65.30", or "Free". Never a fee rate. */
export function tierPrice(tier: TicketType | undefined): string {
  if (!tier) return "";
  return tier.priceCents === 0 ? "Free" : formatAud(getTicketBuyerTotalCents(tier));
}

/** The cheapest seated tier still on sale (or any, when all are sold out): the bar's "From A$32.78". */
export function fromPrice(tiers: TicketType[]): string | null {
  const onSale = tiers.filter((tier) => tier.soldOut !== true);
  const pool = onSale.length > 0 ? onSale : tiers;
  if (pool.length === 0) return null;
  const cheapest = pool.reduce((a, b) => (getTicketBuyerTotalCents(b) < getTicketBuyerTotalCents(a) ? b : a));
  return tierPrice(cheapest);
}

/** "Seat", "Wheelchair space" or "Companion seat": the kind's words in the summary's second line. */
export function kindWords(seat: Pick<FlatSeat, "kind">): string | null {
  if (seat.kind === "wheelchair") return "Wheelchair space";
  if (seat.kind === "companion") return "Companion seat";
  return null;
}
