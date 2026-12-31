/**
 * Live edits (docs/architecture.md, "Live edits";
 * supabase/migrations/20261219000300_event_live_edit.sql): an approved
 * organiser changes the description, category, Before you go rows, ticket
 * line, age restriction (only relaxed once it has orders), sections, summary
 * or access details of their own published event while it's on sale. No
 * re-review. Everything is rechecked, under locks, in
 * private.organiser_edit_live_event.
 */
import { requireCaller } from "../auth";
import { parseLiveEventEdit } from "../event-input";
import { HttpError, okPrivate, readJson, tooManyRequests, windowSeconds } from "../http";
import { withListingFieldsSupported } from "../listing-fields";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { requireEvent, requireOwnEvent } from "./event-queries";
import { ageRestrictionTightened, DRAFT_EDIT_CONFLICT } from "./events";
import { requireApprovedOrganiser } from "./organiser-guard";

/** Per organiser account (take_rate_limit bucket 'live_event_edits'). */
export const LIVE_EDIT_LIMIT = { limit: 60, window: "1 hour" } as const;
/** Per event (take_event_rate_limit bucket 'live_event_edits'): each edit adds an entry to the event's log. */
export const EVENT_LIVE_EDIT_LIMIT = { limit: 30, window: "24 hours" } as const;

/** The 409 codes a live edit answers with (besides `age_restriction_tightened`). */
export const LIVE_EDIT_CODES = {
  changed: "event_changed",
  notPublished: "event_not_published",
  ended: "event_ended",
  reviewRequired: "review_required",
} as const;

const NOT_FOUND = "Event not found.";
export const LIVE_EDIT_NOT_PUBLISHED = "This event isn't live, so edit it in the editor instead.";
export const LIVE_EDIT_ENDED = "This event has ended, so it can't be changed.";
export const LIVE_EDIT_REVIEW_REQUIRED = "Sheltüh needs to review changes to this event. Contact Sheltüh to change it.";
const RATE_LIMITED = "Too many changes. Try again later.";

/**
 * PATCH /api/events/[eventId]/live — body: `expectedUpdatedAt` (required: the
 * EventRecord.updatedAt the client read) and at least one of `description`,
 * `category`, `beforeYouGo`, `ticketNote`, `ageRestriction`, `sections`,
 * `summary`, `accessDetails` (each as on PATCH /api/events/{id}; absent:
 * kept; null clears the optional ones; a summary or access details before
 * 20270105000000_event_listing_fields.sql: 503 `listing_fields_unavailable`).
 * Any other field, the postcode included, is a 400 (fieldErrors[field]: it
 * can't change live).
 * 200 with the EventRecord (also when nothing changed: nothing logged); 400
 * fieldErrors; 401; 403 not an approved organiser; 404 not theirs; 409 with
 * `code`: `event_not_published` (not live: use the editor), `event_ended`,
 * `review_required` (the organiser's events are reviewed, or Sheltüh took it
 * down or rejected it last), `event_changed` (it changed since
 * `expectedUpdatedAt`: fieldErrors.expectedUpdatedAt; reload) or
 * `age_restriction_tightened` (fieldErrors.ageRestriction: only relaxed
 * once it has orders); 429 past 60 edits an hour per account
 * (`rate_limited`) or 30 a day per event (`event_rate_limited`). A change
 * moves `updatedAt` and is logged `edited` with old and new values by the
 * organiser's account. The event stays published.
 */
export const updateLiveEvent: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const organiser = await requireApprovedOrganiser(deps.db, caller);
  if (!isUuid(eventId)) throw new HttpError(404, NOT_FOUND);
  // Read first for its ticketing (sections refuse ticketing-site links on a Sheltüh-ticketed event); a change to it
  // between this read and the write moves updatedAt, so the write is then stale.
  const current = await requireOwnEvent(deps.db, organiser.organiserId, eventId);
  const body = await readJson(req);
  const parsed = parseLiveEventEdit(body, current.ticketingMode ?? "sheltuh");
  const { expectedUpdatedAt } = parsed;
  const fields = await withListingFieldsSupported(deps.db, parsed.fields);

  const [row] = await deps.db.query<{ result: string; updated_at: Date | string | null }>(
    `select result, updated_at
       from private.organiser_edit_live_event($1, $2, $3, $4::timestamptz, $5::text::jsonb, $6, $7::interval, $8, $9::interval)`,
    [
      eventId,
      organiser.organiserId,
      caller.userId,
      expectedUpdatedAt,
      JSON.stringify(fields),
      LIVE_EDIT_LIMIT.limit,
      LIVE_EDIT_LIMIT.window,
      EVENT_LIVE_EDIT_LIMIT.limit,
      EVENT_LIVE_EDIT_LIMIT.window,
    ],
  );

  switch (row.result) {
    case "updated":
      // The description is in the page's cached link preview.
      deps.revalidateEventPages();
      return okPrivate(await requireEvent(deps.db, eventId));
    case "unchanged":
      return okPrivate(await requireEvent(deps.db, eventId));
    case "not_found":
      throw new HttpError(404, NOT_FOUND);
    case "not_approved":
      throw new HttpError(403, "Your organiser application must be approved before you can change this.");
    case "not_published":
      throw new HttpError(409, LIVE_EDIT_NOT_PUBLISHED, undefined, { code: LIVE_EDIT_CODES.notPublished });
    case "ended":
      throw new HttpError(409, LIVE_EDIT_ENDED, undefined, { code: LIVE_EDIT_CODES.ended });
    case "review_required":
      throw new HttpError(409, LIVE_EDIT_REVIEW_REQUIRED, undefined, { code: LIVE_EDIT_CODES.reviewRequired });
    case "stale":
      throw new HttpError(409, DRAFT_EDIT_CONFLICT, { expectedUpdatedAt: DRAFT_EDIT_CONFLICT }, { code: LIVE_EDIT_CODES.changed });
    case "age_restriction_tightened":
      throw ageRestrictionTightened();
    case "rate_limited":
      throw tooManyRequests(RATE_LIMITED, windowSeconds(LIVE_EDIT_LIMIT.window), undefined, { code: "rate_limited" });
    case "event_rate_limited":
      throw tooManyRequests(RATE_LIMITED, windowSeconds(EVENT_LIVE_EDIT_LIMIT.window), undefined, { code: "event_rate_limited" });
  }
  throw new Error("organiser_edit_live_event returned an unknown result.");
};
