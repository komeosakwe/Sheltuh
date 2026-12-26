import { MIN_PAID_TICKET_CENTS } from "@/lib/fees";
import { groupTicketsEnabled } from "@/lib/group-tickets-flag";
import { stripDirectionControls } from "@/lib/text-direction";
import { MAX_GROUP_SIZE } from "@/lib/ticket-groups";
import { URL_DISALLOWED } from "@/lib/ticketing";
import { localToUtcIso, PLATFORM_TIME_ZONE } from "@/lib/time-zones";
import type { BannerFit } from "@/lib/types";
import { isPlainEmailAddress, MAX_EMAIL_LENGTH } from "./email-address";
import { HttpError } from "./http";
import { EVENT_CATEGORIES, type EventCategory, type FeePolicy, type TicketTypeInput } from "./types";

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_REGEX = /^\d{2}:\d{2}$/;

export function fail(fieldErrors: Record<string, string>): never {
  throw new HttpError(400, "Please fix the highlighted fields.", fieldErrors);
}

export function requireString(value: unknown, field: string, errors: Record<string, string>, maxLength = 2000): string {
  if (typeof value !== "string" || !value.trim()) {
    errors[field] = "This field is required.";
    return "";
  }
  if (value.length > maxLength) {
    errors[field] = `Must be ${maxLength} characters or fewer.`;
    return value.trim();
  }
  return value.trim();
}

/**
 * A single plain address (isPlainEmailAddress): no display names, comments,
 * quoted local parts or lists, so a stored value can only ever be one recipient.
 */
export function requireEmail(value: unknown, field: string, errors: Record<string, string>): string {
  const email = requireString(value, field, errors, MAX_EMAIL_LENGTH);
  if (email && !errors[field] && !isPlainEmailAddress(email)) {
    errors[field] = "Enter a valid email address.";
  }
  return email;
}

export function requireCategories(value: unknown, field: string, errors: Record<string, string>): EventCategory[] {
  if (!Array.isArray(value) || value.length === 0) {
    errors[field] = "Choose at least one category.";
    return [];
  }
  const invalid = value.filter((v) => !EVENT_CATEGORIES.includes(v));
  if (invalid.length > 0) {
    errors[field] = "Contains an unknown category.";
    return [];
  }
  return value as EventCategory[];
}

export function requireCategory(value: unknown, field: string, errors: Record<string, string>): EventCategory {
  if (typeof value !== "string" || !EVENT_CATEGORIES.includes(value as EventCategory)) {
    errors[field] = "Choose a valid category.";
    return "live-music";
  }
  return value as EventCategory;
}

/** Longest URL accepted (matches the organisers.website_url check constraint). */
export const MAX_URL_LENGTH = 2048;

// Control, invisible-format, separator and whitespace characters (NUL
// included, which Postgres text can't store), and backslashes, which URL
// parsers read as "/" (so "https://a.example\@b.example" goes to
// a.example while reading like b.example). None belong in a URL as typed.
// Shared with the external ticket link's check (lib/ticketing.ts).

/**
 * An optional URL, trimmed. A new value must start with `https://` as typed
 * (the database checks http(s)), so the stored text is always safe to use as
 * a link's href, whatever the URL parser would have normalised. It can't
 * carry a username or password ("https://bank.example@evil.example" reads as
 * one site and goes to another), or any of URL_DISALLOWED.
 *
 * `current` is the value already stored: sent back exactly as it is, it's
 * kept even if it predates these rules (an `http://` site), so a client that
 * sends the whole record back doesn't fail on a field nobody changed.
 */
