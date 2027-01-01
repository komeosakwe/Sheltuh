import type { AgeRestriction } from "@/lib/age-restriction";
import type { BeforeYouGoItem } from "@/lib/before-you-go";
import type { EventExtraPhoto } from "@/lib/event-extra-photos";
import type { EventChatPhase } from "@/lib/event-chat-rules";
import type { EventSection, EventSectionInput } from "@/lib/event-sections";
import { CHECKOUT_HOLD_MINUTES, CHECKOUT_PAY_MINUTES } from "@/lib/checkout-window";
import type { DoorScans } from "@/lib/door-scans";
import type { RefundPolicy } from "@/lib/refund-policy";
import type { TicketingMode } from "@/lib/ticketing";
import type { BannerFit, EventCategory, EventClip, FeePolicy, ImageFocus } from "@/lib/types";
import type { FeaturedVideo } from "./featured-video";
import type { OrganiserTag } from "./organiser-tags";
import type { MemberInterest } from "@/lib/member-profile-extras";
import type { PublicEvent } from "./public-events";
import type { SeatMapTemplate, TicketSeat } from "@/lib/seating/template";
import type { AustralianTimeZone, StateCode } from "@/lib/time-zones";

export type { FeaturedVideo, FeaturedVideoProvider } from "./featured-video";
export type { OrganiserTag } from "./organiser-tags";
export type { BannerFit, EventClip, ImageFocus } from "@/lib/types";

export type { TicketingMode } from "@/lib/ticketing";
export type { EventChatPhase } from "@/lib/event-chat-rules";
export type { RefundPolicy } from "@/lib/refund-policy";
export type { SeatKind, SeatMapTemplate, TicketSeat } from "@/lib/seating/template";
export type { AustralianTimeZone, StateCode } from "@/lib/time-zones";

export type OrganiserStatus = "pending" | "approved" | "rejected";

export interface OrganiserRecord {
  /** Unset for a platform-managed organiser that has no account of its own. */
  ownerUserId?: string;
  organiserId: string;
  displayName: string;
  contactEmail: string;
  description: string;
  categories: EventCategory[];
  websiteUrl?: string;
  /** Social handles, stored without a leading '@'. Public as links on the organiser's profile. */
  instagramHandle?: string;
  tiktokHandle?: string;
  /** The page's username, as in facebook.com/<page>. */
  facebookPage?: string;
  xHandle?: string;
  /**
   * More networks, each stored as a small validated value (never a URL; see
   * lib/api/social-profiles.ts): `artist/<id>`, `show/<id>` or `user/<id>`
   * (open.spotify.com/…), a SoundCloud name, a YouTube `@handle` or
   * `channel/UC…`, and LinkedIn `in/<slug>` or `company/<slug>`.
   */
  spotifyPath?: string;
  soundcloudHandle?: string;
  youtubeChannel?: string;
  linkedinPath?: string;
  status: OrganiserStatus;
  rejectionReason?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
  stripeAccountId?: string;
  payoutsEnabled?: boolean;
  /**
   * The organiser's featured video (YouTube or Vimeo), stored as provider and
   * id only. Unset when there's none. Public on their profile once approved.
   */
  featuredVideo?: FeaturedVideo;
  /**
   * An admin has turned on review of this organiser's events (POST
   * /api/admin/organisers/{id}/event-review): publishing one sends it to the
   * review queue instead of going live (POST /api/events/{id}/publish).
   * Always sent by the API; optional so older fixtures stay valid (absent
   * means false).
   */
  eventReviewRequired?: boolean;
  /**
   * The organiser's logo (512 px square WebP), when they've uploaded one:
   * `/api/organisers/{organiserId}/logo?v={version}`. Public once approved
   * (otherwise only an admin, or the owner, with a bearer token); the thumbnail
   * (96 px) is the same URL with `size=thumb`. Versioned, so it caches safely.
   */
  logoUrl?: string;
  /**
   * The organiser's cover image (2240 × 640 WebP, 7:2), when they've uploaded
   * one: `/api/organisers/{organiserId}/cover?v={version}`. Public once
   * approved (otherwise only an admin, or the owner, with a bearer token), like
   * the logo. Versioned, so it caches safely.
   */
  coverUrl?: string;
  /** The same cover at 1120 × 320 (`size=small`); present exactly when `coverUrl` is. */
  coverSmallUrl?: string;
  /**
   * The profile chips the organiser chose from the list
   * (lib/api/organiser-tags.ts ORGANISER_TAGS), in list order; null until
   * they choose (their public profile then shows their reviewed `categories`,
   * mapped to the list). Set with PUT /organisers/me/tags. Always sent by the
   * API; optional so older fixtures stay valid.
   */
  profileTags?: OrganiserTag[] | null;
  /** Up to 2 chips in the organiser's own words (empty when none). Always sent; optional so older fixtures stay valid. */
  customTags?: string[];
}

/** PUT /api/organisers/me/tags: the whole new set of chips (both lists required; [] for none). */
export interface OrganiserTagsInput {
  /** Slugs from ORGANISER_TAGS; repeats are dropped and the rest sorted into list order. */
  profileTags: OrganiserTag[];
  /** At most 2, each checked by parseCustomTag; at most 5 chips in all. */
  customTags: string[];
}

/** A field an organiser-log entry can record a change to (`status` only for a takedown). */
export type OrganiserEditField =
  | "description"
  | "websiteUrl"
  | "instagramHandle"
  | "tiktokHandle"
  | "facebookPage"
  | "xHandle"
  | "spotifyPath"
  | "soundcloudHandle"
  | "youtubeChannel"
  | "linkedinPath"
  | "status";

/**
 * Every field the organiser log can name: OrganiserEditField plus
 * `featuredVideo`, whose values are "youtube:{id}" / "vimeo:{id}";
 * `logo` and `cover`, whose values are the image's version (milliseconds
 * since the epoch of the upload, as a decimal string; null: none); and
 * `profileTags` and `customTags`, the chips joined with ", " (slugs for
 * profileTags; null: none, and for profileTags "not chosen", with "" for
 * "chosen none"); and `proAccess`, the last day of the free Pro access an
 * admin gave ("2027-03-31", Melbourne; null: none).
 */
export type OrganiserLogField =
  | OrganiserEditField
  | "featuredVideo"
  | "logo"
  | "cover"
  | "profileTags"
  | "customTags"
  | "proAccess";

/** One field's value before and after; null means it was (or became) unset. */
export interface OrganiserEditChange {
  old: string | null;
  new: string | null;
}

/**
 * One entry of an organiser's append-only change log (admin only).
 * `profile_edit`: the approved organiser changed their public profile
 * (no review). `suspended`: an admin took them down, with `reason`.
 * `invite_accepted`: the organiser's account accepted an admin's invite,
 * which created the organiser, approved, or joined with an organiser link,
 * which created it or approved its pending application.
 */
export interface OrganiserEditEntry {
  /**
   * `invite_accepted`: the organiser was created by an accepted admin invite
   * or an organiser link (`changes.status`: null → approved), or its pending
   * application was approved by an organiser link (pending → approved).
   */
  kind: "profile_edit" | "suspended" | "invite_accepted";
  at: string;
  /** Only the fields that changed. */
  changes: Partial<Record<OrganiserLogField, OrganiserEditChange>>;
  /**
   * The admin's reason: for `suspended`, and for a `profile_edit` made by an
   * admin (`byStaff`, e.g. removing the featured video).
   */
  reason?: string;
  /** A `profile_edit` made by Sheltüh staff (an admin), not the organiser. */
  byStaff?: boolean;
}

/** The admin queue's view of an organiser: the full record plus its newest log entries. */
export interface AdminOrganiserRecord extends OrganiserRecord {
  /** Newest first, at most 20. */
  recentEdits: OrganiserEditEntry[];
}

/** POST /api/admin/organisers/{id}/suspend. */
export interface SuspendOrganiserResult {
  organiser: AdminOrganiserRecord;
  /** Published events moved back to draft (no longer visible or bookable). */
  eventsUnpublished: number;
  /** Events that were waiting for review, now rejected. */
  submissionsRejected: number;
}

/** https URLs the server builds from an organiser's handles; only the ones they've set. */
export interface OrganiserSocialLinks {
  instagram?: string;
  tiktok?: string;
  /** open.spotify.com/artist/…, /show/… or /user/…. */
  spotify?: string;
  soundcloud?: string;
  /** youtube.com/@handle or youtube.com/channel/UC…. */
  youtube?: string;
  facebook?: string;
  x?: string;
  /** linkedin.com/in/… or linkedin.com/company/…. */
  linkedin?: string;
}

/**
 * GET /api/organisers/{organiserId}/profile: an approved organiser's public
 * profile. Never their contact email, account, Stripe or review details.
 */
export interface PublicOrganiserProfile {
  organiserId: string;
  displayName: string;
  description: string;
  categories: EventCategory[];
  /**
   * The profile chips from the list, in list order: the organiser's choice,
   * or until they choose, their reviewed `categories` mapped to the list
   * (empty if they chose none). Always sent; optional so older fixtures stay valid.
   */
  profileTags?: OrganiserTag[];
  /** Up to 2 chips in the organiser's own words, shown after profileTags. Always sent; optional so older fixtures stay valid. */
  customTags?: string[];
  websiteUrl?: string;
  socialLinks: OrganiserSocialLinks;
  /** "YYYY-MM" (Melbourne): the month the organiser joined. */
  memberSince: string;
  /** Always sent (null when there's none); optional so older fixtures stay valid. */
  featuredVideo?: FeaturedVideo | null;
  /**
   * Members following the organiser, only once it's 10 or more
   * (FOLLOWER_COUNT_THRESHOLD); null below that. Always sent; optional so
   * older fixtures stay valid.
   */
  followerCount?: number | null;
  /**
   * Published events that have ended ("Events hosted"). Always sent; optional so older fixtures stay valid.
   * @deprecated Use eventCount; still sent until the profile page stops reading it.
   */
  eventsHosted?: number;
  /** Every published event, upcoming and past (the profile's "Events" count). Always sent; optional so older fixtures stay valid. */
  eventCount?: number;
  /** The organiser's logo (512 px; public, versioned), only when they have one. See OrganiserRecord.logoUrl. */
  logoUrl?: string;
  /** The organiser's cover (2240 × 640; public, versioned), only when they have one. See OrganiserRecord.coverUrl. */
  coverUrl?: string;
  /** The cover at 1120 × 320, present exactly when `coverUrl` is. */
  coverSmallUrl?: string;
  /** Published events that haven't ended, soonest first: at most 24. */
  upcomingEvents: PublicEvent[];
  /** Published events that have ended, most recent first: at most 12, however many are upcoming. */
  recentEvents: PublicEvent[];
}

export type EventStatus = "draft" | "pending_review" | "published" | "rejected";

export interface TicketTypeInput {
  id: string;
  name: string;
  description?: string;
  priceCents: number;
  feePolicy: FeePolicy;
  /**
   * For a seated tier (`seated`), the number of its seats that aren't
   * blocked: set by the seat map, whatever an edit sends.
   */
  quantityAvailable: number;
  /**
   * Sent (as true) only for a tier with seats on the event's seat map
   * (docs/architecture.md, "Reserved seating"): it's sold only by choosing
   * seats (POST …/checkout `seats`), never as a quantity. Absent otherwise,
   * so a general admission event's payload is unchanged. Ignored in edits.
   */
  seated?: true;
  /**
   * Sequential release (docs/architecture.md, "Sequential ticket releases"):
   * this general admission tier opens only when the tier above it (the
   * previous one in this list) has sold out. In a request: absent keeps the
   * stored value, `false` turns it off; `true` is a 400
   * (`fieldErrors["ticketTypes[i].opensAfterPrevious"]`) on the first tier
   * and on a seated one. In a response: only when true.
   */
  opensAfterPrevious?: boolean;
  /**
   * Read-only, in responses only (ignored in a request): present while this
   * tier is waiting, naming the tier it waits for. Gone once that tier has
   * sold out (and, for good, from then on), so a buyer can order it.
   */
  opensAfter?: TicketOpensAfter;
  /**
   * Group tickets (docs/architecture.md, "Group tickets"): how many people one
   * ticket of this type admits, a whole number from 2 to 10. In a response:
   * only when above 1 (a single ticket's payload is unchanged). In a request:
   * absent keeps the stored value, 1 makes it a single ticket again. A 400
   * (`fieldErrors["ticketTypes[i].admits"]`) when not a whole number from 1 to
   * 10, when above 1 on a free ticket, when `quantityAvailable` isn't a
   * multiple of it, when above 1 on an event with a seat map or on a seated
   * tier, and while group tickets are switched off (NEXT_PUBLIC_GROUP_TICKETS)
   * unless it equals the stored value; a 409 when it would change on a tier
   * that has sales or payable orders. `quantityAvailable` and `remaining` stay counted in PEOPLE: one
   * group sold is `admits` people taken. A checkout's `quantity` for such a
   * ticket counts groups.
   */
  admits?: number;
}

/** The tier a waiting ticket type opens after (TicketTypeInput.opensAfter). */
export interface TicketOpensAfter {
  ticketTypeId: string;
  name: string;
}

/** An event's seat map, as event records carry it (absent: general admission only). */
export interface EventSeating {
  /** The map's version: GET /events/{id}/seat-map?v={version}. Never reused. */
  version: number;
  seatCount: number;
}

/** One changed field of a `ticketing_changed` log entry: its value before and after. */
export interface TicketingFieldChange<T> {
  old: T | null;
  new: T | null;
}

/**
 * A value an organiser's live edit logged without its text (PATCH
 * /events/{id}/live; supabase/migrations/20261219000400_live_edit_log_digest.sql):
 * a value whose JSON text is over LIVE_EDIT_LOG_VALUE_MAX_BYTES bytes (UTF-8)
 * is logged as its size and hash, as the old side, the new side or both.
 * The event itself holds the newest value. Only in `description`,
 * `beforeYouGo`, `ticketNote` and `sections` of an `edited` entry; tell it
 * apart with isLoggedValueDigest (none of those values is ever an object).
 */
export interface LoggedValueDigest {
  omitted: true;
  /** The value's JSON text (Postgres jsonb's own form: `value::text`) in UTF-8 bytes. */
  bytes: number;
  /** The SHA-256 of those bytes, lowercase hex: equal hashes, equal values. */
  sha256: string;
}

/** Above this many bytes, a live edit logs a value as a LoggedValueDigest (the migration's own limit). */
export const LIVE_EDIT_LOG_VALUE_MAX_BYTES = 1024;

/** Whether a logged value is a LoggedValueDigest rather than the value itself. */
export function isLoggedValueDigest(value: unknown): value is LoggedValueDigest {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>).omitted === true &&
    typeof (value as Record<string, unknown>).bytes === "number" &&
    typeof (value as Record<string, unknown>).sha256 === "string"
  );
}

/** What an admin's ticketing change changed: only the fields that did. */
export interface TicketingChanges {
  ticketingMode?: TicketingFieldChange<TicketingMode>;
  externalTicketUrl?: TicketingFieldChange<string>;
  externalFree?: TicketingFieldChange<boolean>;
  externalPriceFromCents?: TicketingFieldChange<number>;
}

/**
 * What an admin's edit changed (`edited`): only the fields that did. Dates
 * are ISO instants with an offset; ticket types are the whole list before
 * and after (an organiser's release of more tickets logs only the changed
 * tier, `{id, name, quantityAvailable}`). `image` is "set" while there's a photo, null otherwise (set →
 * set is a replaced photo). `clip` is the clip's version (the `v` of its
 * URL, milliseconds as a string), null for none; `clipDescription` its text.
 */
export interface EventEditChanges {
  title?: TicketingFieldChange<string>;
  /** A LoggedValueDigest on a side an organiser's live edit logged without its text (long). */
  description?: TicketingFieldChange<string | LoggedValueDigest>;
  category?: TicketingFieldChange<EventCategory>;
  venueName?: TicketingFieldChange<string>;
  venueAddress?: TicketingFieldChange<string>;
  suburb?: TicketingFieldChange<string>;
  /** An admin moved the event to another state or territory. */
  state?: TicketingFieldChange<StateCode>;
  /** An admin changed the zone the event's times are in (the instants are in `startsAt` / `endsAt` when they moved). */
  timeZone?: TicketingFieldChange<AustralianTimeZone>;
  startsAt?: TicketingFieldChange<string>;
  endsAt?: TicketingFieldChange<string>;
  ticketTypes?: TicketingFieldChange<TicketTypeInput[]>;
  image?: TicketingFieldChange<"set">;
  /** An admin set, moved or cleared the photo's focus point. */
  imageFocus?: TicketingFieldChange<ImageFocus>;
  /** An admin changed how the home banner shows the photo (`crop` or `whole`). */
  bannerFit?: TicketingFieldChange<BannerFit>;
  /** An admin added or removed an extra photo (lib/event-extra-photos.ts): how many there were and are. */
  extraPhotos?: TicketingFieldChange<number>;
  /** An admin replaced or removed the seat map (or switched the event to external ticketing, removing it). */
  seatMap?: TicketingFieldChange<EventSeating>;
  /** An admin added, replaced or removed the clip (its versions). */
  clip?: TicketingFieldChange<string>;
  /** An admin changed the clip's description. */
  clipDescription?: TicketingFieldChange<string>;
  /** An admin changed the refund policy (lib/refund-policy.ts). */
  refundPolicy?: TicketingFieldChange<RefundPolicy>;
  /** An admin changed the refund policy's days (null for `no_change_of_mind`). */
  refundDays?: TicketingFieldChange<number>;
  /** An admin changed the venue location (null: none, an event from before venue locations). */
  location?: TicketingFieldChange<VenueLocation>;
  /** An admin changed the "Before you go" rows: the old and new lists (null: none). */
  beforeYouGo?: TicketingFieldChange<BeforeYouGoItem[] | LoggedValueDigest>;
  /** An admin changed the line on the ticket (null: none). */
  ticketNote?: TicketingFieldChange<string | LoggedValueDigest>;
  /**
   * An admin changed last entry, an ISO instant with an offset (null: none),
   * or moved the times so the stored one no longer fit (cleared: new null).
   */
  lastEntryAt?: TicketingFieldChange<string>;
  /** An admin changed the age restriction (null: none). */
  ageRestriction?: TicketingFieldChange<AgeRestriction>;
  /** An admin changed the sections: the old and new lists (null: none). */
  sections?: TicketingFieldChange<EventSection[] | LoggedValueDigest>;
  /** The organiser turned Who's Going off (old true, new false) or on again (PUT /events/{id}/whos-going). */
  whosGoing?: TicketingFieldChange<boolean>;
}

/**
 * A venue pin: where the ORGANISER put it, on our own map (decimal degrees,
 * 6 decimal places, inside lib/geo.ts AUSTRALIA_BOUNDS). Never Google's
 * coordinates for a place: the API never requests, stores or returns those.
 */
export interface VenuePin {
  lat: number;
  lng: number;
}

/**
 * How the venue was located: `places`, a Google place the organiser picked
 * (`placeId`; the venue's name, address and suburb are still what the
 * organiser confirmed); `manual_pin`, the organiser's pin alone ("Can't find
 * it on Google Maps?").
 */
export type VenueLocationSource = "places" | "manual_pin";

/**
 * An event's venue location as the API returns it (EventRecord, AdminEventRecord
 * and PublicEvent `location`). Absent for an event saved without one (every
 * event from before venue locations), so those payloads are unchanged.
 * - `placeId`: `places` only. Link with lib/maps.ts (directionsHref's
 *   `destination_place_id`, googlePlaceHref); never resolve it to coordinates.
 * - `pin`: the organiser's confirmed pin. Always there for `manual_pin`; for
 *   `places`, once the organiser has checked the pin (required to publish or
 *   submit: `location_required`). Drives our own maps, the Apple Maps link
 *   and wallet passes.
 */
export interface VenueLocation {
  source: VenueLocationSource;
  placeId?: string;
  pin?: VenuePin;
}

/**
 * The event body's `location` (POST and PATCH /events, POST and PATCH
 * /admin/events). Absent: kept as stored on edit, none on create. `null`:
 * cleared (no location; the event then can't be published or submitted until
 * it gets one again).
 * - `{source: "places", placeId, pin?}`: `placeId` from POST
 *   /api/places/autocomplete (pattern `^[A-Za-z0-9_-]{16,256}$`). When it's
 *   new or changed, the API checks it with Google: unknown, or not in
 *   Australia, is ApiError 400 fieldErrors.location; in another state than
 *   the event's is 400 fieldErrors.suburb; Google unreachable is 503
 *   fieldErrors.location with `code: "places_unavailable"` (try again, or
 *   drop a pin instead). `pin` optional while drafting (null or absent: none).
 * - `{source: "manual_pin", pin}`: `pin` required.
 *
 * A pin must be finite numbers inside lib/geo.ts AUSTRALIA_BOUNDS and within
 * the event's suburb's reach plus 10 km (lib/location.ts isPinNearLocality),
 * else 400 fieldErrors.location. It's saved rounded to 6 decimal places.
 */
export type VenueLocationInput =
  | { source: "places"; placeId: string; pin?: VenuePin | null }
  | { source: "manual_pin"; pin: VenuePin };

/** ModerationLogEntry.by for an admin's entry in an organiser's view: never the admin's account id. */
export const SHELTUH_TEAM_ACTOR = "Sheltüh team";

/** POST /events/{eventId}/ticket-types/{ticketTypeId}/release: the ticket type's quantities now. */
export interface ReleaseTicketsResult {
  eventId: string;
  ticketTypeId: string;
  /** The new total on sale. */
  quantityAvailable: number;
  quantitySold: number;
}

/**
 * PUT /events/{eventId}/ticket-types/{ticketTypeId}/lock: the tier's setting
 * now, and `opensAfter` while it's waiting.
 */
export interface TicketLockResult {
  eventId: string;
  ticketTypeId: string;
  opensAfterPrevious: boolean;
  opensAfter?: TicketOpensAfter;
}

/**
 * PUT /events/{eventId}/whos-going `{ shown }`: the event's Who's Going
 * setting now (EventRecord.whosGoingShown / whosGoingLocked), and the event's
 * `updatedAt` after it (a change moves it: send it as the next edit's
 * `expectedUpdatedAt`).
 */
export interface WhosGoingSetting {
  eventId: string;
  shown: boolean;
  /** Sheltüh switched it off: `shown` is false and turning it on is ApiError 409 `code: "whos_going_locked"`. */
  locked: boolean;
  updatedAt: string;
}

/** GET and PUT /organisers/me/sale-emails: whether the organiser is emailed when tickets to their events sell. */
export interface SaleEmailsSetting {
  /** False while the server can't send them yet: don't offer the switch. */
  available: boolean;
  /** On until the organiser turns it off. */
  enabled: boolean;
}

export interface ModerationLogEntry {
  /**
   * `ticketing_changed`: an admin changed the event's ticketing (PATCH
   * /admin/events/{id}/ticketing, or the ticketing part of PATCH
   * /admin/events/{id}). `created`: an admin created the event (POST
   * /admin/events). `edited`: an admin changed anything else, its photo
   * included; or the organiser released more tickets (`by` is then their own
   * account, `changes.ticketTypes`). `curated`: an admin changed the event's trending boost or
   * exclusion; never in an event's `moderationLog` (admins see those entries
   * through GET /admin/events/{id}/curation).
   */
  action:
    | "submitted"
    | "approved"
    | "rejected"
    | "unpublished"
    | "ticketing_changed"
    | "created"
    | "edited"
    | "curated";
  /**
   * Who acted: an account id, or `"system"`. In the organiser's own view of
   * their event, every actor other than the organiser's account (an admin)
   * is SHELTUH_TEAM_ACTOR instead: admins' ids are only shown to admins.
   */
  by: string;
  at: string;
  reason?: string;
  /**
   * For `ticketing_changed` and `edited` only: the old and new value of each
   * field that changed. An organiser's live edit logs a long value as a
   * LoggedValueDigest (isLoggedValueDigest), not the text.
   */
  changes?: TicketingChanges & EventEditChanges;
}

/**
 * PATCH /events/{id}/image (and /admin/events/{id}/image): how the saved
 * photo is shown, without touching its bytes. At least one key; an absent key
 * keeps the stored value.
 */
export interface ImageDisplayInput {
  /** The focus point, or null to clear it (the crop centres). */
  focus?: ImageFocus | null;
  /** How the home page's featured banner shows the photo. */
  bannerFit?: BannerFit;
}

