import {
  BEFORE_YOU_GO_MAX_RAW_ITEMS,
  BEFORE_YOU_GO_TOO_MANY,
  normaliseBeforeYouGo,
  validateBeforeYouGo,
  type BeforeYouGoItem,
} from "@/lib/before-you-go";
import { isAgeRestriction, type AgeRestriction } from "@/lib/age-restriction";
import {
  EVENT_SECTIONS_MAX_RAW,
  EVENT_SECTIONS_TOO_MANY,
  validateEventSections,
  type EventSection,
  type EventSectionInput,
  type EventSectionType,
} from "@/lib/event-sections";
import { LAST_ENTRY_RANGE_MESSAGE } from "@/lib/last-entry";
import {
  isValidPostcode,
  normaliseAccessDetails,
  normalisePostcode,
  normaliseSummary,
  POSTCODE_INVALID,
  validateAccessDetails,
  validateSummary,
} from "@/lib/listing-fields";
import {
  isValidRefundDays,
  MAX_REFUND_DAYS,
  MIN_REFUND_DAYS,
  REFUND_POLICIES,
  type RefundPolicy,
} from "@/lib/refund-policy";
import { isInAustralia } from "@/lib/geo";
import { didYouMean, findLocality, isPinNearLocality, PIN_REACH_MARGIN_KM } from "@/lib/location";
import { placeName } from "@/lib/place";
import type { TicketingMode } from "@/lib/ticketing";
import { stripDirectionControls } from "@/lib/text-direction";
import { normaliseTicketNote, validateTicketNote } from "@/lib/ticket-note";
import {
  PLATFORM_TIME_ZONE,
  STATE_CODES,
  ZONES_BY_STATE,
  type AustralianTimeZone,
  type StateCode,
} from "@/lib/time-zones";
import { PLACE_ID_PATTERN } from "./places";
import { tooManyMarks } from "./profile-input";
import { parseTicketing, type Ticketing } from "./ticketing-input";
import type { EventCategory, TicketTypeInput } from "./types";
import { HttpError } from "./http";
import {
  EXPECTED_UPDATED_AT_MESSAGE,
  fail,
  parseOptionalExpectedUpdatedAt,
  requireCategory,
  requireLocalDateTime,
  requireString,
  requireTicketTypes,
} from "./validation";

export interface EventInput {
  title: string;
  description: string;
  category: EventCategory;
  venueName: string;
  venueAddress: string;
  /**
   * As typed, when the body sent no `state` / `timeZone`; with them, the ABS
   * locality's display name (lib/location.ts `Locality.name`: "Fitzroy",
   * "Richmond NSW", "Brisbane City").
   */
  suburb: string;
  /** The event's state or territory: as sent, or (neither sent) the stored one on edit, VIC on create. */
  state: StateCode;
  /** The zone `startsAt` and `endsAt` were read in, saved with them: as `state`. */
  timeZone: AustralianTimeZone;
  startsAt: string;
  endsAt: string;
  /** Always empty for an external event. */
  ticketTypes: TicketTypeInput[];
  ticketingMode: TicketingMode;
  /** The ticket link, as the URL parser writes it (external only; null otherwise). */
  externalTicketUrl: string | null;
  /** External only (false otherwise). */
  externalFree: boolean;
  /** External, paid only: the organiser's "price from" in whole AUD cents (null: none). */
  externalPriceFromCents: number | null;
  /**
   * Absent when the body didn't send one (parseRefundPolicy): the database
   * then uses the default on create and keeps the stored policy on edit.
   */
  refundPolicy?: RefundPolicy;
  /** With `refundPolicy` only: the days for `days_before`, null for `no_change_of_mind`. */
  refundDays?: number | null;
  /**
   * The venue location as it's to be saved (parseLocation): absent when the
   * body sent no `location` (create: none; edit: the stored one is kept);
   * `legacy` when it sent null (cleared).
   */
  location?: LocationInput;
  /**
   * The "Before you go" rows as they're to be saved (parseBeforeYouGo): absent
   * when the body didn't send the key (create: none; edit: the stored rows are
   * kept); null to clear them. Never an empty list.
   */
  beforeYouGo?: BeforeYouGoItem[] | null;
  /**
   * The line on the ticket as it's to be saved (parseTicketNote): absent when
   * the body didn't send the key (create: none; edit: the stored one is
   * kept); null to clear it. Never blank.
   */
  ticketNote?: string | null;
  /**
   * Last entry (parseLastEntry), an ISO instant at or after `startsAt` and
   * before `endsAt`: absent when the body didn't send the key (create: none;
   * edit: the stored one is kept while the new times still hold it, cleared
   * otherwise); null to clear it.
   */
  lastEntryAt?: string | null;
  /**
   * The age restriction (parseAgeRestriction): absent when the body didn't
   * send the key (create: none; edit: the stored one is kept); null to clear it.
   */
  ageRestriction?: AgeRestriction | null;
  /**
   * The sections as they're to be saved (parseEventSections): absent when the
   * body didn't send the key (create: none; edit: the stored ones are kept);
   * null to clear them. Never an empty list.
   */
  sections?: EventSection[] | null;
  /**
   * The one-line summary (parseSummary; lib/listing-fields.ts): absent when
   * the body didn't send the key (create: none; edit: the stored one is
   * kept); null to clear it. Never blank.
   */
  summary?: string | null;
  /** The access details (parseAccessDetails), as `summary`. */
  accessDetails?: string | null;
  /** The venue's four-digit postcode (parsePostcode), as `summary`. */
  postcode?: string | null;
}

