import { requireCaller } from "../auth";
import {
  PG_CHECK_VIOLATION,
  PG_FOREIGN_KEY_VIOLATION,
  PG_UNIQUE_VIOLATION,
  pgConstraint,
  pgErrorCode,
  type Db,
} from "../db";
import { EVENT_EDIT_CONFLICT_CODE } from "@/lib/api/types";
import { AGE_RESTRICTION_TIGHTENED, AGE_RESTRICTION_TIGHTENED_CODE } from "@/lib/age-restriction";
import { REFUND_POLICY_TIGHTENED_CODE } from "@/lib/refund-policy";
import { storedTicketingLinkErrors } from "@/lib/event-sections";
import { sendReviewEmailsSoon } from "../email-outbox";
import { parseEventInput, storedAdmitsOf, storedPlaceOf, type EventInput, type LocationInput } from "../event-input";
import { createdPrivate, HttpError, okPrivate, readJson } from "../http";
import { decodeCursor, parseLimit, toPage } from "../pagination";
import {
  ADMIN_PAYOUTS_REQUIRED,
  isPayoutsRefusal,
  PAYOUTS_REQUIRED_CODE,
  PAYOUTS_REQUIRED_TO_SUBMIT,
  payoutsRefused,
  payoutsRequired,
} from "../payouts-refusal";
import { withListingFieldsSupported } from "../listing-fields";
import { locationRequired } from "../location-refusal";
import { refuseWithoutLogo } from "../logo-refusal";
import { refuseIncompleteListing } from "../listing-refusal";
import { ORGANISER_EVENT_LIST_SELECT, toEvent } from "../records";
import type { Handler } from "../route";
import type { EventRecord } from "../types";
import {
  ADMITS_FREE_MESSAGE,
  ADMITS_RANGE_MESSAGE,
  fail,
  parseOptionalExpectedUpdatedAt,
  slugify,
} from "../validation";
import { requireEvent, requireOwnEvent } from "./event-queries";
import { requireApprovedOrganiser } from "./organiser-guard";
import { refuseStaleVenueLocation, verifyVenuePlace } from "./places";

const SLUG_ATTEMPTS = 5;

/** The event's fields as the private.*_event functions read them (p_fields). */
export type EventFields = Omit<EventInput, "ticketTypes" | "location"> & {
  /** Sent only with a location (parseLocation): absent, the stored one is kept (none on create). */
  locationSource?: LocationInput["source"];
  placeId?: string | null;
  pinLat?: number | null;
  pinLng?: number | null;
};

/**
 * Everything but the ticket types, which are stored in their own table, with
 * the location as the database's flat keys (locationSource, placeId, pinLat,
 * pinLng), and only when one was sent.
 */
export function eventFields(input: EventInput): EventFields {
  const fields: Partial<EventInput> = { ...input };
  delete fields.ticketTypes;
  delete fields.location;
  const location = input.location;
  if (!location) return fields as EventFields;
  return {
    ...(fields as EventFields),
    locationSource: location.source,
    placeId: location.placeId,
    pinLat: location.pin?.lat ?? null,
    pinLng: location.pin?.lng ?? null,
  };
}

/** A seated tier is sold by seat, not released in turn. */
export const SEATED_NO_LOCK = "A ticket with seats on the seat map can't wait for another ticket to sell out.";
/** A group ticket's number of people is part of what buyers (or pending orders) paid for. */
export const ADMITS_FROZEN = "A ticket that has sales or orders can't change how many people it admits.";
/** The quantity is counted in people, and only whole groups are sold. */
export const ADMITS_NOT_MULTIPLE = "The quantity of a group ticket must be a multiple of the number of people it admits.";
/** Seats are sold one person at a time. */
export const ADMITS_SEATED = "A ticket with seats on the seat map can't be a group ticket.";
/** Version 1: no seat map and group tickets on one event. */
export const ADMITS_WITH_SEAT_MAP = "Group tickets can't be used on an event with a seat map.";
/** The first ticket has none above it. */
export const FIRST_NO_LOCK = "The first ticket has nothing above it to wait for.";