export interface EventRecord {
  organiserId: string;
  eventId: string;
  slug: string;
  title: string;
  description: string;
  category: EventCategory;
  venueName: string;
  venueAddress: string;
  /**
   * The suburb. Saved with `state` and `timeZone`, it's the ABS locality's
   * display name (lib/location.ts `Locality.name`): the name alone where
   * that's unambiguous ("Fitzroy"), with its state otherwise ("Richmond
   * NSW"). Saved without them (an older client), as typed.
   */
  suburb: string;
  /**
   * The event's state or territory (lib/time-zones.ts STATE_CODES; `OT` the
   * other territories). Always sent by the API; optional so older fixtures
   * stay valid (absent means `VIC`).
   */
  state?: StateCode;
  /**
   * The IANA zone the event's times are entered and shown in, one of
   * ZONES_BY_STATE[state] (absent means `Australia/Melbourne`). Format
   * `startsAt` / `endsAt` with it (lib/format.ts), label it with
   * formatTimeZoneLabel(startsAt, timeZone, state), and fill the editor's
   * date and time inputs with toDateTimeInputParts(…, timeZone). Always sent
   * by the API; optional so older fixtures stay valid.
   */
  timeZone?: AustralianTimeZone;
  startsAt: string;
  endsAt: string;
  organiserName: string;
  /** Same-origin path of the organiser's photo, if one was uploaded. Versioned (?v=) so it caches safely. */
  imageUrl?: string;
  /** Where the photo's subject is (percent from the left and top), only when set: cropped renderings centre on it. */
  imageFocus?: ImageFocus;
  /**
   * Only when the photo is to be shown whole in the home page's featured
   * banner (absent: `crop`, the default, and always without a photo).
   */
  bannerFit?: "whole";
  /**
   * The event's clip, only when it has one (absent otherwise). Its `url`
   * plays only once the event is published; before that, the owner or an
   * admin previews it with GET /events/{id}/clip/preview (lib/api/clips.ts).
   */
  clip?: EventClip;
  /**
   * The organiser's logo thumbnail (96 px square WebP, public, versioned),
   * only when they have a logo and are approved.
   */
  organiserLogoThumbUrl?: string;
  /** Always empty for an external event. */
  ticketTypes: TicketTypeInput[];
  /**
   * Tickets sold per ticket type id (`quantityAvailable` less what's left),
   * for the organiser and admins only: never in a public event. Absent in
   * older fixtures.
   */
  ticketsSold?: Record<string, number>;
  /**
   * Where tickets are sold: `sheltuh` (here, the default) or `external` (on
   * another site, at `externalTicketUrl`; no Sheltüh checkout, booking fee,
   * Who's Going or check-in). Always sent by the API; optional so older
   * fixtures stay valid (absent means `sheltuh`).
   */
  ticketingMode?: TicketingMode;
  /** External events only: the ticket page, as stored (the URL parser's form: lower-case host, punycode). */
  externalTicketUrl?: string;
  /** External events only: the organiser says entry is free. Always sent (false for Sheltüh-ticketed events). */
  externalFree?: boolean;
  /**
   * External, paid events only: the organiser's "price from" in whole AUD
   * cents (1 to 1,000,000). Absent when none was given. Not our price: no
   * booking fee applies.
   */
  externalPriceFromCents?: number;
  /**
   * External events only: the ticketing site's name for "Tickets on
   * {provider}" (lib/ticketing.ts, ticketProviderName), or null for a site
   * that isn't on the known list, which the UI calls "the organiser's site".
   * Always sent; null for Sheltüh-ticketed events.
   */
  externalProvider?: string | null;
  /**
   * The event has been approved at least once, so the organiser can no longer
   * change `ticketingMode` or `externalTicketUrl` (a PATCH that tries is a
   * 409); only an admin can. Always sent.
   */
  ticketingLocked?: boolean;
  /**
   * The event's refund policy (lib/refund-policy.ts: refundPolicySummary
   * says it): `no_change_of_mind` (the default) or `days_before`. Always sent
   * by the API; optional so older fixtures stay valid (absent means
   * `no_change_of_mind`). The organiser can change it only while the event is
   * a draft or rejected; once it has pending or paid orders (an unpublished
   * event, or an admin's edit of any event), only to a more generous one
   * (lib/refund-policy.ts, tightensRefundPolicy): ApiError 409 `code:
   * "refund_policy_tightened"` otherwise.
   */
  refundPolicy?: RefundPolicy;
  /** `days_before` only: refunds up to this many days (1–30) before the event starts. Absent otherwise. */
  refundDays?: number;
  /** The venue's location (see VenueLocation), only when it has one; absent for an event saved without one. */
  location?: VenueLocation;
  /**
   * The organiser's "Before you go" rows for people going (lib/before-you-go.ts),
   * in order: 1 to 5 `{ label, value }`, each part one line of plain text (label
   * 1–20 characters, stored as typed and shown uppercase; value 1–80), never
   * HTML or links (show it escaped). Absent when there are none.
   */
  beforeYouGo?: BeforeYouGoItem[];
  /**
   * The line on every ticket (lib/ticket-note.ts; the editor's "Line on the
   * ticket"): one line of plain text, 1–60 characters, never HTML or links
   * (show it escaped). Only ticket holders see it (CustomerOrder, TicketOffer,
   * ReceivedTicket), never PublicEvent. Absent when there is none.
   */
  ticketNote?: string;
  /**
   * Last entry (lib/last-entry.ts): the latest time people can arrive, an ISO
   * instant at or after `startsAt` and before `endsAt`, shown in `timeZone`.
   * Absent when there is none. An edit that moves the times so they no longer
   * hold it, without sending `lastEntry`, clears it.
   */
  lastEntryAt?: string;
  /**
   * The age restriction (lib/age-restriction.ts: a code; ageRestrictionLabel
   * shows it). Absent when there is none. Once the event has orders that are
   * paid or can still be paid, it can only be relaxed: ApiError 409 `code:
   * "age_restriction_tightened"` (fieldErrors.ageRestriction) otherwise.
   */
  ageRestriction?: AgeRestriction;
  /**
   * The event page's optional sections, in order (lib/event-sections.ts).
   * Only on single-event reads (the organiser's GET /organisers/me/events/{id},
   * the create and edit responses, the admin's reads), never in lists; absent
   * when there are none. Plain text: show it escaped.
   */
  sections?: EventSection[];
  /**
   * Whether the event shows Who's Going (organiser and admin records only,
   * never public). Always sent by the API; optional so older fixtures stay
   * valid (absent means shown). Always false for an external event's purposes
   * (its Who's Going is always closed), whatever this says. Changed with PUT
   * /events/{id}/whos-going (lib/api/events.ts setWhosGoing).
   */
  whosGoingShown?: boolean;
  /**
   * Sheltüh switched Who's Going off for this event: `whosGoingShown` is
   * false and the organiser can't turn it on (show the toggle disabled, with
   * "Sheltüh turned this off for this event. Contact support."). Always sent;
   * optional for older fixtures (absent means false).
   */
  whosGoingLocked?: boolean;
  /**
   * The event's seat map, when it has one. The organiser can change the map
   * only while `ticketingLocked` is false (never approved) and the event is a
   * draft or rejected; after that only an admin, while it has no orders.
   */
  seating?: EventSeating;
  status: EventStatus;
  /**
   * An admin's note to the organiser: why it was rejected, or why it was
   * unpublished (when the admin gave a reason). Cleared when it's published
   * or submitted again.
   */
  rejectionReason?: string;
  /**
   * Oldest first. In a read of one event (GET /organisers/me/events/{id},
   * GET /admin/events/{id}, and what the organiser's and admin's writes
   * return): its newest 50 entries (lib/server/records.ts EVENT_LOG_LIMIT;
   * older ones aren't sent). In the admin's lists (GET /admin/events): only
   * its `submitted` entries, without `reason` or `changes`. Everywhere else
   * (the organiser's list): empty. `ticketingLocked` never depends on it.
   */
  moderationLog: ModerationLogEntry[];
  createdAt: string;
  updatedAt: string;
}

/**
 * The error body's `code` (ApiError.body.code) when POST
 * /api/events/{eventId}/publish is refused, always with a 409:
 * - `payouts_required`: a paid Sheltüh ticket type, and the organiser's
 *   payouts aren't set up (lib/api/events.ts isPayoutsRequiredError).
 * - `event_ended`: its end has passed.
 * - `in_review`: it's already waiting for review.
 * - `event_changed`: its ticket link changed while it was being published;
 *   reload it and try again.
 * - `location_required`: it has no confirmed venue location yet (the
 *   organiser's pin: `location.pin`, a Google place with its pin checked, or
 *   a manual pin). POST /api/events/{eventId}/submit refuses the same way.
 */
export type PublishEventConflictCode =
  | "payouts_required"
  | "event_ended"
  | "in_review"
  | "event_changed"
  | "location_required";

/**
 * The 400's `code` when POST /api/events/{eventId}/publish or /submit is
 * refused because the organiser has no profile picture (their logo,
 * `logoUrl`) yet: `fieldErrors.logo`, "Add a profile picture before
 * publishing." Only for a draft or rejected event; admins' routes never
 * refuse it (lib/server/logo-refusal.ts).
 */
export type LogoRequiredCode = "logo_required";

/**
 * Why POST /api/events/{eventId}/publish sent the event to review instead of
 * live (PublishEventResponse.reviewReason): the first of these that applied,
 * in this order.
 * - `review_required`: an admin turned on review of the organiser's events
 *   (OrganiserRecord.eventReviewRequired).
 * - `removed_before`: it's rejected, or Sheltüh's latest decision about it
 *   was to reject or unpublish it.
 * - `seated`: it has a seat map.
 * - `unknown_ticket_site`: its tickets are sold on a site that isn't a known
 *   ticketing site.
 * - `first_paid_event`: it has paid tickets sold on Sheltüh, and Sheltüh
 *   hasn't yet approved a paid Sheltüh event of this organiser's (one still
 *   up, or that ran). Free and external events are never held for this.
 * - `daily_limit`: the organiser's (10) or the platform's (100) publishes
 *   for 24 hours are used up.
 * Clients should treat an unknown value like no reason (a general message).
 */
export type PublishEventReviewReason =
  | "review_required"
  | "removed_before"
  | "seated"
  | "unknown_ticket_site"
  | "first_paid_event"
  | "daily_limit";

/**
 * POST /api/events/{eventId}/publish's 200: the event, plus `reviewReason`
 * when this call sent it to review (`status: "pending_review"`). Absent when
 * it went live, or was already published.
 */
export type PublishEventResponse = EventRecord & { reviewReason?: PublishEventReviewReason };

/**
 * PATCH /api/admin/events/{eventId}/ticketing (admin): sets an event's
 * ticketing whatever its status, logged as `ticketing_changed` with `reason`.
 */
export interface AdminSetEventTicketingInput {
  ticketingMode: TicketingMode;
  /** Required for `external`; must be absent, null or empty for `sheltuh`. */
  externalTicketUrl?: string | null;
  /** `external` only (default false); must be absent or false for `sheltuh`. */
  externalFree?: boolean;
  /** `external` and not free only: the "price from" in whole cents (1 to 1,000,000). Omitted clears it. */
  externalPriceFromCents?: number | null;
  /** 1–500 characters, shown in the event's moderation log (the organiser sees it). */
  reason: string;
}

/** An event as the admin authoring routes return it (GET, POST and PATCH /admin/events…). */
export interface AdminEventRecord extends EventRecord {
  /**
   * The organiser has no owner account: it can only have free Sheltüh
   * tickets or external ticketing, and only admins check its events in.
   */
  organiserPlatformManaged: boolean;
  /**
   * The extra photos admins added (lib/event-extra-photos.ts), in order. Only
   * on single-event reads and writes, never in lists; absent with none.
   */
  extraPhotos?: EventExtraPhoto[];
  /**
   * The event's trending curation (set through PUT
   * /admin/events/{eventId}/curation, whose GET also has the log). An event
   * an admin never curated: boost 1, excluded false.
   */
  curation: AdminEventCurationState;
  /**
   * Published events only: when it was last approved, i.e. went live (the
   * newest `approved` log entry), and by whom: `organiser` (the organiser
   * published it themselves, POST /api/events/{id}/publish) or `sheltuh`
   * (an admin approved or published it). Absent for any other status.
   */
  publishedAt?: string;
  publishedBy?: "organiser" | "sheltuh";
  /**
   * GET /admin/events?status=published&edited=1 only ("Recently edited"):
   * when the organiser last changed it themselves (a live edit or a Who's
   * Going change; the event's log says what).
   */
  organiserEditedAt?: string;
  /**
   * PATCH /admin/events/{eventId} only: ticket types this edit cut to fewer
   * than are sold plus held in checkouts right now. The first of those buyers
   * to pay get what's left; the others are refunded in full. Absent when none.
   */
  belowHeld?: TicketTypeBelowHeld[];
}

/** A ticket type with fewer tickets than are sold and held (AdminEventRecord.belowHeld), in people. */
export interface TicketTypeBelowHeld {
  ticketTypeId: string;
  name: string;
  quantityAvailable: number;
  sold: number;
  held: number;
}

/** An event's general admission ticket holds (docs/architecture.md, "General admission holds"). */
export interface TicketHoldsState {
  /** Unpaid checkouts holding tickets (for a release: those it released). */
  orders: number;
  /** The people those tickets let in. */
  people: number;
  /** New checkouts hold nothing until then; null when they hold as usual. */
  stoppedUntil: string | null;
}

/** POST /admin/events/{eventId}/release-holds. */
export interface ReleaseTicketHoldsInput {
  /** Kept on the event's log. */
  reason?: string;
  /** End the holds there are now. */
  release: boolean;
  /** New checkouts hold nothing for this many minutes: at most 1440; 0 lets them hold again. */
  stopMinutes: number;
}

/** An event's trending curation as AdminEventRecord carries it. */
export interface AdminEventCurationState {
  /** Multiplies the event's trending score: 0.5 to 2, default 1. */
  boost: number;
  /** Kept out of trending whatever its score. */
  excluded: boolean;
}

/**
 * POST /api/admin/organisers: a platform-managed organiser (no owner
 * account), approved straight away. The fields and their rules are an
 * organiser application's.
 */
export interface AdminCreateOrganiserInput {
  displayName: string;
  contactEmail: string;
  description: string;
  categories: EventCategory[];
  /** https:// only. */
  websiteUrl?: string | null;
  instagramHandle?: string | null;
  tiktokHandle?: string | null;
  facebookPage?: string | null;
  xHandle?: string | null;
  spotifyPath?: string | null;
  soundcloudHandle?: string | null;
  youtubeChannel?: string | null;
  linkedinPath?: string | null;
  /** A YouTube or Vimeo link (see lib/api/featured-video.ts); null or "" for none. */
  featuredVideoUrl?: string | null;
}

export interface Paginated<T> {
  items: T[];
  nextCursor?: string;
}

/**
 * `oversold_refund_required`: paid, but the tickets sold out first (or the
 * event was unpublished) — refund not yet confirmed. `refunded`: Stripe has
 * accepted that refund, or a paid order was refunded in full afterwards (e.g.
 * from the Stripe dashboard), voiding its tickets. A partial refund leaves an
 * order `paid`.
 */
export type OrderStatus = "pending" | "paid" | "failed" | "oversold_refund_required" | "refunded";

export interface OrderLineItem {
  ticketTypeId: string;
  ticketTypeName: string;
  /** What one ticket costs: for a group ticket (`admits` above 1), the whole group's price. */
  unitPriceCents: number;
  feePolicy: FeePolicy;
  /** How many tickets: for a group ticket, how many groups (each admits `admits` people). */
  quantity: number;
  /**
   * The ticket type's `admits` when the order was made (a snapshot, copied by
   * the server from the database, never from the client): only above 1. People
   * in the line = `quantity` x `admits`; one ticket code is issued per person.
   */
  admits?: number;
  /**
   * Only on a line a promo code made cheaper (docs/architecture.md, "Promo
   * codes"): `unitPriceCents` is then the discounted price, and this is the
   * server's snapshot of the code and the price without it. Server only:
   * `codeId` is never in an answer.
   */
  promo?: { codeId: string; code: string; fullPriceCents: number };
}

export interface IssuedTicket {
  ticketCode: string;
  ticketTypeId: string;
  ticketTypeName: string;
  /** The ticket's seat, for a seated order (lib/seating/format.ts says it). */
  seat?: TicketSeat;
  /** Only for a ticket of a group ticket type: which person of the group it is (as CustomerTicket.group). */
  group?: TicketGroup;
  /** 1-based place in the order (ticket type, then code), stable whatever is sent on. Set when read back from an order. */
  ticketNumber?: number;
  /**
   * Set when this ticket was sent to someone who accepted it (docs/architecture.md, "Ticket transfers"):
   * `ticketCode` is then the original, dead code, never to be shown or encoded.
   */
  sent?: { holderName: string; acceptedAt: string };
}

export interface OrderRecord {
  orderId: string;
  organiserId: string;
  eventId: string;
  /** The event's title when the order was placed. */
  eventTitle: string;
  /** The event's current slug, for linking back to /events/{eventSlug}. */
  eventSlug: string;
  buyerEmail?: string;
  lineItems: OrderLineItem[];
  subtotalCents: number;
  buyerFeeCents: number;
  /** What the buyer paid: subtotal, buyer-paid fees and any Support Sheltüh. */
  totalCents: number;
  /** The booking fee (the platform's, whoever paid it). Never includes Support Sheltüh. */
  applicationFeeCents: number;
  /** Support Sheltüh (lib/support.ts), all of it the platform's: only when the buyer added some. */
  supportCents?: number;
  status: OrderStatus;
  /** Unset for free orders, which never touch Stripe. */
  stripeCheckoutSessionId?: string;
  stripePaymentIntentId?: string;
  /** A seated order's seats (ids on the event's seat map); absent for general admission. */
  seatIds?: string[];
  tickets: IssuedTicket[];
  createdAt: string;
  updatedAt: string;
}

/** The request header that carries an order access token (CheckoutResult.orderAccess). */
export const ORDER_ACCESS_HEADER = "x-order-access";

/** Most tickets one free order can have (POST …/checkout is a 400 beyond it): lib/checkout-window.ts. */
export { MAX_FREE_TICKETS_PER_ORDER } from "@/lib/checkout-window";

/**
 * The optional `paymentUi` of POST /api/events/{eventId}/checkout (paid
 * orders, general admission or seated): `"payment_sheet"` is the native app,
 * paying with Stripe's PaymentSheet on a payment intent the server makes from
 * the stored order. It then needs `buyerEmail` and `buyerName` (400
 * `fieldErrors.buyerEmail` / `buyerName` without them) and, for a paid
 * order, the signed-in member's bearer token with a verified email equal to
 * `buyerEmail` (401 / 403; 400 `fieldErrors.buyerEmail` for another email:
 * card-testing protection, docs/architecture.md "App checkout"). The
 * account then has one open app checkout at a time (a new one closes its
 * others), starts at most 5 an hour (429 `account_rate_limited`) and none
 * while over its decline limit (429 `account_declines_limited`); while the
 * platform's decline breaker is tripped it's the same 503 as paying in the
 * app being off (fall back to the web checkout). Left out, the order is
 * paid on the web's payment page (an embedded Checkout Session), as before.
 * Any other value is a 400 `fieldErrors.paymentUi`; a free order ignores it.
 * It's part of the basket for Idempotency-Key purposes: a replay in the other
 * mode is a 422 `idempotency_key_reused`. The response is the same either way
 * (CheckoutResult); the app reads the payment sheet's client secret and
 * publishable key from GET …/payment (OrderPaymentLookup `paymentSheet`).
 */
export type CheckoutPaymentUi = "payment_sheet";

/**
 * POST /api/events/{eventId}/checkout.
 * - 201 `{url}`: go there. For a paid order (with `orderId`) it's our own
 *   payment page, `/checkout/pay?order={orderId}` (relative), which mounts
 *   Stripe's embedded form (getOrderPayment); for a free order by a signed-in
 *   member booking with their own (verified) account email, the confirmation
 *   page.
 * - 202 `{status: "confirmation_sent"}`: a free order by anyone else. A link
 *   to confirm it has been emailed to the address given (valid for
 *   `expiresInHours`); nothing is issued or held until it's confirmed.
 * - 503: card payments aren't configured on this deploy (paid orders only;
 *   nothing was created or held).
 */
export type CheckoutResult =
  | {
      url: string;
      /**
       * A paid (Stripe) checkout only, seated or not, in the answer to the
       * client that started it (the 201, and a replay of it to that same
       * client, when the request carried a client IP: a replay bound to no
       * client has none): the order access token (64 hex characters). Keep it on this
       * device (lib/order-access.ts) and send it as the `x-order-access`
       * header (ORDER_ACCESS_HEADER) when reading the order
       * (getOrderBySession) or changing its email (changeOrderEmail): it is
       * what tells the paying browser from anyone holding the order id. Never
       * put it in a URL or log it. Absent when the server can't issue one.
       */
      orderAccess?: string;
      /**
       * A seated paid checkout only: when the seats' hold ends (ISO 8601).
       * The checkout's pay deadline is a few minutes before
       * (CHECKOUT_PAY_MINUTES after it started; the payment page's `expiresAt`).
       */
      holdExpiresAt?: string;
      /**
       * A paid general admission checkout (the answer that made it, or a
       * replay while it's still so): its tickets are held for it until it's
       * paid for, left or out of time (docs/architecture.md, "General
       * admission holds"), so pass its order id to cancelPendingOrder when
       * the buyer goes Back. Absent otherwise.
       */
      ticketsHeld?: true;
      /**
       * A paid (Stripe) checkout only, seated or not: the pending order's id
       * (`ord_` + 32 hex). Only this client gets it (it's also in `url` and in
       * Stripe's return URL); keep it for the session only and pass it to
       * cancelPendingOrder when the buyer goes Back from the payment page.
       * It's the order's credential: never log it or put it anywhere shared.
       */
      orderId?: string;
    }
  | { status: "confirmation_sent"; expiresInHours: number };

/**
 * POST /api/orders/confirm `{token}` (from the emailed link's fragment): 200 with the confirmation page's URL.
 * `alreadyConfirmed`: true only when the order had been confirmed before this request (the link pressed
 * again, here or on another device): the same URL, nothing issued. Absent for the confirmation itself.
 */
export interface ConfirmFreeOrderResult {
  url: string;
  alreadyConfirmed?: true;
}

// ---------------------------------------------------------------------------
// Waitlist (docs/architecture.md, "Waitlist")
// ---------------------------------------------------------------------------

/**
 * POST /api/events/{eventId}/waitlist `{email?}`.
 * - `joined` (201 new, 200 already on the list: `alreadyJoined`): a signed-in
 *   member with a verified email joining with that email (sent, or left out).
 *   `maskedEmail` is that address masked (`m***@example.com`).
 * - `confirmation_sent` (202): anyone else. A link was emailed to confirm,
 *   valid for `expiresInHours`. The same answer whether or not the address is
 *   new, already on the list, or has had links recently: it says nothing
 *   about the address.
 */
export type JoinWaitlistResult =
  | { status: "joined"; maskedEmail: string; alreadyJoined: boolean }
  | { status: "confirmation_sent"; expiresInHours: number };

/** GET /api/events/{eventId}/waitlist/status (signed in): whether the caller is on the event's waitlist. */
export interface WaitlistStatus {
  joined: boolean;
  /** The address on the list, masked; only when `joined`. */
  maskedEmail?: string;
}

/**
 * POST /api/waitlist/confirm `{token}` (from the emailed link's fragment):
 * on the list (also when it already was). `ticketsAvailable`: tickets are on
 * sale right now (someone may have freed some since the event sold out), so
 * the page can link straight to them.
 */
export interface ConfirmWaitlistResult {
  status: "joined";
  eventTitle: string;
  eventSlug: string;
  ticketsAvailable: boolean;
}

/** POST /api/waitlist/leave `{token}` (from a notification email's leave link's fragment). Idempotent. */
export interface LeaveWaitlistResult {
  status: "left";
  /** The event's title, while the event exists. */
  eventTitle?: string;
}

/**
 * GET /api/orders/by-session/{orderId}: what the buyer's confirmation page
 * needs, and nothing more. The order id in the URL is the only credential, so
 * this never carries the order, event or organiser ids, the fee split, Stripe
 * ids, line items, any of the order's timestamps but `createdAt`, the venue's street address or
 * the full email address (except `email`, for the paying browser only: see
 * there) or the buyer's name (except `buyerName`, with control of the order
 * only: see there). A pending order is `{ status: "pending" }` only.
 */
export interface CustomerOrder {
  status: Exclude<OrderStatus, "pending">;
  /**
   * Set only when `status` is `oversold_refund_required` or `refunded`:
   * - `"oversold"`: the payment arrived after the tickets sold out or the
   *   event was unpublished, so no tickets were ever issued; it's refunded
   *   (or being refunded) in full.
   * - `"refunded"`: the order was paid and its tickets issued, then refunded
   *   in full (e.g. by the organiser or Sheltüh from Stripe). Its tickets are
   *   void and no longer returned.
   */
  refundReason?: "oversold" | "refunded";
  /** Short reference for support, e.g. "#7C1F2E0A" (the same one as in the ticket email). */
  reference: string;
  /**
   * When the order was placed (an ISO instant), for the receipt's "Ordered". Only for a `paid` order (free ones
   * too); unset otherwise (and from an older API: then the receipt has no such row).
   */
  createdAt?: string;
  /** The event's title when the order was placed. */
  eventTitle: string;
  /** The event's current slug, for linking back to /events/{eventSlug}. Unset if the event is gone. */
  eventSlug?: string;
  /**
   * Only for a `paid` order: whether the event is still published. `false`
   * when it's been unpublished, sent back to draft or review, rejected or
   * removed: its date and venue are then left out, and the tickets say it's
   * no longer listed. Unset for any other status (and from an older API,
   * where a missing value means listed).
   */
  eventListed?: boolean;
  /**
   * The event's current start and end (ISO instants), venue name and suburb,
   * as shown on its public page, for the tickets. Only for a `paid` order
   * whose event is published (`eventListed`); unset otherwise (and from an
   * older API).
   */
  eventStartsAt?: string;
  eventEndsAt?: string;
  /**
   * The zone to show `eventStartsAt` / `eventEndsAt` in (EventRecord.timeZone)
   * and the event's state (for formatTimeZoneLabel: the ACT's "Canberra
   * time"). Sent whenever the times are; absent otherwise (and from an older
   * API: then Melbourne).
   */
  eventTimeZone?: AustralianTimeZone;
  eventState?: StateCode;
  venueName?: string;
  suburb?: string;
  /**
   * The event's current refund policy (lib/refund-policy.ts), with
   * `refundDays` for `days_before`. Like the date and venue: only for a
   * `paid` order whose event is published (`eventListed`).
   */
  refundPolicy?: RefundPolicy;
  refundDays?: number;
  /**
   * The event's current "Before you go" rows (EventRecord.beforeYouGo: plain
   * text, show it escaped). Like the date and venue: only for a `paid` order
   * whose event is published (`eventListed`), and only when it has some.
   */
  beforeYouGo?: BeforeYouGoItem[];
  /**
   * The event's current line on the ticket (EventRecord.ticketNote: plain
   * text, show it escaped). Like the date and venue: only for a `paid` order
   * whose event is published (`eventListed`), and only when it has one.
   */
  ticketNote?: string;
  /**
   * The event's current last entry (EventRecord.lastEntryAt, an ISO instant,
   * shown in `eventTimeZone`). Like the date and venue: only for a `paid`
   * order whose event is published (`eventListed`), and only when it has one.
   */
  eventLastEntryAt?: string;
  /**
   * The name the buyer gave at checkout (OrderRecord's `buyer_name`), for the
   * holder line on their own tickets. Only for a `paid` order, and only for a
   * request that controls it (the paying browser, or a signed-in account whose
   * verified email is the order's: as `transfers`); never for the order's link
   * alone, never in a wallet pass. Never once support has changed the order's
   * email (for anyone: the tickets may now be someone else's; the buyer's own
   * change keeps it), and not for the paying browser once the event has ended
   * (the account keeps it). Absent when the order has no name (made before
   * names were asked for, made without one, or cleared on request).
   */
  buyerName?: string;
  /**
   * The buyer's address, masked: "m***@example.com". Unset if none is on
   * record, and, once the order's email has been changed (by the buyer or
   * support), for anyone but the paying browser (an `x-order-access` header
   * with the order's token): the old address's holder has the order's link
   * too, and mustn't learn the new address even masked. Once support has
   * changed it, for the paying browser too (see `emailChange`).
   */
  maskedEmail?: string;
  /**
   * Only for the paying browser (a valid `x-order-access` header,
   * CheckoutResult.orderAccess) and a card order: the full address the
   * tickets are sent to, so the buyer can spot a typo. Unset for anyone else.
   */
  email?: string;
  /**
   * Only for the paying browser, with `email`: whether it can change it now
   * (changeOrderEmail). Without `email` (and without `maskedEmail`) once
   * support has changed the address: `{allowed: false, reason:
   * "changed_by_support"}`.
   */
  emailChange?: OrderEmailChange;
  subtotalCents: number;
  /** Booking fees the buyer paid (not any the organiser absorbed). */
  buyerFeeCents: number;
  /**
   * What the buyer added for Support Sheltüh (lib/support.ts: SUPPORT_LABEL),
   * shown as its own line. Only when they added some; unset otherwise (and
   * from an older API).
   */
  supportCents?: number;
  /** What the buyer paid, all-inclusive: subtotal, buyer-paid fees and any Support Sheltüh. */
  totalCents: number;
  /**
   * Only for a `paid` order; empty for every other status (a refunded order's
   * tickets are void). In the ticket email's order (ticket type, then code).
   */
  tickets: CustomerTicket[];
  /**
   * Which wallets the tickets can be added to (`/api/orders/by-session/{id}/wallet/{google|apple}?ticket={n}`),
   * from the server's own configuration: a wallet is on only once its credentials are set. Only for a `paid`
   * order whose event is published (`eventListed`) and that has tickets; unset otherwise (and from an older
   * API): show no wallet buttons then.
   */
  wallet?: WalletAvailability;
  /**
   * Tickets of this order the buyer sent to someone who accepted them
   * (my-ticket.md §5.10 state 3): no code, ever (the recipient has their
   * own). Only for a `paid` order with such tickets; unset otherwise (and
   * from an older API). They keep their numbers: `tickets` and these
   * together are the order's tickets.
   */
  transferredTickets?: TransferredTicket[];
  /**
   * Whether this request may send the order's tickets now
   * (docs/architecture.md, "Ticket transfers"). Only for a `paid` order
   * while sending is on (NEXT_PUBLIC_TICKET_TRANSFERS); unset otherwise. Offers in progress and sent tickets show whatever it says.
   */
  transfers?: OrderTransfers;
}