/** A venue location as the database stores it (events.location_source, venue_place_id, venue_lat / venue_lng). */
export interface LocationInput {
  source: "legacy" | "places" | "manual_pin";
  /** `places` only. */
  placeId: string | null;
  /** The organiser's pin, rounded to 6 decimal places: required for `manual_pin`, optional for `places`, none for `legacy`. */
  pin: { lat: number; lng: number } | null;
}

// The ticketing fields are parsed in ./ticketing-input, which (unlike this
// module) doesn't load the suburb table; re-exported for this module's callers.
export { parseTicketing, type Ticketing };

interface RawEventBody {
  title?: unknown;
  description?: unknown;
  category?: unknown;
  venueName?: unknown;
  venueAddress?: unknown;
  suburb?: unknown;
  state?: unknown;
  timeZone?: unknown;
  start?: unknown;
  end?: unknown;
  ticketTypes?: unknown;
  ticketingMode?: unknown;
  externalTicketUrl?: unknown;
  externalFree?: unknown;
  externalPriceFromCents?: unknown;
  refundPolicy?: unknown;
  refundDays?: unknown;
  location?: unknown;
  beforeYouGo?: unknown;
  ticketNote?: unknown;
  lastEntry?: unknown;
  ageRestriction?: unknown;
  sections?: unknown;
  summary?: unknown;
  accessDetails?: unknown;
  postcode?: unknown;
}

/** The event's refund policy as parseRefundPolicy returns it: nothing sent, or both fields. */
export type RefundInput = Pick<EventInput, "refundPolicy" | "refundDays">;

/**
 * `refundPolicy` and `refundDays` (lib/refund-policy.ts), with errors under
 * those field names:
 * - neither sent (absent or null): `{}`, so the stored policy is kept on edit
 *   and the default (`no_change_of_mind`) used on create;
 * - `days_before`: `refundDays` must be a whole number from 1 to 30;
 * - `no_change_of_mind`: `refundDays` must be absent or null (it's stored as
 *   null, clearing any days the event had), rather than being silently dropped;
 * - anything else as the policy, or days without a policy, is an error.
 */
export function parseRefundPolicy(body: RawEventBody, errors: Record<string, string>): RefundInput {
  const daysSent = body.refundDays !== undefined && body.refundDays !== null;
  if (body.refundPolicy === undefined || body.refundPolicy === null) {
    if (daysSent) errors.refundPolicy = "Choose a refund policy.";
    return {};
  }
  if (typeof body.refundPolicy !== "string" || !REFUND_POLICIES.includes(body.refundPolicy as RefundPolicy)) {
    errors.refundPolicy = "Choose a refund policy.";
    return {};
  }
  const refundPolicy = body.refundPolicy as RefundPolicy;
  if (refundPolicy === "no_change_of_mind") {
    if (daysSent) errors.refundDays = "Only for refunds up to a number of days before the event.";
    return { refundPolicy, refundDays: null };
  }
  if (!isValidRefundDays(body.refundDays)) {
    errors.refundDays = `Enter a whole number of days from ${MIN_REFUND_DAYS} to ${MAX_REFUND_DAYS}.`;
    return { refundPolicy, refundDays: null };
  }
  return { refundPolicy, refundDays: body.refundDays };
}

/**
 * The body's `beforeYouGo` (lib/before-you-go.ts), errors under that name:
 * - absent: undefined (create: none; edit: the stored rows are kept, so a
 *   client that predates the field never clears them);
 * - null, an empty list, or rows that are all blank: null (cleared);
 * - a list of up to BEFORE_YOU_GO_MAX_ITEMS `{ label, value }` (both text;
 *   a missing or null part is blank; other keys are ignored): each part
 *   cleaned (NFC, whitespace runs to one space, trimmed) and checked by
 *   validateBeforeYouGo, with the stacked-marks check: 1 to 20 (label) and
 *   1 to 80 (value) code points; no control, invisible or text-direction
 *   characters; no web or email addresses (lib/contact-detail.ts). Rows with
 *   both parts blank are dropped; a row with only one is refused ("Row 2
 *   needs a label and a value."). Plain text: anything HTML-like is kept as
 *   typed, and every display escapes it.
 * The database's events_before_you_go_check holds the same shape and limits.
 */
