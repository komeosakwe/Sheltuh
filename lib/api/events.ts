import { REFUND_POLICY_TIGHTENED_CODE } from "@/lib/refund-policy";
import type { ImageFocus } from "@/lib/types";
import { ApiError, apiFetch, type GetToken } from "./client";
import type {
  EventInput,
  EventRecord,
  EventUpdateInput,
  ImageDisplayInput,
  LiveEventUpdateInput,
  PublishEventConflictCode,
  PublishEventResponse,
  ReleaseTicketsResult,
  TicketLockResult,
  WhosGoingSetting,
} from "./types";

export type { EventInput, EventUpdateInput, LiveEventUpdateInput } from "./types";

export async function createEventDraft(input: EventInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventRecord>("/events", { method: "POST", body: input, token });
}

/**
 * Saves the organiser's edit of their draft or rejected event. With
 * `input.expectedUpdatedAt` (EventUpdateInput), only if the event hasn't
 * changed since that version: ApiError 409 `code: "event_edit_conflict"`
 * otherwise. Without it, last write wins.
 */
export async function updateEventDraft(eventId: string, input: EventUpdateInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventRecord>(`/events/${eventId}`, { method: "PATCH", body: input, token });
}

/**
 * The error body's `code` (ApiError.body.code) when an event with a paid
 * Sheltüh ticket type can't be submitted, approved or published, or get a new
 * paid ticket type while submitted or published, because the organiser's
 * payouts aren't set up (`OrganiserRecord.payoutsEnabled` false: Stripe
 * Connect at /dashboard/payouts). Always a 409. Free and external events never
 * need payouts, and drafts can always be saved.
 */
export const PAYOUTS_REQUIRED_CODE = "payouts_required";

/** Whether `err` is the 409 with `code: "payouts_required"` (PAYOUTS_REQUIRED_CODE). */
export function isPayoutsRequiredError(err: unknown): err is ApiError {
  return err instanceof ApiError && err.status === 409 && err.body?.code === PAYOUTS_REQUIRED_CODE;
}

/**
 * Whether `err` is the 409 with `code: "refund_policy_tightened"`
 * (REFUND_POLICY_TIGHTENED_CODE; fieldErrors.refundPolicy carries the
 * message): an edit (the organiser's, of a draft that has orders, or an
 * admin's) would make the refund policy of an event with pending or paid
 * orders less generous (lib/refund-policy.ts, tightensRefundPolicy).
 */
export function isRefundPolicyTightenedError(err: unknown): err is ApiError {
  return err instanceof ApiError && err.status === 409 && err.body?.code === REFUND_POLICY_TIGHTENED_CODE;
}

/**
 * Draft or rejected → pending review. ApiError 409 when it isn't a draft or
 * rejected, or (`code: "payouts_required"`, isPayoutsRequiredError) when it
 * has a paid Sheltüh ticket type and the organiser's payouts aren't set up,
 * or (`code: "location_required"`, publishConflictCode) when it has no
 * confirmed venue location (`location.pin`); 400 `code: "logo_required"`
 * (lib/api/logo-required.ts isLogoRequiredError) when the organiser has no profile picture; 404
 * unknown event.
 */
export async function submitEventForReview(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventRecord>(`/events/${eventId}/submit`, { method: "POST", token });
}

/**
 * Publishes the organiser's draft or rejected event (POST
 * /api/events/{eventId}/publish). Returns the event: `status: "published"`
 * when it went live now (their followers are emailed), or `"pending_review"`
 * when it needs a person first (it's sent to the review queue: their events
 * are reviewed, an admin rejected or unpublished it before, it has a seat
 * map, its ticket link isn't on a known ticketing site, it's their first
 * event with paid Sheltüh tickets, or too many were published in 24 hours),
 * with `reviewReason` (PublishEventReviewReason) saying which. Already
 * published: returned as it is. ApiError
 * 403 not an approved organiser, 404 unknown event, 409 with a `code`
 * (publishConflictCode): `payouts_required` (isPayoutsRequiredError),
 * `event_ended`, `in_review` (already waiting for review), `event_changed`
 * (its ticket link changed meanwhile: reload and try again),
 * `location_required` (no confirmed venue location yet: `location.pin`);
 * 400 `code: "logo_required"` (lib/api/logo-required.ts isLogoRequiredError): the organiser has no
 * profile picture (logo) yet.
 */
export async function publishEvent(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<PublishEventResponse>(`/events/${encodeURIComponent(eventId)}/publish`, { method: "POST", token });
}

const PUBLISH_CONFLICT_CODES: readonly PublishEventConflictCode[] = [
  "payouts_required",
  "event_ended",
  "in_review",
  "event_changed",
  "location_required",
];

/** The 409's `code` when publishEvent was refused (PublishEventConflictCode), else undefined. */
export function publishConflictCode(err: unknown): PublishEventConflictCode | undefined {
  if (!(err instanceof ApiError) || err.status !== 409) return undefined;
  const code = err.body?.code;
  return PUBLISH_CONFLICT_CODES.find((c) => c === code);
}