/** Which wallet passes the server can make (CustomerOrder.wallet). */
export interface WalletAvailability {
  google: boolean;
  apple: boolean;
}

export interface CustomerTicket {
  /** The ticket's code (`7KQM-2HXD`): its QR carries `SH1:` plus this, and the door can type it in. */
  ticketCode: string;
  ticketTypeName: string;
  /** Its seat, for a reserved-seating event; unset for general admission. */
  seat?: TicketSeat;
  /**
   * When the ticket was checked in at the door (ISO instant), or null if it
   * hasn't been (or its check-in was undone). Optional only for responses
   * from an older API, which didn't send it: treat a missing one as null.
   */
  checkedInAt?: string | null;
  /**
   * Only for a ticket of a group ticket type: which person of the group this
   * ticket is. Every person in a group has their own code and QR; the
   * numbering follows the tickets' order in the response, group by group.
   */
  group?: TicketGroup;
  /**
   * 1-based place in the order (ticket type, then issued code), stable
   * whatever is sent on: the email's and the wallet routes' `?ticket={n}`.
   * Absent from an older API: use the index plus one.
   */
  ticketNumber?: number;
  /** An offer of this ticket in progress (my-ticket.md §5.10 state 2): its QR still works until it's accepted. */
  transfer?: CustomerTicketOffer;
  /** Whether this request may send this ticket now (only with CustomerOrder.transfers). */
  canSend?: boolean;
}

/**
 * A send in progress (my-ticket.md §5.10 state 2): the ticket's QR still
 * works. Who it went to (and its id) only for a request that controls the
 * order (the paying browser, or the signed-in buyer); anyone else with the
 * order's link sees only that it's on offer.
 */
export interface CustomerTicketOffer {
  /** For cancelling it (POST …/ticket-transfers/{transferId}/cancel). Only with control. */
  transferId?: string;
  status: "pending";
  /** The name the sender typed. Only with control. */
  toName?: string;
  /** Where the offer went, masked ("s***@email.com"). Only with control. */
  toMaskedEmail?: string;
  /** When it lapses unless accepted (ISO). */
  expiresAt: string;
  /** Only true when this request controls the order and the rules let senders cancel. */
  canCancel: boolean;
}

/**
 * A ticket the buyer sent and the recipient accepted (state 3). No code,
 * ever. Who holds it only for a request that controls the order.
 */
export interface TransferredTicket {
  ticketNumber: number;
  ticketTypeName: string;
  seat?: TicketSeat;
  group?: TicketGroup;
  /** The name the recipient confirmed. Only with control. */
  holderName?: string;
  /** Set only with control, and when the accepting account's address isn't the one the sender typed (masked). */
  acceptedByMaskedEmail?: string;
  acceptedAt: string;
}

/** Whether a ticket page's request may send its tickets (CustomerOrder.transfers). */
export interface OrderTransfers {
  canSend: boolean;
  /**
   * Why not, when `canSend` is false: `sign_in`, this request doesn't control
   * the order (sign in with the buying email); `closed`, past the cut-off;
   * `unlisted`, the event isn't published.
   */
  reason?: "sign_in" | "closed" | "unlisted";
  /** When sending closes (the event's start less the cut-off), ISO. */
  closesAt?: string;
}

/** POST /api/orders/by-session/{orderId}/ticket-transfers: send ticket number `ticket` to `name` at `email`. */
export interface TicketTransferInput {
  /** The ticket's number (CustomerTicket.ticketNumber). */
  ticket: number;
  /** The recipient's name. */
  name: string;
  /** The recipient's email. */
  email: string;
  /** The sender's own name, shown to the recipient. */
  senderName: string;
}

/** 201 of a send: the new offer's id and the order as the ticket page shows it now. */
export interface TicketTransferCreated {
  transferId: string;
  order: CustomerOrder;
}

/** 200 of a cancel. */
export interface TicketTransferCancelled {
  order: CustomerOrder;
}

/** The `code` of a send's or cancel's 403, 409 or 429. */
export type TicketTransferErrorCode =
  | "order_owner_only"
  | "order_not_paid"
  | "event_unlisted"
  | "transfers_closed"
  | "ticket_type_not_transferable"
  | "ticket_checked_in"
  | "transfer_pending"
  | "ticket_already_sent"
  | "own_email"
  | "transfer_attempts_used"
  | "transfer_pending_cap"
  | "transfer_not_pending"
  | "cancel_not_allowed"
  | "resend_not_allowed"
  | "rate_limited";

/**
 * POST /api/ticket-transfers/view `{token}`: the offer behind a link, for the
 * accept page. Never the order's id or reference, the buyer's details, the
 * order's other tickets or any code. `accepted`: the caller's own account
 * accepted it already (go to its received page).
 */
export type TicketOffer =
  | {
      status: "open";
      /** The sender's own name. */
      fromName: string;
      /** The name the sender typed for the recipient (prefills "Your name"). */
      toName: string;
      toMaskedEmail: string;
      expiresAt: string;
      eventTitle: string;
      /** Whether the event is published: its date and venue only then. */
      eventListed: boolean;
      eventSlug?: string;
      eventStartsAt?: string;
      eventEndsAt?: string;
      eventTimeZone?: AustralianTimeZone;
      eventState?: StateCode;
      venueName?: string;
      suburb?: string;
      /** The event's last entry (EventRecord.lastEntryAt), like the date: only while it's published. */
      eventLastEntryAt?: string;
      /** The event's line on the ticket (EventRecord.ticketNote: show it escaped), like the date: only while it's published. */
      ticketNote?: string;
      ticketTypeName: string;
      seat?: TicketSeat;
      group?: TicketGroup;
    }
  | { status: "accepted"; transferId: string };

/** POST /api/ticket-transfers/accept `{token, holderName}`. */
export interface TicketOfferAcceptInput {
  token: string;
  /** The name the recipient confirms (shared with the organiser). */
  holderName: string;
}

/** 200 of an accept (also a repeat by the same account): the received ticket's id. */
export interface TicketOfferAccepted {
  transferId: string;
}

/** The `code` of an accept's 409 or 429. */
export type TicketOfferErrorCode = "own_ticket" | "transfers_closed" | "ticket_unavailable" | "received_cap" | "rate_limited";

/**
 * GET /api/me/received-tickets/{transferId}: a ticket the caller accepted.
 * Never the order's id or reference, the buyer's name or email, amounts or
 * the order's other tickets.
 */
export interface ReceivedTicket {
  transferId: string;
  /** The transfer's reference ("#1A2B3C4D"), never the order's. */
  reference: string;
  fromName: string;
  holderName: string;
  acceptedAt: string;
  /** `void`: the order it came from was refunded, or the ticket was sent on. */
  status: "valid" | "void";
  eventTitle: string;
  eventListed: boolean;
  eventSlug?: string;
  eventStartsAt?: string;
  eventEndsAt?: string;
  eventTimeZone?: AustralianTimeZone;
  eventState?: StateCode;
  venueName?: string;
  suburb?: string;
  /** The event's last entry (EventRecord.lastEntryAt), like the date: only while `valid` and the event is published. */
  eventLastEntryAt?: string;
  /** The event's line on the ticket (EventRecord.ticketNote: show it escaped), like the date: only while `valid` and published. */
  ticketNote?: string;
  /** Only while `valid`: the recipient's own code (its QR carries `SH1:` plus it). */
  ticket?: {
    ticketCode: string;
    ticketTypeName: string;
    seat?: TicketSeat;
    group?: TicketGroup;
    checkedInAt: string | null;
  };
  /** Which wallets the ticket can be added to (recipient passes come later). */
  wallet?: WalletAvailability;
  /** Only while recipients may send a ticket on. */
  canSend?: boolean;
}

/** GET /api/admin/ticket-transfers: one offer, for support. Addresses masked only. */
export interface AdminTicketTransfer {
  transferId: string;
  /** The transfer's reference ("#1A2B3C4D"). */
  reference: string;
  /** The order's reference. */
  orderReference: string;
  eventTitle: string;
  status: "pending" | "accepted" | "declined" | "cancelled" | "expired";
  createdAt: string;
  expiresAt: string;
  decidedAt?: string;
  senderName: string;
  /** paying_browser: sent from the browser that paid; account: by the buyer signed in; holder: sent on by a recipient. */
  senderKind: "paying_browser" | "account" | "holder";
  senderUserId?: string;
  toName: string;
  toMaskedEmail: string;
  holderName?: string;
  acceptedMaskedEmail?: string;
  acceptedUserId?: string;
  /** Set once a later re-send replaced this holding. */
  supersededAt?: string;
  cancelledBy?: "sender" | "admin";
  cancelReason?: string;
}

/** A page of AdminTicketTransfer, newest first; `nextCursor` for the next page. */
export interface AdminTicketTransferPage {
  items: AdminTicketTransfer[];
  nextCursor?: string;
}

/** POST /api/admin/ticket-transfers/{transferId}/cancel. */
export interface AdminCancelTicketTransferInput {
  /** What support was told (3 to 500 characters, no email addresses). */
  reason: string;
}

/** One person of a group ticket: "2 of 4" is `{ position: 2, size: 4 }` (CustomerTicket.group). */
export interface TicketGroup {
  /** 1-based, within its group. */
  position: number;
  /** How many people the group admits (the ticket type's `admits`). */
  size: number;
}

export type CustomerOrderLookup = CustomerOrder | { status: "pending" };

/**
 * Why the paying browser can't change the order's email now (each is also
 * the 409 `code` of changeOrderEmail): `order_not_paid` (not paid, or
 * refunded), `event_ended`, `ticket_scanned` (a ticket was admitted at the
 * door, even if that was undone), `email_already_changed` (the one change
 * is used) or `changed_by_support` (support changed it: only support can
 * change it again, and the order no longer shows its address, full or
 * masked). Support can still change it (/admin/emails).
 */
export type OrderEmailChangeBlock =
  | "order_not_paid"
  | "event_ended"
  | "ticket_scanned"
  | "email_already_changed"
  | "changed_by_support";

/** CustomerOrder.emailChange. */
export type OrderEmailChange = { allowed: true } | { allowed: false; reason: OrderEmailChangeBlock };

/**
 * The 409 `code`s of POST /api/orders/by-session/{orderId}/email: the
 * OrderEmailChangeBlock reasons; `email_has_account` (the address belongs to
 * a confirmed account other than the signed-in caller's: the message says
 * "Contact support to use this address" and never that an account exists);
 * `email_change_busy` (the ticket email is being queued at this instant:
 * try again in a moment, Retry-After).
 */
export type OrderEmailChangeErrorCode = OrderEmailChangeBlock | "email_has_account" | "email_change_busy";

/**
 * The 400 `code` of a refused buyer email (checkout `fieldErrors.buyerEmail`,
 * email change `fieldErrors.email`): `email_typo` (the domain is on the typo
 * list) or `email_no_mail` (it can't receive email). The body's `suggestion`,
 * when there is one, is the address with the domain corrected, for a "Did you
 * mean …?" the buyer can accept. A plain format error has `fieldErrors` only.
 */
export type BuyerEmailErrorCode = "email_typo" | "email_no_mail";

/**
 * POST /api/orders/by-session/{orderId}/email `{email}`, with the order's
 * token in the `x-order-access` header (and, optionally, the signed-in
 * buyer's bearer token: moving the order to their own confirmed account
 * email is allowed). 200: `changed` (the ticket email is on its way to the
 * new address and nothing new is sent to the old one, though an email already
 * handed to the mail provider for it can't be recalled; the QR codes are
 * unchanged)
 * or `unchanged` (the same address, ignoring case: nothing done, and the one
 * change is still there). `order` is the CustomerOrder as the paying browser
 * sees it. ApiError: 404 a malformed or unknown order, or a missing or wrong
 * token (always "Order not found."); 400 `fieldErrors.email` (format) or
 * BuyerEmailErrorCode; 409 OrderEmailChangeErrorCode; 429 `rate_limited`
 * (10 an hour from one connection, 5 a day for one order).
 */
export interface OrderEmailChangeResult {
  result: "changed" | "unchanged";
  order: CustomerOrder;
}

/** One line of OrderPaymentSummary. Amounts are the buyer's (booking fee included when they pay it; lib/fees.ts). */
export interface OrderPaymentLine {
  ticketTypeName: string;
  /** Tickets, or for a group ticket (`admits`), groups. */
  quantity: number;
  /** Only for a group ticket: how many people each one admits (above 1). */
  admits?: number;
  /** One ticket, all-inclusive: 0 for a free line. */
  unitTotalCents: number;
  /** `quantity` tickets, all-inclusive. */
  lineTotalCents: number;
  /**
   * Whether this line's amounts include a booking fee the buyer pays: its
   * ticket type is buyer-pays and paid. False for a free line or one whose
   * organiser absorbs the fee, whatever the order's other lines do.
   */
  buyerPaysFee: boolean;
  /** A seated tier's seats in this order, in map order; unset for general admission. */
  seats?: TicketSeat[];
}

/**
 * What the payment page shows beside Stripe's form, priced by the server
 * from the order (never by the client). No ids, fee split, email or Stripe
 * ids.
 */
export interface OrderPaymentSummary {
  /** The event's title when the order was placed. */
  eventTitle: string;
  /** The event's current slug (unset if the event is gone): /events/{slug}, or /events/{slug}/seats when `seated`. */
  eventSlug?: string;
  /** The event's current start and end (ISO instants), venue name and suburb: only while it's published. */
  eventStartsAt?: string;
  eventEndsAt?: string;
  /** As CustomerOrder's: the zone and state for the times, sent whenever they are (absent from an older API: Melbourne). */
  eventTimeZone?: AustralianTimeZone;
  eventState?: StateCode;
  venueName?: string;
  suburb?: string;
  /** A reserved-seating order (it holds seats until the hold ends). */
  seated: boolean;
  /**
   * Whether the order's general admission tickets are held for it, as a
   * seated order's seats are, until it's paid for or `expiresAt`
   * (docs/architecture.md, "General admission holds"). false: they go to
   * whoever pays first (made without a hold, or an admin released the
   * event's holds). Absent: it has none (seats only), or nothing is held
   * on this deploy yet: say nothing about it.
   */
  ticketsHeld?: boolean;
  /**
   * The event's current refund policy, to show before paying with
   * REFUND_ACL_STATEMENT (lib/refund-policy.ts: refundPolicySummary). It can
   * only have become more generous since the order was made (an event with
   * pending orders can't be tightened). Always sent by the API; optional for
   * older responses (absent: say nothing about the policy).
   */
  refundPolicy?: RefundPolicy;
  /** `days_before` only (1–30). */
  refundDays?: number;
  /** In the order's line order. */
  lines: OrderPaymentLine[];
  subtotalCents: number;
  /** Booking fees the buyer pays (not any the organiser absorbs). */
  buyerFeeCents: number;
  /**
   * Support Sheltüh the buyer chose at checkout (lib/support.ts: SUPPORT_LABEL),
   * its own line in the summary and in Stripe's form. Only when there is some;
   * unset otherwise (and from an older API).
   */
  supportCents?: number;
  /** The promo code the amounts above already allow for; unset without one. */
  promoCode?: string;
  /** What the buyer pays, all-inclusive (Support Sheltüh included): the same amount as Stripe's form. */
  totalCents: number;
}

/** OrderPaymentLookup `open`.paymentSheet: what the native app's PaymentSheet is initialised with besides the client secret. */
export interface OrderPaymentSheet {
  /** `pk_test_…` or `pk_live_…`: public by design, and always the mode of the payment intent's key. */
  publishableKey: string;
}

/**
 * Why a checkout is `closed` (OrderPaymentLookup):
 * - `time_up`: its pay window (CHECKOUT_PAY_MINUTES from when the checkout
 *   started) is over and it wasn't paid. The server has closed it for good:
 *   Stripe's session is expired (or is being), the order failed, and a
 *   seated order's seats are released. Also said for an order that ended
 *   another way earlier (Back, a checkout error) once its window has passed.
 * - `unavailable`: the event can't be booked right now (unpublished, its
 *   organiser suspended, or it has ended), while the window was still open.
 * - `ended`: the checkout ended before its window was over (cancelled by
 *   going Back, a checkout error, an async payment that failed, or Stripe
 *   closed the session early).
 * - `unconfirmed`: the window is over, but Stripe couldn't be asked whether
 *   the buyer paid in its last seconds (unreachable, or the session still
 *   had a payment under way). Not "you haven't been charged": tell the buyer
 *   to check their email for tickets before trying again. Nothing was
 *   released; a later read (or the sweeper) settles it, and a payment Stripe
 *   took still reaches the order (tickets, or a refund).
 */
export type CheckoutClosedReason = "time_up" | "unavailable" | "ended" | "unconfirmed";

/**
 * GET /api/orders/by-session/{orderId}/payment: the payment page's view of a
 * card checkout (the order id is the only credential; `private, no-store`).
 * Before the pay deadline reading it changes nothing; once the deadline has
 * passed, the read that finds the checkout still pending closes it for good
 * (as the sweeper, GET /api/cron/checkout-expiry, does within 2 minutes
 * anyway).
 * - `open`: Stripe's form can be mounted with `clientSecret` (Stripe.js
 *   embedded checkout) until `expiresAt` (ISO): the pay deadline, the
 *   checkout's start plus CHECKOUT_PAY_MINUTES (15), or Stripe's own expiry
 *   if that were sooner. The same instant on every read of one order.
 *   Re-fetch once it passes: the answer is then `closed` with reason
 *   `time_up` (or `processing`, if Stripe took the payment in time; or
 *   `unconfirmed`, if Stripe couldn't be asked).
 *   `serverTime` (ISO) is the server's clock when it answered, so a
 *   countdown can allow for a client clock that's off (always sent by this
 *   API; optional for older responses). The secret is for Stripe.js only:
 *   never log or store it. A checkout started in the native app
 *   (CheckoutPaymentUi) also carries `paymentSheet`: its secret is a payment
 *   intent's, for Stripe's PaymentSheet, and its `expiresAt` is always the
 *   pay deadline (a payment intent has no expiry of its own).
 * - `processing`: Stripe has the payment; go to /checkout/success. `delayed`:
 *   a payment method that takes time to clear (the tickets follow by email;
 *   for the app, a payment intent Stripe is still processing).
 * - `done`: settled (paid, or refunded); go to /checkout/success.
 * - `closed`: the checkout's time ran out, it was cancelled or failed, or the
 *   event can no longer be booked (unpublished, or ended); nothing was
 *   charged, except with reason `unconfirmed` (we couldn't confirm either
 *   way). `reason` says which (CheckoutClosedReason; always sent by this
 *   API, optional for older responses).
 * - `sold_out`: the tickets (or some of the seats) went to someone else
 *   while it was open; nothing was charged.
 * ApiError 404 unknown, malformed, or not a card checkout; 409 still being
 * set up (try again in a moment; never once the deadline has passed: that's
 * `closed`); 429 asked too often in the last minute (by this connection, or
 * for this order: try again in a minute).
 * 503 for an app checkout's `open` answer when the server has no usable
 * publishable key (card payments are off on this deploy; nothing changed).
 */
export type OrderPaymentLookup =
  | ({
      status: "open";
      clientSecret: string;
      expiresAt: string;
      serverTime?: string;
      /**
       * Only for a checkout started in the native app (`paymentUi:
       * "payment_sheet"`): `clientSecret` is then a payment intent's, for
       * Stripe's PaymentSheet (never the web's embedded form), and
       * `publishableKey` the server's own Stripe publishable key, of the same
       * mode as the key that made the payment intent, to initialise Stripe
       * with. The web's payment page can't take this payment and says so.
       */
      paymentSheet?: OrderPaymentSheet;
    } & OrderPaymentSummary)
  | { status: "processing"; delayed: boolean }
  | { status: "done" }
  | { status: "closed"; reason?: CheckoutClosedReason; eventTitle: string; eventSlug?: string; seated: boolean }
  | { status: "sold_out"; eventTitle: string; eventSlug?: string; seated: boolean };

// ---------------------------------------------------------------------------
// Ticket email outbox (admin)
// ---------------------------------------------------------------------------

/**
 * `pending`: waiting for its next attempt. `sending`: a worker has it now.
 * `sent`: delivered to the mail server. `failed`: gave up after 6 attempts
 * (or the order can't be emailed); an admin can resend it.
 */
export type EmailJobStatus = "pending" | "sending" | "sent" | "failed";

export const EMAIL_JOB_STATUSES: readonly EmailJobStatus[] = ["failed", "pending", "sending", "sent"];

/**
 * GET /api/admin/emails?status&cursor, or ?reference=7C1F2E0A (the order's
 * short reference, with or without "#", any case: that order's ticket email
 * in any status). One ticket email. Never carries the buyer's full
 * address or the order id (the order page's credential): the order is shown
 * by its short reference only.
 */
export interface AdminEmailJob {
  /** Opaque. POST /api/admin/emails/{jobId}/resend. */
  jobId: string;
  kind: "ticket_email";
  status: EmailJobStatus;
  /** Attempts made since it was queued (or last resent). */
  attempts: number;
  /** When the next attempt is due (pending only). */
  nextAttemptAt?: string;
  /** Why the last attempt failed, with any address removed. */
  lastError?: string;
  createdAt: string;
  sentAt?: string;
  lastResendAt?: string;
  orderReference: string;
  orderStatus: OrderStatus;
  eventTitle: string;
  /** "m***@example.com". */
  maskedEmail?: string;
  /**
   * Whether the order was paid by card (a total above zero): only a card
   * order's email can be changed (a free booking's is refused,
   * `order_not_card`). Absent from an older API.
   */
  cardOrder?: boolean;
  /**
   * The order's email changes, newest first (at most 5): by the buyer
   * (once, from the paying browser) or by an admin (with their reason). Both
   * addresses masked. Absent when there are none (and from an older API).
   */
  emailChanges?: AdminOrderEmailChange[];
}

/** One change of an order's email (AdminEmailJob.emailChanges). */
export interface AdminOrderEmailChange {
  changedBy: "buyer" | "admin";
  /** The admin's reason; only for `admin`. */
  reason?: string;
  /** The address before, masked; unset if there was none. */
  oldMaskedEmail?: string;
  newMaskedEmail: string;
  changedAt: string;
}

/**
 * POST /api/admin/emails/{jobId}/change-email `{email, reason}` (admins):
 * moves the job's order to `email` and sends the ticket email there now. Any
 * time, any address (an account's included), the typo list skipped (support
 * has checked the address with the buyer), but the address must receive
 * email (400 `email_no_mail`) and `reason` is required (3 to 500
 * characters, and no email addresses in it: the log keeps addresses masked
 * only, full-width "＠" included; 400 `fieldErrors.reason`). Logged with
 * the admin and reason. 200 AdminOrderEmailChangeResult. ApiError 404
 * unknown job; 409 `order_not_card` (a free order) or `order_not_paid`, or
 * `email_change_busy`; 429 over 20 changes an hour per admin.
 */
export interface AdminChangeOrderEmailInput {
  email: string;
  /** ADMIN_EMAIL_CHANGE_REASON.min to .max characters (after trimming). */
  reason: string;
}

/** The length of AdminChangeOrderEmailInput.reason, in characters: the API's check and the admin form's. */
export const ADMIN_EMAIL_CHANGE_REASON = { min: 3, max: 500 } as const;

/**
 * The 200 of POST /api/admin/emails/{jobId}/change-email: `changed` (the
 * ticket email is on its way to the new address, and the change is in
 * `job.emailChanges`) or `unchanged` (the same address, ignoring case:
 * nothing done), with the job as it is now (AdminEmailJob).
 */
export interface AdminOrderEmailChangeResult {
  result: "changed" | "unchanged";
  job: AdminEmailJob;
}

/** Every kind of outbox job (private.email_outbox's kind check). */
export type EmailOutboxKind =
  | "ticket_email"
  | "waitlist_available"
  | "organiser_new_events"
  | "event_review"
  | "organiser_review"
  | "ops_alert"
  | "event_published"
  | "organiser_joined"
  | "onboarding"
  | "event_reminder"
  | "holder_message"
  | "transfer_offer"
  | "transfer_accepted"
  | "transfer_declined"
  | "transfer_expired"
  | "transfer_ticket"
  | "account_deletion_request"
  | "host_sale"
  | "account_deleted";

