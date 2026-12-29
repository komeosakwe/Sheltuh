import {
  adaptPublicEvent,
  type EventCategory,
  type ExternalGoingSummary,
  type GoingSummary,
  type Paginated,
  type PublicEvent,
  type PublicOrganiserProfile,
  type SheltuhEvent,
  type ShareMethod,
} from "~/shared";
import { ApiError, type ApiClient } from "./client";
import { isUuid } from "./ids";
import { capSearchWords } from "./search-words";

/**
 * The fan side's public calls to Sheltüh's API: never a token (`auth: false`), whatever account the door has signed
 * in. Events come back through the web's own adaptPublicEvent, so every shared price and label helper sees the
 * web's shape. A slug or id that isn't well formed never goes into a path: it's not found, with no request.
 */

/** An event's slug as the server makes them (lowercase words joined by single hyphens). */
export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function isEventSlug(value: unknown): value is string {
  return typeof value === "string" && value.length <= 200 && SLUG_PATTERN.test(value);
}

/** The event or host isn't there (404), or the link couldn't name one. */
export class NotFoundError extends Error {
  constructor(message = "Not found.") {
    super(message);
    this.name = "NotFoundError";
  }
}

/** `GET /events` parameters the app sends; `upcoming=1` always. */
export interface EventListParams {
  category?: EventCategory;
  /** "YYYY-MM-DD": events starting on or after that date in each event's own zone. */
  onOrAfter?: string;
  pricing?: "free" | "paid";
  q?: string;
  /** Page size: the server's default is 20, its maximum 50. */
  limit?: number;
  cursor?: string;
}

export interface EventPage {
  events: SheltuhEvent[];
  /** Where the next page starts, or null at the end. */
  nextCursor: string | null;
}

/** The query string for `GET /events`, in a fixed order. */
export function eventListQuery(params: EventListParams): string {
  const qs = new URLSearchParams();
  qs.set("upcoming", "1");
  if (params.category) qs.set("category", params.category);
  if (params.onOrAfter) qs.set("onOrAfter", params.onOrAfter);
  if (params.pricing) qs.set("pricing", params.pricing);
  const q = params.q === undefined ? "" : capSearchWords(params.q);
  if (q) qs.set("q", q);
  if (params.limit !== undefined) qs.set("limit", String(params.limit));
  if (params.cursor) qs.set("cursor", params.cursor);
  return qs.toString();
}

/** One page of upcoming events: those under way first, then by soonest start. */
export async function listUpcomingEvents(api: ApiClient, params: EventListParams, signal?: AbortSignal): Promise<EventPage> {
  const page = await api.request<Paginated<PublicEvent>>(`/events?${eventListQuery(params)}`, { auth: false, signal });
  return { events: page.items.map(adaptPublicEvent), nextCursor: page.nextCursor ?? null };
}

/** A 404 as NotFoundError; anything else as it came. */
function notFoundOn404(error: unknown): never {
  if (error instanceof ApiError && error.status === 404) throw new NotFoundError(error.message);
  throw error;
}

/** One published event by its slug. */
export async function getEventBySlug(api: ApiClient, slug: string, signal?: AbortSignal): Promise<SheltuhEvent> {
  if (!isEventSlug(slug)) throw new NotFoundError();
  try {
    return adaptPublicEvent(await api.request<PublicEvent>(`/events/slug/${encodeURIComponent(slug)}`, { auth: false, signal }));
  } catch (error) {
    return notFoundOn404(error);
  }
}

/**
 * How many are going: Who's Going for a Sheltüh-ticketed event, the count-only external one for an event sold
 * elsewhere. Show a number only when it isn't `closed` or `countHidden`.
 */
export async function getGoingCount(
  api: ApiClient,
  event: Pick<SheltuhEvent, "id" | "ticketingMode">,
  signal?: AbortSignal,
): Promise<GoingSummary | ExternalGoingSummary> {
  if (!isUuid(event.id)) throw new NotFoundError();
  const path = event.ticketingMode === "external" ? "external-going" : "going";
  try {
    return await api.request<GoingSummary>(`/events/${event.id}/${path}`, { auth: false, signal });
  } catch (error) {
    return notFoundOn404(error);
  }
}

/** An approved host's public profile, with their upcoming (at most 24) and past (at most 12) events. */
export interface HostProfile extends Omit<PublicOrganiserProfile, "upcomingEvents" | "recentEvents"> {
  upcomingEvents: SheltuhEvent[];
  recentEvents: SheltuhEvent[];
}

export async function getHostProfile(api: ApiClient, organiserId: string, signal?: AbortSignal): Promise<HostProfile> {
  if (!isUuid(organiserId)) throw new NotFoundError();
  try {
    const profile = await api.request<PublicOrganiserProfile>(`/organisers/${organiserId}/profile`, { auth: false, signal });
    return { ...profile, upcomingEvents: profile.upcomingEvents.map(adaptPublicEvent), recentEvents: profile.recentEvents.map(adaptPublicEvent) };
  } catch (error) {
    return notFoundOn404(error);
  }
}

/**
 * What the app says about a view: always `direct` (the app has no referrer), with a tracking link's code when it
 * was opened from one. The server decides whether the code makes it a `tracking` view (lib/view-source.ts).
 */
export type ViewBeacon = { source: "direct"; code?: string };

/** Counts a view of the event page (204). JSON, so the server takes it as the app's own beacon. */
export async function recordView(api: ApiClient, eventId: string, beacon: ViewBeacon): Promise<void> {
  if (!isUuid(eventId)) return;
  await api.request<void>(`/events/${eventId}/view`, { method: "POST", body: beacon, auth: false, noContent: true });
}

/**
 * Counts one share of the event (204; docs/architecture.md, "Share counts"): how it was shared, nothing about who.
 * The app's share is `app_share`, once the system share sheet says it was used.
 */
export async function recordShare(api: ApiClient, eventId: string, method: Extract<ShareMethod, "app_share">): Promise<void> {
  if (!isUuid(eventId)) return;
  await api.request<void>(`/events/${eventId}/shares`, { method: "POST", body: { method }, auth: false, noContent: true });
}

/** Counts a tap on an external event's ticket link (204), before the ticket site opens. */
export async function recordOutbound(api: ApiClient, eventId: string): Promise<void> {
  if (!isUuid(eventId)) return;
  await api.request<void>(`/events/${eventId}/outbound`, { method: "POST", body: {}, auth: false, noContent: true });
}