/** Turns the database's inventory guards into messages an organiser can act on. */
export function ticketTypeConflict(err: unknown): never {
  if (pgErrorCode(err) === PG_FOREIGN_KEY_VIOLATION && pgConstraint(err) === "event_seats_ticket_type_fkey") {
    throw new HttpError(
      409,
      "A ticket type with seats on the seat map can't be removed. Move its seats to another ticket type first.",
      { ticketTypes: "A ticket type with seats on the seat map can't be removed." },
    );
  }
  if (pgErrorCode(err) === PG_FOREIGN_KEY_VIOLATION && pgConstraint(err)?.startsWith("tickets_")) {
    throw new HttpError(409, "A ticket type that has already sold tickets can't be removed.");
  }
  if (pgErrorCode(err) === PG_CHECK_VIOLATION && pgConstraint(err) === "ticket_types_not_oversold") {
    throw new HttpError(409, "A ticket type's quantity can't go below the number already sold.");
  }
  // Sequential release: the handlers check these first; the constraints hold whatever else got through.
  if (pgErrorCode(err) === PG_CHECK_VIOLATION && pgConstraint(err) === "ticket_types_lock_ga_only") {
    throw new HttpError(400, SEATED_NO_LOCK, { ticketTypes: SEATED_NO_LOCK });
  }
  if (pgErrorCode(err) === PG_CHECK_VIOLATION && pgConstraint(err) === "ticket_types_lock_not_first") {
    throw new HttpError(400, FIRST_NO_LOCK, { ticketTypes: FIRST_NO_LOCK });
  }
  // Group tickets: the handlers and requireTicketTypes check these first; the constraints hold whatever else got through.
  if (pgErrorCode(err) === PG_CHECK_VIOLATION) {
    switch (pgConstraint(err)) {
      case "ticket_types_admits_frozen":
        throw new HttpError(409, ADMITS_FROZEN, { ticketTypes: ADMITS_FROZEN });
      case "ticket_types_admits_multiple":
        throw new HttpError(400, ADMITS_NOT_MULTIPLE, { ticketTypes: ADMITS_NOT_MULTIPLE });
      case "ticket_types_group_paid":
        throw new HttpError(400, ADMITS_FREE_MESSAGE, { ticketTypes: ADMITS_FREE_MESSAGE });
      case "ticket_types_admits_ga_only":
        throw new HttpError(400, ADMITS_SEATED, { ticketTypes: ADMITS_SEATED });
      case "ticket_types_admits_range":
        throw new HttpError(400, ADMITS_RANGE_MESSAGE, { ticketTypes: ADMITS_RANGE_MESSAGE });
    }
  }
  throw err;
}

// The payouts rule's errors live in ../payouts-refusal, which (unlike this
// module) doesn't load the suburb table; re-exported for this module's callers.
export {
  ADMIN_PAYOUTS_REQUIRED,
  isPayoutsRefusal,
  PAYOUTS_REQUIRED_CODE,
  PAYOUTS_REQUIRED_TO_SUBMIT,
  payoutsRefused,
  payoutsRequired,
};

/**
 * A seated tier's capacity is set by the seat map (its unblocked seats; the
 * database's ticket_types_seated_capacity trigger enforces it whatever is
 * sent). An edit's quantity for such a tier is replaced by the stored one,
 * so the editor's stale number neither errors nor shows up as an admin
 * "change".
 */
export function withSeatedCapacity(input: EventInput, current: EventRecord): EventInput {
  // Group tickets and a seat map don't mix in version 1 (the seat map's handlers refuse the other way round).
  if (current.seating) {
    input.ticketTypes.forEach((t, i) => {
      if (typeof t.admits === "number" && t.admits > 1) fail({ [`ticketTypes[${i}].admits`]: ADMITS_WITH_SEAT_MAP });
    });
  }
  const seated = new Map(current.ticketTypes.filter((t) => t.seated).map((t) => [t.id, t.quantityAvailable]));
  if (seated.size === 0) return input;
  // Sequential release is for general admission tiers only (ticket_types_lock_ga_only): 400, not a database error.
  input.ticketTypes.forEach((t, i) => {
    if (t.opensAfterPrevious === true && seated.has(t.id)) {
      fail({ [`ticketTypes[${i}].opensAfterPrevious`]: SEATED_NO_LOCK });
    }
  });
  return {
    ...input,
    ticketTypes: input.ticketTypes.map((t) => (seated.has(t.id) ? { ...t, quantityAvailable: seated.get(t.id) as number } : t)),
  };
}