export const EMAIL_OUTBOX_KINDS: readonly EmailOutboxKind[] = [
  "ticket_email",
  "waitlist_available",
  "organiser_new_events",
  "event_review",
  "organiser_review",
  "ops_alert",
  "event_published",
  "organiser_joined",
  "onboarding",
  "event_reminder",
  "holder_message",
  "transfer_offer",
  "transfer_accepted",
  "transfer_declined",
  "transfer_expired",
  "transfer_ticket",
  "account_deletion_request",
  "host_sale",
  "account_deleted",
];

// ---------------------------------------------------------------------------
// Messages to ticket holders (docs/architecture.md, "Messages to ticket holders")
// ---------------------------------------------------------------------------

/**
 * Why a message can't be sent right now (HolderMessagesState.blockedReason;
 * the same words are `code` in the 409 and 429 errors of the send).
 * - `not_published`: the event isn't published.
 * - `external`: its tickets are sold on another site (Sheltüh has no holders).
 * - `outside_window`: it ended more than 2 days ago.
 * - `no_recipients`: nobody holds a paid or free ticket yet.
 * - `too_many`: more than `limits.maxRecipients` addresses.
 * - `event_day_cap` / `event_total_cap`: this event's allowance is used up
 *   (per rolling 24 hours / ever).
 * - `rate_limited`: the organiser's own allowance is used up.
 */
export type HolderMessageBlockReason =
  | "not_published"
  | "external"
  | "outside_window"
  | "no_recipients"
  | "too_many"
  | "event_day_cap"
  | "event_total_cap"
  | "rate_limited";

/** What the compose form enforces (the API enforces it again). Lengths in characters (code points). */
export interface HolderMessageLimits {
  subjectMin: number;
  subjectMax: number;
  bodyMin: number;
  bodyMax: number;
  maxRecipients: number;
  /** Per event, in any rolling 24 hours. */
  perEventPerDay: number;
  /** Per event, ever. */
  perEventTotal: number;
  /** Per organiser account, per 24 hours. */
  perOrganiserPerDay: number;
}

/** One message an organiser sent. Never an address. */
export interface HolderMessageSummary {
  messageId: string;
  subject: string;
  body: string;
  /** How many addresses it was queued for. */
  recipientCount: number;
  /** How many have been sent so far. */
  sentCount: number;
  /** How many will never be sent (the ticket was refunded, the address wasn't usable, an admin stopped it…). */
  skippedCount: number;
  createdAt: string;
  /** An admin stopped it: nothing more is sent. */
  cancelled: boolean;
}

/** GET /events/{eventId}/holder-messages. */
export interface HolderMessagesState {
  eventId: string;
  /** How many people would get a message sent now: one per address holding a paid (or free) ticket. */
  audienceCount: number;
  canSend: boolean;
  /** Set when `canSend` is false. */
  blockedReason?: HolderMessageBlockReason;
  limits: HolderMessageLimits;
  remaining: {
    /** Messages this event can still send in the next 24 hours. */
    eventToday: number;
    /** Messages this event can still send, ever. */
    eventTotal: number;
    /** Messages this organiser account can still send in the next 24 hours. */
    organiserToday: number;
  };
  /** Newest first. */
  messages: HolderMessageSummary[];
}

/** POST /events/{eventId}/holder-messages body. */
export interface HolderMessageInput {
  /** A fresh uuid per compose form: sending the same one again is the same message (200, `replayed: true`). */
  requestId: string;
  subject: string;
  body: string;
  /** The organiser's tick: this is about the event, with no promotion. Must be `true`. */
  attest: true;
  /** The `audienceCount` the organiser confirmed. A different current count is refused (409 `audience_changed`). */
  expectedRecipients: number;
}

/** POST /events/{eventId}/holder-messages: 201 when queued, 200 when `requestId` had been sent already. */
export interface HolderMessageSent {
  messageId: string;
  recipientCount: number;
  createdAt: string;
  replayed: boolean;
}

/** POST /holder-messages/stop {token}: the emailed link's token is the credential. */
export interface StopHolderMessagesResult {
  status: "stopped";
  organiserName?: string;
}

/** One message in the admin's list (GET /admin/holder-messages). Never an address. */
export interface AdminHolderMessage extends Omit<HolderMessageSummary, "body"> {
  eventId: string;
  eventTitle: string;
  organiserName: string;
  /** When an admin stopped it. */
  cancelledAt?: string;
}

/** GET /admin/holder-messages/{id} and POST /admin/holder-messages/{id}/cancel: the message with its body. */
export interface AdminHolderMessageDetail extends AdminHolderMessage {
  body: string;
}

/** One kind's (or every kind's) outbox counts in EmailOutboxHealth. Sent jobs aren't counted. */
export interface EmailOutboxHealthCounts {
  /** Waiting for a worker right now. */
  due: number;
  /** Due (or leased by a worker that died) for longer than `overdueAfterMinutes`: no run has picked them up. */
  overdue: number;
  /** How long the oldest overdue job has been waiting. Unset when none is overdue. */
  oldestOverdueSeconds?: number;
  /** A retry (or a follower email) scheduled for later. */
  waiting: number;
  /** Being sent right now. */
  sending: number;
  /** Leased by a worker that never finished: taken again by the next run. */
  expiredLeases: number;
  /** Gave up after the last attempt, or couldn't be sent at all: the dead letters. */
  failed: number;
  failedLast7Days: number;
}

/**
 * GET /api/admin/emails/health. Whether the email outbox is being worked
 * (docs/architecture.md, "Payment flow"). Counts and times only: never an
 * address, an order or a token.
 */
export interface EmailOutboxHealth {
  checkedAt: string;
  overdueAfterMinutes: number;
  /** The last run of GET /api/cron/email-outbox that finished, from any scheduler. Unset: none recorded yet. */
  lastCronRun?: { finishedAt: string; claimed: number; sent: number; retrying: number; failed: number };
  /** CRON_SECRET is set. Without it the cron route refuses every call and nothing is retried. */
  cronSecretConfigured: boolean;
  totals: EmailOutboxHealthCounts;
  /** Every kind, in EMAIL_OUTBOX_KINDS order (zeros included). */
  byKind: (EmailOutboxHealthCounts & { kind: EmailOutboxKind })[];
}

// ---------------------------------------------------------------------------
// Payment exceptions (admin)
// ---------------------------------------------------------------------------

/**
 * - `refund_not_completed`: Stripe reported a refund failed, canceled or
 *   requires_action. With `urgent`, the order was already voided (its tickets
 *   are void) but the buyer hasn't been repaid: re-refund in the Stripe
 *   dashboard.
 * - `partial_refund`: a paid order was partly refunded; its tickets stand.
 * - `manual_refund_required`: an automatic refund couldn't be requested (no
 *   payment on record, `details.reason` `no_payment_intent`), or the app's
 *   payment intent succeeded for one of our orders without being the one
 *   recorded on it (`unrecorded_payment_intent`, its id on the exception),
 *   or Stripe refused it, or it didn't go through (`refund_refused`,
 *   `refund_unconfirmed`, `refund_not_repeated`): refund it, only in the
 *   Stripe dashboard. Or a payment found without its webhook event that
 *   needs a person first, nothing issued (`event_ended`, `payment_disputed`,
 *   `payment_unchecked`). Resolving one ends automatic refunds of that
 *   payment: any refund after that is made in Stripe by hand.
 * - `amount_mismatch`: Stripe reported a paid Checkout Session whose amount
 *   or currency isn't the order's stored total in AUD. No tickets were
 *   issued, the order was marked `failed` and the payment refunded in full
 *   automatically: check the refund and the payment in the Stripe
 *   dashboard. Always `urgent`.
 * - `transfer_failed`: an organiser's delayed payout (a transfer, sent about
 *   2 days after the event) couldn't be sent: Stripe kept refusing it, or
 *   the platform balance couldn't cover it. Retry it from GET
 *   /api/admin/transfers, or pay the organiser by hand and cancel it.
 *   Resolved automatically once the transfer is sent.
 * - `transfer_reversal_required`: an order was refunded after its
 *   organiser's transfer was sent. Stripe doesn't take a transfer back by
 *   itself: reverse it in the Stripe dashboard (docs/supabase-setup.md,
 *   "Reversing a transfer after a late refund"), then resolve the exception.
 *   Always `urgent`.
 * - `payment_dispute`: a buyer's bank disputed the payment. Answer it in the
 *   Stripe dashboard by its date (the order isn't changed). Resolved
 *   automatically if it's won; if it's lost, resolve it once settled with
 *   the organiser. Always `urgent`.
 */
export type PaymentExceptionKind =
  | "refund_not_completed"
  | "partial_refund"
  | "manual_refund_required"
  | "amount_mismatch"
  | "transfer_failed"
  | "transfer_reversal_required"
  | "payment_dispute";

export type PaymentExceptionStatus = "open" | "resolved";

export const PAYMENT_EXCEPTION_STATUSES: readonly PaymentExceptionStatus[] = ["open", "resolved"];

/**
 * GET /api/admin/payment-exceptions. Something about a payment that needs a
 * person (docs/architecture.md, "Refunds made in Stripe"). Nothing is
 * restored or refunded again because of one (an `amount_mismatch` payment's
 * automatic refund is requested as it opens): an admin acts in the Stripe
 * dashboard, then resolves it with a note. The order is shown by its short reference
 * only, never its id; no buyer data.
 */
export interface AdminPaymentException {
  /** POST /api/admin/payment-exceptions/{exceptionId}/resolve. */
  exceptionId: string;
  kind: PaymentExceptionKind;
  status: PaymentExceptionStatus;
  /**
   * Needs a person first: a `refund_not_completed` whose order was voided (the
   * buyer has neither tickets nor their money), or any `amount_mismatch`,
   * `transfer_reversal_required` or `payment_dispute`.
   */
  urgent: boolean;
  /** Unset while the payment isn't matched to an order yet. */
  orderReference?: string;
  orderStatus?: OrderStatus;
  eventTitle?: string;
  /** To find the payment (and refund) in the Stripe dashboard. */
  paymentIntentId?: string;
  refundId?: string;
  /** The latest Stripe event that changed it. */
  stripeEventId?: string;
  /** Amounts and statuses only. */
  details: PaymentExceptionDetails;
  /** When an ops alert was last queued (unset: none, e.g. over the daily cap). */
  alertedAt?: string;
  /** When it was opened, or last reopened. */
  openedAt: string;
  createdAt: string;
  resolvedAt?: string;
  /** `auto`: Stripe reported the refund succeeded (or the order was then refunded in full). */
  resolution?: "auto" | "admin";
  /** The resolving admin's account id. */
  resolvedBy?: string;
  resolutionNote?: string;
}

export interface PaymentExceptionDetails {
  refundStatus?: string;
  refundAmountCents?: number;
  amountRefundedCents?: number;
  totalCents?: number;
  /**
   * The order's Support Sheltüh amount (in totalCents and in the application
   * fee; 0 for none), to split a dashboard refund (docs/supabase-setup.md,
   * "Refunding a paid order"). Unset on exceptions opened before it was recorded.
   */
  supportCents?: number;
  /** `transfer_failed` / `transfer_reversal_required`: the organiser's share of the order (the transfer's amount), in cents. */
  transferAmountCents?: number;
  /** `amount_mismatch`: what Stripe's session says was charged (amount_total), in `currency`'s minor unit. */
  amountChargedCents?: number;
  /** `amount_mismatch` / `payment_dispute`: the charge's currency, lower case as Stripe sends it ("aud"). */
  currency?: string;
  /** `payment_dispute`: what the buyer's bank disputes, in `currency`'s minor unit. */
  disputeAmountCents?: number;
  /** `payment_dispute`: Stripe's status, e.g. `needs_response`, `won`, `lost`. */
  disputeStatus?: string;
  /** `payment_dispute`: Stripe's reason, e.g. `fraudulent`. */
  disputeReason?: string;
  /**
   * Historical only: a `partial_refund` resolved by the tickets-only rule of
   * 20261110000200_support_ticket_refund.sql (at least the total less the
   * support refunded voided the order), the Support Sheltüh amount kept.
   * Nothing sets it since 20261111000300_refund_no_inference.sql (only a full
   * refund voids); exceptions resolved before then keep it.
   */
  supportKeptCents?: number;
  /** The order's status when the exception was last updated. */
  orderStatus?: string;
  /** `sheltuh`: our automatic refund; `stripe`: one made in the Stripe dashboard. */
  source?: string;
  reason?: string;
}

// ---------------------------------------------------------------------------
// Delayed payouts (organiser and admin)
// ---------------------------------------------------------------------------

/**
 * One order's organiser payout, when payouts are delayed (DELAYED_PAYOUTS):
 * `sending` a worker has it now; `retry` waiting for its next attempt;
 * `sent` the transfer was made in Stripe; `held` waiting for a person (partly
 * refunded, disputed, or the organiser's Stripe account refused it); `failed`
 * out of attempts (a payment exception was opened); `cancelled` refunded in
 * full, or cancelled by an admin: never sent.
 */
export type TransferStatus = "sending" | "retry" | "sent" | "held" | "failed" | "cancelled";

export const TRANSFER_STATUSES: readonly TransferStatus[] = ["failed", "held", "retry", "sending", "sent", "cancelled"];

/**
 * An admin's action on a transfer (POST /api/admin/transfers/{transferId}/action):
 * `retry` a failed or waiting one now, `release` a held one, `cancel` a held,
 * waiting or failed one (the organiser is then paid by hand).
 */
export type TransferAction = "retry" | "release" | "cancel";

export const TRANSFER_ACTIONS: readonly TransferAction[] = ["retry", "release", "cancel"];

/**
 * GET /api/admin/transfers. One transfer. The order is shown by its short
 * reference only, never its id; no buyer data.
 */
export interface AdminTransfer {
  /** Opaque. POST /api/admin/transfers/{transferId}/action. */
  transferId: string;
  orderReference: string;
  orderStatus: OrderStatus;
  eventTitle: string;
  /** When the event ends; the transfer is due 48 hours later. */
  eventEndsAt: string;
  organiserName: string;
  /** What the organiser is sent, in cents: the order's total less Support Sheltüh and the booking fee. */
  amountCents: number;
  status: TransferStatus;
  /** Attempts made (reset by an admin's retry or release). */
  attempts: number;
  /** When the next attempt is due (`retry` only). */
  nextAttemptAt?: string;
  /** Why it is held, waiting or failed: a short code such as `refunded`, `disputed`, `balance_insufficient`. Never a Stripe message. */
  lastError?: string;
  /** The Stripe transfer (`sent` only), to find it in the Stripe dashboard. */
  stripeTransferId?: string;
  sentAt?: string;
  /** The last admin action on it and when. */
  lastAdminAction?: { action: TransferAction; at: string };
  createdAt: string;
  updatedAt: string;
}

/** GET /api/admin/transfers?status&limit&cursor. `status` is a TransferStatus, or `open` (the default): not yet sent and not cancelled. */
export interface AdminTransfersPage {
  /** Rows per status (zeros included). */
  counts: Record<TransferStatus, number>;
  /**
   * Cents the platform holds for organisers: the shares of paid orders made for delayed payouts whose transfer
   * isn't sent or cancelled yet (not due yet, waiting, held or failed). Includes orders not claimed yet.
   */
  owedToOrganisersCents: number;
  /** The last run of GET /api/cron/payouts that finished. Unset: none recorded yet. */
  lastRun?: { finishedAt: string; claimed: number; sent: number; retrying: number; failed: number };
  items: AdminTransfer[];
  nextCursor?: string;
}

/** One event's money for the organiser (GET /api/organisers/me/payouts), in cents. */
export interface OrganiserPayoutEvent {
  eventId: string;
  title: string;
  endsAt: string;
  /** Paid out with the payment (orders made before delayed payouts): total less Support Sheltüh and the booking fee. */
  paidOutCents: number;
  /** Paid for, not sent yet: due 48 hours after the event ends (or held, or waiting for a retry). */
  pendingCents: number;
  /** Sent to your Stripe account as a transfer. */
  sentCents: number;
  /** When the pending amount becomes due (the event's end plus 48 hours). Unset when nothing is pending. */
  dueAt?: string;
  /**
   * The share of every order ever paid by card for the event, refunds
   * included ("Gross"). beforeRefundsCents - refundedCents = paidOutCents +
   * pendingCents + sentCents, except for a transfer Sheltüh cancelled to pay
   * you by hand. Always sent; optional so older fixtures stay valid.
   */
  beforeRefundsCents?: number;
  /** The share of the orders refunded in full. A partial refund isn't subtracted. Always sent (0 for none). */
  refundedCents?: number;
  /** The booking fee you absorbed on paid orders (organiser-absorbs tickets). Always sent (0 for none). */
  absorbedFeesCents?: number;
  /** When the last transfer for the event was sent. Absent when none was. */
  paidAt?: string;
}

/**
 * GET /api/organisers/me/payouts. Per event with orders ever paid by card, newest end first.
 * Amounts are the organiser's share (not what buyers paid). Stripe then pays
 * the organiser's bank on its own schedule, usually 1 to 3 business days
 * after a transfer.
 */
export interface OrganiserPayouts {
  /** New paid checkouts pay the organiser after the event (DELAYED_PAYOUTS is on). When false, they are paid with each payment. */
  delayedPayouts: boolean;
  /** Hours after an event ends that its shares are sent. */
  payoutDelayHours: number;
  /** Over every event, not just this page. */
  totals: { paidOutCents: number; pendingCents: number; sentCents: number };
  /**
   * This calendar year (Melbourne), over the events that end in it (each by
   * its end date in its own time zone): paid out (with the payment, or
   * transferred), booking fees absorbed and refunded, in cents. Always sent;
   * optional so older fixtures stay valid.
   */
  year?: { year: number; paidOutCents: number; absorbedFeesCents: number; refundedCents: number };
  /**
   * The years with a statement (an event with an order ever paid by card,
   * by its end date in its own zone), newest first: GET
   * /organisers/me/payouts/statement.csv?year=. Always sent; optional for older fixtures.
   */
  statementYears?: number[];
  items: OrganiserPayoutEvent[];
  nextCursor?: string;
}

/**
 * GET /api/organisers/me/payout-account: the bank Stripe pays the organiser
 * into (Australian dollars), read from Stripe each time and never stored.
 * `null` when there's nothing to show: no Stripe account, payouts not
 * enabled, no AUD bank account, or Stripe couldn't be asked. `bankName` is
 * null when Stripe doesn't know the bank's name.
 */
export interface PayoutAccount {
  account: { bankName: string | null; last4: string } | null;
}

// ---------------------------------------------------------------------------
// Admin summary
// ---------------------------------------------------------------------------

/**
 * GET /api/admin/summary: what's waiting for an admin, as counts only (no
 * titles, names or addresses). Times are ISO 8601; null when nothing is
 * waiting.
 */
export interface AdminSummary {
  /** Open member reports (GET /admin/reports?status=open). `oldestAt`: when the oldest was filed. */
  reportsOpen: { count: number; oldestAt: string | null };
  /**
   * Events waiting for review (GET /admin/events?status=pending_review).
   * `soonestStartsAt` and `startingSoon` only count those that haven't
   * ended: the soonest start, and how many start within `startingSoonHours`
   * (72) from now, in progress included.
   */
  eventsPending: { count: number; soonestStartsAt: string | null; startingSoon: number; startingSoonHours: number };
  /**
   * Organiser applications waiting for review (GET /admin/organisers?status=pending).
   * `oldestAt`: the oldest one's last update (its submission or resubmission).
   */
  organisersPending: { count: number; oldestAt: string | null };
  /** Ticket emails that gave up and need a resend (GET /admin/emails?status=failed). */
  emailsFailed: { count: number };
  /** Ticket emails waiting for another attempt after at least one failed (in GET /admin/emails?status=pending). */
  emailsRetrying: { count: number };
  /**
   * Published, Sheltüh-ticketed events of platform-managed organisers (the
   * ones only admins check in) that haven't ended and start within
   * `windowHours` (24) from now.
   */
  doorEvents: { count: number; windowHours: number };
  /**
   * Events organisers published themselves (POST /api/events/{id}/publish)
   * within the last `windowHours` (72) that are still published and whose
   * latest approval is the organiser's own (GET
   * /admin/events?status=published&recent=1 lists them). Always sent by the
   * API; optional so a client tolerates an older server.
   */
  eventsPublishedByOrganisers?: { count: number; windowHours: number };
  /**
   * Organiser payouts that need an admin: transfers that failed or are held
   * (GET /admin/transfers?status=failed or held; the retrying ones fix
   * themselves). Always sent by the API; optional so a client tolerates an
   * older server.
   */
  transfersOpen?: { count: number };
}

// ---------------------------------------------------------------------------
// Who's Going
// ---------------------------------------------------------------------------

/** The caller's own social profile (GET/PUT/PATCH /api/profiles/me). */
export interface ProfileRecord extends ProfileExtras {
  /** 1–40 characters. Shown to other verified members on events you opt in to. */
  displayName: string;
  /**
   * Suspended by Sheltüh: hidden from every Who's Going list and count, can't
   * opt in, see names, or change (or recreate) the profile.
   */
  suspended: boolean;
  createdAt: string;
  updatedAt: string;
  // The fields below are always sent; optional so older fixtures stay valid.
  /** Opaque id of the member profile page (/members/{profileId}). New if the profile is deleted and recreated. */
  profileId?: string;
  /** Opted in to a member profile other verified members can open (default false). */
  profileVisible?: boolean;
  /** Up to 200 characters, plain text. */
  bio?: string;
  /** Instagram username, without '@'. */
  instagramHandle?: string;
  hasAvatar?: boolean;
  /** The 512 px photo (needs the bearer token: fetch it, don't put it in an <img src>). Versioned. */
  avatarUrl?: string;
  /** The 96 px thumbnail. */
  avatarThumbUrl?: string;
  /**
   * The member's photos beside the profile photo, oldest first, at most 6
   * (docs/architecture.md, "Member photos"). Always sent by servers that
   * have them; absent from older servers.
   */
  photos?: MemberPhoto[];
}

/**
 * On the caller's own profile and every profile they can open. `interests`,
 * `links` and `hasCover` are always sent by servers that have them (absent
 * from older ones); the rest only when set.
 */
export interface ProfileExtras {
  /** At most 5, as picked (labels: MEMBER_INTERESTS, lib/member-profile-extras.ts). */
  interests?: MemberInterest[];
  /** `artist/…`, `show/…` or `user/…` on open.spotify.com. */
  spotifyPath?: string;
  /** https://open.spotify.com/{spotifyPath}, built by the server. */
  spotifyUrl?: string;
  /** At most 3, beside Instagram and Spotify. Open outside the app. */
  links?: ProfileLink[];
  hasCover?: boolean;
  /** 1560 x 768 WebP. Versioned; fetch with the bearer token, as avatarUrl. */
  coverUrl?: string;
  /** 780 x 384. */
  coverSmallUrl?: string;
}

export interface ProfileLink {
  /** Always https, at a public site's own name. */
  url: string;
  /** The site's name from the URL, without "www." (never the member's own words, so a link can't pose as another site). */
  label: string;
}

/**
 * One of a member's photos (at most 6, beside the profile photo). Never
 * public: fetch `url` / `thumbUrl` with the bearer token (fetchAvatar in
 * lib/api/profiles.ts) and show a blob URL. A photo's bytes never change, so
 * its URLs don't either.
 */
export interface MemberPhoto {
  /** Opaque id (DELETE / PATCH /api/profiles/me/photos/{photoId}). */
  photoId: string;
  /** The photo, fitted inside 1080 px. */
  url: string;
  /** A 320 px square thumbnail. */
  thumbUrl: string;
  /** `url`'s size in pixels (each at most 1080). */
  width: number;
  height: number;
  /** 1–100 characters, plain text: the alt text and caption. Unset when the member gave none. */
  description?: string;
}

/**
 * POST /api/profiles/me/photos (201 a new photo, 200 the same image already
 * there) and PATCH /api/profiles/me/photos/{photoId} (200): the photo, and
 * the caller's profile with every photo.
 */
export interface MemberPhotoResult {
  photo: MemberPhoto;
  profile: ProfileRecord;
}

/** PATCH /api/profiles/me/photos/{photoId}. null or "" clears the description. */
export interface MemberPhotoPatchInput {
  description: string | null;
}

/**
 * PATCH /api/profiles/me. Fields left out are unchanged; null or "" clears
 * `bio` / `instagramHandle`. Needs a verified email and a profile.
 */
export interface ProfilePatchInput {
  displayName?: string;
  profileVisible?: boolean;
  /** Up to 200 characters, plain text (links allowed). */
  bio?: string | null;
  /** Instagram username; a leading '@' is dropped. */
  instagramHandle?: string | null;
  /** At most 5 MEMBER_INTERESTS ids; replaces them all (null or [] clears). */
  interests?: MemberInterest[] | null;
  /** A pasted open.spotify.com artist, podcast or profile link, or its path. null or blank clears it. */
  spotifyPath?: string | null;
  /**
   * At most 3 links; replaces them all (null or [] clears, blanks are
   * dropped). `https://` may be left out. fieldErrors are on `links.0`,
   * `links.1`… (the position sent), or `links`.
   */
  links?: string[] | null;
}

/**
 * GET /api/profiles/{profileId}: another member's profile, for verified
 * members with a profile that isn't suspended. Never an email or user id.
 */
export interface MemberProfile extends ProfileExtras {
  profileId: string;
  displayName: string;
  /** Their username, without "@", if they've set one. */
  username?: string;
  bio?: string;
  instagramHandle?: string;
  /** https://www.instagram.com/{handle}/, built by the server. */
  instagramUrl?: string;
  hasAvatar: boolean;
  /** Versioned; fetch with the bearer token. */
  avatarUrl?: string;
  avatarThumbUrl?: string;
  /** Oldest first, at most 6; sent only with the profile itself (whoever may see it may see them). */
  photos?: MemberPhoto[];
  /** It's the caller's own profile. */
  isYou: boolean;
  /**
   * Events whose Who's Going the member has opted in to that are still open
   * (published, not ended), soonest first, at most 24.
   */
  upcomingEvents: PublicEvent[];
  /**
   * A first message can be sent now (POST /api/conversations {profileId,
   * body}): both opted in to the same open event, and no conversation
   * between them ever. Doesn't account for rate limits.
   */
  canMessage: boolean;
  /** Their existing conversation, when the caller can see it. */
  conversationId?: string;
  /**
   * They turned "Show me as going" off (Figma U2): `upcomingEvents` is empty
   * and there's no Been to. On the caller's own profile `upcomingEvents` is
   * still sent, but nobody else sees it. Absent when it's on.
   */
  goingHidden?: true;
  /**
   * How many events their Been to lists (GET /api/profiles/{profileId}/been-to).
   * Absent when they don't show it. On the caller's own profile, always the
   * caller's own number (GET /api/me/been-to).
   */
  beenToCount?: number;
  /** How many members follow them; who is never shown. Always sent; optional so older fixtures stay valid. */
  followerCount?: number;
  /** Between the caller and them. Absent on the caller's own profile. */
  follow?: MemberFollow;
}