export function parseBeforeYouGo(value: unknown, errors: Record<string, string>): BeforeYouGoItem[] | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!Array.isArray(value)) {
    errors.beforeYouGo = "Send the rows as a list of labels and values, or null.";
    return undefined;
  }
  if (value.length > BEFORE_YOU_GO_MAX_RAW_ITEMS) {
    errors.beforeYouGo = BEFORE_YOU_GO_TOO_MANY;
    return undefined;
  }
  // A missing or null part is blank (so a half-filled row gets its own message).
  const part = (v: unknown) => (v === undefined || v === null ? "" : v);
  const items: BeforeYouGoItem[] = [];
  for (const [index, item] of (value as unknown[]).entries()) {
    const row = item !== null && typeof item === "object" && !Array.isArray(item) ? (item as Record<string, unknown>) : null;
    const label = row ? part(row.label) : null;
    const text = row ? part(row.value) : null;
    if (typeof label !== "string" || typeof text !== "string") {
      errors.beforeYouGo = `Row ${index + 1} must be a label and a value, as text.`;
      return undefined;
    }
    items.push({ label, value: text });
  }
  const problems = validateBeforeYouGo(items, { tooManyMarks });
  if (problems) {
    errors.beforeYouGo = problems.message;
    return undefined;
  }
  return normaliseBeforeYouGo(items);
}

/**
 * The body's `ticketNote` (lib/ticket-note.ts), errors under that name:
 * - absent: undefined (create: none; edit: the stored line is kept, so a
 *   client that predates the field never clears it);
 * - null, or text that's blank once cleaned: null (cleared);
 * - text: cleaned (NFC, whitespace runs to one space, trimmed) and checked by
 *   validateTicketNote with the stacked-marks check: 1 to 60 code points; no
 *   control, invisible or text-direction characters; no web or email
 *   addresses (lib/contact-detail.ts). Plain text: anything HTML-like is kept
 *   as typed, and every display escapes it.
 * The database's events_ticket_note_check holds the same limits.
 */
export function parseTicketNote(value: unknown, errors: Record<string, string>): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") {
    errors.ticketNote = "Send the line on the ticket as text, or null.";
    return undefined;
  }
  const problem = validateTicketNote(value, { tooManyMarks });
  if (problem) {
    errors.ticketNote = problem;
    return undefined;
  }
  return normaliseTicketNote(value);
}

/**
 * The body's `lastEntry` (lib/last-entry.ts), a local `{date, time}` read in
 * `zone` like `start` and `end` (requireLocalDateTime: a time the zone skips
 * is a 400), errors under `lastEntry`:
 * - absent: undefined (create: none; edit: the stored one is kept while the
 *   event's new times still hold it);
 * - null: null (cleared);
 * - otherwise at or after `startsAt` and before `endsAt`
 *   (LAST_ENTRY_RANGE_MESSAGE), checked once both are valid and the end is
 *   after the start.
 * `zone` null (the place is in error): not read, as the times aren't.
 * The database's events_last_entry_check holds the same range.
 */
export function parseLastEntry(
  value: unknown,
  zone: AustralianTimeZone | null,
  startsAt: string | undefined,
  endsAt: string | undefined,
  errors: Record<string, string>,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!zone) return undefined;
  const lastEntryAt = requireLocalDateTime(value, "lastEntry", errors, zone);
  if (!lastEntryAt || !startsAt || !endsAt) return undefined;
  const at = Date.parse(lastEntryAt);
  // An end at or before the start has its own error: the range waits for valid times.
  if (Date.parse(endsAt) <= Date.parse(startsAt)) return undefined;
  if (at < Date.parse(startsAt) || at >= Date.parse(endsAt)) {
    errors.lastEntry = LAST_ENTRY_RANGE_MESSAGE;
    return undefined;
  }
  return lastEntryAt;
}

/**
 * The body's `summary` (lib/listing-fields.ts), errors under that name:
 * - absent: undefined (create: none; edit: the stored one is kept, so a
 *   client that predates the field never clears it);
 * - null, or text that's blank once cleaned: null (cleared);
 * - text: text-direction controls removed, then cleaned (NFC, every
 *   whitespace run, line breaks included, to one space, trimmed: always one
 *   line) and checked by validateSummary with the stacked-marks check: 1 to
 *   100 code points; no control or invisible characters; no web or email
 *   addresses. Plain text: anything HTML-like is kept as typed.
 * The database's events_summary_check holds the same limits.
 */
