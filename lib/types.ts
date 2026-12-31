import type { BeforeYouGoItem } from "./before-you-go";
import type { CitySlug } from "./cities";
import type { EventExtraPhoto } from "./event-extra-photos";
import type { EventSection } from "./event-sections";
import type { OrganiserSocialLinks } from "./api/types";
import type { RefundPolicy } from "./refund-policy";
import type { TicketingMode } from "./ticketing";
import type { AustralianTimeZone, StateCode } from "./time-zones";

export type EventCategory =
  | "live-music"
  | "art"
  | "workshop"
  | "pop-up"
  | "theatre"
  | "fashion"
  | "third-space";

/**
 * The categories offered (owner's list, Dec 2026), in the order they're shown:
 * every picker, filter and chip. Music and Pop Ups keep their old values
 * (`live-music`, `pop-up`), so existing events and `?category=` links still
 * work. `third-space` needs migration 20261231000050_event_category_third_space.sql.
 * Retired values (RETIRED_EVENT_CATEGORIES) aren't here.
 */
export const EVENT_CATEGORIES: { value: EventCategory; label: string }[] = [
  { value: "fashion", label: "Fashion" },
  { value: "art", label: "Art" },
  { value: "live-music", label: "Music" },
  { value: "pop-up", label: "Pop Ups" },
  { value: "third-space", label: "Third Spaces" },
];

/**
 * Categories no longer offered for new or edited events, nor in filters.
 * Still valid values (the enum keeps them, and no event is rewritten): an
 * event that has one shows its label, and its editor keeps it as a choice
 * until the organiser picks another (eventCategoryChoices).
 */
export const RETIRED_EVENT_CATEGORIES: { value: EventCategory; label: string }[] = [
  { value: "workshop", label: "Workshop" },
  { value: "theatre", label: "Theatre" },
];

/** Every value of public.event_category, offered or retired. */
export const ALL_EVENT_CATEGORIES: { value: EventCategory; label: string }[] = [...EVENT_CATEGORIES, ...RETIRED_EVENT_CATEGORIES];

/** The category picked for a new event before the organiser chooses. */
export const DEFAULT_EVENT_CATEGORY: EventCategory = "live-music";

/** Whether `value` is one of the offered categories (not a retired one). */
export function isOfferedEventCategory(value: unknown): value is EventCategory {
  return EVENT_CATEGORIES.some((c) => c.value === value);
}

/** A category's label, retired ones included ("Workshop"); a value that isn't one as it is. */
export function eventCategoryLabel(value: string): string {
  return ALL_EVENT_CATEGORIES.find((c) => c.value === value)?.label ?? value;
}

/**
 * The choices an editor shows: the offered categories, plus `current` at the
 * end when it's a retired one, so an old event keeps its category until the
 * organiser picks another (and saving it unchanged never fails).
 */
export function eventCategoryChoices(current?: string): { value: EventCategory; label: string }[] {
  const retired = RETIRED_EVENT_CATEGORIES.find((c) => c.value === current);
  return retired ? [...EVENT_CATEGORIES, retired] : EVENT_CATEGORIES;
}

/**
 * Who absorbs the booking fee for a paid ticket. Free tickets never carry a fee,
 * regardless of this setting.
 */
export type FeePolicy = "buyer-pays" | "organiser-absorbs";

/** Decorative pattern rendered by components/EventArt.tsx. */
export type PosterPattern =
  | "burst"
  | "rings"
  | "grid"
  | "stripes"
  | "waves"
  | "confetti"
  | "curtain"
  | "halftone";

/** One date of an event that has several (EventGroup.dates). Its page is `/events/{slug}`. */
export interface EventGroupDate {
  eventId: string;
  slug: string;
  title: string;
  startsAt: string;
  endsAt: string;
  /** The zone to show `startsAt` and `endsAt` in. */
  timeZone: AustralianTimeZone;
  state: StateCode;
  venueName: string;
  suburb: string;
  /** As PublicEvent.soldOut: never true for an event ticketed on another site. */
  soldOut: boolean;
}