// ---------------------------------------------------------------------------
// Member privacy, following members and Been to (docs/architecture.md)
// ---------------------------------------------------------------------------

/** GET/PUT /api/me/privacy. PUT takes any of the three (MemberPrivacyInput) and answers with all of them. */
export interface MemberPrivacy {
  /**
   * Default true. Off: counted, but named and shown nowhere (Who's Going
   * lists, their profile's plans and Been to). On shows them only on the
   * events they said they're going to; it adds them to none.
   */
  showAsGoing: boolean;
  /** Default false. On (and showAsGoing on): members who can open the profile see the past events they went to. */
  showBeenTo: boolean;
  /** Default true. Off: each new follower waits for their approval. */
  openFollows: boolean;
}

export type MemberPrivacyInput = Partial<MemberPrivacy>;

/**
 * The caller and another member. `status` is the caller's follow of them:
 * `requested` waits for their approval (a declined request still looks like
 * this: declining is silent).
 */
export interface MemberFollow {
  status: "none" | "requested" | "following";
  /** They follow the caller ("Follow back" when `status` is none). */
  followsYou: boolean;
}

/** One entry of GET /api/me/followers, /api/me/following/members and /api/me/follow-requests. */
export interface FollowMember {
  profileId: string;
  displayName: string;
  /** Without "@", if they've set one. */
  username?: string;
  hasAvatar: boolean;
  /** The 96 px photo when hasAvatar (fetch with the bearer token); otherwise show initials. */
  avatarThumbUrl?: string;
  follow: MemberFollow;
}

/** GET /api/me/social: the caller's own numbers, each the length of its list. */
export interface MemberSocialCounts {
  beenToCount: number;
  followerCount: number;
  /** Members only: hosts the caller follows are GET /api/me/following. */
  followingCount: number;
  /** Waiting for the caller's approval. */
  followRequestCount: number;
}

/** One entry of GET /api/me/been-to. (GET /api/profiles/{profileId}/been-to lists plain PublicEvents.) */
export interface BeenToItem {
  event: PublicEvent;
  /** When the caller's ticket was first scanned at the door. Only ever sent to the caller. */
  checkedInAt: string;
}

/** What an admin can remove from a member profile. `username` is held for 30 days and restarts the member's change clock. */
/** `links`: every link, Spotify included. */
export type ProfileContentField = "avatar" | "bio" | "instagram" | "username" | "cover" | "links";

/** POST /api/admin/profiles/{profileId}/remove-content. */
export interface RemoveProfileContentInput {
  fields: ProfileContentField[];
  /** 1–500 characters. Logged (never the content removed). */
  reason: string;
}

export interface ProfileModerationEntry {
  removed: ProfileContentField[];
  reason: string;
  at: string;
  /** The admin's account id; unset if that account was deleted. */
  by?: string;
}

/** GET /api/admin/profiles/{profileId} (and the remove-content response). Admin only. */
export interface AdminMemberProfile extends ProfileExtras {
  profileId: string;
  displayName: string;
  /** Their username, whatever the profile's visibility. */
  username?: string;
  profileVisible: boolean;
  bio?: string;
  instagramHandle?: string;
  hasAvatar: boolean;
  /** Admins may fetch it whatever the profile's visibility. */
  avatarUrl?: string;
  /** The member's photos, oldest first (admins may fetch them whatever the profile's visibility). */
  photos?: MemberPhoto[];
  suspended: boolean;
  /** Newest first, at most 20. */
  moderationLog: ProfileModerationEntry[];
  /** Set by remove-content: what that request removed (empty: nothing was there). */
  removed?: ProfileContentField[];
}

export interface ProfileInput {
  displayName: string;
  /** Required (true) when creating a profile; ignored when renaming one. */
  adultConfirmed?: boolean;
}

/** Public: GET /api/events/{eventId}/going. */
export interface GoingSummary {
  /**
   * Members who opted in. 0 when `closed`, and 0 when `countHidden`: below 3
   * (GOING_COUNT_THRESHOLD in lib/server/handlers/going.ts) the real number
   * (0, 1 or 2) isn't revealed.
   */
  count: number;
  /** The event has ended, or Who's Going is switched off for it: show nothing. */
  closed: boolean;
  /** Fewer than 3 are going, so `count` is withheld (sent as 0). Always false when `closed`. */
  countHidden: boolean;
  /**
   * How many said "I'm going" without a ticket (PUT
   * /api/events/{eventId}/interested/me): every live tap, count only, never
   * who. Separate from `count`: a ticket holder on Who's Going who also
   * tapped is in both, so show the two apart and never add them together.
   * null below 3 (the same threshold as `count`), and for an event that is
   * external or has ended. Independent of `closed` (Who's Going switched off
   * doesn't hide it). Always sent by GET /going; optional so older fixtures
   * stay valid, and never sent by GET /external-going.
   */
  interestedCount?: number | null;
}

/**
 * Public: GET /api/events/{eventId}/external-going. A count-only "going" for
 * an external-ticket event (no names, no ticket check): same fields and
 * threshold rule as GoingSummary, without `interestedCount`. `closed` for an
 * event that sells tickets on Sheltüh (use Who's Going) or has ended.
 */
export type ExternalGoingSummary = Omit<GoingSummary, "interestedCount">;

/** GET/PUT/DELETE /api/events/{eventId}/external-going/me. */
export interface MyExternalGoing {
  /** The caller tapped "I'm going". Always false once the event is closed. */
  going: boolean;
  /** The event is external and hasn't ended: the button works (PUT needs a verified email). */
  open: boolean;
}

/**
 * GET/PUT/DELETE /api/events/{eventId}/interested/me: a ticketless "I'm
 * going" on a Sheltüh-ticketed event (docs/architecture.md, "Interested
 * (going without a ticket)"). Counted in GoingSummary.interestedCount only;
 * never on the Who's Going list.
 */
export interface MyEventInterest {
  /** The caller tapped "I'm going". Always false once the event is closed. */
  interested: boolean;
  /** The event sells tickets on Sheltüh and hasn't ended: the button works (PUT needs a verified email). */
  open: boolean;
}

/** One entry in GET /api/events/{eventId}/going/attendees (verified members only). */
export interface GoingAttendee {
  /** Opaque, and different on every event for the same person. */
  attendeeId: string;
  displayName: string;
  /** This entry is the caller. */
  isYou: boolean;
  /**
   * Their member profile (GET /api/profiles/{profileId}), only when they've
   * made it visible. Absent: show the name as plain text.
   */
  profileId?: string;
  /** Their username, without "@": only with a profileId (a visible profile), and only if they've set one. */
  username?: string;
  /** Always sent; true only with a profileId and a photo. Optional so older fixtures stay valid. */
  hasAvatar?: boolean;
  /** The 96 px photo when hasAvatar (fetch with the bearer token); otherwise show initials. */
  avatarThumbUrl?: string;
}

/** GET/PUT/DELETE /api/events/{eventId}/going/me. */
export interface MyGoingStatus {
  /** The caller has opted in to being shown on this event. */
  going: boolean;
  /**
   * The caller could opt in right now if they have a profile: email verified,
   * a paid (or free) ticket bought with that email, not suspended, and the
   * event still open.
   */
  eligible: boolean;
  hasProfile: boolean;
  /**
   * The caller's "Show me as going" is off (GET /api/me/privacy): while
   * `going`, they're counted but shown to nobody. Absent when it's on.
   */
  goingHidden?: true;
  /**
   * The name the caller gave when they bought their own ticket here, to start their display name from. Only when
   * they're eligible and have no profile yet, and never the buyer's name of a ticket somebody passed on to them.
   */
  ticketName?: string;
}

// ---------------------------------------------------------------------------
// Messages (Who's Going, increment 2)
// ---------------------------------------------------------------------------

/**
 * A conversation as the caller sees it:
 * - `request_sent`: the caller's first message is waiting for a reply. They
 *   can't send another until the other member replies. (A declined request
 *   still looks like this to its sender: declining is silent.)
 * - `request_received`: someone sent the caller a request. Replying accepts
 *   it; declining hides it.
 * - `active`: accepted; both can message.
 */
export type ConversationStatus = "request_sent" | "request_received" | "active";

/** One entry in GET /api/conversations. Never carries a user id or email. */
export interface ConversationSummary {
  /** Opaque. The only handle on the conversation (and on the other member). */
  conversationId: string;
  /** The other member's current display name. */
  otherDisplayName: string;
  status: ConversationStatus;
  /** The event both members were going to when the request was sent. Omitted once that event is unpublished or deleted. */
  event?: { title: string; slug: string };
  /** The newest message: up to 140 characters of it, and who sent it. */
  lastMessage: { preview: string; sentAt: string; fromYou: boolean };
  /** The other member has sent something the caller hasn't marked read. */
  unread: boolean;
}

export interface MessageRecord {
  /** Opaque, increasing within a conversation. Pass as `after` / `before` / `lastReadMessageId`. */
  messageId: string;
  /** Plain text: render as text, never as HTML. */
  body: string;
  sentAt: string;
  fromYou: boolean;
}

/** GET /api/conversations/{conversationId}/messages. `items` are oldest first. */
export interface MessagePage {
  conversation: ConversationSummary;
  items: MessageRecord[];
  /**
   * More messages exist beyond this page: newer ones when `after` was given,
   * older ones otherwise (the default page is the newest 50).
   */
  hasMore: boolean;
}

/** POST /api/conversations. `attendeeId` comes from the Who's Going list. */
export interface StartConversationInput {
  attendeeId: string;
  /** 1–1000 characters, plain text, no links. */
  body: string;
}

/**
 * POST /api/conversations by member profile: the same rules (both opted in to
 * the same open event); the server picks that event.
 */
export interface StartConversationByProfileInput {
  profileId: string;
  /** 1–1000 characters, plain text, no links. */
  body: string;
}

/** POST /api/conversations/{conversationId}/messages. */
export interface SendMessageInput {
  /** 1–1000 characters, plain text. */
  body: string;
}

/** GET /api/conversations/unread: conversations with something unread. */
export interface UnreadCount {
  count: number;
}

/**
 * POST /api/blocks: exactly one of these. `chatMemberId`: a sender in an event
 * chat both are in (EventChatSender.chatMemberId; 503 `event_chat_unavailable`
 * on a server without event chat), but never that chat's host (`isHost`): 400
 * `cannot_block_host`, so don't offer it.
 */
export type BlockInput = { conversationId: string } | { attendeeId: string } | { profileId: string } | { chatMemberId: string };

/** GET/POST /api/blocks. */
export interface BlockRecord {
  /** Opaque; DELETE /api/blocks/{blockId} unblocks. */
  blockId: string;
  /**
   * The blocked member's display name when they were blocked (a snapshot:
   * it doesn't follow later renames and survives their profile being
   * deleted). Unset if they had no profile then.
   */
  displayName?: string;
  createdAt: string;
}

export type ReportReason = "harassment" | "spam" | "inappropriate" | "impersonation" | "other";

/**
 * POST /api/reports: about a conversation (optionally one message in it,
 * which must be from the other member), or about a member on a Who's Going
 * list (by attendeeId). Exactly one of conversationId / attendeeId.
 */
export interface ReportInput {
  conversationId?: string;
  attendeeId?: string;
  /** A member profile (its bio, Instagram handle or photo); exactly one of the three ids. */
  profileId?: string;
  messageId?: string;
  reason: ReportReason;
  /** Optional, up to 1000 characters. */
  details?: string;
}

export interface ReportReceipt {
  reportId: string;
  createdAt: string;
}

/** Why an event is reported (POST /api/reports {eventId}), with the app's wording. */
export const EVENT_REPORT_REASONS = [
  { value: "did_not_happen", label: "It didn’t happen" },
  { value: "not_as_described", label: "It wasn’t as described" },
  { value: "safety", label: "Safety concern" },
  { value: "scam", label: "Scam or fraud" },
  { value: "offensive", label: "Offensive content" },
  { value: "other", label: "Something else" },
] as const;

export type EventReportReason = (typeof EVENT_REPORT_REASONS)[number]["value"];

/**
 * POST /api/reports about an event: a published one, or one the caller has a
 * ticket or a refunded order for. Only Sheltüh sees it, never the host.
 */
export interface EventReportInput {
  eventId: string;
  reason: EventReportReason;
  /** Up to 1000 characters, plain text. */
  details?: string;
}

export type ReportStatus = "open" | "actioned" | "dismissed";

/** GET /api/admin/reports. Display names only: never a user id or email. */
export interface AdminReport {
  reportId: string;
  status: ReportStatus;
  /** An EventReportReason for an event report, a PhotoReportReason for a photo report, a ReportReason for any other. */
  reason: ReportReason | EventReportReason | PhotoReportReason;
  details?: string;
  createdAt: string;
  /** The reported member's display name when the report was made. */
  reportedDisplayName?: string;
  /** False once the reported member deleted their account. */
  reportedAccountExists: boolean;
  /** The reported member is currently suspended from social features. */
  reportedSuspended: boolean;
  /** Where they met; for an event report, the reported event (its title when reported). */
  eventTitle?: string;
  /** Event, event chat message and event photo reports: the event, while it exists. */
  eventId?: string;
  /**
   * Event photo reports: the photo while it's in the album (the admin's album view and
   * POST /api/events/{eventId}/album/{photoId}/remove take it). Gone once it's removed.
   */
  albumPhotoId?: string;
  /**
   * Event photo reports: the copy taken when reported (admin only; fetch with the bearer token). Never for a photo
   * anyone reported as involving a child (see it in the admin's album view while it's there).
   */
  reportedPhotoUrl?: string;
  /** Copy of the reported message, kept even after it's deleted. */
  messageBody?: string;
  /**
   * Copies of the last messages in the conversation up to the report (oldest
   * first). An event chat message report: up to 5 messages either side of
   * it, from anyone in the chat (`other`), each with the sender's display
   * name then (`name`).
   */
  context: { from: "reporter" | "reported" | "other"; name?: string; body: string; sentAt: string }[];
  resolvedAt?: string;
  resolutionNote?: string;
  /**
   * What was reported. Always sent; optional so older fixtures stay valid.
   * `event_message`: a message in an event's chat (`eventId` and `eventTitle`
   * are its event; `messageBody` and `context` the copies). `event_photo`: a
   * photo in an event's album (`messageBody` is its caption's copy, if it had
   * one; `albumPhotoId`, `reportedPhotoUrl`).
   */
  targetType?: "conversation" | "attendee" | "profile" | "event" | "event_message" | "event_photo";
  /** The reported member's current profile, if they still have one (for GET/remove-content). */
  reportedProfileId?: string;
  /** Profile reports: copies of the bio, Instagram handle and username (without "@") when reported. */
  reportedBio?: string;
  reportedInstagramHandle?: string;
  reportedUsername?: string;
  /** Profile reports with a photo: the copy taken when reported (admin only; fetch with the bearer token). */
  reportedAvatarUrl?: string;
  /** Profile reports: the cover's copy, likewise, and the links (Spotify's first). */
  reportedCoverUrl?: string;
  reportedLinks?: string[];
  /**
   * Event and profile reports: what the same person reported again while this
   * was open, oldest first. Absent when they didn't.
   */
  additions?: { reason: ReportReason | EventReportReason | PhotoReportReason; details?: string; createdAt: string }[];
}

/**
 * POST /api/admin/reports/{reportId}/resolve. `suspend` also suspends the
 * reported member (not for event reports); `action` closes an event report
 * as dealt with (event reports only). 400 fieldErrors.action otherwise.
 * 409 when it's already resolved, or (`code: "report_changed"`, still open)
 * when it has more additions than `additionsSeen`.
 */
export interface ResolveReportInput {
  action: "dismiss" | "suspend" | "action";
  /** Optional, up to 1000 characters; admin-only. */
  note?: string;
  /** How many `additions` the admin is looking at (0 for none). Left out: not checked. */
  additionsSeen?: number;
}

// ---------------------------------------------------------------------------
// Event chat (docs/architecture.md, "Event chat")
// ---------------------------------------------------------------------------

/** Why the caller can't join an event's chat now (EventChatMe.joinBlocked). */
export type EventChatJoinBlocked =
  | "chat_off"
  | "not_open"
  | "ended"
  | "suspended"
  | "no_profile"
  | "no_ticket";

/** The caller in an event's chat (EventChatState.me). */
export interface EventChatMe {
  /**
   * In the chat now (joined and not left). A member whose ticket has gone (refunded, given away) is
   * taken out the next time they read it: false, with `joinBlocked: "no_ticket"`.
   */
  member: boolean;
  /** The event's host (its organiser's account): no ticket or profile needed; can hide and time out. */
  isHost: boolean;
  /** Their own opaque id in this chat, once they've joined (kept if they leave). */
  chatMemberId?: string;
  /** PUT …/chat/me would let them in now (always false while `member`). */
  canJoin: boolean;
  /** Why not, when they aren't in it and can't join. */
  joinBlocked?: EventChatJoinBlocked;
  /** A member who can post now (in, on, open, not timed out). */
  canPost: boolean;
  /** Timed out by the host or Sheltüh until then (while it's in the future). */
  mutedUntil?: string;
  /** The highest seq they've marked read (0: none). */
  lastReadSeq: number;
  /** Messages after `lastReadSeq` from others that they can see, up to EVENT_CHAT_UNREAD_CAP (shown as "99+" at the cap). 0 when not a member. */
  unreadCount: number;
}

/** GET /api/events/{eventId}/chat (and PUT …/chat/me's answer). */
export interface EventChatState {
  eventId: string;
  /** The host's switch (or an admin's): off means no joining or posting; members can still read. */
  enabled: boolean;
  /** Sheltüh locked it (always off while locked; the host can't turn it on). */
  locked: boolean;
  /** By the clock: `not_open` (before `opensAt`), `open`, `read_only` (after `postingClosesAt`), `deleted` (after `deletesAt`). */
  phase: EventChatPhase;
  opensAt: string;
  postingClosesAt: string;
  /** Everything in the chat is deleted then. */
  deletesAt: string;
  /** Members in it, for members and the host only; null below 3 (and for anyone else). */
  memberCount: number | null;
  me: EventChatMe;
  /**
   * The event's photo album (docs/architecture.md, "Event album"), when the server has one switched on and set up;
   * absent otherwise (hide the album's way in).
   */
  album?: EventAlbumSummary;
}

/** Who sent a chat message. Never a user id or email. */
export interface EventChatSender {
  /** Opaque, per event: POST /api/blocks {chatMemberId}; the host's …/chat/members/{chatMemberId}/mute. */
  chatMemberId: string;
  /** The member's display name now; the host's is their organiser name. */
  displayName: string;
  isHost: boolean;
}

export interface EventChatMessage {
  /** Opaque. Report with POST /api/reports {chatMessageId}. */
  messageId: string;
  /** The event's message number: 1, 2, 3, … in the order they were saved. Pass as `after` / `before`. */
  seq: number;
  /** Plain text: render as text, never as HTML. */
  body: string;
  sentAt: string;
  sender: EventChatSender;
  fromYou: boolean;
  /** Hidden from members (shown to the host and admins only). */
  hidden?: true;
}

/** GET /api/events/{eventId}/chat/messages. `items` oldest first. */
export interface EventChatMessagePage {
  items: EventChatMessage[];
  /**
   * The newest page and `after` pages: pass as `after` on the next poll (it
   * moves past messages the caller can't see too). Absent on a `before` page.
   */
  nextAfter?: number;
  /** More beyond this page: newer ones on an `after` page (poll again now), older ones otherwise. */
  hasMore: boolean;
  /**
   * Messages hidden or deleted since `since` (a little before it, to be safe): drop them. At most
   * EVENT_CHAT_REMOVALS_CAP; past that it's empty and `reload` is set.
   */
  removedSince: string[];
  /**
   * More was removed since `since` than fits in `removedSince`: drop every message shown and load the
   * newest page again (no `after` / `since`). Absent otherwise.
   */
  reload?: true;
  /**
   * The server's time for this answer: send it as `since` next time. A `since` more than 2 days old
   * (EVENT_CHAT_SINCE_MAX_AGE_SECONDS) or 5 minutes ahead is ApiError 400 `since_out_of_range`: load the
   * newest page again without it.
   */
  serverTime: string;
}

/** POST /api/events/{eventId}/chat/messages. */
export interface EventChatSendInput {
  /** 1–500 characters, plain text. Links only from the host. */
  body: string;
  /** A uuid the client makes once per message and sends again on a retry: the first one comes back (200), nothing twice. */
  clientId: string;
}

/** PUT /api/events/{eventId}/chat/me. */
export interface EventChatJoinInput {
  /** Must be true: joining is accepting the community rules (EVENT_CHAT_RULES). */
  acceptRules: true;
}

/** PUT /api/events/{eventId}/chat/settings (host or admin) and PUT /api/admin/events/{eventId}/chat/lock. */
export interface EventChatSettings {
  eventId: string;
  enabled: boolean;
  locked: boolean;
}

/** POST /api/events/{eventId}/chat/members/{chatMemberId}/mute (host or admin). */
export interface EventChatMuteInput {
  /** 1 to EVENT_CHAT_MAX_MUTE_MINUTES; null lets them post again. */
  minutes: number | null;
  /** Optional, up to 500 characters; kept in the moderation log, never shown to the member. */
  reason?: string;
}

export interface EventChatMuteResult {
  chatMemberId: string;
  mutedUntil?: string;
}

/** POST /api/events/{eventId}/chat/messages/{messageId}/hide and /unhide (host or admin). */
export interface EventChatHideInput {
  /** Optional, up to 500 characters; kept in the moderation log. */
  reason?: string;
}

/** POST /api/reports about a message in an event chat the caller is (or was) in. */
export interface EventChatReportInput {
  chatMessageId: string;
  reason: ReportReason;
  /** Up to 1000 characters, plain text. */
  details?: string;
}

/** An admin's view of a chat message: hidden ones too, with who hid them. */
export interface AdminEventChatMessage extends Omit<EventChatMessage, "hidden" | "fromYou"> {
  hiddenBy?: "host" | "admin" | "reports";
}

/** GET /api/admin/events/{eventId}/chat?before= (each read logged). Newest 50 first page; `before` pages back. */
export interface AdminEventChatPage {
  eventId: string;
  eventTitle: string;
  enabled: boolean;
  locked: boolean;
  lockedReason?: string;
  /** Oldest first. */
  items: AdminEventChatMessage[];
  /** Older messages exist. */
  hasMore: boolean;
}

/** PUT /api/admin/events/{eventId}/chat/lock. */
export interface EventChatLockInput {
  locked: boolean;
  /** Optional, up to 500 characters; kept with the lock and in the log. */
  reason?: string;
}

// ---------------------------------------------------------------------------
// Event album (docs/architecture.md, "Event album")
// ---------------------------------------------------------------------------

/** Why a photo is reported (POST /api/reports {albumPhotoId}), with the app's wording. */
export const EVENT_PHOTO_REPORT_REASONS = [
  { value: "includes_me", label: "I’m in it and want it removed" },
  { value: "child", label: "Involves someone under 18" },
  { value: "nudity", label: "Nudity or sexual content" },
  { value: "harassment", label: "Harassment or bullying" },
  { value: "spam", label: "Spam or a scam" },
  { value: "other", label: "Something else" },
] as const;

/** `includes_me` and `child` hide the photo at once, until Sheltüh looks at it. */
export type PhotoReportReason = (typeof EVENT_PHOTO_REPORT_REASONS)[number]["value"];

/** POST /api/reports about a photo in an album whose chat the caller is (or was) in. */
export interface EventPhotoReportInput {
  albumPhotoId: string;
  reason: PhotoReportReason;
  /** Up to 1000 characters, plain text. */
  details?: string;
}

/** The caller's view of an event's album: in EventChatState.album and on an album's first page. */
export interface EventAlbumSummary {
  /** The host's "Photos on": off, members can neither see nor add photos (the host still sees them). */
  enabled: boolean;
  /** Sheltüh locked the event's chat: no photos can be added (those there can still be seen). */
  locked: boolean;
  /** When photos can be added, from and until. */
  uploadsOpenAt: string;
  uploadsCloseAt: string;
  /** Every photo is deleted then (with the chat). */
  deletesAt: string;
  /** Photos the caller can see: members (while it's on) and the host only; null for anyone else. */
  photoCount: number | null;
  /** Photos the caller has added. */
  yourPhotoCount: number;
  /** How many more they can add now (their 30 and the album's 1,000); 0 when they can't add any. */
  uploadsLeft: number;
  /** A member (or the host, once in the chat) who can add photos now. */
  canUpload: boolean;
}

/** POST /api/events/{eventId}/album/uploads. */
export interface EventAlbumUploadInput {
  contentType: "image/jpeg" | "image/png" | "image/webp";
  /** The exact size of the file that will be PUT, in bytes; at most 8 MB (413 past it). */
  sizeBytes: number;
}

/**
 * Where to PUT one photo: `url` with exactly `headers` and a body of exactly the `sizeBytes` asked for (the address
 * is signed for both; anything else is refused by the storage). Works until `expiresAt` (15 minutes); add it with
 * POST …/album {uploadId} within the hour.
 */
export interface EventAlbumUpload {
  uploadId: string;
  url: string;
  headers: Record<string, string>;
  expiresAt: string;
  maxBytes: number;
}

/** POST /api/events/{eventId}/album. */
export interface EventAlbumAddInput {
  uploadId: string;
  /** Optional, up to 200 characters, one line, no links; shown as the photo's alt text and caption. */
  caption?: string;
}

/** Who added a photo. Never a user id or email. */
export interface EventPhotoUploader {
  /** Opaque, per event, as in the chat: POST /api/blocks {chatMemberId}. */
  chatMemberId: string;
  /** The member's display name now; the host's is their organiser name. */
  displayName: string;
  isHost: boolean;
}

export interface EventPhoto {
  /** Opaque. Report with POST /api/reports {albumPhotoId}. Cache images by it (`{photoId}-thumb`, `{photoId}-full`). */
  photoId: string;
  /** The album's photo number: 1, 2, 3, … in the order they were added. Pass as `after` / `before`. */
  seq: number;
  /** full.jpg's size in pixels (the thumbnail has the same shape, at most 480 on its longer side). */
  width: number;
  height: number;
  /** Plain text: render as text, never as HTML. */
  caption?: string;
  addedAt: string;
  uploader: EventPhotoUploader;
  fromYou: boolean;
  /**
   * Signed links to the 480 px WebP and the 2048 px JPEG. Each works for 1 to 2 hours, and is the same link for
   * every read within the hour it was signed in; read the page again for fresh ones.
   */
  thumbUrl: string;
  fullUrl: string;
  /** This API's single download: GET it with the bearer token for an EventPhotoDownload. */
  downloadUrl: string;
  /** Hidden from members (shown to the host and admins only). */
  hidden?: true;
}

