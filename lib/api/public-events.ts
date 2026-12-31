import type { AgeRestriction } from "@/lib/age-restriction";
import type { BeforeYouGoItem } from "@/lib/before-you-go";
import type { CitySlug } from "@/lib/cities";
import type { EventExtraPhoto } from "@/lib/event-extra-photos";
import type { EventSection } from "@/lib/event-sections";
import type { RefundPolicy } from "@/lib/refund-policy";
import type { TicketingMode } from "@/lib/ticketing";
import type { AustralianTimeZone, StateCode } from "@/lib/time-zones";
import type { EventCategory, EventClip, EventGroup } from "@/lib/types";
import { MAX_PEOPLE_PER_TYPE } from "@/lib/ticket-limits";
import { apiFetch } from "./client";
import type { OrganiserSocialLinks, Paginated, TicketTypeInput, VenueLocation } from "./types";

/**
 * `remaining` is only sent when this many tickets or fewer are left, so the
 * API never reveals an exact large stock (or, through it, sales).
 */
export const REMAINING_SHOWN_AT_MOST = 10;

/** The longest `organiserBio` excerpt on an event (characters, "…" included). */
export const ORGANISER_BIO_EXCERPT_LENGTH = 280;

/**
 * How many people left a ticket type's `remaining` is sent for: REMAINING_SHOWN_AT_MOST, or for a group
 * ticket (admits above 1) up to MAX_PEOPLE_PER_TYPE, so the selector never offers more groups than are left.
 */
export const remainingShownAtMost = (admits: number): number => (admits > 1 ? MAX_PEOPLE_PER_TYPE : REMAINING_SHOWN_AT_MOST);

/**
 * A ticket type as the public sees it: the organiser's fields plus what's
 * left. `quantityAvailable` is the capacity, not what's left.
 */
export interface PublicTicketType extends TicketTypeInput {
  /** None left (every ticket sold). Always sent by the API; optional so older fixtures stay valid. */
  soldOut?: boolean;
  /**
   * Tickets a buyer can have right now (unsold, less those held in other
   * people's checkouts: docs/architecture.md, "General admission holds"),
   * only when the unsold stock is REMAINING_SHOWN_AT_MOST or fewer (0 when
   * sold out); absent when more are unsold, except 0 when every unsold ticket
   * is held. In PEOPLE: for a group ticket the threshold is MAX_PEOPLE_PER_TYPE
   * (see remainingShownAtMost). 0 without `soldOut`: they may come back.
   */
  remaining?: number;
}