/**
 * An event that's one of several dates of the same event: the same organiser
 * and title (docs/architecture.md, "Dates of the same event"). Each date is its
 * own event, with its own page and tickets; events with the same `id` can
 * share one card.
 */
export interface EventGroup {
  id: string;
  /**
   * How many other dates are published and haven't ended. In lists it can be 0: its only other dates ended
   * recently (they still share one card). The single event's group always has at least 1.
   */
  moreDates: number;
  /**
   * What one card for them all is called, only when their own titles differ: "Fashion Thrift Society" for
   * "Fashion Thrift Society Perth" and "Fashion Thrift Society Canberra". Never with `moreDates` 0.
   */
  title?: string;
  /** How many cities the dates to come are in, only when each one is in a different state. Lists say "2 cities" with it. */
  cities?: number;
  /** The single event only (GET /events/slug/{slug}): this date and the others, soonest first. */
  dates?: EventGroupDate[];
}

/** Local CSS/SVG poster artwork for an event — no remote image dependency. */
export interface EventPoster {
  pattern: PosterPattern;
  background: string;
  primary: string;
  secondary: string;
}

export interface TicketType {
  id: string;
  name: string;
  description?: string;
  /** Face value in integer cents. 0 means a free ticket. */
  priceCents: number;
  feePolicy: FeePolicy;
  /** The capacity, not what's left (see `remaining`). */
  quantityAvailable: number;
  /**
   * None left: every ticket of this type is sold. From the API (live) or the
   * sample data (demo); absent means on sale.
   */
  soldOut?: boolean;
  /**
   * Tickets left, only when the API says so (10 or fewer; for a group ticket
   * 20 or fewer people; 0 when sold out). Absent when more are left: never
   * inferred from `quantityAvailable`.
   */
  remaining?: number;
  /**
   * A tier with seats on the event's seat map (reserved seating): sold only
   * by choosing seats on /events/{slug}/seats, never as a quantity. Absent
   * for general admission.
   */
  seated?: true;
  /**
   * Sequential release: this general admission tier opens only when the one
   * above it sells out. Absent when off. The editor's setting; buyers use
   * `opensAfter`.
   */
  opensAfterPrevious?: boolean;
  /**
   * Present while the tier is waiting: the tier it opens after. It can't be
   * bought (or counted in a price or a free-ticket total) until that one
   * sells out.
   */
  opensAfter?: { ticketTypeId: string; name: string };
  /**
   * Group ticket: how many people one ticket admits (2 to 10). Absent for a
   * single ticket. `quantityAvailable` and `remaining` count people, a booking's
   * quantity counts groups. See lib/ticket-groups.ts.
   */
  admits?: number;
}

/** An event's seat map (reserved seating): its version, for GET /events/{id}/seat-map?v={version}. */
export interface EventSeatingRef {
  version: number;
}

/** Decimal degrees, WGS84. */
export interface Coordinates {
  lat: number;
  lng: number;
}

/** A photo's focus point: percent from the left (x) and top (y), integers 0..100. */
export interface ImageFocus {
  x: number;
  y: number;
}

/**
 * How the home page's featured banner shows an event's photo: `crop` (the
 * default) fills the banner, cropped around the focus point; `whole` shows the
 * whole photo, centred, on its blurred backdrop.
 */
export type BannerFit = "crop" | "whole";

/**
 * An event's short silent video (docs/design/event-clips.md): shown only
 * when someone presses Play on the event's image. Absent when the event has
 * none, so an event without a clip has the same payload as before.
 */
export interface EventClip {
  /**
   * Same-origin and versioned: `/api/events/{eventId}/clip?v={ms}`. It
   * redirects (302) to a short-lived signed Storage URL, for published
   * events only; use it as the `<video>` src.
   */
  url: string;
  /** At most 15.5 s (shown rounded to whole seconds, at most 15). */
  durationMs: number;
  /** As shown, in pixels (a phone's rotated portrait clip is already turned): sets the video box's shape. */
  width: number;
  height: number;
  /** The clip's text alternative (1–300 characters), shown with it. */
  description: string;
}

