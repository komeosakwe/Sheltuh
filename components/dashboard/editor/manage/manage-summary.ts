import type { EventInput, EventRecord, OrganiserEventStage, TicketTypeInput } from "@/lib/api/types";
import { formatEventPageWhen, formatTimeZoneLabel, toDateTimeInputParts } from "@/lib/format";
import type { StateCode } from "@/lib/time-zones";
import type { FeePolicy } from "@/lib/types";

/**
 * The words on the Manage event page's rows and settings (Latte's FINAL frame 807:11475), read from
 * the form as it stands, so they follow what's typed. Pure, so each is tested on its own.
 */

/**
 * The event's stage, as its card on the Events tab says it (components/dashboard/event-stage.ts
 * STAGE_PILL): an approved-once draft is Unpublished, a rejected one Changes needed, a published
 * one Live, Sold out (every place taken) or Ended (its end has passed).
 */
export function manageEventStage(
  event: Pick<EventRecord, "status" | "ticketingLocked" | "endsAt" | "ticketingMode" | "ticketTypes" | "ticketsSold">,
  now: number,
): OrganiserEventStage {
  switch (event.status) {
    case "draft":
      return event.ticketingLocked === true ? "unpublished" : "draft";
    case "rejected":
      return "changes_needed";
    case "pending_review":
      return "in_review";
    case "published": {
      if (Date.parse(event.endsAt) <= now) return "ended";
      const places = event.ticketingMode === "external" ? null : capacity(event.ticketTypes, event.ticketsSold);
      return places && places.spots > 0 && places.left <= 0 ? "sold_out" : "live";
    }
  }
}

/** Places across every ticket type (counted in people, as `quantityAvailable` is), and how many are left. */
export function capacity(
  ticketTypes: readonly Pick<TicketTypeInput, "id" | "quantityAvailable">[],
  sold: Record<string, number> | undefined,
): { spots: number; sold: number; left: number } {
  let spots = 0;
  let taken = 0;
  for (const ticket of ticketTypes) {
    const quantity = Number.isFinite(ticket.quantityAvailable) ? Math.max(0, ticket.quantityAvailable) : 0;
    spots += quantity;
    taken += Math.min(quantity, sold?.[ticket.id] ?? 0);
  }
  return { spots, sold: taken, left: Math.max(0, spots - taken) };
}

/** "120 spots · 34 left" ("1 spot"), or null with no ticket types to count. */
export function capacityLine(
  ticketTypes: readonly Pick<TicketTypeInput, "id" | "quantityAvailable">[],
  sold: Record<string, number> | undefined,
): string | null {
  if (ticketTypes.length === 0) return null;
  const places = capacity(ticketTypes, sold);
  return `${places.spots} ${places.spots === 1 ? "spot" : "spots"} · ${places.left} left`;
}

/**
 * "3 ticket types · from A$19.50": how many, then the all-inclusive headline price the event page
 * shows (lib/pricing.ts formatFeedPriceParts, so the number comes from lib/fees.ts), with its
 * "From" in lower case mid-line. Just the count while there's no price to show.
 */
export function ticketTypesLine(count: number, amount: string | null): string {
  const types = `${count} ticket ${count === 1 ? "type" : "types"}`;
  if (!amount) return types;
  return `${types} · ${amount.replace(/^From /, "from ")}`;
}

/** What the Booking fee setting shows: who pays it on every paid ticket, "mixed" when they differ, "none" with no paid ticket. */
export type BookingFeeChoice = FeePolicy | "mixed" | "none";

export function bookingFeeChoice(ticketTypes: readonly Pick<TicketTypeInput, "priceCents" | "feePolicy">[]): BookingFeeChoice {
  const policies = new Set(ticketTypes.filter((ticket) => ticket.priceCents > 0).map((ticket) => ticket.feePolicy));
  if (policies.size === 0) return "none";
  if (policies.size > 1) return "mixed";
  return [...policies][0];
}

/**
 * Who pays the booking fee on a new event's tickets until the organiser says otherwise: the organiser absorbs it, so
 * buyers see the ticket price as is (owner's decision, over the frames' "Buyer pays").
 */
export const DEFAULT_FEE_POLICY: FeePolicy = "organiser-absorbs";

/**
 * The New event steps' Booking fee choice: the paid tickets' policy; with no paid ticket, the one the free tickets
 * share (the policy a ticket keeps when it's given a price), else `fallback`; null only when paid tickets differ
 * ("mixed": choosing one applies it to all).
 */
export function bookingFeeControlValue(
  ticketTypes: readonly Pick<TicketTypeInput, "priceCents" | "feePolicy">[],
  fallback: FeePolicy,
): FeePolicy | null {
  const choice = bookingFeeChoice(ticketTypes);
  if (choice === "mixed") return null;
  if (choice !== "none") return choice;
  const shared = new Set(ticketTypes.map((ticket) => ticket.feePolicy));
  return shared.size === 1 ? [...shared][0] : fallback;
}

/** One instant's parts in the event's zone: "Sat", "14", "Nov", "2026", "5:00", "pm". */
function zonedParts(iso: string, timeZone: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-AU", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone,
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    day: `${part("weekday")} ${part("day")} ${part("month")} ${part("year")}`,
    time: `${part("hour")}:${part("minute")}`,
    meridiem: part("dayPeriod").toLowerCase(),
  };
}