export interface PublicEvent {
  organiserId: string;
  eventId: string;
  slug: string;
  title: string;
  description: string;
  category: EventCategory;
  venueName: string;
  venueAddress: string;
  /** The suburb (see EventRecord.suburb). */
  suburb: string;
  /** The event's state or territory (absent means `VIC`). Always sent by the API; optional so older fixtures stay valid. */
  state?: StateCode;
  /**
   * The zone to show `startsAt` / `endsAt` in, and to read the feed's
   * `onOrAfter` date in (absent means `Australia/Melbourne`); see
   * EventRecord.timeZone. Always sent by the API; optional so older fixtures
   * stay valid.
   */
  timeZone?: AustralianTimeZone;
  startsAt: string;
  endsAt: string;
  organiserName: string;
  imageUrl?: string;
  /** Only when the photo has a focus point: where its subject is (percent from the left and top). */
  imageFocus?: { x: number; y: number };
  /** Only when the featured banner should show the whole photo (absent: cropped to fill, the default). */
  bannerFit?: "whole";
  /** Only when the event has a clip (absent otherwise): its short silent video, played when someone presses Play. */
  clip?: EventClip;
  /**
   * The organiser's logo thumbnail: `/api/organisers/{organiserId}/logo?size=thumb&v={version}`
   * (96 px square WebP, public, shared at the CDN for an hour). Only when the organiser has
   * a logo; absent otherwise (show initials).
   */
  organiserLogoThumbUrl?: string;
  /**
   * The organiser's page address, `/organisers/{organiserSlug}`
   * (docs/architecture.md, "Organiser addresses"): only while the organiser is
   * approved and has one (absent on a database without
   * 20270104000000_organiser_slugs.sql). Without it, link `/organisers/{organiserId}`,
   * which redirects to the address.
   */
  organiserSlug?: string;
  /**
   * How many people are going, only on the feed (GET /events; never on the
   * event page, favourites, trending's `event` or other lists) and only when
   * it's at least GOING_COUNT_THRESHOLD (3): Who's Going's count while it's
   * open (members who aren't suspended), or for an external event that hasn't
   * ended, its "I'm going" taps. Absent otherwise (never 0, never a smaller
   * number). As fresh as the feed's CDN window (about 3 minutes).
   */
  goingCount?: number;
  /**
   * Only when the event has other dates that are published and haven't ended
   * (or, in lists, ended in the last 14 days: then `moreDates` is 0)
   * (EventGroup): on the feed, trending's `event`, an organiser profile's
   * `upcomingEvents`, the followed organisers' events and the single event,
   * which alone has `dates`. Absent otherwise. Events with the same `group.id`
   * can share one card; a list may hold only some of them (each page and
   * filter is by event).
   */
  group?: EventGroup;
  /**
   * The Organiser card's extras, only on the single-event route (GET
   * /events/slug/{slug}), never in the feed or other lists, and only while the
   * organiser is approved (the visibility of their public profile). Each is
   * absent when the organiser hasn't set it.
   * `organiserWebsiteUrl`: their website, as on the profile (organiser-supplied: link
   * it nofollow ugc).
   */
  organiserWebsiteUrl?: string;
  /** Their social profiles as https URLs the server built (OrganiserSocialLinks); only when they've set at least one. */
  organiserSocialLinks?: OrganiserSocialLinks;
  /**
   * An excerpt of their bio: whitespace collapsed to single spaces, at most
   * ORGANISER_BIO_EXCERPT_LENGTH characters, ending in "…" when cut. The whole bio is on their profile.
   */
  organiserBio?: string;
  /** The extra photos an admin added (lib/event-extra-photos.ts), in order: only on the single-event route, absent with none. */
  extraPhotos?: EventExtraPhoto[];
  /** Always empty for an external event. */
  ticketTypes: PublicTicketType[];
  /**
   * Every ticket type is sold out (false with no ticket types, and always
   * false for an external event, whose stock isn't known). While it's true
   * and the event hasn't ended, people can join the waitlist
   * (lib/api/waitlist.ts). Always sent by the API; optional so older
   * fixtures stay valid.
   */
  soldOut?: boolean;
  /**
   * `sheltuh`: tickets sold here. `external`: sold on another site, at
   * `externalTicketUrl` (no Sheltüh checkout, booking fee, Who's Going or
   * check-in; no ticket types, and no price shown). Always sent by the API;
   * optional so older fixtures stay valid (absent means `sheltuh`).
   */
  ticketingMode?: TicketingMode;
  /** External events only: the ticket page. Link to it only through the outbound beacon (recordOutboundClick). */
  externalTicketUrl?: string;
  /** The organiser says entry is free (external events only; false otherwise). Always sent. */
  externalFree?: boolean;
  /**
   * External, paid events only: the organiser's "price from" in whole AUD
   * cents (their price, so no booking fee). Absent when none was given.
   */
  externalPriceFromCents?: number;
  /**
   * External events only: a known ticketing site's name ("Humanitix",
   * "Eventbrite", ...) for "Tickets on {provider}", or null: then say
   * "the organiser's site", never the bare host. Always sent; null for
   * Sheltüh-ticketed events.
   */
  externalProvider?: string | null;
  /**
   * The event's refund policy, to show before anyone buys, with
   * REFUND_ACL_STATEMENT (lib/refund-policy.ts: refundPolicySummary).
   * `no_change_of_mind` (the default) or `days_before`. Always sent by the
   * API; optional so older fixtures stay valid (absent means
   * `no_change_of_mind`). It applies to tickets sold on Sheltüh: for an
   * external event the ticketing site's own terms apply, so don't show it.
   */
  refundPolicy?: RefundPolicy;
  /** `days_before` only: refunds up to this many days (1–30) before the event starts. Absent otherwise. */
  refundDays?: number;
  /**
   * The venue's location, only when it has one (see VenueLocation: a Google
   * place id for directions and the organiser's own pin, never Google's
   * coordinates). Absent for an event saved without one, whose payload is
   * otherwise unchanged.
   */
  location?: VenueLocation;
  /**
   * The organiser's "Before you go" rows for people going (EventRecord.beforeYouGo:
   * `{ label, value }` in order, plain text, show it escaped). Public, like the
   * description. Absent when there are none.
   */
  beforeYouGo?: BeforeYouGoItem[];
  /**
   * Last entry (EventRecord.lastEntryAt): the latest time people can arrive,
   * an ISO instant at or after `startsAt` and before `endsAt`, shown in
   * `timeZone`. Absent when there is none. (The event's line on the ticket is
   * never here: it's for ticket holders only.)
   */
  lastEntryAt?: string;
  /** The age restriction (EventRecord.ageRestriction, a code: ageRestrictionLabel shows it). Absent when there is none. */
  ageRestriction?: AgeRestriction;
  /**
   * Whether the event shows Who's Going (EventRecord.whosGoingShown: the
   * organiser's switch, false too while Sheltüh has switched it off; never
   * why). False: leave the going row ("Who’s going?", a count) off its
   * cards. Always sent by the API, on every event list and the single event;
   * optional so older fixtures and clients stay valid (absent means shown).
   * An external event has no Who's Going whatever this says.
   */
  whosGoingShown?: boolean;
  /**
   * The event's sections, in order (EventRecord.sections): only on the single
   * event (GET /events/slug/{slug}), never in the feed or other lists. Plain
   * text, show it escaped; links open in a new tab with rel="noopener
   * noreferrer nofollow ugc". Absent when there are none.
   */
  sections?: EventSection[];
  /**
   * The city the event is in (EventRecord.city: its venue pin within 25 km of
   * a city centre, lib/cities.ts), on every list and the single event. Absent
   * with no pin or none near (it's still on the Australia pages), and
   * before 20270105000000_event_listing_fields.sql.
   */
  city?: CitySlug;
  /** The organiser's one-line summary (EventRecord.summary), plain text: show it escaped. Absent when there is none. */
  summary?: string;
  /**
   * Access details (EventRecord.accessDetails), plain text over one or more
   * lines: show it escaped, keeping the line breaks. Absent when there are none.
   */
  accessDetails?: string;
  /** The venue's four-digit postcode (EventRecord.postcode). Absent when there is none. */
  postcode?: string;
  /**
   * Only for an event with a seat map (reserved seating): its version, for
   * GET /events/{id}/seat-map?v={version}. Its seated tiers carry
   * `seated: true`; general admission tiers (a mixed event) don't. Absent for
   * a general admission event, whose payload is otherwise unchanged.
   */
  seating?: { version: number };
}