export function parseSummary(value: unknown, errors: Record<string, string>): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") {
    errors.summary = "Send the summary as text, or null.";
    return undefined;
  }
  const text = stripDirectionControls(value);
  const problem = validateSummary(text, { tooManyMarks });
  if (problem) {
    errors.summary = problem;
    return undefined;
  }
  return normaliseSummary(text);
}

/**
 * The body's `accessDetails` (lib/listing-fields.ts), errors under that name:
 * as parseSummary, but over several lines (a custom section's body rules:
 * lines kept, each cleaned; at most one empty line in a row) and up to 300
 * code points. No web or email addresses. The database's
 * events_access_details_check holds the same limits.
 */
export function parseAccessDetails(value: unknown, errors: Record<string, string>): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") {
    errors.accessDetails = "Send the access details as text, or null.";
    return undefined;
  }
  const text = stripDirectionControls(value);
  const problem = validateAccessDetails(text, { tooManyMarks });
  if (problem) {
    errors.accessDetails = problem;
    return undefined;
  }
  return normaliseAccessDetails(text);
}

/**
 * The body's `postcode`, errors under that name: absent: undefined (kept);
 * null or blank text: null (cleared); otherwise four digits once trimmed
 * (events_postcode_check). A number is refused: "0800" isn't 800.
 */
export function parsePostcode(value: unknown, errors: Record<string, string>): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string" || value.length > 20 || !isValidPostcode(value)) {
    errors.postcode = POSTCODE_INVALID;
    return undefined;
  }
  return normalisePostcode(value);
}

/** The message for an age restriction that isn't one of the list. */
export const AGE_RESTRICTION_INVALID = "Choose an age restriction from the list, or none.";

/**
 * The body's `ageRestriction` (lib/age-restriction.ts), errors under that name:
 * absent: undefined (create: none; edit: the stored one is kept); null: null
 * (cleared); otherwise one of AGE_RESTRICTIONS exactly. Whether a change is
 * allowed (only relaxed once the event has orders) is the database's to
 * decide, under the event's lock.
 */
export function parseAgeRestriction(value: unknown, errors: Record<string, string>): AgeRestriction | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isAgeRestriction(value)) {
    errors.ageRestriction = AGE_RESTRICTION_INVALID;
    return undefined;
  }
  return value;
}

const SECTION_TYPES = new Set<EventSectionType>(["links", "lineup", "playlist", "custom"]);

/** A part as sent: text, or missing (undefined or null). Anything else isn't a part. */
const isPart = (value: unknown) => value === undefined || value === null || typeof value === "string";

/** One section as sent, in the shape validateEventSections takes, or null when it isn't one (wrong shape or type). */
function sectionInput(value: unknown): EventSectionInput | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const section = value as Record<string, unknown>;
  const type = section.type as EventSectionType;
  if (typeof section.type !== "string" || !SECTION_TYPES.has(type)) return null;
  if (type === "links" || type === "lineup") {
    if (!Array.isArray(section.items)) return null;
    const keys = type === "links" ? (["label", "url"] as const) : (["name", "detail"] as const);
    const items: Record<string, string | null | undefined>[] = [];
    for (const item of section.items as unknown[]) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) return null;
      const row = item as Record<string, unknown>;
      if (!keys.every((k) => isPart(row[k]))) return null;
      items.push(Object.fromEntries(keys.map((k) => [k, row[k] as string | null | undefined])));
    }
    return { type, items } as EventSectionInput;
  }
  if (type === "playlist") return isPart(section.url) ? { type, url: section.url as string | null | undefined } : null;
  if (!isPart(section.title) || !isPart(section.body)) return null;
  return { type, title: section.title as string | null | undefined, body: section.body as string | null | undefined };
}

/**
 * The body's `sections` (lib/event-sections.ts), errors under `sections` (the
 * list's shape and counts) or a part's path (`sections[0].items[1].url`):
 * - absent: undefined (create: none; edit: the stored sections are kept);
 * - null, an empty list, or sections that are all blank: null (cleared);
 * - a list of `{type, ...}` checked by validateEventSections with the
 *   stacked-marks check and the event's ticketing (no ticketing-site links
 *   on a Sheltüh-ticketed event). Keys other than a section's own are
 *   ignored. Plain text: anything HTML-like is kept as typed.
 * The database's events_sections_check holds the same shape and limits.
 */