/**
 * POST /api/events — creates a draft owned by the caller's organisation. An
 * optional `location` (lib/api/types.ts VenueLocationInput) is checked
 * (parseEventInput; a Google place with Google too, verifyVenuePlace: 400 /
 * 503 fieldErrors.location, 400 fieldErrors.suburb for another state).
 */
export const createEventDraft: Handler = async (req, _params, deps) => {
  const { db, verifyAccessToken } = deps;
  const caller = await requireCaller(req, verifyAccessToken);
  const organiser = await requireApprovedOrganiser(db, caller);
  const input = await withListingFieldsSupported(db, parseEventInput(await readJson(req)));
  await verifyVenuePlace(deps, caller, input);

  const id = await withUniqueSlug(input, db, async (slug) => {
    const [row] = await db.query<{ id: string }>(
      `select private.create_event_draft($1, $2, $3::text::jsonb, $4::text::jsonb) as id`,
      [organiser.organiserId, slug, JSON.stringify(eventFields(input)), JSON.stringify(input.ticketTypes)],
    );
    return row.id;
  });
  return createdPrivate(await requireEvent(db, id));
};

/**
 * The longest event slug: slugify's 80 characters, then "-" and the 6 of a
 * random ending. Printed link QR codes are sized for it (tests/link-qr.test.ts).
 */
export const EVENT_SLUG_MAX_LENGTH = 87;