/**
 * "Sat 14 Nov 2026 · 5:00 – 9:00 pm AEDT": the Manage page's date row (frame 807:11475, Mono/M), the
 * meridiem said once when both ends share it, the end's day said when it's another one, then the zone's
 * abbreviation (or its UTC offset). Empty until the start is a real instant.
 */
export function whenLine(startsAt: string | undefined, endsAt: string | undefined, timeZone: string, state?: StateCode | null): string {
  if (!startsAt) return "";
  const start = zonedParts(startsAt, timeZone);
  if (!start) return formatEventPageWhen(startsAt, endsAt, timeZone);
  const end = endsAt ? zonedParts(endsAt, timeZone) : null;
  let when = `${start.day} · ${start.time} ${start.meridiem}`;
  if (end) {
    if (end.day !== start.day) when = `${when} – ${end.day} ${end.time} ${end.meridiem}`;
    else if (end.meridiem === start.meridiem) when = `${start.day} · ${start.time} – ${end.time} ${end.meridiem}`;
    else when = `${when} – ${end.time} ${end.meridiem}`;
  }
  const zone = /\(([^)]+)\)$/.exec(formatTimeZoneLabel(startsAt, timeZone, state))?.[1];
  return zone ? `${when} ${zone}` : when;
}

/** "Interconnect Studio · 16 Catherine St, Coburg North": the venue's name, then where it is; empty with neither. */
export function venueLine(venueName: string, venueAddress: string, suburb: string): string {
  const name = venueName.trim();
  const address = venueAddress.trim();
  const place = suburb.trim();
  const where = address && place && !address.toLowerCase().includes(place.toLowerCase()) ? `${address}, ${place}` : address || place;
  return [name, where].filter(Boolean).join(" · ");
}

/** "86 / 120 sold": tickets sold against the places, in people. */
export function soldLine(sold: number, spots: number): string {
  return `${sold} / ${spots} sold`;
}

/** "596 views · 0.7% conversion" (no conversion when there's no rate to give). */
export function viewsLine(views: number, conversionRate: number | null): string {
  const viewWords = `${views.toLocaleString("en-AU")} ${views === 1 ? "view" : "views"}`;
  if (conversionRate === null) return viewWords;
  const percent = Math.round(conversionRate * 1000) / 10;
  return `${viewWords} · ${percent}% conversion`;
}

/**
 * More ⋯ → Duplicate event: a new draft made from the event as saved (POST /organisers/me/events, the same
 * call as the New event form): its words, category, venue, times, tickets (new ids, as general admission:
 * a seat map is the event's own), refunds and Before you go. Its pin isn't copied (publishing asks for it to
 * be confirmed), nor its photo, clip, orders or status.
 */
export function duplicateEventInput(record: EventRecord, newId: () => string): EventInput {
  const zone = record.timeZone ?? "Australia/Melbourne";
  const external = record.ticketingMode === "external";
  return {
    title: record.title,
    description: record.description,
    category: record.category,
    venueName: record.venueName,
    venueAddress: record.venueAddress,
    suburb: record.suburb,
    ...(record.state ? { state: record.state } : {}),
    ...(record.timeZone ? { timeZone: record.timeZone } : {}),
    start: toDateTimeInputParts(record.startsAt, zone),
    end: toDateTimeInputParts(record.endsAt, zone),
    ticketTypes: external
      ? []
      : record.ticketTypes.map((ticket, index) => ({
          id: newId(),
          name: ticket.name,
          ...(ticket.description ? { description: ticket.description } : {}),
          priceCents: ticket.priceCents,
          feePolicy: ticket.feePolicy,
          quantityAvailable: ticket.quantityAvailable,
          ...(ticket.admits && ticket.admits > 1 ? { admits: ticket.admits } : {}),
          ...(index > 0 && ticket.opensAfterPrevious ? { opensAfterPrevious: true } : {}),
        })),
    ...(record.ticketingMode ? { ticketingMode: record.ticketingMode } : {}),
    ...(external
      ? {
          externalTicketUrl: record.externalTicketUrl ?? null,
          externalFree: record.externalFree ?? false,
          externalPriceFromCents: record.externalPriceFromCents ?? null,
        }
      : {}),
    ...(record.refundPolicy ? { refundPolicy: record.refundPolicy } : {}),
    ...(record.refundPolicy === "days_before" && record.refundDays ? { refundDays: record.refundDays } : {}),
    ...(record.beforeYouGo && record.beforeYouGo.length > 0 ? { beforeYouGo: record.beforeYouGo } : {}),
    ...(record.ticketNote ? { ticketNote: record.ticketNote } : {}),
    // What a listing needs (lib/listing-requirements.ts), so the copy can be published as the original was. The
    // summary and access details are only on a record once the database has them.
    ...(record.ageRestriction ? { ageRestriction: record.ageRestriction } : {}),
    ...(record.summary ? { summary: record.summary } : {}),
    ...(record.accessDetails ? { accessDetails: record.accessDetails } : {}),
  };
}