export function parseEventSections(
  value: unknown,
  ticketingMode: TicketingMode,
  errors: Record<string, string>,
): EventSection[] | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!Array.isArray(value)) {
    errors.sections = "Send the sections as a list, or null.";
    return undefined;
  }
  const inputs: EventSectionInput[] = [];
  // Before any section is looked at.
  if (value.length > EVENT_SECTIONS_MAX_RAW) {
    errors.sections = EVENT_SECTIONS_TOO_MANY;
    return undefined;
  }
  for (const [index, raw] of (value as unknown[]).entries()) {
    const input = sectionInput(raw);
    if (!input) {
      errors[`sections[${index}]`] = "This section isn't one Sheltüh knows. Remove it and add it again.";
      return undefined;
    }
    inputs.push(input);
  }
  const result = validateEventSections(inputs, { ticketingMode, tooManyMarks });
  if (Object.keys(result.errors).length > 0) {
    Object.assign(errors, result.errors);
    return undefined;
  }
  return result.sections;
}

/** An event's state and the zone its times are entered and shown in, as stored. */
export type EventPlace = Pick<EventInput, "state" | "timeZone">;

/** A new event's place when the body sends none: Melbourne, as every event was before events had a zone. */
export const DEFAULT_EVENT_PLACE: EventPlace = { state: "VIC", timeZone: PLATFORM_TIME_ZONE };

/** An event's stored place (EventRecord's `state` / `timeZone`; absent in a record from before them: the default). */
export function storedPlaceOf(event: { state?: StateCode; timeZone?: AustralianTimeZone }): EventPlace {
  return event.state && event.timeZone ? { state: event.state, timeZone: event.timeZone } : DEFAULT_EVENT_PLACE;
}

/** An event's ticket types' stored `admits` (group tickets only), as ParseEventOptions.storedAdmits wants them. */
export function storedAdmitsOf(event: { ticketTypes: { id: string; admits?: number }[] }): ReadonlyMap<string, number> {
  return new Map(event.ticketTypes.flatMap((t) => (typeof t.admits === "number" ? [[t.id, t.admits] as const] : [])));
}

/** The state, as `state` is sent: one of STATE_CODES exactly. */
function isStateCode(value: unknown): value is StateCode {
  return typeof value === "string" && (STATE_CODES as readonly string[]).includes(value);
}

/** Whether `zone` is one an event in `state` may use (ZONES_BY_STATE: the events_place_check constraint's table). */
export function isZoneOfState(state: StateCode, zone: unknown): zone is AustralianTimeZone {
  return typeof zone === "string" && (ZONES_BY_STATE[state] as readonly string[]).includes(zone);
}

/**
 * The suburb `suburb` names in `state`, or null: the text with the state
 * after it ("Richmond NSW"), or the text alone when it already names the
 * state ("Richmond NSW" as the API returned it, which "Richmond NSW NSW"
 * wouldn't find). Only ever a locality in `state`.
 */
function localityIn(suburb: string, state: StateCode) {
  for (const text of [`${suburb} ${state}`, suburb]) {
    const place = findLocality(text);
    if (place?.state === state) return place;
  }
  return null;
}

/**
 * `state` and `timeZone`, sent together or not at all (errors under those
 * names), and the suburb checked against the state:
 * - neither sent (absent or null): `fallback` (the stored place on edit, the
 *   default on create), and the suburb as typed, so a client that predates
 *   them keeps working, its times read in the stored zone;
 * - both: `state` one of STATE_CODES, `timeZone` one of ZONES_BY_STATE[state],
 *   and `suburb` a locality in that state (lib/location.ts), saved as its
 *   display name; otherwise fieldErrors.suburb, with a near spelling in the
 *   state when there's one ("Did you mean Fremantle, WA?"), else how to
 *   name a place in another state ("Richmond, NSW", as the editor's field
 *   takes it: it has no state control of its own);
 * - only one: an error on the missing one.
 *
 * `zoneForTimes` is the zone to read the times in: null when the place is in
 * error (the times then aren't converted).
 */
export function parsePlace(
  body: RawEventBody,
  suburb: string,
  errors: Record<string, string>,
  fallback: EventPlace = DEFAULT_EVENT_PLACE,
): { place: EventPlace; suburb: string; zoneForTimes: AustralianTimeZone | null } {
  const stateSent = body.state !== undefined && body.state !== null;
  const zoneSent = body.timeZone !== undefined && body.timeZone !== null;
  if (!stateSent && !zoneSent) return { place: fallback, suburb, zoneForTimes: fallback.timeZone };
  if (!stateSent || !zoneSent) {
    if (!stateSent) errors.state = "Choose the event's state or territory (sent with its time zone).";
    if (!zoneSent) errors.timeZone = "Choose the event's time zone (sent with its state or territory).";
    return { place: fallback, suburb, zoneForTimes: null };
  }
  if (!isStateCode(body.state)) {
    errors.state = "Choose a state or territory.";
    return { place: fallback, suburb, zoneForTimes: null };
  }
  const state = body.state;
  if (!isZoneOfState(state, body.timeZone)) {
    errors.timeZone = `Choose a time zone used in ${state}.`;
    return { place: fallback, suburb, zoneForTimes: null };
  }
  const place: EventPlace = { state, timeZone: body.timeZone };
  // An empty suburb already has its "required" error.
  if (!suburb || errors.suburb) return { place, suburb, zoneForTimes: place.timeZone };
  const locality = localityIn(suburb, state);
  if (!locality) {
    const near = didYouMean(`${suburb} ${state}`);
    errors.suburb =
      near && near.state === state
        ? `We couldn't find that suburb in ${state}. Did you mean ${placeName(near.name, near.state)}?`
        : `We couldn't find that suburb in ${state}. Check the spelling, or add the state it's in (“Richmond, NSW”).`;
    return { place, suburb, zoneForTimes: place.timeZone };
  }
  return { place, suburb: locality.name, zoneForTimes: place.timeZone };
}