export interface SheltuhEvent {
  id: string;
  /**
   * Only present for live events. Demo sample events have no real backend
   * to check out against, so this stays undefined for them — which is how
   * the ticket selector tells the two apart.
   */
  organiserId?: string;
  slug: string;
  title: string;
  description: string;
  category: EventCategory;
  suburb: string;
  venueName: string;
  venueAddress: string;
  /**
   * Approximate real-world position of the venue, when known. Not present
   * for every event — see lib/geo.ts's suburb-centroid fallback for events
   * (e.g. from the live API) that don't have a geocoded venue location yet.
   */
  coordinates?: Coordinates;
  /**
   * The venue's Google Maps place id, when the organiser linked the venue to
   * one: the Google Maps link routes to that place (lib/maps.ts). Only the
   * id is kept. Google's own coordinates for it are never stored or used
   * (Google Maps Platform terms: not on a non-Google map, not cached).
   */
  venuePlaceId?: string;
  /**
   * True when `coordinates` is the organiser's own pin on the venue, placed
   * on our map ("Check the pin", components/dashboard/VenuePinMap.tsx), not
   * an estimate. The map links route to the pin only then (lib/maps.ts).
   */
  venuePinned?: boolean;
  /**
   * The event's state or territory (lib/time-zones.ts STATE_CODES). Absent
   * means `VIC`. Only needed to label the zone: the ACT's "Canberra time".
   */
  state?: StateCode;
  /**
   * The IANA zone the event's times are in, and shown in (lib/format.ts
   * formatters take it last; eventTimeZone gives the default). Absent means
   * Australia/Melbourne (every demo sample event).
   */
  timeZone?: AustralianTimeZone;
  /**
   * ISO 8601 instant (UTC, or with an offset): the moment the event starts,
   * not a wall-clock time. Show it in `timeZone`.
   */
  startsAt: string;
  /** ISO 8601 instant, as `startsAt`. */
  endsAt?: string;
  /**
   * Last entry (lib/last-entry.ts): the latest time people can arrive, an ISO
   * instant at or after `startsAt` and before `endsAt`, shown in `timeZone`.
   * Absent when there is none.
   */
  lastEntryAt?: string;
  organiserName: string;
  /**
   * The organiser's logo thumbnail (96 px square, public, versioned), only on
   * a live event whose organiser has a logo and is approved. Absent in the
   * demo and otherwise: the event page shows their initials instead.
   */
  organiserLogoThumbUrl?: string;
  /**
   * The organiser's page address (PublicEvent.organiserSlug): only on a live
   * event whose organiser is approved and has one. Links use it over
   * `organiserId` (lib/organiser-profile.ts organiserProfilePath).
   */
  organiserSlug?: string;
  /**
   * How many people are going (PublicEvent.goingCount): only on a live feed
   * event with at least 3 going, absent in the demo and otherwise. On the
   * web, only the card of an event ticketed elsewhere shows it.
   */
  goingCount?: number;
  /** The event's other dates (EventGroup). Live events only, absent when there are none (and in the demo). */
  group?: EventGroup;
  /**
   * False when the host has switched Who's Going off (PublicEvent.whosGoingShown): the cards leave their
   * going row out. Absent means shown (the demo's events, and older payloads).
   */
  whosGoingShown?: boolean;
  /**
   * The Host card's extras (live event pages only, from GET /events/slug/{slug};
   * never on list events): the organiser's website, their social links (https
   * URLs built by the server) and a short excerpt of their bio. Each is absent
   * when not set; the demo's come from lib/sample-organisers.ts.
   */
  organiserWebsiteUrl?: string;
  organiserSocialLinks?: OrganiserSocialLinks;
  organiserBio?: string;
  poster: EventPoster;
  /** Optional event photo/poster (path under /public or absolute URL). Falls back to `poster` art when absent or failing to load. */
  imageUrl?: string;
  /** Where the photo's subject is, so cropped renderings centre on it (absent: the middle). */
  imageFocus?: ImageFocus;
  /** Only when the photo should be shown whole in the featured banner (absent: cropped, the default). */
  bannerFit?: "whole";
  /** More photos of the event (lib/event-extra-photos.ts), in order: live single events only, absent with none. */
  extraPhotos?: EventExtraPhoto[];
  /** Live events only, and only with a clip: its short silent video (a Play button over the image). */
  clip?: EventClip;
  /** Always empty for an external event (tickets sold on another site). */
  ticketTypes: TicketType[];
  /**
   * Every ticket type is sold out (never for an external event, or one with no
   * ticket types). While it hasn't ended, people can join its waitlist.
   */
  soldOut?: boolean;
  /**
   * Where tickets are sold: `sheltuh` (here; absent means this too) or
   * `external` (on another site, at `externalTicketUrl`: no Sheltüh checkout,
   * booking fee, Who's Going or check-in, and no price shown).
   */
  ticketingMode?: TicketingMode;
  /** External events only: the ticket page. */
  externalTicketUrl?: string;
  /** External events only: the organiser says entry is free. */
  externalFree?: boolean;
  /**
   * External, paid events only: the organiser's "price from" in whole AUD
   * cents. Set by the organiser (never by us), so it carries no booking fee.
   * Absent: no price shown.
   */
  externalPriceFromCents?: number;
  /** External events only: a known ticketing site's name, or null for "the organiser's site". */
  externalProvider?: string | null;
  /**
   * Reserved seating: the event has a seat map (its seated tiers carry
   * `seated`). Absent for a general admission event. Tickets for a seated
   * event are chosen on /events/{slug}/seats.
   */
  seating?: EventSeatingRef;
  /**
   * The refund policy for tickets sold on Sheltüh (lib/refund-policy.ts).
   * Absent means `no_change_of_mind` (DEFAULT_REFUND_POLICY): every demo
   * sample event, and an external event, whose ticketing site's own terms
   * apply (never shown for one).
   */
  refundPolicy?: RefundPolicy;
  /** `days_before` only: refunds up to this many days (1–30) before the event starts. */
  refundDays?: number;
  /**
   * The organiser's "Before you go" rows for people going (lib/before-you-go.ts):
   * 1 to 5 `{ label, value }` in order, plain text, one line each. Absent when
   * there are none. Show them escaped (labels uppercase), under BEFORE_YOU_GO_TITLE.
   */
  beforeYouGo?: BeforeYouGoItem[];
  /**
   * The organiser's sections (lib/event-sections.ts), in order: live single
   * events only (PublicEvent.sections), absent otherwise. Plain text, show it
   * escaped; links open with rel="noopener noreferrer nofollow ugc".
   */
  sections?: EventSection[];
  /**
   * The listing fields (PublicEvent.city, summary, accessDetails, postcode):
   * live events only, each absent when there is none (and in the demo). Plain
   * text, show it escaped. Not shown anywhere yet.
   */
  city?: CitySlug;
  summary?: string;
  accessDetails?: string;
  postcode?: string;
  /**
   * Optional organiser-supplied context — shown on the details page only
   * when present. Never inferred or invented: the live API doesn't collect
   * these yet, so live events simply omit them rather than getting guessed
   * text. See lib/sample-events.ts for how the demo data fills them in.
   */
  audience?: string;
  whatToExpect?: string;
  /**
   * The age restriction as shown: for a live event the label of its code
   * (lib/age-restriction.ts: "18+", "All ages"; lib/live/adapt.ts), for a demo
   * sample event its free text. Absent when there is none.
   */
  ageRestriction?: string;
  accessibility?: string;
}