/** GET /api/events/{eventId}/album. `items` newest first. */
export interface EventAlbumPage {
  items: EventPhoto[];
  /** The newest page and `after` pages: pass as `after` on the next read for photos added since. */
  nextAfter?: number;
  /** More beyond this page: newer on an `after` page (read again now), older otherwise (pass the last `seq` as `before`). */
  hasMore: boolean;
  /** Photos hidden or deleted since `since`: drop them. At most 500; past that it's empty and `reload` is set. */
  removedSince: string[];
  /** Too much was removed since `since` to list: load the newest page again (no `after` / `since`). */
  reload?: true;
  /** Send as `since` next time (as the chat's; a `since` over 2 days old is 400 `since_out_of_range`). */
  serverTime: string;
  /** The album's summary, on the newest page (no `after` / `before`). */
  album?: EventAlbumSummary;
}

/** GET /api/events/{eventId}/album/{photoId}/download (EventPhoto.downloadUrl). */
export interface EventPhotoDownload {
  /** Open it (no token): the JPEG downloads as `filename`. Works for 10 minutes. */
  url: string;
  /** `sheltuh-{event}-{n}.jpg`. */
  filename: string;
  expiresAt: string;
}

/** PUT /api/events/{eventId}/album/settings (host or admin). */
export interface EventAlbumSettings {
  eventId: string;
  enabled: boolean;
  /** Sheltüh locked the event's chat: photos can't be switched on. */
  locked: boolean;
}

/** POST …/album/{photoId}/hide, /unhide (host or admin) and /remove (admin). */
export interface EventPhotoModerationInput {
  /** Optional, up to 500 characters; kept in the moderation log. */
  reason?: string;
}

/**
 * An admin's view of a photo: hidden ones too, with who hid them. Its `downloadUrl` is the admin's own
 * (GET /api/admin/events/{eventId}/album/{photoId}/download, each read logged): adminGetAlbumPhotoDownload.
 */
export interface AdminEventPhoto extends Omit<EventPhoto, "hidden" | "fromYou"> {
  hiddenBy?: "host" | "admin" | "reports";
}

/** GET /api/admin/events/{eventId}/album?before= (each read logged). Newest first. */
export interface AdminEventAlbumPage {
  eventId: string;
  eventTitle: string;
  /** The host's "Photos on". */
  enabled: boolean;
  locked: boolean;
  items: AdminEventPhoto[];
  /** Older photos exist: pass the last `seq` as `before`. */
  hasMore: boolean;
}

// ---------------------------------------------------------------------------
// Favourites
// ---------------------------------------------------------------------------

/** Most events one account can favourite (PUT …/favourite is a 409 beyond it). */
export const MAX_FAVOURITES = 500;

/**
 * One entry in GET /api/favourites: the feed's public event shape, plus when
 * the caller favourited it. Only published events are listed (a favourite of
 * an event that's since been unpublished is kept, but hidden until it's
 * published again). Past events stay listed.
 */
export type FavouriteEvent = PublicEvent & {
  /** When the caller favourited it (the list is newest favourite first). */
  favouritedAt: string;
};

/** GET /api/favourites/ids: ids of the caller's favourited published events, newest favourite first (at most 500). */
export interface FavouriteIds {
  eventIds: string[];
}

/** PUT/DELETE /api/events/{eventId}/favourite. */
export interface FavouriteState {
  eventId: string;
  favourited: boolean;
}

// ---------------------------------------------------------------------------
// Organiser analytics (stages A and B)
// ---------------------------------------------------------------------------

/**
 * Where a page view came from, as bucketed by the browser before it's sent.
 * Nothing finer is stored (no referrer URL, no IP, no cookie, no visitor id).
 * `tracking` is set by the server when the view carried one of the event's
 * own tracking-link codes.
 */
export type ViewSource =
  | "direct"
  | "search"
  | "instagram"
  | "facebook"
  | "x"
  | "tiktok"
  | "email"
  | "eventbrite"
  | "other"
  | "tracking";

export const VIEW_SOURCES: readonly ViewSource[] = [
  "direct",
  "search",
  "instagram",
  "facebook",
  "x",
  "tiktok",
  "email",
  "eventbrite",
  "other",
  "tracking",
];

/** POST /api/events/{eventId}/view (public). Both optional; anything unrecognised is ignored. */
export interface RecordViewInput {
  source?: ViewSource;
  /** A tracking-link code from the page URL (`?ref=`). Unknown codes are ignored. */
  code?: string;
}

/** Inclusive Australia/Melbourne calendar dates, YYYY-MM-DD. */
export interface DateRange {
  from: string;
  to: string;
}

/** Money in integer cents. `netCents` = `grossCents` − `feesCents`. */
export interface MoneyTotals {
  /** What buyers paid for the event, booking fees they paid included; never Support Sheltüh (the platform's). Less any refund. */
  grossCents: number;
  /** Sheltüh's booking fees (lib/fees.ts), whether the buyer paid them or the organiser absorbed them. Less their share of any refund. */
  feesCents: number;
  /** The organiser's share: gross less fees. */
  netCents: number;
}

/**
 * Counts and money for a period. Only `paid` orders count (free orders are
 * A$0 paid orders); pending, failed, refunded and refund-pending ones don't.
 * An order counts on the Melbourne day it was placed.
 * A partly refunded order is still `paid`: it and its tickets count, and the
 * refund comes off its gross and fees in proportion (so off its day): an
 * estimate of the split, since only the amount refunded is known.
 */
export interface AnalyticsTotals extends MoneyTotals {
  /** Page views counted in the period (views before `viewsTrackedSince` weren't counted). */
  views: number;
  orders: number;
  ticketsSold: number;
  /**
   * orders ÷ views, unrounded. Null when there were no views, when part of
   * the period is before views were counted, or when `viewsUnreliable` (the
   * ratio would be misleading). Can exceed 1: views are capped per minute and
   * bots/blocked beacons aren't counted.
   */
  conversionRate: number | null;
  /**
   * On at least one day in the period the per-minute view cap was reached (a
   * burst of traffic, or someone flooding the counter), so some real views
   * may not have been counted: `views` is a lower bound. Always sent by the
   * API; optional so older clients and fixtures without it stay valid.
   */
  viewsUnreliable?: boolean;
}

/** One Melbourne day. `views` is null for days before view counting began. */
export interface AnalyticsDay extends MoneyTotals {
  date: string;
  views: number | null;
  /** The per-minute view cap was reached that day (by any of the organiser's events, in the overview): views are a lower bound. Always sent by the API. */
  viewsUnreliable?: boolean;
  orders: number;
  ticketsSold: number;
}

export interface SourceViews {
  source: ViewSource;
  views: number;
}

export interface TicketTypeSales extends MoneyTotals {
  ticketTypeId: string;
  name: string;
  /** Current price, fee policy and capacity. Unset for a ticket type that no longer exists. */
  priceCents?: number;
  feePolicy?: FeePolicy;
  quantityAvailable?: number;
  /** Tickets of this type in paid orders in the period. */
  ticketsSold: number;
  /** Ticket face value × quantity, before any booking fee. */
  faceValueCents: number;
}

/**
 * One tracking code's numbers. `linkId`/`label` are unset for a code whose
 * link has since been deleted (its counted views and orders are kept).
 */
export interface TrackingLinkStats extends MoneyTotals {
  code: string;
  linkId?: string;
  label?: string;
  views: number;
  orders: number;
  ticketsSold: number;
  /** orders ÷ views; null when views is 0. */
  conversionRate: number | null;
}

export interface AnalyticsEventSummary {
  eventId: string;
  title: string;
  slug: string;
  status: EventStatus;
  startsAt: string;
  endsAt: string;
  /**
   * The zone to show `startsAt` / `endsAt` in, and the event's state (for
   * its label). Analytics days stay Melbourne days. Always sent; optional so
   * older fixtures stay valid (absent: Melbourne).
   */
  timeZone?: AustralianTimeZone;
  state?: StateCode;
  venueName: string;
  /** It's been approved at least once (it may since have been unpublished). */
  everPublished: boolean;
  /** Always sent; optional so older fixtures stay valid (absent means `sheltuh`). */
  ticketingMode?: TicketingMode;
}

/** Clicks on an external event's ticket link on one Melbourne day. */
export interface OutboundClickDay {
  date: string;
  clicks: number;
  /** The event's per-minute click cap was reached that day (any of the organiser's events, in the overview): clicks is a lower bound. */
  unreliable: boolean;
}

/**
 * Clicks on external events' "Buy tickets" links (POST
 * /api/events/{id}/outbound): aggregate daily counts only, no visitor data.
 * Counted from 22 Oct 2026, when external ticketing was added, so every day
 * an external event could have had a click is covered (no "not counted"
 * days). Sales of external events happen elsewhere and aren't known.
 */
export interface OutboundClickStats {
  total: number;
  /** The cap was reached on at least one day of the period. */
  unreliable: boolean;
  /** Every day in the range, oldest first, zero-filled. */
  byDay: OutboundClickDay[];
}

/** GET /api/organisers/me/events/{eventId}/analytics?from&to&compare. */
export interface EventAnalytics {
  event: AnalyticsEventSummary;
  range: DateRange;
  /** First Melbourne day page views were counted (platform-wide), or null if never. */
  viewsTrackedSince: string | null;
  totals: AnalyticsTotals;
  /** Every day in the range, oldest first, zero-filled. */
  byDay: AnalyticsDay[];
  /** Every source bucket, in VIEW_SOURCES order, zero-filled. */
  bySource: SourceViews[];
  /** Current ticket types in event order (zero-filled), then any that no longer exist but sold in the period. */
  byTicketType: TicketTypeSales[];
  /** Current tracking links (newest first, zero-filled), then codes of deleted links with activity. */
  trackingLinks: TrackingLinkStats[];
  /** With `compare=prevPeriod`: the period of the same length ending the day before `range.from`. */
  previous?: { range: DateRange; totals: AnalyticsTotals; byDay: AnalyticsDay[] };
  /**
   * Door check-ins against tickets sold, all-time (not limited to `range`):
   * tickets in `paid` orders, and how many of them have been checked in.
   * Null when no tickets have been sold. Always sent by the API; optional so
   * older fixtures stay valid. Check-in times are cleared 25 months after the
   * event ends, after which `checkedIn` is 0.
   */
  attendance?: EventAttendance | null;
  /**
   * Ticket-link clicks over `range` for an external event (`previous` also
   * has them, with `compare=prevPeriod`); null for a Sheltüh-ticketed event.
   * Always sent by the API; optional so older fixtures stay valid.
   */
  outboundClicks?: (OutboundClickStats & { previous?: OutboundClickStats }) | null;
  /**
   * People on the event's waitlist right now (confirmed, not left): an
   * aggregate count only. Organisers never see who. 0 for an external event.
   * Always sent by the API; optional so older fixtures stay valid.
   */
  waitlistCount?: number;
  /**
   * Orders in `range` refunded in part (still `paid`), and what went back to
   * their buyers in all, any Support Sheltüh included. Already allowed for in
   * the money above. Always sent by the API; optional so older fixtures stay valid.
   */
  partialRefunds?: { orders: number; refundedCents: number };
}

/**
 * The optional `buyerName` of POST /api/events/{eventId}/checkout (general
 * admission and seated, paid and free alike): what the buyer typed in the
 * "Your name" field, shown to the event's organiser with the buyer's email
 * in their Orders view for 12 months after the event (EventOrders). The API
 * takes it as optional for one release (older clients omit it: the order is
 * then listed without details); the checkout UI always asks for it. Trimmed
 * and cleaned by the server: 1 to 80 characters with a letter or digit, no
 * control or invisible characters, no "@" and no links, else 400
 * `fieldErrors.buyerName`. It is part of the basket for Idempotency-Key
 * purposes: a replay with another name is a 422 `idempotency_key_reused`.
 * Returned to the buyer only as the ticket page's CustomerOrder.buyerName (with
 * control of the order, never once support has changed its email, and not to
 * the paying browser after the event ends: see there), and in the ticket
 * email (the other tickets' rows of an order with several); never in any
 * other answer or a wallet pass.
 */
export interface CheckoutBuyerDetails {
  buyerName?: string;
}

// ---------------------------------------------------------------------------
// Promo codes (docs/architecture.md, "Promo codes"; the prices: lib/promo-codes.ts)
// ---------------------------------------------------------------------------

/**
 * The optional `promoCode` of POST /api/events/{eventId}/checkout (general
 * admission): the code as typed (any case, spaces around it ignored). The
 * server works out the discount itself. Leave it out for a basket the code
 * doesn't make cheaper. 400 `fieldErrors.promoCode` if it isn't a string; 409
 * `promo_code_invalid` with `fieldErrors.promoCode` if it can't be used for
 * this basket, always the same answer (PROMO_CODE_INVALID, lib/promo-codes.ts);
 * 400 `promo_code_free_tickets_alone` with `fieldErrors.promoCode` if it makes
 * some of the tickets free while others still have to be paid for;
 * 409 `promo_code_busy` with `fieldErrors.promoCode` while this connection's
 * unpaid checkouts hold their share of a limited code's uses (the code is
 * good: keep it, and try again in a few minutes); 429 `client_rate_limited`
 * after too many wrong codes. It is part of the basket for
 * Idempotency-Key purposes: a replay with another code is a 422
 * `idempotency_key_reused`.
 */
export interface CheckoutPromoInput {
  promoCode?: string;
}

/** POST /api/events/{eventId}/promo-code. */
export interface PromoCodeLookupInput {
  code: string;
}

/**
 * POST /api/events/{eventId}/promo-code (public; `private, no-store`): what
 * the event's tickets cost with the code. It reserves nothing: the checkout
 * checks the code again. 400 `fieldErrors.promoCode` without a code; 404 the
 * event isn't on sale; 409 it has ended or sells elsewhere; 409
 * `promo_code_invalid` with `fieldErrors.promoCode`, the same answer for every
 * code that can't be used; 429 `client_rate_limited` with Retry-After after too
 * many of those.
 */
export interface PromoCodeLookup {
  /** As stored: upper case. */
  code: string;
  /** Before the booking fee. Only the ticket types the code makes cheaper; never empty. */
  prices: { ticketTypeId: string; priceCents: number }[];
}

/**
 * Whether a code can be used now, in this order: `off` (the host turned it
 * off), `ended` (its last day is over), `used_up` (its limit is reached,
 * counting checkouts in progress), else `active`.
 */
export type PromoCodeStatus = "active" | "off" | "ended" | "used_up";

/** One of an event's promo codes, as its host sees it. */
export interface PromoCode {
  promoCodeId: string;
  /** 3 to 20 letters and digits, upper case, unique per event. */
  code: string;
  /**
   * Exactly one of these is set. Off each ticket (each group, for a group
   * ticket). Only 100% off makes a ticket free: anything else, a dollar amount
   * above the price included, stops at A$1.00 a ticket.
   */
  percentOff: number | null;
  amountOffCents: number | null;
  /** The ticket types it's for; null for every paid ticket. */
  ticketTypeIds: string[] | null;
  /** Most orders that can use it; null for no limit. */
  maxUses: number | null;
  /** The last day it works, "YYYY-MM-DD" in the event's time zone; null for no end. */
  endsOn: string | null;
  status: PromoCodeStatus;
  /** Orders counted against `maxUses`: paid (or free and confirmed), plus card checkouts in progress. */
  uses: number;
  /** Paid (or free and confirmed) orders, not refunded in full. */
  orders: number;
  /** Those orders' takings, as TrackingLink.grossCents. */
  grossCents: number;
  createdAt: string;
}

/**
 * POST /api/organisers/me/events/{eventId}/promo-codes: 201 PromoCode. (GET
 * there: 200 `{items: PromoCode[]}`, newest first.) Exactly one of
 * `percentOff` (1 to 100) and `amountOffCents`. The code, its discount and
 * its tickets can't be changed afterwards. 400 with `fieldErrors` on `code`,
 * `percentOff`, `amountOffCents`, `ticketTypeIds`, `maxUses` or `endsOn`; 409
 * with `fieldErrors.code` for a code the event already has; 409 at
 * MAX_PROMO_CODES_PER_EVENT, or for an event with external ticketing or
 * reserved seating. All these routes: 401, 403 and 404 as tracking links, and
 * 503 `promo_codes_unavailable` while the server isn't ready for promo codes.
 */
export interface CreatePromoCodeInput {
  code: string;
  percentOff?: number;
  amountOffCents?: number;
  /** Left out or null: every paid ticket. */
  ticketTypeIds?: string[] | null;
  maxUses?: number | null;
  endsOn?: string | null;
}

/**
 * PATCH /api/organisers/me/events/{eventId}/promo-codes/{promoCodeId}: 200
 * PromoCode. A field left out is unchanged; null clears it. Checkouts already
 * open keep their price. DELETE there: 204 (also if it was already gone), or
 * 409 `promo_code_used` for a code any order has used: turn it off instead.
 */
export interface UpdatePromoCodeInput {
  active?: boolean;
  maxUses?: number | null;
  endsOn?: string | null;
}

/** Most promo codes per event. */
export const MAX_PROMO_CODES_PER_EVENT = 20;

/** One line of an order: how many of a ticket type. */
export interface EventOrderTicket {
  ticketTypeName: string;
  quantity: number;
}

/** EventOrders.items: one order of an event, as its organiser sees it. */
export interface EventOrderRow {
  /** The short reference ("#A1B2C3D4") only: never the order's `ord_` id (that is the buyer's credential). */
  reference: string;
  /** When the order was made (ISO 8601). */
  placedAt: string;
  /** `refunded`: refunded in full (a part refund stays `paid`, with `refundedCents` above 0). */
  status: "paid" | "refunded";
  /**
   * The buyer's name and email, or null: for an order made without a name (every
   * order before this release), a guest's paid order whose email only Stripe has,
   * or once EventOrders.detailsVisibleUntil has passed (both are then null).
   */
  buyerName: string | null;
  buyerEmail: string | null;
  /** One entry per ticket type bought, from the order's priced snapshot. */
  tickets: EventOrderTicket[];
  /** What the buyer paid in all (tickets, fees; Support Sheltüh excluded), in cents. 0 for a free order. */
  paidCents: number;
  /** Refunded so far, in cents (a refund of the tickets' price; 0 for none). */
  refundedCents: number;
  /** The promo code used, or null. Always sent by the API; optional so older fixtures stay valid. */
  promoCode?: string | null;
  /**
   * The order's tickets that were sent on and accepted (docs/architecture.md,
   * "Organiser orders"): one entry per such ticket, naming its current
   * holder, in ticket number order. Empty when none was sent; offers not yet
   * accepted are never listed. Always sent by the API; optional so older
   * fixtures stay valid.
   */
  holders?: EventOrderHolder[];
}

/**
 * EventOrderRow.holders: one ticket of the order that was sent on and
 * accepted, and who holds it now. The holder's name and email follow the
 * buyer's rules: shown only with the notice the holder was shown when
 * accepting, until EventOrders.detailsVisibleUntil, and not once support has
 * withdrawn them on request; otherwise both are null and the entry stays. A
 * hidden detail is hidden from the search too. Never a ticket code.
 */
export interface EventOrderHolder {
  /** The ticket's number in its order (1.., by ticket type then code: the number on the buyer's ticket page and email). */
  ticketNumber: number;
  ticketTypeName: string;
  /** The name the holder confirmed when accepting, or null (hidden). */
  holderName: string | null;
  /** The verified email of the account that accepted, or null (hidden). */
  holderEmail: string | null;
  /** When it was accepted (ISO 8601). */
  transferredAt: string;
}

/**
 * GET /api/organisers/me/events/{eventId}/orders?cursor&limit, or, to search,
 * POST .../orders/search with the JSON body {q, cursor, limit} (the text is a
 * buyer's name or email, so never in a URL: GET ?q= is a 400) (the event's
 * owner, approved; an admin for a platform-managed organiser's event; anyone
 * else 404; a suspended organiser 403). Orders that were paid or free-issued
 * (or refunded after tickets were issued), newest first. `q` (at most 100
 * characters) matches the name, email or short reference, ignoring case and
 * accents, or a shown holder's name or email (EventOrderRow.holders); `total`
 * counts the orders matching it. Pages of `limit` (default 20, at most 50).
 * Rate limited (429 `rate_limited`), and 25,000 rows of details per account
 * per event per day, list and export together, each shown holder counting as
 * a row (429 `daily_limit`). `private, no-store`.
 * GET .../orders.csv downloads every visible order (at most 20,000, else 409;
 * 10 exports an hour per account, 429 `rate_limited`; each is logged and
 * counts to the daily rows).
 */
export interface EventOrders {
  event: { title: string; slug: string; timeZone: AustralianTimeZone; endsAt: string };
  /** The event's end plus 12 months (ISO 8601): the buyers' names and emails are removed from view after it. */
  detailsVisibleUntil: string;
  items: EventOrderRow[];
  nextCursor?: string;
  total: number;
}

/** EventAnalytics.attendance. */
export interface EventAttendance {
  checkedIn: number;
  ticketsSold: number;
  /** Every current ticket type, in event order, zero-filled. */
  byTicketType: { ticketTypeId: string; name: string; checkedIn: number; ticketsSold: number }[];
}

export interface AnalyticsOverviewEvent {
  eventId: string;
  title: string;
  slug: string;
  status: EventStatus;
  startsAt: string;
  /** As AnalyticsEventSummary's: the zone for `startsAt`, and the state. Always sent; optional for older fixtures. */
  timeZone?: AustralianTimeZone;
  state?: StateCode;
  totals: AnalyticsTotals;
  /** With `compare=prevPeriod`. */
  previous?: AnalyticsTotals;
  /** Always sent; optional so older fixtures stay valid (absent means `sheltuh`). */
  ticketingMode?: TicketingMode;
  /**
   * External events only: ticket-link clicks in the range (and, with
   * `compare=prevPeriod`, `previous`). Absent for Sheltüh-ticketed events.
   */
  outboundClicks?: { total: number; unreliable: boolean; previous?: { total: number; unreliable: boolean } };
}

/** GET /api/organisers/me/analytics/overview?from&to&compare. */
export interface AnalyticsOverview {
  range: DateRange;
  viewsTrackedSince: string | null;
  totals: AnalyticsTotals;
  byDay: AnalyticsDay[];
  /**
   * Every one of the organiser's events (any status, activity or not):
   * upcoming soonest first, then past most recent first. At most 500.
   */
  events: AnalyticsOverviewEvent[];
  /** More than 500 events: the rest aren't listed (they're still in `totals`). */
  eventsTruncated: boolean;
  previous?: { range: DateRange; totals: AnalyticsTotals; byDay: AnalyticsDay[] };
  /**
   * Ticket-link clicks across all the organiser's external events (with
   * `previous` for `compare=prevPeriod`); null when they have no external
   * event. Always sent by the API; optional so older fixtures stay valid.
   */
  outboundClicks?: (OutboundClickStats & { previous?: OutboundClickStats }) | null;
  /**
   * Members following the organiser now: the exact number (the public
   * profile only shows it from 10). Always sent; optional so older fixtures stay valid.
   */
  followerCount?: number;
}

/** Optional query for the analytics routes. Defaults: an event's whole life (capped), or the last 30 days. */
export interface AnalyticsQuery {
  from?: string;
  to?: string;
  /** Also return the previous period of the same length. */
  compare?: "prevPeriod";
}

// ---------------------------------------------------------------------------
// Organiser dashboard summaries (docs/architecture.md, "Organiser dashboard summaries")
// ---------------------------------------------------------------------------

/**
 * Where one of the organiser's events stands, as the dashboard's pills and
 * filters show it (derived by the API, never stored):
 *
 * - `live`: published and not ended. Sheltüh-ticketed with tickets left, or
 *   any external event (sold elsewhere: never `sold_out`).
 * - `sold_out`: published, not ended, Sheltüh-ticketed, and every ticket type
 *   sold out (a tier waiting for the one above isn't sold out).
 * - `ended`: published, and its end time has passed.
 * - `in_review`: sent to Sheltüh's review queue (`pending_review`).
 * - `changes_needed`: Sheltüh rejected it (`rejected`; `rejectionReason` says why).
 * - `unpublished`: a draft that was live before and was taken down
 *   (`rejectionReason` has the admin's reason, if they gave one).
 * - `draft`: a draft that has never been live.
 */
export type OrganiserEventStage = "live" | "sold_out" | "ended" | "in_review" | "changes_needed" | "unpublished" | "draft";

/** The Events tab's filters: `live` = live + sold_out; `drafts` = draft + unpublished + in_review + changes_needed; `past` = ended. */
export const ORGANISER_EVENT_FILTERS = ["all", "live", "drafts", "past"] as const;
export type OrganiserEventFilter = (typeof ORGANISER_EVENT_FILTERS)[number];

/** How many of the organiser's events each filter (and each stage) holds. Every event counts in `all` and in exactly one other filter. */
export interface OrganiserEventCounts {
  all: number;
  live: number;
  drafts: number;
  past: number;
  byStage: Record<OrganiserEventStage, number>;
}

/**
 * One of the organiser's own events with its sales so far. No buyer data.
 * For an external event (`ticketingMode: "external"`) sales happen elsewhere:
 * `ticketsSold`, `capacity` and `grossCents` are 0, and `free` is its
 * "free entry" flag.
 */