export const LOCATION_CHOOSE = "Find the venue on Google Maps, or drop a pin on the map.";
export const PIN_OUTSIDE_AUSTRALIA = "Put the pin on the venue: it has to be in Australia.";
const PLACE_ID_INVALID = "That Google Maps place isn't valid. Search for the venue again, or drop a pin instead.";

/** A coordinate to 6 decimal places (about 10 cm), as it's stored. */
function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/** `{lat, lng}`: finite numbers inside AUSTRALIA_BOUNDS (lib/geo.ts; events_venue_pin_bounds), rounded. Null with an error otherwise. */
function parsePin(value: unknown, errors: Record<string, string>): { lat: number; lng: number } | null {
  const pin = value && typeof value === "object" && !Array.isArray(value) ? (value as { lat?: unknown; lng?: unknown }) : null;
  if (!pin || typeof pin.lat !== "number" || typeof pin.lng !== "number") {
    errors.location = "Put the pin on the venue.";
    return null;
  }
  const rounded = { lat: round6(pin.lat), lng: round6(pin.lng) };
  if (!Number.isFinite(rounded.lat) || !Number.isFinite(rounded.lng) || !isInAustralia(rounded)) {
    errors.location = PIN_OUTSIDE_AUSTRALIA;
    return null;
  }
  return rounded;
}

/**
 * The body's `location` (lib/api/types.ts VenueLocationInput), errors under
 * `location`:
 * - absent: undefined (create: none; edit: the stored one is kept);
 * - null: cleared (`legacy`);
 * - `{source: "places", placeId, pin?}`: placeId matching PLACE_ID_PATTERN;
 *   pin optional (absent or null: none);
 * - `{source: "manual_pin", pin}`: pin required.
 * Only the shape and bounds here: the pin against the suburb is checked by
 * parseEventInput, and a new place id with Google by the handler
 * (verifyVenuePlace).
 */
export function parseLocation(value: unknown, errors: Record<string, string>): LocationInput | undefined {
  if (value === undefined) return undefined;
  if (value === null) return { source: "legacy", placeId: null, pin: null };
  const body = typeof value === "object" && !Array.isArray(value) ? (value as { source?: unknown; placeId?: unknown; pin?: unknown }) : null;
  if (body?.source === "places") {
    if (typeof body.placeId !== "string" || !PLACE_ID_PATTERN.test(body.placeId)) {
      errors.location = PLACE_ID_INVALID;
      return undefined;
    }
    const pin = body.pin === undefined || body.pin === null ? null : parsePin(body.pin, errors);
    return errors.location ? undefined : { source: "places", placeId: body.placeId, pin };
  }
  if (body?.source === "manual_pin") {
    if (body.placeId !== undefined && body.placeId !== null) {
      errors.location = "A dropped pin has no Google Maps place.";
      return undefined;
    }
    const pin = parsePin(body.pin, errors);
    return pin ? { source: "manual_pin", placeId: null, pin } : undefined;
  }
  errors.location = LOCATION_CHOOSE;
  return undefined;
}

/**
 * The pin's check against the suburb the event names (`suburb`, in `state`):
 * within the locality's reach plus PIN_REACH_MARGIN_KM (lib/location.ts
 * isPinNearLocality). An error under `location` when it isn't, or when the
 * suburb can't be found in the state (only possible for a client that sends
 * no state: otherwise parsePlace has already refused it).
 */
function checkPinNearSuburb(
  pin: { lat: number; lng: number },
  suburb: string,
  state: StateCode,
  errors: Record<string, string>,
): void {
  const locality = localityIn(suburb, state);
  if (!locality) {
    errors.location = "We couldn't check the pin against the suburb. Check the suburb's spelling.";
    return;
  }
  if (!isPinNearLocality(locality, pin)) {
    errors.location = `The pin is more than ${PIN_REACH_MARGIN_KM} km outside ${placeName(locality.name, locality.state)}. Move it onto the venue, or check the suburb.`;
  }
}