/** The event's start date in its own zone, as slugify writes it ("23-jan-2027"). */
function startDateSlug(startsAt: string, timeZone: string): string {
  const at = new Date(startsAt);
  if (Number.isNaN(at.getTime())) return "";
  return slugify(new Intl.DateTimeFormat("en-AU", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(at));
}

/**
 * The readable addresses a new event tries, in order, before a random ending
 * (which reads like a code: /events/jme-2b1e13): the title's slug, then with
 * the suburb (unless the title already names it), then with the start date
 * in the event's zone, then with both ("thread-iv", "thread-iv-brunswick",
 * "thread-iv-23-jan-2027", "thread-iv-brunswick-23-jan-2027"). Each at most
 * EVENT_SLUG_MAX_LENGTH characters (a longer one is left out); no repeats.
 * Like any slug, minted once: a later change to the suburb or date doesn't
 * change it.
 */
export function slugCandidates(event: Pick<EventInput, "title" | "suburb" | "startsAt" | "timeZone">): string[] {
  const base = slugify(event.title) || "event";
  const suburb = slugify(event.suburb);
  const date = startDateSlug(event.startsAt, event.timeZone);
  const place = suburb && !`-${base}-`.includes(`-${suburb}-`) ? suburb : "";
  const candidates = [base, place && `${base}-${place}`, date && `${base}-${date}`, place && date && `${base}-${place}-${date}`];
  return [...new Set(candidates.filter((slug) => slug && slug.length <= EVENT_SLUG_MAX_LENGTH))];
}

/** A failed insert because the slug is taken (events_slug_key). */
function slugTaken(err: unknown): boolean {
  return pgErrorCode(err) === PG_UNIQUE_VIOLATION && pgConstraint(err) === "events_slug_key";
}

/**
 * Runs `insert` with a globally unique slug: the first of slugCandidates
 * that's free, or the title's with a short random ending when they're all
 * taken. The title's own is tried first without a read (the usual case); after
 * a collision, the others are looked up together (events_slug_key) before the
 * next try, and a slug taken in between (events_slug_key again) moves on to
 * the next. 500 after SLUG_ATTEMPTS collisions.
 */
export async function withUniqueSlug<T>(
  event: Pick<EventInput, "title" | "suburb" | "startsAt" | "timeZone">,
  db: Db,
  insert: (slug: string) => Promise<T>,
): Promise<T> {
  const candidates = slugCandidates(event);
  const tried = new Set<string>();
  let slug = candidates[0];
  for (let attempt = 0; attempt < SLUG_ATTEMPTS; attempt += 1) {
    try {
      return await insert(slug);
    } catch (err) {
      if (!slugTaken(err)) throw err;
    }
    tried.add(slug);
    const rows = await db.query<{ slug: string }>(`select slug from public.events where slug = any($1::text[])`, [
      candidates.filter((c) => !tried.has(c)),
    ]);
    const taken = new Set(rows.map((row) => row.slug));
    slug = candidates.find((c) => !tried.has(c) && !taken.has(c)) ?? `${candidates[0]}-${crypto.randomUUID().slice(0, 6)}`;
  }
  throw new HttpError(500, "Could not allocate a unique event URL — try a different title.");
}

/**
 * An edit that doesn't send `ticketingMode` keeps the event's stored
 * ticketing: its mode, and its link, free flag and price unless those are sent.
 * So a client that predates external ticketing can never turn an external
 * event into a Sheltüh-ticketed one (or trip the freeze) by leaving the
 * field out; sending ticket types for an external event is still a 400.
 */
function withStoredTicketing(body: Record<string, unknown>, current: EventRecord): Record<string, unknown> {
  if (body.ticketingMode !== undefined && body.ticketingMode !== null) return body;
  return {
    ...body,
    ticketingMode: current.ticketingMode ?? "sheltuh",
    externalTicketUrl: body.externalTicketUrl === undefined ? (current.externalTicketUrl ?? null) : body.externalTicketUrl,
    externalFree: body.externalFree === undefined ? current.externalFree === true : body.externalFree,
    externalPriceFromCents:
      body.externalPriceFromCents === undefined ? (current.externalPriceFromCents ?? null) : body.externalPriceFromCents,
  };
}

/**
 * Sections not sent are kept (parseEventSections), so they were never checked
 * against this edit's ticketing: an event made Sheltüh-ticketed (an external
 * one switched, without `sections`) would keep links to a ticketing site that
 * a save sending them refuses. 400 naming each, as that save would
 * (storedTicketingLinkErrors: TICKETING_LINK_REFUSED). Shared by the
 * organiser's and the admin's edits.
 */
export function refuseKeptTicketingLinks(
  body: Record<string, unknown>,
  input: Pick<EventInput, "ticketingMode">,
  current: Pick<EventRecord, "sections">,
): void {
  if (body.sections !== undefined || input.ticketingMode !== "sheltuh") return;
  const errors = storedTicketingLinkErrors(current.sections);
  if (Object.keys(errors).length > 0) fail(errors);
}

/**
 * An edit that would make the refund policy of an event with paid orders, or
 * pending ones that can still be paid (private.event_has_payable_orders), less
 * generous (private.refund_policy_tightens): buyers keep the terms they bought
 * under. Loosening is always allowed.
 */
export const REFUND_POLICY_TIGHTENED =
  "This event already has orders, so its refund policy can only become more generous: people who bought tickets keep the refunds they were offered.";

/** The 409 for a refused tightening: `code: "refund_policy_tightened"`, fieldErrors.refundPolicy. */
export function refundPolicyTightened(): HttpError {
  return new HttpError(409, REFUND_POLICY_TIGHTENED, { refundPolicy: REFUND_POLICY_TIGHTENED }, {
    code: REFUND_POLICY_TIGHTENED_CODE,
  });
}

/**
 * The 409 for an age restriction made stricter on an event with orders that are paid or can still be paid
 * (private.age_restriction_rank, private.event_has_payable_orders): `code: "age_restriction_tightened"`,
 * fieldErrors.ageRestriction.
 */
export function ageRestrictionTightened(): HttpError {
  return new HttpError(409, AGE_RESTRICTION_TIGHTENED, { ageRestriction: AGE_RESTRICTION_TIGHTENED }, {
    code: AGE_RESTRICTION_TIGHTENED_CODE,
  });
}

/** Shown when an organiser tries to change an approved event's ticketing. */
export const TICKETING_FROZEN =
  "This event's ticketing was approved, so where tickets are sold and the ticket link can't be changed here. Contact Sheltüh to change them.";

/** Shown when the event changed since the organiser's client read it (PATCH, expectedUpdatedAt). */
export const DRAFT_EDIT_CONFLICT =
  "This event was changed somewhere else (another device or tab, or by Sheltüh) since you opened it, so your changes weren't saved. Reload it to see the latest version, then make your changes again.";

/** The 409 for a stale `expectedUpdatedAt`: `code: "event_edit_conflict"`, fieldErrors.expectedUpdatedAt. */
export function eventEditConflict(): HttpError {
  return new HttpError(409, DRAFT_EDIT_CONFLICT, { expectedUpdatedAt: DRAFT_EDIT_CONFLICT }, {
    code: EVENT_EDIT_CONFLICT_CODE,
  });
}

/** What the organiser's edit answers (private.edit_event_draft, plus `stale` from EDIT_IF_CURRENT_SQL). */
type EditResult =
  | "updated"
  | "not_found"
  | "not_editable"
  | "ticketing_frozen"
  | "refund_policy_tightened"
  | "age_restriction_tightened"
  | "stale";

/**
 * private.edit_event_draft only if the event is still the version the client
 * read ($5, its updatedAt), in one statement: the CTE takes the event row's
 * lock (for no key update, the lock edit_event_draft itself takes first, so
 * the lock order is unchanged) and compares updated_at to millisecond
 * precision (EventRecord.updatedAt is milliseconds; the column has
 * microseconds), as private.admin_edit_event does. A concurrent write to the
 * row is waited for, and the comparison then reads the row it committed
 * (Read Committed re-reads a locked row that changed), so two saves of one
 * version can't both pass: the second sees the first's updated_at and
 * answers `stale` without calling edit_event_draft (CASE never evaluates the
 * branch it doesn't take). No row: not the caller's event (`not_found`).
 */
const EDIT_IF_CURRENT_SQL = `
  with current_version as materialized (
    select date_trunc('milliseconds', e.updated_at) = date_trunc('milliseconds', $5::text::timestamptz) as is_current
      from public.events e
     where e.id = $1 and e.organiser_id = $2
       for no key update
  )
  select case when v.is_current then private.edit_event_draft($1, $2, $3::text::jsonb, $4::text::jsonb)
              else 'stale' end as result
    from current_version v`;

/**
 * PATCH /api/events/[eventId] — only while the event is a draft or rejected
 * (409 otherwise). Once the event has ever been approved, its ticketing mode
 * and ticket link are frozen: a change to either is a 409 with fieldErrors
 * (only an admin can change them: PATCH /api/admin/events/[eventId]/ticketing).
 * The free flag of an external event, and everything else, stay editable.
 * Without `ticketingMode`, the stored ticketing is kept (withStoredTicketing);
 * without `refundPolicy`, the stored refund policy. Without `sections`, the
 * stored sections are kept, but on a Sheltüh-ticketed result a kept link to a
 * ticketing site is a 400 naming it (refuseKeptTicketingLinks). A draft that has orders
 * (it was published, then unpublished) can't have its refund policy made less
 * generous: 409 `code: "refund_policy_tightened"` (refundPolicyTightened), nor its age restriction stricter:
 * 409 `code: "age_restriction_tightened"` (ageRestrictionTightened).
 * Without `state` and `timeZone`, the stored place is kept and the times are
 * read in the stored zone (parseEventInput), so a client that predates them
 * re-saves an event outside Melbourne unchanged. Without `location`, the
 * stored venue location is kept, unless the suburb or state changes while
 * a pin or Google place is stored: 400 fieldErrors.location
 * (refuseStaleVenueLocation: check the pin again). A new or changed Google
 * place is checked with Google, and so is a kept one when the suburb or state
 * changes (400 fieldErrors.location if it's in another state) (verifyVenuePlace;
 * 429 / 503 fieldErrors.location past the Places allowances).
 * An optional `expectedUpdatedAt` (the `updatedAt` the client read) makes the
 * save conditional: if the event has changed since, 409 `code:
 * "event_edit_conflict"` with fieldErrors.expectedUpdatedAt
 * (eventEditConflict), and nothing is written. Checked in the same statement
 * as the write, under the event row's lock (EDIT_IF_CURRENT_SQL). Absent or
 * null: last write wins, as before. Malformed: 400 fieldErrors.expectedUpdatedAt.
 */
export const updateEventDraft: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const { db, verifyAccessToken } = deps;
  const caller = await requireCaller(req, verifyAccessToken);
  const organiser = await requireApprovedOrganiser(db, caller);
  const current = await requireOwnEvent(db, organiser.organiserId, eventId);
  const raw = await readJson(req);
  const versionErrors: Record<string, string> = {};
  const expectedUpdatedAt = parseOptionalExpectedUpdatedAt(raw.expectedUpdatedAt, versionErrors);
  const body = withStoredTicketing(raw, current);
  let input: EventInput;
  try {
    input = withSeatedCapacity(parseEventInput(body, { storedPlace: storedPlaceOf(current), storedAdmits: storedAdmitsOf(current) }), current);
  } catch (err) {
    // One 400 with every field's error, the version's among them.
    if (!(err instanceof HttpError) || err.statusCode !== 400 || !err.fieldErrors) throw err;
    fail({ ...err.fieldErrors, ...versionErrors });
  }
  if (Object.keys(versionErrors).length > 0) fail(versionErrors);
  input = await withListingFieldsSupported(db, input);
  // Already stale as read: refused before asking Google about the venue. The write checks again, atomically.
  if (expectedUpdatedAt !== null && Date.parse(expectedUpdatedAt) !== Date.parse(current.updatedAt)) {
    throw eventEditConflict();
  }
  // Not for an event the edit can't change (private.edit_event_draft answers not_editable).
  if (current.status === "draft" || current.status === "rejected") {
    refuseKeptTicketingLinks(raw, input, current);
    refuseStaleVenueLocation(input, current);
    await verifyVenuePlace(deps, caller, input, current);
  }

  let result: EditResult;
  try {
    const params = [eventId, organiser.organiserId, JSON.stringify(eventFields(input)), JSON.stringify(input.ticketTypes)];
    const [row] =
      expectedUpdatedAt === null
        ? await db.query<{ result: EditResult }>(
            `select private.edit_event_draft($1, $2, $3::text::jsonb, $4::text::jsonb) as result`,
            params,
          )
        : await db.query<{ result: EditResult }>(EDIT_IF_CURRENT_SQL, [...params, expectedUpdatedAt]);
    // No row: the event is gone (or no longer theirs) since requireOwnEvent read it.
    result = row?.result ?? "not_found";
  } catch (err) {
    ticketTypeConflict(err);
  }
  if (result === "not_found") throw new HttpError(404, "Event not found.");
  if (result === "stale") throw eventEditConflict();
  if (result === "not_editable") {
    throw new HttpError(409, "This event can't be edited while it's pending review or published.");
  }
  if (result === "ticketing_frozen") {
    const fieldErrors: Record<string, string> = {};
    if ((current.ticketingMode ?? "sheltuh") !== input.ticketingMode) fieldErrors.ticketingMode = TICKETING_FROZEN;
    if ((current.externalTicketUrl ?? null) !== input.externalTicketUrl) fieldErrors.externalTicketUrl = TICKETING_FROZEN;
    throw new HttpError(409, TICKETING_FROZEN, fieldErrors);
  }
  if (result === "refund_policy_tightened") throw refundPolicyTightened();
  if (result === "age_restriction_tightened") throw ageRestrictionTightened();
  return okPrivate(await requireEvent(db, eventId));
};