export function optionalUrl(
  value: unknown,
  field: string,
  errors: Record<string, string>,
  options: { current?: string } = {},
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    errors[field] = "Enter a valid URL.";
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (options.current !== undefined && trimmed === options.current) return trimmed;
  if (trimmed.length > MAX_URL_LENGTH) {
    errors[field] = `Must be ${MAX_URL_LENGTH} characters or fewer.`;
    return undefined;
  }
  if (/^http:\/\//i.test(trimmed)) {
    errors[field] = "Use your site's secure address, starting with https://";
    return undefined;
  }
  let url: URL;
  try {
    if (!/^https:\/\//i.test(trimmed) || URL_DISALLOWED.test(trimmed)) throw new Error("not a plain https URL");
    url = new URL(trimmed);
    if (url.protocol !== "https:") throw new Error("not https");
  } catch {
    errors[field] = "Enter a valid URL, including https://";
    return undefined;
  }
  // The authority as typed (up to the first / ? or #), as well as the parser's view.
  const authority = trimmed.slice("https://".length).split(/[/?#]/, 1)[0];
  if (authority.includes("@") || url.username || url.password) {
    errors[field] = "Enter the address without a username or password.";
    return undefined;
  }
  return trimmed;
}

/** A local time that never happens: the clocks go forward over it (daylight saving starts). */
export const DST_GAP_MESSAGE =
  "That time doesn't exist on that day: the clocks go forward an hour for daylight saving. Choose a time after the change.";

/** Whether "YYYY-MM-DD" "HH:mm" (already pattern-checked) is a real calendar date and time of day, in any zone. */
function isCalendarDateTime(date: string, time: string): boolean {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  if (hour > 23 || minute > 59) return false;
  const roundTrip = new Date(Date.UTC(year, month - 1, day));
  return roundTrip.getUTCFullYear() === year && roundTrip.getUTCMonth() === month - 1 && roundTrip.getUTCDate() === day;
}

/**
 * Validates a {date, time} pair that's local to `timeZone` (an IANA zone the
 * caller has already checked) and converts it to a UTC ISO instant
 * (localToUtcIso, lib/time-zones.ts). A time in a daylight-saving gap is an
 * error (DST_GAP_MESSAGE); a time that happens twice (the clocks go back) is
 * its earlier instant. Returns undefined (and records an error) if invalid.
 */
export function requireLocalDateTime(
  value: unknown,
  field: string,
  errors: Record<string, string>,
  timeZone: string,
): string | undefined {
  if (typeof value !== "object" || value === null) {
    errors[field] = "Enter a date and time.";
    return undefined;
  }
  const { date, time } = value as { date?: unknown; time?: unknown };
  if (typeof date !== "string" || !DATE_REGEX.test(date)) {
    errors[field] = "Enter a valid date.";
    return undefined;
  }
  if (typeof time !== "string" || !TIME_REGEX.test(time)) {
    errors[field] = "Enter a valid time.";
    return undefined;
  }
  try {
    return localToUtcIso(date, time, timeZone);
  } catch {
    // A real date and time that localToUtcIso refused can only be one the zone skips.
    errors[field] = isCalendarDateTime(date, time) ? DST_GAP_MESSAGE : "Enter a valid date and time.";
    return undefined;
  }
}

/** requireLocalDateTime in Australia/Melbourne, the platform's zone. */
export function requireMelbourneDateTime(
  value: unknown,
  field: string,
  errors: Record<string, string>,
): string | undefined {
  return requireLocalDateTime(value, field, errors, PLATFORM_TIME_ZONE);
}

/** The editor's limit (lib/event-draft.ts), enforced here too. */
export const MAX_TICKET_DESCRIPTION_LENGTH = 300;
/** Ticket types per event: an event's moderation log and records carry the whole list, so it's bounded. */
export const MAX_TICKET_TYPES = 20;

/** What requireTicketTypes may know about the tiers an edit changes (none for a new event). */
export interface TicketTypeOptions {
  /**
   * Ticket type id -> the `admits` stored for it. While group tickets are
   * switched off (groupTicketsEnabled), an edit may still send the value a
   * tier already has, so an event with a group ticket stays editable.
   */
  storedAdmits?: ReadonlyMap<string, number>;
}

export const ADMITS_RANGE_MESSAGE = `People per ticket must be a whole number from 1 to ${MAX_GROUP_SIZE}.`;
export const ADMITS_OFF_MESSAGE = "Group tickets aren't available yet.";
export const ADMITS_FREE_MESSAGE = "A group ticket can't be free. Set a price, or admit one person.";

export function ticketAdmitsMultipleMessage(admits: number): string {
  return `A ticket for ${admits} people needs a quantity that's a multiple of ${admits}.`;
}

export function requireTicketTypes(
  value: unknown,
  field: string,
  errors: Record<string, string>,
  options: TicketTypeOptions = {},
): TicketTypeInput[] {
  if (!Array.isArray(value) || value.length === 0) {
    errors[field] = "Add at least one ticket type.";
    return [];
  }
  if (value.length > MAX_TICKET_TYPES) {
    errors[field] = `Add at most ${MAX_TICKET_TYPES} ticket types.`;
    return [];
  }
  const result: TicketTypeInput[] = [];
  const seenIds = new Set<string>();
  const duplicateIds = new Set<string>();

  value.forEach((raw, i) => {
    const prefix = `${field}[${i}]`;
    if (typeof raw !== "object" || raw === null) {
      errors[prefix] = "Invalid ticket type.";
      return;
    }
    const t = raw as Record<string, unknown>;
    // Text-direction control characters removed first (lib/text-direction.ts), as for the event's own text.
    const name = typeof t.name === "string" ? stripDirectionControls(t.name).trim() : "";
    const description = typeof t.description === "string" ? stripDirectionControls(t.description).trim() : "";
    if (!name) errors[`${prefix}.name`] = "Enter a ticket name.";
    else if (name.length > 150) errors[`${prefix}.name`] = "Must be 150 characters or fewer.";

    if (description.length > MAX_TICKET_DESCRIPTION_LENGTH) {
      errors[`${prefix}.description`] = `Must be ${MAX_TICKET_DESCRIPTION_LENGTH} characters or fewer.`;
    }

    const priceCents = t.priceCents;
    if (typeof priceCents !== "number" || !Number.isInteger(priceCents) || priceCents < 0) {
      errors[`${prefix}.priceCents`] = "Price must be a whole number of cents, 0 or more.";
    } else if (priceCents > 0 && priceCents < MIN_PAID_TICKET_CENTS) {
      errors[`${prefix}.priceCents`] = "A paid ticket must cost at least A$1.00 (or make it free).";
    }

    const feePolicy = t.feePolicy;
    if (feePolicy !== "buyer-pays" && feePolicy !== "organiser-absorbs") {
      errors[`${prefix}.feePolicy`] = "Choose who pays the booking fee.";
    }

    const quantityAvailable = t.quantityAvailable;
    if (typeof quantityAvailable !== "number" || !Number.isInteger(quantityAvailable) || quantityAvailable < 1) {
      errors[`${prefix}.quantityAvailable`] = "Enter how many tickets are available (1 or more).";
    }

    // Sequential release: absent keeps the stored value (the database reads the missing key); a boolean otherwise.
    const opensAfterPrevious = t.opensAfterPrevious;
    if (opensAfterPrevious !== undefined && typeof opensAfterPrevious !== "boolean") {
      errors[`${prefix}.opensAfterPrevious`] = "Must be true or false.";
    } else if (opensAfterPrevious === true && i === 0) {
      errors[`${prefix}.opensAfterPrevious`] = "The first ticket has nothing above it to wait for.";
    }

    // Group tickets: absent keeps the stored value (the database reads the missing key). 1 is a single ticket.
    // Paid only, and the quantity (in people) a multiple of it: the database's checks, said here first.
    const admits = t.admits;
    const givenId = typeof t.id === "string" && t.id ? t.id : undefined;
    if (admits !== undefined) {
      if (typeof admits !== "number" || !Number.isInteger(admits) || admits < 1 || admits > MAX_GROUP_SIZE) {
        errors[`${prefix}.admits`] = ADMITS_RANGE_MESSAGE;
      } else if (admits > 1) {
        if (!groupTicketsEnabled() && !(givenId !== undefined && options.storedAdmits?.get(givenId) === admits)) {
          errors[`${prefix}.admits`] = ADMITS_OFF_MESSAGE;
        } else if (priceCents === 0) {
          errors[`${prefix}.admits`] = ADMITS_FREE_MESSAGE;
        } else if (typeof quantityAvailable === "number" && Number.isInteger(quantityAvailable) && quantityAvailable % admits !== 0) {
          errors[`${prefix}.quantityAvailable`] = ticketAdmitsMultipleMessage(admits);
        }
      }
    }

    if (Object.keys(errors).some((k) => k.startsWith(prefix))) return;

    // Preserve a client-supplied id (so editing a draft keeps the same
    // ticket type stable across saves); mint a fresh one only when the
    // ticket has none yet.
    const id = typeof t.id === "string" && t.id ? t.id : crypto.randomUUID();
    if (id.length > 100) {
      errors[`${prefix}.id`] = "Invalid ticket type id.";
      return;
    }
    if (seenIds.has(id)) {
      duplicateIds.add(id);
    }
    seenIds.add(id);

    result.push({
      id,
      name,
      description: description || undefined,
      priceCents: priceCents as number,
      feePolicy: feePolicy as FeePolicy,
      quantityAvailable: quantityAvailable as number,
      ...(typeof opensAfterPrevious === "boolean" ? { opensAfterPrevious } : {}),
      ...(typeof admits === "number" ? { admits } : {}),
    });
  });

  if (duplicateIds.size > 0) {
    // The frontend keys per-ticket quantities and totals by this id
    // (TicketSelector.tsx) — a duplicate would silently merge two distinct
    // ticket types' quantities, so this is rejected outright rather than
    // de-duplicated.
    errors[field] = `Ticket types must have unique IDs (duplicated: ${Array.from(duplicateIds).join(", ")}).`;
    return [];
  }

  return result;
}

/**
 * A title as lowercase words joined by single hyphens, at most 80 characters:
 * the events.slug format (events_slug_check). The end is trimmed after the
 * cut, so a cut that lands on a word break can't leave a trailing "-". Empty when
 * the title has no letters or digits: withUniqueSlug falls back to "event".
 */
export function slugify(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}

const FOCUS_MESSAGE = "Focus must be two whole numbers from 0 to 100.";

function focusCoordinate(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
}

/**
 * A photo's focus point, `{ x, y }` as percentages from the left and top:
 * integers 0..100. `null` for "no focus" (the crop centres) when both are
 * null or undefined; one without the other, or anything else, is a 400 with
 * `fieldErrors.imageFocus`. Mirrors the check constraint event_images_focus_check.
 */
export function parseImageFocus(x: unknown, y: unknown): { x: number; y: number } | null {
  const missing = (value: unknown) => value === null || value === undefined;
  if (missing(x) && missing(y)) return null;
  const fx = focusCoordinate(x);
  const fy = focusCoordinate(y);
  if (fx === null || fy === null) fail({ imageFocus: FOCUS_MESSAGE });
  return { x: fx, y: fy };
}

/** A body's `focus` value: `{ x, y }` (integers 0..100) or null (clear); undefined when it's anything else. */
function focusValue(focus: unknown): { x: number; y: number } | null | undefined {
  if (focus === null) return null;
  if (typeof focus !== "object" || Array.isArray(focus)) return undefined;
  const { x, y } = focus as Record<string, unknown>;
  const fx = focusCoordinate(x);
  const fy = focusCoordinate(y);
  return fx === null || fy === null ? undefined : { x: fx, y: fy };
}

const BANNER_FIT_MESSAGE = 'The banner fit must be "crop" or "whole".';

/** What a PATCH of a saved photo's display changes: the focus only when `setFocus`, the fit only when not null. */
export interface ImageDisplayUpdate {
  setFocus: boolean;
  focus: { x: number; y: number } | null;
  bannerFit: BannerFit | null;
}

/**
 * The body of PATCH /events/{id}/image (and the admin's):
 * `{ focus?: { x, y } | null, bannerFit?: "crop" | "whole" }`, at least one
 * key; an absent key keeps the stored value. Neither key, or a bad focus, is a
 * 400 with `fieldErrors.imageFocus` (as the focus-only body always was); a
 * bad fit, `fieldErrors.bannerFit`. Mirrors event_images_focus_check and
 * event_images_banner_fit_check.
 */
export function parseImageDisplayBody(body: Record<string, unknown>): ImageDisplayUpdate {
  const setFocus = "focus" in body;
  const hasFit = "bannerFit" in body;
  if (!setFocus && !hasFit) fail({ imageFocus: FOCUS_MESSAGE });
  const errors: Record<string, string> = {};
  const focus = setFocus ? focusValue(body.focus) : null;
  if (focus === undefined) errors.imageFocus = FOCUS_MESSAGE;
  const fit = body.bannerFit;
  const bannerFit = fit === "crop" || fit === "whole" ? fit : null;
  if (hasFit && bannerFit === null) errors.bannerFit = BANNER_FIT_MESSAGE;
  if (Object.keys(errors).length > 0) fail(errors);
  return { setFocus, focus: focus ?? null, bannerFit };
}

/** The focus in an upload's query string (`?fx=&fy=`, plain digits); absent means none. */
export function parseFocusQuery(url: string): { x: number; y: number } | null {
  const params = new URL(url).searchParams;
  const digits = (name: string) => {
    const raw = params.get(name);
    return raw === null ? undefined : /^\d{1,3}$/.test(raw) ? Number(raw) : Number.NaN;
  };
  return parseImageFocus(digits("fx"), digits("fy"));
}

/** An ISO 8601 instant with a zone, as EventRecord.updatedAt is sent (`2026-12-12T01:02:03.456Z`). */
const ISO_INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|[+-](\d{2}):(\d{2}))$/;

export const EXPECTED_UPDATED_AT_MESSAGE = "Send the updatedAt of the version you're editing.";

/**
 * An optional `expectedUpdatedAt`: absent or null, none (null); otherwise an
 * ISO 8601 instant with a zone (EventRecord.updatedAt as it was read), with
 * every part in range so the database reads it too (a 30 February or an hour
 * of 24 is refused here, not a 500 there). Anything else sets
 * errors.expectedUpdatedAt.
 */
export function parseOptionalExpectedUpdatedAt(value: unknown, errors: Record<string, string>): string | null {
  if (value === undefined || value === null) return null;
  const match = typeof value === "string" ? ISO_INSTANT.exec(value) : null;
  if (!match) {
    errors.expectedUpdatedAt = EXPECTED_UPDATED_AT_MESSAGE;
    return null;
  }
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const [offsetHours, offsetMinutes] = [Number(match[7] ?? 0), Number(match[8] ?? 0)];
  const date = new Date(Date.UTC(year, month - 1, day));
  const valid =
    year >= 1 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    hour <= 23 &&
    minute <= 59 &&
    second <= 59 &&
    offsetHours <= 14 &&
    offsetMinutes <= 59;
  if (!valid) {
    errors.expectedUpdatedAt = EXPECTED_UPDATED_AT_MESSAGE;
    return null;
  }
  return match[0];
}