/** What parseEventInput needs besides the body. */
export interface ParseEventOptions {
  /**
   * The event's stored place, on edit: used when the body sends neither
   * `state` nor `timeZone`, so its times are read in the zone they were
   * entered in. Absent (create): DEFAULT_EVENT_PLACE.
   */
  storedPlace?: EventPlace;
  /** The event's ticket types' stored `admits`, on edit (requireTicketTypes: group tickets switched off still keep their own). */
  storedAdmits?: ReadonlyMap<string, number>;
}

/**
 * A free-text field as sent, without its text-direction control characters
 * (lib/text-direction.ts), before it's checked and trimmed: removed, not
 * refused, so text pasted from elsewhere still saves. Anything else as sent.
 */
function withoutDirectionControls(value: unknown): unknown {
  return typeof value === "string" ? stripDirectionControls(value) : value;
}

/**
 * The event body for POST and PATCH (organiser and admin alike), validated:
 * 400 with fieldErrors for everything wrong at once. `start`, `end` and
 * `lastEntry` are local {date, time} pairs, read in the event's zone
 * (parsePlace: the one sent, else the stored one on edit, else Melbourne).
 * The title, description, venue name and address, suburb, and each ticket
 * type's name and description (requireTicketTypes) lose their text-direction
 * control characters first, so a field of nothing else is blank.
 */
export function parseEventInput(body: RawEventBody, options: ParseEventOptions = {}): EventInput {
  const errors: Record<string, string> = {};

  const title = requireString(withoutDirectionControls(body.title), "title", errors, 150);
  const description = requireString(withoutDirectionControls(body.description), "description", errors, 4000);
  const category = requireCategory(body.category, "category", errors);
  const venueName = requireString(withoutDirectionControls(body.venueName), "venueName", errors, 150);
  const venueAddress = requireString(withoutDirectionControls(body.venueAddress), "venueAddress", errors, 250);
  const typedSuburb = requireString(withoutDirectionControls(body.suburb), "suburb", errors, 100);
  const { place, suburb, zoneForTimes } = parsePlace(body, typedSuburb, errors, options.storedPlace);
  // With the place in error, the times can't be read yet: their errors wait for a valid zone.
  const startsAt = zoneForTimes ? requireLocalDateTime(body.start, "start", errors, zoneForTimes) : undefined;
  const endsAt = zoneForTimes ? requireLocalDateTime(body.end, "end", errors, zoneForTimes) : undefined;
  const ticketing = parseTicketing(body, errors);
  const refund = parseRefundPolicy(body, errors);
  const location = parseLocation(body.location, errors);
  const beforeYouGo = parseBeforeYouGo(body.beforeYouGo, errors);
  const ticketNote = parseTicketNote(body.ticketNote, errors);
  const lastEntryAt = parseLastEntry(body.lastEntry, zoneForTimes, startsAt, endsAt, errors);
  const ageRestriction = parseAgeRestriction(body.ageRestriction, errors);
  const sections = parseEventSections(body.sections, ticketing.ticketingMode, errors);
  const summary = parseSummary(body.summary, errors);
  const accessDetails = parseAccessDetails(body.accessDetails, errors);
  const postcode = parsePostcode(body.postcode, errors);
  // An empty or unknown suburb already has its own error.
  if (location?.pin && suburb && !errors.suburb && !errors.state && !errors.timeZone) {
    checkPinNearSuburb(location.pin, suburb, place.state, errors);
  }

  // An external event has no Sheltüh ticket types: none may be sent (an
  // absent, null or empty list is fine), rather than being silently dropped.
  let ticketTypes: TicketTypeInput[] = [];
  if (ticketing.ticketingMode === "external" && !errors.ticketingMode) {
    if (!(body.ticketTypes === undefined || body.ticketTypes === null) &&
        !(Array.isArray(body.ticketTypes) && body.ticketTypes.length === 0)) {
      errors.ticketTypes = "Events with tickets sold on another site don't have Sheltüh ticket types.";
    }
  } else {
    ticketTypes = requireTicketTypes(body.ticketTypes, "ticketTypes", errors, { storedAdmits: options.storedAdmits });
  }

  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
    errors.end = "End time must be after the start time.";
  }

  if (Object.keys(errors).length > 0) fail(errors);

  return {
    title,
    description,
    category,
    venueName,
    venueAddress,
    suburb,
    ...place,
    startsAt: startsAt as string,
    endsAt: endsAt as string,
    ticketTypes,
    ...ticketing,
    ...refund,
    ...(location ? { location } : {}),
    ...(beforeYouGo !== undefined ? { beforeYouGo } : {}),
    ...(ticketNote !== undefined ? { ticketNote } : {}),
    ...(lastEntryAt !== undefined ? { lastEntryAt } : {}),
    ...(ageRestriction !== undefined ? { ageRestriction } : {}),
    ...(sections !== undefined ? { sections } : {}),
    ...(summary !== undefined ? { summary } : {}),
    ...(accessDetails !== undefined ? { accessDetails } : {}),
    ...(postcode !== undefined ? { postcode } : {}),
  };
}