/**
 * POST /api/events/[eventId]/submit — draft or rejected → pending review. The
 * admins' "event to review" email is queued by the database in the same
 * transaction (private.queue_review_email: at most one waiting per event, an
 * hour apart) and sent straight after the response. An event with a paid
 * Sheltüh ticket type needs the organiser's payouts set up first
 * (private.submit_event): 409 `code: "payouts_required"` otherwise. Free and
 * external events never need payouts. Every event needs a confirmed venue
 * location (the organiser's pin): 409 `code: "location_required"` otherwise,
 * checked here (refuseSubmitWithoutPin), not by private.submit_event, so the
 * previous app version's submit keeps working against the database
 * (20261111000400_submit_event_location_in_app.sql). A draft or rejected
 * event whose organiser has no profile picture (logo) yet: 400 `code:
 * "logo_required"` (fieldErrors.logo; refuseWithoutLogo), checked first;
 * then one missing what a listing needs: 400 `code: "listing_incomplete"`
 * (refuseIncompleteListing, lib/listing-requirements.ts).
 */
export const submitEventForReview: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const organiser = await requireApprovedOrganiser(deps.db, caller);
  const event = await requireOwnEvent(deps.db, organiser.organiserId, eventId);
  refuseWithoutLogo(organiser, event);
  await refuseIncompleteListing(deps.db, event);
  await refuseSubmitWithoutPin(deps.db, organiser.organiserId, eventId);

  let result: "submitted" | "not_found" | "not_submittable" | "payouts_required" | "location_required";
  try {
    const [row] = await deps.db.query<{ result: typeof result }>(`select private.submit_event($1, $2, $3) as result`, [
      eventId,
      organiser.organiserId,
      caller.userId,
    ]);
    result = row.result;
  } catch (err) {
    // Belt and braces: the events trigger (events_paid_tickets_need_payouts) behind private.submit_event's own check.
    payoutsRefused(err, PAYOUTS_REQUIRED_TO_SUBMIT);
  }
  if (result === "not_found") throw new HttpError(404, "Event not found.");
  if (result === "not_submittable") throw new HttpError(409, "Only a draft or rejected event can be submitted for review.");
  if (result === "payouts_required") throw payoutsRequired(PAYOUTS_REQUIRED_TO_SUBMIT);
  if (result === "location_required") throw locationRequired();
  sendReviewEmailsSoon(deps, "event_review");
  return okPrivate(await requireEvent(deps.db, eventId));
};