export interface OrganiserEventSummary {
  eventId: string;
  title: string;
  /** The public page is /events/{slug} (only while it's live, sold out or ended). */
  slug: string;
  stage: OrganiserEventStage;
  startsAt: string;
  endsAt: string;
  /** Format `startsAt` / `endsAt` in this zone (lib/format.ts). */
  timeZone: AustralianTimeZone;
  state: StateCode;
  venueName: string;
  suburb: string;
  /** Same-origin, versioned path of the event's photo (as EventRecord.imageUrl); absent without one. */
  imageUrl?: string;
  imageFocus?: ImageFocus;
  ticketingMode: TicketingMode;
  /**
   * Sheltüh-ticketed: it has ticket types and all are free ("Free",
   * "A$0 · free"). External: the organiser marked entry free.
   */
  free: boolean;
  /** Tickets sold now, in people (a group ticket counts everyone it admits): EventRecord.ticketsSold added up. */
  ticketsSold: number;
  /** Tickets on sale in total, in people: every ticket type's quantity added up. */
  capacity: number;
  /**
   * What buyers have paid for the event so far, in cents: every `paid`
   * order, all time, booking fees they paid included, never Support Sheltüh,
   * less any partial refund (as analytics).
   * The analytics `grossCents` over the event's whole life.
   */
  grossCents: number;
  /**
   * The organiser's expected share before disputes: `grossCents` less
   * Sheltüh's booking fees (whoever paid them), both less any partial refund.
   * Not what Stripe pays out: a partial refund is shared in proportion here,
   * however it was split in Stripe, and a disputed payment isn't flagged. The
   * analytics `netCents` over the event's whole life.
   */
  netCents: number;
  /** `changes_needed` and `unpublished` only, when Sheltüh gave a reason. */
  rejectionReason?: string;
  /**
   * The Events tab only (GET …/events/summary), Sheltüh-ticketed events only:
   * tickets of paid orders (ticket codes: a group ticket is one, unlike
   * `ticketsSold`), how many are checked in, and how many were passed on
   * (transfers accepted). Counts only. Optional: absent on external events,
   * on the Overview, and from older servers.
   */
  attendance?: { tickets: number; checkedIn: number; transfers: number };
}

/** GET /api/organisers/me/events/summary?filter&cursor&limit. */
export interface OrganiserEventSummaryPage {
  /** The filter's events: those not ended soonest first, then ended ones most recent first. */
  items: OrganiserEventSummary[];
  nextCursor?: string;
  counts: OrganiserEventCounts;
}

/** One live (not ended) Sheltüh-ticketed event on the Overview's Performance panel. */
export interface OrganiserEventPerformance {
  eventId: string;
  title: string;
  stage: "live" | "sold_out";
  free: boolean;
  ticketsSold: number;
  capacity: number;
  /** All time, as OrganiserEventSummary.grossCents and netCents. */
  grossCents: number;
  netCents: number;
  /** Tickets sold in `thisWeek.range`, and in the 7 days before it (`paid` orders, as analytics counts them). */
  ticketsThisWeek: number;
  ticketsPreviousWeek: number;
  /**
   * (this week − previous week) ÷ previous week as a whole percentage
   * (rounded). Null when the previous week sold nothing: no meaningful
   * percentage.
   */
  deltaPct: number | null;
}

/** GET /api/organisers/me/overview. */
export interface OrganiserOverview {
  /** The last 7 Melbourne days, today included. */
  thisWeek: {
    range: DateRange;
    /** The analytics overview's `totals.ticketsSold` for the same range. */
    ticketsSold: number;
    /** The analytics overview's `totals.views` for the same range: a lower bound when `viewsUnreliable`. */
    views: number;
    viewsUnreliable: boolean;
    /** False when part of the week is before view counting began: `views` misses those days. */
    viewsComplete: boolean;
    /** Members who started following in the range and still follow: a count only, never who. */
    newFollowers: number;
  };
  /**
   * The banner's event: the soonest live (not sold out) Sheltüh-ticketed
   * event that hasn't started, has tickets left and has sold at least one.
   * Null otherwise (no banner).
   */
  highlight: OrganiserEventSummary | null;
  /** The next two live or sold-out events (any ticketing), soonest first. */
  upcoming: OrganiserEventSummary[];
  /** The Events tab's `drafts` count. */
  draftsCount: number;
  /** Live and sold-out Sheltüh-ticketed events, soonest first, at most 10. */
  performance: OrganiserEventPerformance[];
}

/** A shareable link that attributes views and orders to where it was posted. */
export interface TrackingLink {
  linkId: string;
  /** 8 characters from [2-9a-hjkmnp-z]; goes in the event URL as `?ref=`. */
  code: string;
  /** 1–40 characters, unique per event. */
  label: string;
  /** The event page URL carrying the code: `{site}/events/{slug}?ref={code}`. */
  url: string;
  createdAt: string;
  /** All-time numbers for this code (since the link was created). */
  views: number;
  orders: number;
  ticketsSold: number;
  grossCents: number;
}

/** POST /api/organisers/me/events/{eventId}/tracking-links. */
export interface CreateTrackingLinkInput {
  label: string;
}

/** Most tracking links per event. */
export const MAX_TRACKING_LINKS_PER_EVENT = 20;

// ---------------------------------------------------------------------------
// Check-in at the door (docs/architecture.md, "Check-in")
// ---------------------------------------------------------------------------

/**
 * What a scan means for the person at the door:
 * - `admitted`: let them in (the ticket is now checked in).
 * - `already_checked_in`: this ticket was checked in before, at `checkedInAt`. Re-entry is refused.
 * - `not_admissible`: the ticket is void (its order isn't paid, e.g. refunded).
 * - `other_event`: a ticket for another of the organiser's events (`otherEventTitle`).
 * - `invalid`: not a ticket for any of the organiser's events (or not a ticket code at all).
 * - `transferred`: the ticket was sent to someone else, so this code no longer works (the recipient has their own).
 */
export type CheckInOutcome = "admitted" | "already_checked_in" | "invalid" | "not_admissible" | "other_event" | "transferred";

/** POST /api/organisers/me/events/{eventId}/check-ins. */
export interface CheckInInput {
  /** What was scanned or typed: `XXXX-XXXX` or `SH1:XXXX-XXXX`, any case, surrounding whitespace ignored. */
  code: string;
  /** A fresh uuid per scan, reused for retries of that scan: a retry gets the original result back. */
  requestId: string;
}

/** About the scanned ticket. Never the buyer's name or email, or the order. */
export interface CheckInTicket {
  ticketTypeName: string;
  /** Its place in its order ("ticket 2 of 3"), in the same order as the ticket email. */
  ticketNumber: number;
  ticketCount: number;
  /** The code's last four characters. */
  codeLast4: string;
  /** The ticket's seat, for a seated event (lib/seating/format.ts says it). */
  seat?: TicketSeat;
}

/**
 * The outcome of a scan (always HTTP 200: any HTTP error means the ticket
 * couldn't be verified, and nothing was marked). An `invalid` result carries
 * nothing else: `{"outcome":"invalid"}`.
 */
export interface CheckInResult {
  outcome: CheckInOutcome;
  /**
   * The admission to pass to undo (an opaque id). `admitted`: this check-in.
   * `already_checked_in`: the ticket's current check-in, so the door can
   * offer undo right away; absent when there's none to undo (e.g. a replayed
   * request whose admission was undone since). Never set for other outcomes.
   */
  checkInId?: string;
  /** Every outcome but `invalid`. */
  ticket?: CheckInTicket;
  /** `admitted`: now. `already_checked_in`: when it was first checked in. ISO 8601. */
  checkedInAt?: string;
  /** `other_event` only. */
  otherEventTitle?: string;
}

/** An undo reason's length, in characters (code points, `Array.from(reason).length`), after trimming. */
export const MIN_UNDO_REASON_LENGTH = 3;
export const MAX_UNDO_REASON_LENGTH = 200;

/** POST /api/organisers/me/events/{eventId}/check-ins/{checkInId}/undo. */
export interface UndoCheckInInput {
  /** Why (MIN_UNDO_REASON_LENGTH–MAX_UNDO_REASON_LENGTH characters). Kept in the check-in log. */
  reason: string;
}

/**
 * - `undone`: the ticket is no longer checked in.
 * - `not_checked_in`: it already wasn't (undone before).
 * - `superseded`: it was undone and checked in again since; undo the newer check-in instead.
 */
export type UndoCheckInOutcome = "undone" | "not_checked_in" | "superseded";

export interface UndoCheckInResult {
  outcome: UndoCheckInOutcome;
  /** `undone` only: the log entry recording the undo. */
  checkInId?: string;
  ticket: { ticketTypeName: string; codeLast4: string };
}

/** One entry in the check-in log, newest first. */
export interface CheckInLogEntry {
  /** An opaque id (a uuid); for an undoable admission, the id undo takes. */
  checkInId: string;
  result: CheckInOutcome | "undone";
  /** ISO 8601. */
  at: string;
  /** Null for `invalid` (the scanned text is never stored). */
  codeLast4: string | null;
  ticketTypeName: string | null;
  /** `other_event` only. */
  otherEventTitle?: string;
  /** `undone` only. */
  reason?: string;
  /**
   * The ticket's seat (lib/seating/format.ts says it), for a ticket of this
   * event that has one; absent for general admission, `invalid` and
   * `other_event` entries, and once a refund has freed the seat.
   */
  seat?: TicketSeat;
  /** An `admitted` entry that is the ticket's current check-in, so it can be undone. */
  undoable: boolean;
}

/** GET /api/organisers/me/events/{eventId}/check-ins. */
export interface CheckInSummary {
  /**
   * `timeZone` and `state`: the zone to show the times in, and the state for
   * its label. Always sent; optional so older fixtures stay valid (absent: Melbourne).
   */
  event: {
    eventId: string;
    title: string;
    startsAt: string;
    endsAt: string;
    timeZone?: AustralianTimeZone;
    state?: StateCode;
  };
  /** Tickets of paid orders checked in. */
  checkedIn: number;
  /** Tickets in paid orders. */
  ticketsSold: number;
  /** Sum of the ticket types' quantities on sale. */
  capacity: number;
  /** Every current ticket type, in event order. */
  byTicketType: { ticketTypeId: string; name: string; checkedIn: number; ticketsSold: number; capacity: number }[];
  /** The newest 20 log entries. */
  recent: CheckInLogEntry[];
}

// ---------------------------------------------------------------------------
// Following organisers
// ---------------------------------------------------------------------------

/** GET/POST /api/organisers/{organiserId}/follow (the caller's own follow). */
export interface FollowStatus {
  following: boolean;
  /** Emailed when the organiser publishes a new event (at most one email a day per organiser). False when not following. */
  notifyNewEvents: boolean;
}

/** POST /api/organisers/{organiserId}/follow. */
export interface FollowInput {
  /** Chosen when following (left out: off); sending it again changes it. Must be a boolean if sent. */
  notifyNewEvents?: boolean;
}

/**
 * GET /api/me: the signed-in member's own account summary (verified email
 * required; never cached). `upcomingCount` is how many published events that
 * haven't started yet they hold a ticket for: events with a `paid` order (free
 * tickets included; a partly refunded order stays paid) whose buyer email
 * equals theirs, ignoring case. Several orders, or a group order, for one
 * event count once.
 */
export interface AccountSummary {
  /** Their username (docs/architecture.md, "Usernames"), without "@". Absent: none set. */
  username?: string;
  /**
   * ISO 8601: when the username can next be set or changed, only while that
   * has to wait (30 days after the latest claim, or after an admin removed
   * it). Absent: it can be changed now (no claim yet, within 24 hours of the
   * first claim, or the 30 days have passed). Clearing doesn't reset it.
   */
  usernameChangeableAt?: string;
  upcomingCount: number;
}

/**
 * Which list a My tickets card is in (GET /api/me/tickets). `upcoming`: the
 * caller still holds a ticket of it and its event hasn't ended (in progress
 * included; an unlisted event too, shown as no longer listed). `past`:
 * everything else (ended, refunded, every ticket sent away, a void received
 * ticket).
 */
export type MyTicketSection = "upcoming" | "past";

/**
 * What every My tickets card has. The event's details are public ones, sent
 * only while it's published (`eventListed`), on every card, valid or not (a
 * past or void card too, unlike the ticket and received pages); unset
 * otherwise.
 */
interface MyTicketEventFields {
  section: MyTicketSection;
  /** An order: the event's title when it was placed (as on its ticket page). A received ticket: the event's title. */
  eventTitle: string;
  eventListed: boolean;
  eventSlug?: string;
  eventStartsAt?: string;
  eventEndsAt?: string;
  /** Sent with the times (as CustomerOrder's). */
  eventTimeZone?: AustralianTimeZone;
  eventState?: StateCode;
  venueName?: string;
  suburb?: string;
  imageUrl?: string;
  imageFocus?: ImageFocus;
}

/**
 * An order the caller bought: a `paid`, `refunded` or
 * `oversold_refund_required` order whose buyer email is the caller's
 * verified email (ignoring case; the exact address). Its page is
 * `/checkout/success?session_id={orderId}`. Never its codes, buyer name or
 * email, Stripe ids or fee split.
 */
export interface MyTicketOrderItem extends MyTicketEventFields {
  kind: "order";
  orderId: string;
  status: "paid" | "refunded" | "oversold_refund_required";
  /** As CustomerOrder.refundReason: set only for `refunded` and `oversold_refund_required`. */
  refundReason?: "oversold" | "refunded";
  /** What the buyer paid, all-inclusive. */
  totalCents: number;
  /** The order's tickets (one per person, a group's included); 0 when none were ever issued (oversold). */
  ticketCount: number;
  /** Tickets of it the caller still holds (not sent to someone who accepted them); 0 unless the order is paid. */
  heldCount: number;
  /** Held tickets on offer to someone (an offer in progress that hasn't expired). */
  pendingCount: number;
  /** Held tickets checked in at the door. */
  checkedInCount: number;
  /** The ticket type's name when all its tickets are of one type; unset otherwise (and with no tickets). */
  ticketTypeName?: string;
}

/**
 * A ticket someone sent the caller and they accepted (by their account). Its
 * page is `/tickets/received/{transferId}`. Nothing from the sender's order:
 * no order id or reference, buyer, amounts or other tickets; and no code.
 */
export interface MyTicketReceivedItem extends MyTicketEventFields {
  kind: "received";
  transferId: string;
  /** The transfer's reference ("#1A2B3C4D"), never the order's. */
  reference: string;
  /** As ReceivedTicket.status: `void` once the order it came from was refunded, or it was sent on. */
  status: "valid" | "void";
  fromName: string;
  holderName: string;
  acceptedAt: string;
  ticketTypeName: string;
  /** Only while `valid`, once it's been checked in. */
  checkedInAt?: string;
}

export type MyTicketItem = MyTicketOrderItem | MyTicketReceivedItem;

/**
 * GET /api/me/tickets?cursor&limit: one page of the caller's My tickets
 * (verified email required; never cached), one card per order or received
 * ticket. Upcoming cards first, by the event's start, soonest first; then
 * past ones, by the event's end, newest first: a refunded or sent-away card
 * of an event that's still to come is past too, and sorts first. `counts`
 * are the caller's whole lists, on every page (an empty one too). Not AccountSummary.upcomingCount (distinct published
 * events not started yet): `counts.upcoming` is cards whose event hasn't ended.
 */
export interface MyTicketsPage {
  items: MyTicketItem[];
  nextCursor?: string;
  counts: { upcoming: number; past: number };
}

/** POST /api/me/username/check {username}: whether the caller could have that username. */
export interface UsernameCheck {
  /** The name as it would be stored (normalised: "@Latte" is "latte"). */
  username: string;
  /** False when it (or a lookalike of it) is someone's, or was released in the last 30 days (by anyone, the caller included). */
  available: boolean;
  /** It's (a spelling of) the caller's current username. */
  yours?: boolean;
}

/**
 * GET /api/me/account-deletion: what deleting the caller's account would do
 * (docs/architecture.md, "Account deletion"). `mode`: `delete` (they can,
 * with DELETE /api/me), `host` (an organiser with a Stripe account or any
 * event: support deletes it), `support` (our support team closes it for
 * another reason, which is never said: lib/account-deletion.ts
 * SUPPORT_CLOSES_ACCOUNT is all the page shows) or `admin` (never
 * self-deleted). `recentSignIn`:
 * this session signed in within lib/account-deletion.ts
 * RECENT_SIGN_IN_MINUTES, so DELETE /api/me won't answer 403
 * `recent_sign_in_required` for that reason. `upcoming`: distinct events
 * not ended yet they hold tickets for, bought (by their verified email) and
 * received (accepted transfers): those tickets keep working after a
 * deletion, and their QR codes are in that email. `withdrawsBuyerDetails`:
 * the account's email is confirmed, so a deletion also withdraws the name and
 * email from orders bought with that exact address and the waitlist places
 * joined with it (private.delete_account's rule); false, it reaches nothing
 * by address (lib/account-deletion.ts keptAfterDeletion words both). `host`
 * only in host mode: the organiser's name, and when the account's open
 * deletion request was made (ISO 8601; null: none open), as POST
 * /api/me/account-deletion answers it. `requestedAt`: that same time (or
 * null) in every mode, so an account whose host page support has already
 * closed (now `delete` mode) still sees its open request and can cancel it.
 * Always sent by this server; optional only for a server from before it.
 */
export interface AccountDeletionState {
  mode: AccountDeletionMode;
  recentSignIn: boolean;
  withdrawsBuyerDetails: boolean;
  upcoming: { bought: number; received: number };
  host?: { name: string; requestedAt: string | null };
  requestedAt?: string | null;
}

export type AccountDeletionMode = "delete" | "host" | "support" | "admin";

/**
 * A host's request to have their account deleted (docs/architecture.md,
 * "Account deletion", "Host requests"): the 200 of POST
 * /api/me/account-deletion (`requestedAt`: when the open request was made,
 * ISO 8601; asking again answers the same one) and of POST
 * /api/me/account-deletion/cancel (`requestedAt` null: none open now). Support
 * replies within lib/account-deletion.ts HOST_REPLY_DAYS of `requestedAt`
 * about closing the host page and the account.
 */
export interface AccountDeletionRequestState {
  requestedAt: string | null;
}

/**
 * POST /api/me/account-deletion's error `code`s: 409 `delete_instead` (not a
 * host: DELETE /api/me deletes it straight away) or `admin_account`; 503
 * `try_again` (with Retry-After: nothing was changed) or
 * `account_deletion_unavailable` (as DELETE /api/me). A 429 has no code.
 * POST /api/me/account-deletion/cancel answers only the two 503s.
 */
export type AccountDeletionRequestErrorCode = "delete_instead" | "admin_account" | "try_again" | "account_deletion_unavailable";

/**
 * DELETE /api/me's body: the word lib/account-deletion.ts DELETE_ACCOUNT_CONFIRM, exactly.
 * `appleAuthorizationCode` (optional, the app on iOS for an account that signs in with
 * Apple): the `authorizationCode` of a fresh Sign in with Apple, sent as Apple gave it
 * (single use, good for 5 minutes). After the deletion the server revokes the app's Apple
 * authorisation with it, best effort: it never changes a deletion's answer, except
 * that a malformed one is a 400 `invalid_apple_authorization_code`. Omit it otherwise
 * (never null).
 */
export interface DeleteAccountInput {
  confirm: "DELETE";
  appleAuthorizationCode?: string;
}

/**
 * DELETE /api/me's error `code`s: 400 `confirm_required`, or
 * `invalid_apple_authorization_code` (fieldErrors.appleAuthorizationCode); 403
 * `recent_sign_in_required` (sign in again on this device first); 409
 * `host_account` / `admin_account` / `needs_support` (our support team
 * closes this account; the answer never says why); 503 `try_again` (with Retry-After:
 * nothing was changed) or `account_deletion_unavailable` (this server can't
 * delete accounts yet, GET /api/me/account-deletion included: say to contact
 * support; nothing was changed).
 */
export type DeleteAccountErrorCode =
  | "confirm_required"
  | "invalid_apple_authorization_code"
  | "recent_sign_in_required"
  | "host_account"
  | "admin_account"
  | "needs_support"
  | "try_again"
  | "account_deletion_unavailable";

/** One entry of GET /api/me/following. */
export interface FollowedOrganiser {
  organiserId: string;
  displayName: string;
  notifyNewEvents: boolean;
  followedAt: string;
}

/**
 * GET /api/me/following/ids: ids of the approved organisers the caller
 * follows, most recently followed first (as GET /me/following), at most 500.
 */
export interface FollowingIds {
  organiserIds: string[];
}

/** POST /api/follows/unsubscribe {token}: the emailed link's token is the credential. */
export interface UnsubscribeFollowResult {
  status: "unsubscribed";
  /** Still following: only the emails stop. */
  organiserName?: string;
}

// ---------------------------------------------------------------------------
// Reserved seating (docs/architecture.md, "Reserved seating")
// ---------------------------------------------------------------------------

/**
 * How long a card checkout can be paid for, from when it starts: 15 minutes
 * (lib/checkout-window.ts, where it's documented). docs/architecture.md,
 * "Checkout pay deadline".
 */
export { CHECKOUT_PAY_MINUTES } from "@/lib/checkout-window";

/**
 * Seat holds. The buyer is told `stripeMinutes`: the
 * time to pay, CHECKOUT_PAY_MINUTES (the name is older than the pay
 * deadline: Stripe's own session now outlasts it). The seats stay held
 * `holdMinutes`, a buffer after the deadline for a payment made at the last
 * moment to be confirmed; the server releases them at the deadline anyway
 * (seconds after it on the payment page, within the sweeper's 2 minutes
 * otherwise), so they only lapse by themselves if both of those failed.
 */
export const SEAT_HOLD = { holdMinutes: CHECKOUT_HOLD_MINUTES, stripeMinutes: CHECKOUT_PAY_MINUTES } as const;

/**
 * GET /api/events/{eventId}/seat-map[?v=version]. Public once the event is
 * published (cached for a long time when `v` is the current version); before
 * that, the owning organiser or an admin only (bearer token).
 */
export interface SeatMapRecord {
  eventId: string;
  version: number;
  seatCount: number;
  /** The map, as validated and stored: sections → rows → seats, stage, focus point. */
  template: SeatMapTemplate;
}

/**
 * GET /api/events/{eventId}/seat-availability (published events). `unavailable`
 * is the bitmap (lib/seating/availability.ts) by seat position for map
 * `version`: sold, held and blocked look the same. Cached 5 seconds.
 */
export interface SeatAvailability {
  eventId: string;
  version: number;
  seatCount: number;
  unavailable: string;
}

/** The `seats` part of POST /api/events/{eventId}/checkout. */
export interface CheckoutSeatsInput {
  /** The map version the seats were chosen on (a different one is a 409, fieldErrors.seatMapVersion). */
  mapVersion: number;
  /** 1 to 10 seat ids. General admission lines (`lineItems`) don't count towards the 10. */
  seatIds: string[];
}

/**
 * Extra body fields of a seated checkout's error responses, besides `error`
 * and `fieldErrors`:
 * - 409 (fieldErrors.seats): `seatIds`, the seats that were taken (remove them
 *   and let the buyer choose again).
 * - 409 `seat_map_changed` (fieldErrors.seatMapVersion): the map was replaced; reload it.
 * - 429 (`hold_cap`: too many seats held for the event right now; `rate_limited`:
 *   too many checkouts for it in 10 minutes; `client_rate_limited`: too many
 *   checkouts from this connection in 10 minutes, for this event or in all;
 *   fieldErrors.seats): `seatIds`, the seats asked for (none were held).
 * - 409 from POST /api/orders/confirm when a guest's seats went before they
 *   confirmed (`code: "seats_taken"`): `seats` (their labels) and `eventSlug`.
 */
/**
 * A checkout's error `code` (POST /events/{eventId}/checkout; docs/architecture.md, "Checkout idempotency"):
 * - `checkout_in_progress` (409): the same attempt is still being set up; retry after `retryAfterSeconds`
 *   (also the Retry-After header) with the same Idempotency-Key.
 * - `checkout_expired` (409): this attempt's checkout ended (cancelled, failed or its session expired): start a
 *   new checkout (a new key).
 * - `checkout_completed` (409; a free order only once refunded): this attempt's order was paid (its message says whether it was then refunded,
 *   or is being refunded because the tickets sold out first).
 * - `checkout_other_client` (409): the key belongs to a checkout started from another connection (a member's free
 *   order: from another account, or signed out); nothing about it is returned. Start a new checkout (a new key).
 * - `idempotency_key_reused` (422): the key was used for a different basket, buyer or event.
 * - `invalid_idempotency_key` (400): the Idempotency-Key header isn't a random (version 4) UUID.
 * - `client_rate_limited` (429): this client started too many checkouts, or already holds a lot of tickets in
 *   checkouts for this event (general admission holds); `rate_limited` (429, seated only): too
 *   many seat holds for the event (a seated checkout also has `hold_cap`). General admission has no event-wide
 *   refusal: past its threshold the server only alerts.
 * - `tickets_held` (409, general admission lines): enough tickets are unsold, but not beside other people's
 *   checkouts (each holds its tickets for up to 20 minutes, SEAT_HOLD.holdMinutes). The message says whether to
 *   choose fewer or try again in a few minutes; a plain 409 without a code is sold out. Also from
 *   POST /api/orders/confirm, for a guest's free booking: nothing was issued, and the same link can be tried again.
 * - `ticket_locked` (409): a ticket type isn't on sale yet (it opens after the one above it). Like `tickets_held`, the
 *   page's copy of what's on sale is out of date: read the event again (getPublicEventBySlug `fresh`).
 * - `payment_provider_unavailable` (503): Stripe didn't answer; retry with the same key. Also GET
 *   /orders/by-session/{id}/payment and POST …/cancel (nothing was changed): ask again in a moment.
 * - `account_rate_limited` (429, app checkouts only: `paymentUi`): the signed-in account started too many app
 *   checkouts this hour; wait for Retry-After.
 * - `account_declines_limited` (429, app checkouts only): too many card payments were declined on the account
 *   today; no new app checkout until Retry-After.
 * - `auth_unavailable` (503, free only): the sign-in sent couldn't be checked; retry with the same key.
 * - `promo_code_invalid` (409, with `fieldErrors.promoCode`): the promo code can't be used for this basket
 *   (CheckoutPromoInput). Nothing was created: take the code off, show the new total and start a new checkout.
 * - `promo_code_free_tickets_alone` (400, with `fieldErrors.promoCode`): the code makes some of the tickets free,
 *   and the order still has something to pay. Nothing was created: the free tickets have to be booked on their own.
 * - `promo_code_busy` (409, with `fieldErrors.promoCode`): this connection's unpaid checkouts hold their share of
 *   the code's uses. Nothing was created: the code is good, so keep it and try again in a few minutes. Also from
 *   POST /api/orders/confirm (409, no fieldErrors), while the code of a guest's free booking has no use left:
 *   nothing was issued, and the same link can be tried again.
 */
export type CheckoutErrorCode =
  | "checkout_in_progress"
  | "checkout_expired"
  | "checkout_completed"
  | "checkout_other_client"
  | "idempotency_key_reused"
  | "invalid_idempotency_key"
  | "client_rate_limited"
  | "rate_limited"
  | "tickets_held"
  | "ticket_locked"
  | "payment_provider_unavailable"
  | "account_rate_limited"
  | "account_declines_limited"
  | "auth_unavailable"
  | "promo_code_invalid"
  | "promo_code_busy"
  | "promo_code_free_tickets_alone";