export interface ListPublicEventsParams {
  category?: EventCategory;
  /**
   * "YYYY-MM-DD": only events starting on or after that date, in each
   * event's own zone (an event starting at 11 pm in Perth on the 5th is on
   * the 5th, though it's the 6th in Melbourne). 400 for anything else.
   */
  onOrAfter?: string;
  /**
   * `free`: Sheltüh-ticketed with ticket types, all free, or external with
   * `externalFree`. `paid`: has a paid Sheltüh ticket type (external events
   * never match: their price isn't known).
   */
  pricing?: "free" | "paid";
  /** Free-text search over title, venue, suburb, organiser and description. */
  q?: string;
  /**
   * Only events in that city (PublicEvent.city; lib/cities.ts CITIES slugs,
   * exactly). Anything else is a 400. Matches nothing before
   * 20270105000000_event_listing_fields.sql.
   */
  city?: CitySlug;
  /** Only events that haven't ended yet (in progress included), still soonest first. */
  upcoming?: boolean;
  /**
   * With `upcoming`: also events that ended in the last 14 days (RECENT_EVENT_DAYS), after every
   * upcoming one, most recently ended first. Still openable, nothing to buy. (The server also
   * answers `recent=only`, which nothing in the app asks for since the home's Recently on went.)
   */
  recent?: boolean;
  /** Page size (the server's default is 20, its maximum 50). */
  limit?: number;
  cursor?: string;
}

/** The query string GET /api/events is asked with for `params`: the browser's client and the /events page's server read (lib/server/events-page.ts) build it the same way. */
export function publicEventsQuery(params: ListPublicEventsParams = {}): URLSearchParams {
  const qs = new URLSearchParams();
  if (params.category) qs.set("category", params.category);
  if (params.onOrAfter) qs.set("onOrAfter", params.onOrAfter);
  if (params.pricing) qs.set("pricing", params.pricing);
  if (params.q) qs.set("q", params.q);
  if (params.city) qs.set("city", params.city);
  if (params.upcoming) qs.set("upcoming", "1");
  if (params.recent) qs.set("recent", "1");
  if (params.limit !== undefined) qs.set("limit", String(params.limit));
  if (params.cursor) qs.set("cursor", params.cursor);
  return qs;
}

export function listPublicEvents(params: ListPublicEventsParams = {}) {
  const qs = publicEventsQuery(params);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<Paginated<PublicEvent>>(`/events${suffix}`);
}

/**
 * One published event by slug. The response is shared at the CDN for up to
 * about a minute. `seatMapVersion` (the seat page, after it sees a new map
 * version) adds `?seatMapVersion=` to the URL: the server ignores it, but it
 * makes a different cache key, so the CDN's copy from before the map changed
 * isn't served and the tiers and prices match the new map. Everyone who
 * reloads for the same version still shares one copy. `fresh` (the ticket
 * selector and the seat page, once this buyer's own held tickets are released
 * or a checkout is refused for what's on sale) does the same with a value used
 * once, so what's left is what it is now.
 */
export function getPublicEventBySlug(slug: string, options: { seatMapVersion?: number; fresh?: string } = {}) {
  const qs = new URLSearchParams();
  if (options.seatMapVersion !== undefined) qs.set("seatMapVersion", String(options.seatMapVersion));
  if (options.fresh !== undefined) qs.set("fresh", options.fresh);
  const suffix = qs.size > 0 ? `?${qs.toString()}` : "";
  return apiFetch<PublicEvent>(`/events/slug/${encodeURIComponent(slug)}${suffix}`);
}