/** What an organiser may change while their event is live (PATCH /api/events/{id}/live). */
export const LIVE_EDIT_FIELDS = [
  "description",
  "category",
  "beforeYouGo",
  "ticketNote",
  "ageRestriction",
  "sections",
  "summary",
  "accessDetails",
] as const;
export type LiveEditField = (typeof LIVE_EDIT_FIELDS)[number];

/** A live edit: only the fields sent (each optional; absent is kept), validated as on PATCH /api/events/{id}. */
export type LiveEventFields = Partial<Pick<EventInput, LiveEditField>>;

/** Shown on a field that can't change while the event is live. */
export const LIVE_EDIT_LOCKED = "This can't be changed while the event is live. Contact Sheltüh to change it.";
/** Shown when a live edit sends nothing to change. */
export const LIVE_EDIT_EMPTY = `Send at least one of: ${LIVE_EDIT_FIELDS.join(", ")}.`;

const isLiveEditField = (key: string): key is LiveEditField => (LIVE_EDIT_FIELDS as readonly string[]).includes(key);
/** A key worth naming back in fieldErrors (any other gets the one `body` error). */
const NAMEABLE_KEY = /^[A-Za-z][A-Za-z0-9]{0,39}$/;

/**
 * The body of PATCH /api/events/{id}/live: `expectedUpdatedAt` (required: the
 * EventRecord.updatedAt the client read) and at least one of
 * LIVE_EDIT_FIELDS, each checked exactly as parseEventInput checks it
 * (`description` required text of at most 4000 characters, text-direction
 * controls removed; `category` one of the list; `beforeYouGo`, `ticketNote`,
 * `ageRestriction`, `sections`, `summary`, `accessDetails` with null
 * clearing them, and sections checked against the event's own
 * `ticketingMode`). The postcode is part of the address: never live. Any other key is refused, never
 * ignored: fieldErrors[key] = LIVE_EDIT_LOCKED (`body` for a key that isn't
 * a plain name). 400 with every error at once.
 */
export function parseLiveEventEdit(
  body: Record<string, unknown>,
  ticketingMode: TicketingMode,
): { fields: LiveEventFields; expectedUpdatedAt: string } {
  const errors: Record<string, string> = {};
  for (const key of Object.keys(body)) {
    if (key === "expectedUpdatedAt" || isLiveEditField(key)) continue;
    if (NAMEABLE_KEY.test(key)) errors[key] = LIVE_EDIT_LOCKED;
    else errors.body = "Send only the fields that can change while the event is live.";
  }
  const expectedUpdatedAt = parseOptionalExpectedUpdatedAt(body.expectedUpdatedAt, errors);
  if (expectedUpdatedAt === null && !errors.expectedUpdatedAt) errors.expectedUpdatedAt = EXPECTED_UPDATED_AT_MESSAGE;

  const fields: LiveEventFields = {};
  if (body.description !== undefined) {
    fields.description = requireString(withoutDirectionControls(body.description), "description", errors, 4000);
  }
  if (body.category !== undefined) fields.category = requireCategory(body.category, "category", errors);
  const beforeYouGo = parseBeforeYouGo(body.beforeYouGo, errors);
  if (beforeYouGo !== undefined) fields.beforeYouGo = beforeYouGo;
  const ticketNote = parseTicketNote(body.ticketNote, errors);
  if (ticketNote !== undefined) fields.ticketNote = ticketNote;
  const ageRestriction = parseAgeRestriction(body.ageRestriction, errors);
  if (ageRestriction !== undefined) fields.ageRestriction = ageRestriction;
  const sections = parseEventSections(body.sections, ticketingMode, errors);
  if (sections !== undefined) fields.sections = sections;
  const summary = parseSummary(body.summary, errors);
  if (summary !== undefined) fields.summary = summary;
  const accessDetails = parseAccessDetails(body.accessDetails, errors);
  if (accessDetails !== undefined) fields.accessDetails = accessDetails;

  const sent = LIVE_EDIT_FIELDS.some((key) => body[key] !== undefined);
  if (!sent && Object.keys(errors).length === 0) throw new HttpError(400, LIVE_EDIT_EMPTY);
  if (Object.keys(errors).length > 0) fail(errors);
  return { fields, expectedUpdatedAt: expectedUpdatedAt as string };
}