export interface SeatErrorDetails {
  /** A seat code, or (seated paid checkout) one of the attempt's own CheckoutErrorCode values. */
  code?: "seats_unavailable" | "hold_cap" | "rate_limited" | "client_rate_limited" | "seat_map_changed" | "seats_taken" | CheckoutErrorCode;
  seatIds?: string[];
  seats?: TicketSeat[];
  eventSlug?: string;
}

/**
 * POST /api/orders/by-session/{orderId}/cancel: the buyer left the payment
 * page (Back from /checkout/pay, or a hosted session's cancel_url,
 * /checkout/cancelled?order={orderId}).
 * - `released`: nothing was charged; the order is cancelled and its seats are
 *   free again (also when that had already happened).
 * - `paid`: it's paid already (show /checkout/success?session_id={orderId}).
 * - `processing`: Stripe already has the payment (or is confirming it); the
 *   confirmation page will show the result.
 */
export interface CancelOrderResult {
  status: "released" | "paid" | "processing";
  /** The event's slug, for "Choose seats again" (unset if the event is gone). */
  eventSlug?: string;
  eventTitle: string;
}

/** PUT /api/admin/events/{eventId}/seat-map. */
export interface AdminSeatMapInput {
  template: SeatMapTemplate;
  /** 1–500 characters, logged (the organiser sees it). */
  reason: string;
}

// ---------------------------------------------------------------------------
// Account invites (docs/architecture.md, "Account invites")
// ---------------------------------------------------------------------------

/** `organiser`: comes with an organiser, approved when accepted. `member`: an account only. */
export type InviteKind = "organiser" | "member";

/**
 * `expired`: the link's 14 days have passed (also before anything has
 * marked it). Only `pending` invites can be accepted or revoked; `pending`
 * and `expired` ones can be resent.
 */
export type InviteStatus = "pending" | "accepted" | "revoked" | "expired";

/** An invite as admins see it (GET /api/admin/invites). Never the link or its token. */
export interface AdminInviteRecord {
  inviteId: string;
  kind: InviteKind;
  /** As the admin typed it. */
  email: string;
  status: InviteStatus;
  /** An organiser invite's organiser name. */
  organiserName?: string;
  /** The inviting admin's account id (unset once that account is deleted). */
  invitedBy?: string;
  createdAt: string;
  /** When the current link stops working. */
  expiresAt: string;
  /** When the email was last sent (or attempted). */
  lastSentAt?: string;
  /** Set when the last send failed: resend it. */
  lastSendFailedAt?: string;
  /** Emails sent for this invite, the first included. */
  sendCount: number;
  acceptedAt?: string;
  /** The organiser an accepted organiser invite created. */
  acceptedOrganiserId?: string;
  revokedAt?: string;
}

/**
 * POST /api/admin/invites. `consent` must be true: the person asked to be
 * invited (Spam Act 2003). `organiser`: required for an organiser invite
 * (the application's fields and rules, the bio included; fieldErrors are
 * `organiser.<field>`), refused for a member invite.
 */
export interface AdminCreateInviteInput {
  kind: InviteKind;
  email: string;
  consent: true;
  organiser?: AdminCreateOrganiserInput;
}

/** POST /api/admin/invites (201) and …/{inviteId}/resend (200). `emailSent: false`: saved, but the email failed; resend it. */
export interface AdminInviteSendResult {
  invite: AdminInviteRecord;
  emailSent: boolean;
}

/** POST /api/invites/view {token}: what the invite page shows before anything is pressed. */
export interface InviteView {
  kind: InviteKind;
  /** "m***@example.com": the invite's address. */
  maskedEmail: string;
  organiserName?: string;
  expiresAt: string;
  /**
   * `existing`: the address already has a confirmed account, so the person
   * signs in instead of creating one. `unconfirmed`: it has only an account
   * that was never confirmed (perhaps registered by someone else). "Create
   * account" still works when `passwordSetup` is true (the server replaces
   * that account); otherwise, or when account-link answers 503, send them to
   * the password reset (`/forgot-password`), never the ordinary sign-up:
   * resetting confirms the address and replaces whatever password it had.
   * `new`: no account yet.
   */
  account: "new" | "existing" | "unconfirmed";
  /**
   * Whether "Create account" with a password works here (the server can
   * issue the sign-up token). false: send them to the ordinary sign-up
   * (`/signup?next=/invite`), or the password reset for `unconfirmed`;
   * acceptance works the same once they're verified.
   */
  passwordSetup: boolean;
}

/** POST /api/invites/account-link {token}: the sign-up token's hash, for `verifyOtp({token_hash, type: "invite"})`. */
export interface InviteAccountLink {
  tokenHash: string;
}

/** GET /api/invites/me: the pending invite for the caller's verified email. */
export interface MyInvite {
  inviteId: string;
  kind: InviteKind;
  organiserName?: string;
  expiresAt: string;
}

/** POST /api/invites/accept {inviteId}. `organiserId`: the organiser created (organiser invites). */
export interface AcceptInviteResult {
  kind: InviteKind;
  organiserId?: string;
}

// ---------------------------------------------------------------------------
// Organiser links (docs/architecture.md, "Organiser links")
// ---------------------------------------------------------------------------

/**
 * An organiser link's state: `active` (unused, can still be used), `used`
 * (someone joined with it), `cancelled` (by an admin, or because whoever made
 * it is no longer an admin) or `expired` (unused for 7 days).
 */
export type OrganiserLinkStatus = "active" | "used" | "cancelled" | "expired";

/** An organiser link as admins see it (GET /api/admin/organiser-links). Never the link or its token. */
export interface AdminOrganiserLinkRecord {
  linkId: string;
  status: OrganiserLinkStatus;
  createdAt: string;
  /** The admin who made it (unset once that account is deleted). */
  createdBy?: string;
  /** That admin's sign-in email, while their account exists. */
  createdByEmail?: string;
  /** When it stops working (or stopped). */
  expiresAt: string;
  usedAt?: string;
  /** The organiser it created or approved, while it exists. */
  organiserId?: string;
  /** That organiser's current name. */
  organiserName?: string;
  cancelledAt?: string;
}

/**
 * POST /api/admin/organiser-links (201): the new link and its URL, shown this
 * once (only the token's hash is stored, so it can't be shown again).
 */
export interface AdminOrganiserLinkCreated {
  link: AdminOrganiserLinkRecord;
  /** `${siteUrl}/organisers/join#token=…`. */
  url: string;
}

/** POST /api/organiser-links/view {token}: the link can be used, until `expiresAt`. */
export interface OrganiserLinkView {
  expiresAt: string;
}

/**
 * POST /api/organiser-links/join. `displayName` and `categories`: the new
 * organiser's (the application's rules), needed only when the account has
 * no organiser; a pending application is approved as it was submitted.
 */
export interface OrganiserLinkJoinInput {
  token: string;
  displayName?: string;
  categories?: EventCategory[];
}

/** POST /api/organiser-links/join (200): the caller's organiser, approved. */
export interface OrganiserLinkJoinResult {
  organiserId: string;
  displayName: string;
}

/** The emails an admin can send by hand from /admin/emails/send (lib/server/admin-email-templates.ts). */
export type AdminEmailTemplateId = "organiser-meeting" | "organiser-next-steps" | "organiser-beyond-tickets";

/** One plain-text field of a hand-sent email. fieldErrors key it as `fields.<name>`. */
export interface AdminEmailTemplateField {
  name: string;
  label: string;
  required: boolean;
  maxLength: number;
}

/** GET /api/admin/email-templates: one template's metadata (what the form shows). */
export interface AdminEmailTemplate {
  id: AdminEmailTemplateId;
  label: string;
  description: string;
  fields: AdminEmailTemplateField[];
}

/**
 * POST /api/admin/email-templates/preview and …/send. `to`: one plain
 * address. `fields`: the template's fields by name, plain text (trimmed;
 * control characters refused). fieldErrors: `templateId`, `to`, `fields.<name>`.
 */
export interface AdminEmailTemplateInput {
  templateId: string;
  to: string;
  fields: Record<string, string>;
}

/** POST /api/admin/email-templates/preview: the email as it would be sent (inline images as data URLs). */
export interface AdminEmailPreview {
  subject: string;
  html: string;
  text: string;
}

/** POST /api/admin/email-templates/send: sent once, now. */
export interface AdminEmailSendResult {
  sent: true;
  to: string;
  subject: string;
}

/** The event editor's draft, as created or updated (lib/api/events.ts createEventDraft / updateEventDraft). */
export interface EventInput {
  title: string;
  description: string;
  category: EventCategory;
  venueName: string;
  venueAddress: string;
  /**
   * With `state` and `timeZone`: a suburb or locality in that state, as
   * lib/location.ts findLocality finds it with the state after it (the name
   * alone, or the `Locality.name` the API returned, such as "Richmond NSW").
   * It's saved as the locality's display name. Not one in the state:
   * ApiError 400 fieldErrors.suburb ("We couldn't find that suburb in WA.",
   * with "Did you mean …?" when there's a near spelling). Without them, saved
   * as typed (older clients).
   */
  suburb: string;
  /**
   * The event's state or territory (lib/time-zones.ts STATE_CODES), sent
   * together with `timeZone` or not at all; one without the other is
   * ApiError 400 (fieldErrors on the missing one). Neither: Melbourne when
   * creating (VIC, Australia/Melbourne); when editing, the stored state and
   * zone are kept, and `start` / `end` are read in the stored zone. Not one
   * of the codes: 400 fieldErrors.state.
   */
  state?: StateCode;
  /**
   * The zone `start` and `end` are local to: one of ZONES_BY_STATE[state]
   * (defaultTimeZone(state, suburb) is the likely one), else ApiError 400
   * fieldErrors.timeZone. Sent with `state` (see there).
   */
  timeZone?: AustralianTimeZone;
  /**
   * Local to the event's zone (`timeZone`, else the stored or default one).
   * A time the zone skips (the clocks go forward: 2:30 am on the first Sunday
   * of October in Sydney) is ApiError 400 fieldErrors.start / .end; a time it
   * has twice (the clocks go back) is the earlier one.
   */
  start: { date: string; time: string };
  end: { date: string; time: string };
  /** At least one for a Sheltüh-ticketed event; must be empty for an external one. */
  ticketTypes: TicketTypeInput[];
  /**
   * Where tickets are sold. Absent: `sheltuh` when creating; when editing,
   * the stored ticketing is kept (and its link and free flag, unless sent).
   * Once the event has been
   * approved (`EventRecord.ticketingLocked`), changing it or the link is
   * ApiError 409 with fieldErrors on the changed field; only an admin can.
   */
  ticketingMode?: TicketingMode;
  /**
   * `external`: required, the ticket page's https address (no IP address,
   * port, username/password, localhost or link shortener; checked with
   * lib/ticketing.ts checkExternalTicketUrl, whose messages the API returns
   * as fieldErrors.externalTicketUrl). `sheltuh`: absent, null or "".
   */
  externalTicketUrl?: string | null;
  /** `external` only: entry is free. Absent or false for `sheltuh`. */
  externalFree?: boolean;
  /**
   * `external`, not free: the optional "price from" in whole AUD cents
   * (1 to 1,000,000), the organiser's own price. Absent or null: none
   * (an edit that sends `ticketingMode` clears it; one without keeps the
   * stored price). Sent with `sheltuh` or `externalFree`, or out of range:
   * ApiError 400, fieldErrors.externalPriceFromCents.
   */
  externalPriceFromCents?: number | null;
  /**
   * The refund policy (lib/refund-policy.ts). Absent (or null):
   * `no_change_of_mind` when creating; when editing, the stored policy and
   * days are kept. Any other value: ApiError 400, fieldErrors.refundPolicy.
   * Making the policy of an event with pending or paid orders less generous
   * is ApiError 409 (isRefundPolicyTightenedError).
   */
  refundPolicy?: RefundPolicy;
  /**
   * `days_before`: required, a whole number from 1 to 30 (MIN_REFUND_DAYS,
   * MAX_REFUND_DAYS), else ApiError 400 fieldErrors.refundDays.
   * `no_change_of_mind`: absent or null (the stored days are cleared); a
   * number is a 400 fieldErrors.refundDays. Sent without `refundPolicy`: 400
   * fieldErrors.refundPolicy.
   */
  refundDays?: number | null;
  /**
   * The venue's location (VenueLocationInput: a Google place from
   * lib/api/places.ts, with the organiser's pin once they've checked it, or
   * a manual pin). Absent: kept as stored when editing, none when creating.
   * null: cleared. Publishing or submitting needs a pin (`location_required`).
   */
  location?: VenueLocationInput | null;
  /**
   * The "Before you go" rows (lib/before-you-go.ts: validateBeforeYouGo checks
   * them as the API does; normaliseBeforeYouGo cleans them). Absent: none when
   * creating; when editing, the stored rows are kept. null, [] or all-blank
   * rows: cleared. Each label and value is cleaned (NFC, whitespace runs to
   * one space, trimmed); rows with both blank are dropped; then at most 5
   * rows, labels 1–20 and values 1–80 characters, a row with only one of the
   * two refused, no links, web or email addresses and no control, invisible
   * or text-direction characters: ApiError 400 fieldErrors.beforeYouGo
   * otherwise ("Row 2 needs a label and a value."; rows numbered from 1 as
   * sent). Stored as plain text (HTML is kept as typed, never rendered).
   */
  beforeYouGo?: BeforeYouGoItem[] | null;
  /**
   * The line on every ticket (lib/ticket-note.ts: validateTicketNote checks it
   * as the API does). Absent: none when creating; when editing, the stored
   * line is kept. null, "" or blank text: cleared. Cleaned (NFC, whitespace
   * runs to one space, trimmed), then 1–60 characters, no links, web or email
   * addresses and no control, invisible or text-direction characters:
   * ApiError 400 fieldErrors.ticketNote otherwise. Plain text, shown only to
   * ticket holders, never on the public event.
   */
  ticketNote?: string | null;
  /**
   * Last entry, local to the event's zone like `start` and `end`
   * (lib/last-entry.ts lastEntryInput works out the date from a time). Absent:
   * none when creating; when editing, the stored one is kept while the new
   * start and end still hold it (cleared otherwise). null: cleared. A time the
   * zone skips is ApiError 400 fieldErrors.lastEntry, as is one before the
   * start or at or after the end ("Last entry must be between the start and
   * the end.").
   */
  lastEntry?: { date: string; time: string } | null;
  /**
   * The age restriction (lib/age-restriction.ts AGE_RESTRICTIONS). Absent:
   * none when creating; when editing, the stored one is kept. null: cleared.
   * Anything else: ApiError 400 fieldErrors.ageRestriction. Making it stricter
   * on an event with orders that are paid or can still be paid: ApiError 409
   * `code: "age_restriction_tightened"`, fieldErrors.ageRestriction.
   */
  ageRestriction?: AgeRestriction | null;
  /**
   * The sections (lib/event-sections.ts: validateEventSections checks them as
   * the API does). Absent: none when creating; when editing, the stored ones
   * are kept. null, [] or sections left empty: cleared. Blank rows are
   * dropped and an empty section is removed. At most one links (1–5 links),
   * lineup (1–30 names) and playlist section, and three of the organiser's
   * own, six in all; texts one line (a custom section's body several), no
   * email addresses, no web addresses in the short texts; every URL a public
   * https link (no shorteners); the playlist on Spotify, Apple Music,
   * SoundCloud or YouTube; on a Sheltüh-ticketed event, no link to another
   * ticketing site. ApiError 400 otherwise, with fieldErrors under `sections`
   * (the list) or the part's path (`sections[0].items[1].url`,
   * `sections[2].body`; positions as sent, from 0).
   */
  sections?: EventSectionInput[] | null;
}

/**
 * The body of the organiser's edit (lib/api/events.ts updateEventDraft): the
 * event as EventInput, plus an optional version check.
 */
export interface EventUpdateInput extends EventInput {
  /**
   * The `updatedAt` of the version being edited (EventRecord.updatedAt, as
   * read). Sent: the edit is saved only if the event hasn't changed since
   * (anyone's edit, a photo change, a review), else ApiError 409 with
   * `code: "event_edit_conflict"` (EVENT_EDIT_CONFLICT_CODE) and
   * fieldErrors.expectedUpdatedAt, and nothing is saved: reload, then edit
   * again. Not an ISO 8601 instant with a zone: ApiError 400
   * fieldErrors.expectedUpdatedAt. Absent or null: saved whatever changed
   * since (last write wins), as before.
   */
  expectedUpdatedAt?: string | null;
}

/** The 409's `code` when an organiser's edit sent a stale `expectedUpdatedAt` (EventUpdateInput). */
export const EVENT_EDIT_CONFLICT_CODE = "event_edit_conflict";

/**
 * PATCH /api/events/{id}/live (updateLiveEvent): the organiser's change to
 * their published event while it's on sale, saved at once with no re-review.
 * `expectedUpdatedAt` is required (EventRecord.updatedAt as read; a Who's
 * Going change returns the new one). Send at least one of the other fields;
 * each absent is kept, and null clears `beforeYouGo`, `ticketNote`,
 * `ageRestriction` and `sections`. They're checked as on the editor's save
 * (EventInput). Nothing else can change live: any other field is ApiError 400
 * with fieldErrors on it.
 */
export interface LiveEventUpdateInput {
  expectedUpdatedAt: string;
  description?: string;
  category?: EventCategory;
  beforeYouGo?: BeforeYouGoItem[] | null;
  ticketNote?: string | null;
  /** Only relaxed (or kept) once the event has orders: stricter is ApiError 409 `code: "age_restriction_tightened"`. */
  ageRestriction?: AgeRestriction | null;
  sections?: EventSectionInput[] | null;
}

/** The 409 codes of a live edit (besides `age_restriction_tightened`). */
export type LiveEditConflictCode = "event_changed" | "event_not_published" | "event_ended" | "review_required";

/** Google Places through our own routes (lib/api/places.ts, which says how a search session works). */
/** One suggestion: the place's name (or street address), and the rest of its address. */
export interface PlaceSuggestion {
  /** Send as `location.placeId` with the event, and to getPlaceDetails. */
  placeId: string;
  primaryText: string;
  /** May be empty. */
  secondaryText: string;
}

export interface PlacesAutocompleteResponse {
  /** At most 5, in Australia, Christmas Island, the Cocos (Keeling) Islands or Norfolk Island. May be empty. */
  suggestions: PlaceSuggestion[];
}

/**
 * The picked place's address, to prefill the editor's fields (the organiser
 * can edit each; what they confirm is saved, never these as such).
 */
export interface PlaceDetails {
  placeId: string;
  /** Google's one-line address ("71 Johnston St, Collingwood VIC 3066"). */
  formattedAddress: string;
  /** The street number and street ("71 Johnston St"), or null without a street. */
  streetAddress: string | null;
  /** The suburb or town, or null. Check it with lib/location.ts like any typed suburb. */
  locality: string | null;
  /** The state or territory (OT for the external territories and Jervis Bay), or null when Google gave none. */
  state: StateCode | null;
  postcode: string | null;
  /** Google Maps' page for the place ("Check on Google Maps"). */
  googleMapsUrl: string;
}

// ---------------------------------------------------------------------------
// Pro plan (docs/architecture.md, "Pro plan")
// ---------------------------------------------------------------------------

/** GET /api/organisers/me/plan. Everyone is on Free, with nothing available, until something is switched on. */
export interface HostPlan {
  plan: "free" | "pro";
  /** Why the host has Pro; null on Free. */
  access: {
    /** `complimentary`: free, given by an admin. */
    source: "subscription" | "complimentary";
    /** When Pro stops as things stand; null while a subscription just renews. */
    until: string | null;
  } | null;
  /** The newest or best subscription, over or not; null for a host who has never had one. */
  subscription: HostSubscription | null;
  billing: {
    /**
     * Offer Pro: billing is on, they're approved and don't have Pro. With a
     * payment that failed for good, checkout may still answer 409
     * `already_subscribed`: Stripe is asked then.
     */
    available: boolean;
    /** They have a subscription to manage on Stripe's page, suspended hosts included. */
    canManage: boolean;
    /** The monthly price to show, in cents (PRO_PRICE_CENTS). */
    priceCents: number;
  };
}

export interface HostSubscription {
  /**
   * `active` renews at `renewsAt`. `cancelling` is paid until `endsAt`.
   * `payment_failed` keeps Pro until `endsAt` (PRO_GRACE_DAYS), which may be
   * past, or be null once Stripe has stopped trying. `incomplete`: the first
   * payment never finished. `ended` at `endsAt`.
   */
  state: "active" | "cancelling" | "payment_failed" | "incomplete" | "ended";
  renewsAt: string | null;
  endsAt: string | null;
}

/** The `code` of the 402 a host without Pro gets from its reports. */
export const PRO_REQUIRED = "pro_required";

/** POST /api/organisers/me/plan/checkout and /portal: the page on Stripe to go to. */
export interface ProBillingLink {
  url: string;
}

/** GET /api/admin/organisers/{organiserId}/pro, and what giving and ending free access answer. */
export interface AdminHostPlan extends HostPlan {
  /** The free access running now, if any. `until` is its last day (Melbourne). */
  freeAccess: { until: string; reason: string; givenAt: string } | null;
}

/** POST /api/admin/organisers/{organiserId}/pro. Replaces any free access running. */
export interface GiveFreeProInput {
  /** The last day it covers (Melbourne), "YYYY-MM-DD": from today to two years on. */
  until: string;
  /** 1 to 500 characters, kept on the organiser's log. */
  reason: string;
}

/** Below these the counts are real but say little: `enough` is false, and the screen draws no conclusion. */
export const INSIGHT_MINIMUMS = {
  /** Orders, for when tickets sell. */
  orders: 100,
  /** Tickets scanned, for arrivals. */
  scanned: 50,
  /** Tickets sold by an earlier event for it to count towards `usual`, and how many such events that takes. */
  earlierTickets: 30,
  earlierEvents: 3,
} as const;

/**
 * GET /api/organisers/me/events/{eventId}/insights: Pro's reports on one of
 * the caller's own events. Counts and times only, never a buyer. Sales are
 * paid orders as in EventAnalytics (a refunded order isn't one; a partly
 * refunded one is), and tickets are people.
 */
export interface EventInsights {
  event: AnalyticsEventSummary;
  generatedAt: string;
  salesPace: SalesPace;
  salesTimes: SalesTimes;
  arrivals: Arrivals;
  /** Every current ticket type, in event order. */
  releases: TicketReleaseTiming[];
}

/** Tickets sold on one day. Days with none are left out. */
export interface PacePoint {
  /** Days before the event's first day, in its own time zone: 0 is that day or later, 365 a year before or earlier. */
  daysBefore: number;
  tickets: number;
  /** Sold up to and including this day. */
  total: number;
}

export interface PaceEvent {
  eventId: string;
  title: string;
  startsAt: string;
  timeZone: AustralianTimeZone;
  ticketsSold: number;
  /**
   * Sold when it was exactly as far off as this event is now; its final number
   * once this event has started. Null when it wasn't live yet that far ahead:
   * not 0, and not counted in `usual`.
   */
  atThisPoint: number | null;
  /** People its ticket types admit in all, as they are now. */
  capacity: number;
  /** Furthest from the event first. */
  points: PacePoint[];
}

export interface SalesPace {
  ticketsSold: number;
  capacity: number;
  /** Today, on the points' scale; null once the event has started. */
  daysBefore: number | null;
  points: PacePoint[];
  /** The organiser's newest earlier events that are over, still published, and sold tickets here: at most 5. */
  earlierEvents: PaceEvent[];
  /** `atThisPoint` across the earlier events that have one; null unless enough of them sold enough (INSIGHT_MINIMUMS). */
  usual: { events: number; lowest: number; median: number; highest: number } | null;
}

/** When the event's orders were placed, in its own time zone. */
export interface SalesTimes {
  orders: number;
  ticketsSold: number;
  enough: boolean;
  /** 24 rows, hours 0 to 23. */
  byHour: { hour: number; orders: number; tickets: number }[];
  /** 7 rows, 1 (Monday) to 7 (Sunday). */
  byWeekday: { weekday: number; orders: number; tickets: number }[];
  /** The hours of the week with orders. */
  cells: { weekday: number; hour: number; orders: number; tickets: number }[];
}

export interface Arrivals {
  /** What the count can honestly say (lib/door-scans.ts): only `counted` is about who came. */
  door: DoorScans;
  checkedIn: number;
  ticketsSold: number;
  enough: boolean;
  /** Each bucket's length. */
  minutes: number;
  /** Quarter hours with arrivals, oldest first; `at` is when one starts. A check-in that was undone isn't counted. */
  buckets: { at: string; people: number }[];
}

export interface TicketReleaseTiming {
  ticketTypeId: string;
  name: string;
  priceCents: number;
  quantityAvailable: number;
  ticketsSold: number;
  /**
   * `from_publish`: when the event first went live, or the ticket was added
   * to it. `after_previous`: when the ticket above sold out.
   * `opened_by_host`: when it was stopped waiting for that. `waiting`: closed
   * now until the ticket above sells out (with sales, it was open before).
   * `not_published`: the event never went live. `unknown`: what's recorded
   * doesn't say.
   */
  onSale: "from_publish" | "after_previous" | "opened_by_host" | "waiting" | "not_published" | "unknown";
  /** When it first went on sale. For `from_publish`, `after_previous` and `opened_by_host`; otherwise null. */
  onSaleFrom: string | null;
  /** The ticket above's name, for `waiting`. */
  waitingFor: string | null;
  firstSaleAt: string | null;
  lastSaleAt: string | null;
  soldOut: boolean;
  /** It has sold out at some point, whatever was released or refunded since. */
  everSoldOut: boolean;
  /** When it first did; null if it hasn't, or if the time wasn't recorded. */
  soldOutAt: string | null;
}

/** The fewest and most events GET /api/organisers/me/insights/compare takes. */
export const COMPARE_EVENTS = { min: 2, max: 5 } as const;

/** GET /api/organisers/me/insights/compare?events={id},{id}: some of the caller's own events, in the order asked. */
export interface EventComparison {
  viewsTrackedSince: string | null;
  events: ComparedEvent[];
}

/** One event's whole life so far. */
export interface ComparedEvent {
  event: AnalyticsEventSummary;
  /** As EventAnalytics.totals. No conversion rate when views weren't counted for the event's whole life. */
  totals: AnalyticsTotals;
  capacity: number;
  /** When it first went live; null if it never has. */
  onSaleFrom: string | null;
  /** Sold in the 7 days before it started; null until it has. */
  ticketsInLastWeek: number | null;
  door: DoorScans;
  checkedIn: number;
}