/**
 * The organiser's submit needs their pin on the event (events.venue_lat: a
 * Google place with its pin checked, or a manual pin): 409 `code:
 * "location_required"`, nothing written. In the order private.submit_event
 * refuses, so an event it would refuse first (not a draft or rejected, then
 * a paid Sheltüh ticket without payouts) gets that answer from it instead.
 * Not in the same transaction as the submit: an edit clearing the pin in
 * between (the organiser's own, from another tab) still submits, and an
 * admin reviews it (admins never needed a pin). One row by primary key.
 */
async function refuseSubmitWithoutPin(db: Db, organiserId: string, eventId: string): Promise<void> {
  const [row] = await db.query<{ pinned: boolean; refused_earlier: boolean }>(
    `select e.venue_lat is not null as pinned,
            (e.status not in ('draft', 'rejected')
              or (not o.payouts_enabled and e.ticketing_mode = 'sheltuh'
                  and exists (select 1 from public.ticket_types t where t.event_id = e.id and t.price_cents > 0))) as refused_earlier
       from public.events e join public.organisers o on o.id = e.organiser_id
      where e.id = $1 and e.organiser_id = $2`,
    [eventId, organiserId],
  );
  // No row: gone since requireOwnEvent read it; private.submit_event answers not_found.
  if (row && !row.pinned && !row.refused_earlier) throw locationRequired();
}

/**
 * GET /api/organisers/me/events — newest first; the organiser's own records (`private, no-store`). Without
 * their logs (`moderationLog: []`; `ticketingLocked` is read on its own): GET /organisers/me/events/{id} has it.
 */
export const listMyEvents: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const organiser = await requireApprovedOrganiser(db, caller);
  const url = new URL(req.url);
  const limit = parseLimit(url.searchParams.get("limit"));
  const offset = decodeCursor(url.searchParams.get("cursor"));

  const rows = await db.query(
    `${ORGANISER_EVENT_LIST_SELECT} where e.organiser_id = $1 order by e.created_at desc, e.id desc limit $2 offset $3`,
    [organiser.organiserId, limit + 1, offset],
  );
  return okPrivate(toPage(rows.map(toEvent), offset, limit));
};

/** GET /api/organisers/me/events/[eventId] — for the edit form (`private, no-store`). */
export const getMyEvent: Handler<{ eventId: string }> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const organiser = await requireApprovedOrganiser(db, caller);
  return okPrivate(await requireOwnEvent(db, organiser.organiserId, eventId));
};