export async function getMyEvent(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventRecord>(`/organisers/me/events/${eventId}`, { token });
}

/** Uploads (or replaces) the event's photo. Returns the updated event, whose `imageUrl` is the new version. */
export async function uploadEventImage(eventId: string, image: Blob, getToken: GetToken, focus?: ImageFocus | null) {
  const token = await getToken();
  return apiFetch<EventRecord>(`/events/${encodeURIComponent(eventId)}/image${focusQuery(focus)}`, { method: "PUT", body: image, token });
}

/** `?fx=&fy=` for an upload's focus point (none: no query, so the photo has no focus). */
export function focusQuery(focus?: ImageFocus | null): string {
  return focus ? `?fx=${focus.x}&fy=${focus.y}` : "";
}

/**
 * Changes how the event's saved photo is shown: its focus point (null clears
 * it) and/or the home banner's fit, in one request; an absent key keeps the
 * stored value. Draft or rejected events only. ApiError 409 when it has no
 * photo or is locked; 400 `fieldErrors.imageFocus` / `bannerFit`.
 */
export async function setEventImageDisplay(eventId: string, display: ImageDisplayInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventRecord>(`/events/${encodeURIComponent(eventId)}/image`, { method: "PATCH", body: display, token });
}

export async function deleteEventImage(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventRecord>(`/events/${encodeURIComponent(eventId)}/image`, { method: "DELETE", token });
}

/**
 * Fetches a not-yet-published event's photo, which needs the owner's token
 * (an <img> tag can't send one), and returns an object URL to preview it.
 */
export async function fetchPrivateEventImage(imageUrl: string, getToken: GetToken): Promise<string> {
  const token = await getToken();
  const res = await fetch(imageUrl, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error("Couldn't load the image.");
  return URL.createObjectURL(await res.blob());
}

/**
 * Raises one general admission ticket type's total on the caller's own
 * published, not-yet-ended event (never lowers it; not for seated tiers or
 * external ticketing). Waitlisted people are told by email. ApiError 400
 * (fieldErrors.quantityAvailable: not above the current total, or too
 * many), 403 not an approved organiser, 404 not theirs, 409 not published,
 * ended, external or seated, 429 too many releases this hour.
 */
export async function releaseTickets(eventId: string, ticketTypeId: string, quantityAvailable: number, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<ReleaseTicketsResult>(
    `/events/${encodeURIComponent(eventId)}/ticket-types/${encodeURIComponent(ticketTypeId)}/release`,
    { method: "POST", body: { quantityAvailable }, token },
  );
}

/**
 * Makes one general admission ticket type on the caller's own published,
 * not-yet-ended event wait for the ticket above it to sell out
 * (`opensAfterPrevious: true`), or stops it waiting. Allowed when the ticket
 * has sales already: it only affects new orders. The result carries
 * `opensAfter` while the ticket is waiting. ApiError 400
 * (fieldErrors.opensAfterPrevious: not a boolean, or the first ticket), 403
 * not an approved organiser, 404 not theirs, 409 not published, ended,
 * external or seated, 429 too many changes.
 */
export async function setTicketLock(eventId: string, ticketTypeId: string, opensAfterPrevious: boolean, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<TicketLockResult>(
    `/events/${encodeURIComponent(eventId)}/ticket-types/${encodeURIComponent(ticketTypeId)}/lock`,
    { method: "PUT", body: { opensAfterPrevious }, token },
  );
}

/**
 * The organiser's "Show Who's Going" for their event (PUT
 * /events/{id}/whos-going): saved at once, on any status. The result carries
 * the event's new `updatedAt`: use it as the editor's `expectedUpdatedAt`.
 * ApiError 400 (fieldErrors.shown), 403 not an approved organiser, 404 not
 * theirs, 409 `code: "external"` (tickets sold on another site: hide the
 * toggle) or `code: "whos_going_locked"` (Sheltüh switched it off: turning it
 * on is refused, show the toggle disabled), 429 too many changes.
 */
export async function setWhosGoing(eventId: string, shown: boolean, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<WhosGoingSetting>(`/events/${encodeURIComponent(eventId)}/whos-going`, {
    method: "PUT",
    body: { shown },
    token,
  });
}

/**
 * Saves the organiser's change to their live (published, not ended) event at
 * once, with no re-review: description, category, Before you go, the line on
 * the ticket, age restriction and sections only (LiveEventUpdateInput).
 * Returns the EventRecord (its new `updatedAt` is the next edit's
 * `expectedUpdatedAt`). ApiError 400 fieldErrors (a field that can't change
 * live is named), 403 not an approved organiser, 404 not theirs, 409 `code`
 * (LiveEditConflictCode): `event_changed` (changed since it was read: reload),
 * `event_not_published` (use updateEventDraft), `event_ended`,
 * `review_required` (Sheltüh must review changes: contact support), or
 * `age_restriction_tightened`; 429 `rate_limited` / `event_rate_limited`.
 */
export async function updateLiveEvent(eventId: string, input: LiveEventUpdateInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventRecord>(`/events/${encodeURIComponent(eventId)}/live`, { method: "PATCH", body: input, token });
}
