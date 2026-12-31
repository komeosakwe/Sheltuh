import { EVENT_PHOTO_DEFAULT_WIDTH, eventPhotoUrl } from "./event-photo-sizes";
import { isSafeTicketUrl } from "./event-url";
import { eventZone } from "./format";
import { plainText } from "./formatted-text";
import { placeNameParts } from "./place";
import { getTicketBuyerTotalCents, isSoldOut } from "./pricing";
import { organiserProfileHref } from "./sample-organisers";
import { absoluteUrl, plainExcerpt } from "./share-metadata";
import { admitsOf } from "./ticket-groups";
import { offsetMinutesAt, wallClockParts } from "./time-zones";
import type { SheltuhEvent, TicketType } from "./types";

/**
 * An event page's structured data (schema.org `Event`, as JSON-LD): what a
 * search engine reads to show the event's date, place and ticket prices.
 * Pure functions over the event the page itself shows, so it never says more
 * than the page does, and every price is the all-inclusive one the page
 * shows (lib/pricing.ts over lib/fees.ts).
 */

export type JsonLdValue = string | number | boolean | JsonLdObject | JsonLdValue[];
export interface JsonLdObject {
  [key: string]: JsonLdValue;
}

/** Longest description sent: a long one is cut at a word, as a link preview's is. */
export const JSON_LD_DESCRIPTION_MAX = 5000;

const SCHEMA = "https://schema.org";

/**
 * JSON-LD as the text of a `<script type="application/ld+json">`: JSON with
 * every `<`, `>` and `&`, and the two line separators JSON allows raw, written
 * as `\uXXXX` escapes. So nothing in an event's text can end the script
 * element (`</script>`), open a comment (`<!--`) or be read as markup, and a
 * JSON parser still reads exactly the same values.
 */
export function serialiseJsonLd(data: JsonLdObject): string {
  return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/**
 * An instant as ISO 8601 local time with its UTC offset in `timeZone`
 * ("2027-03-06T20:00:00+11:00"), daylight saving included: the wall-clock time
 * the page shows, unambiguous anywhere. Null when the instant isn't a date.
 */
export function isoInZone(isoLike: string, timeZone: string): string | null {
  const epochMs = Date.parse(isoLike);
  if (Number.isNaN(epochMs)) return null;
  const { date, time } = wallClockParts(isoLike, timeZone);
  const offset = offsetMinutesAt(epochMs, timeZone);
  const abs = Math.abs(offset);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date}T${time}:00${offset < 0 ? "-" : "+"}${two(Math.floor(abs / 60))}:${two(abs % 60)}`;
}

/** Whole cents as schema.org writes a price: "32.30", "0.00". */
function price(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** One ticket type as an Offer at the price a buyer pays for it, booking fee included (free: "0.00"). */
function ticketOffer(ticket: TicketType, soldOut: boolean, url: string): JsonLdObject {
  const people = admitsOf(ticket);
  return {
    "@type": "Offer",
    // A group ticket's price is the whole group's, as the page says it ("A$240 for 4").
    name: people > 1 ? `${ticket.name} (for ${people})` : ticket.name,
    price: price(getTicketBuyerTotalCents(ticket)),
    priceCurrency: "AUD",
    availability: `${SCHEMA}/${soldOut || ticket.soldOut ? "SoldOut" : "InStock"}`,
    url,
  };
}

/**
 * What can be bought, or nothing to say (undefined): once the event has
 * ended, before any ticket type exists, or for an outside ticket link that
 * can't be shown.
 * - Tickets sold here: one Offer per ticket type that is on sale or sold out.
 *   A type still waiting for the one above it to sell out (`opensAfter`) can't
 *   be bought yet, so it isn't offered.
 * - Tickets sold on another site: the organiser's own "from" price when they
 *   gave one (an AggregateOffer's `lowPrice`), free entry as a price of 0, or
 *   no price. The link is the event page, where the ticket link is; the other
 *   site is never named, as on the page.
 */
function offersOf(event: SheltuhEvent, url: string, now: number): JsonLdValue | undefined {
  if (Date.parse(event.endsAt ?? event.startsAt) <= now) return undefined;
  if (event.ticketingMode === "external") {
    if (!isSafeTicketUrl(event.externalTicketUrl)) return undefined;
    const availability = `${SCHEMA}/InStock`;
    if (event.externalFree) return { "@type": "Offer", price: price(0), priceCurrency: "AUD", availability, url };
    const from = event.externalPriceFromCents;
    return typeof from === "number" && Number.isFinite(from) && from > 0
      ? { "@type": "AggregateOffer", lowPrice: price(from), priceCurrency: "AUD", availability, url }
      : { "@type": "Offer", availability, url };
  }
  const soldOut = isSoldOut(event);
  const offers = event.ticketTypes.filter((ticket) => !ticket.opensAfter).map((ticket) => ticketOffer(ticket, soldOut, url));
  return offers.length > 0 ? offers : undefined;
}

/** The venue as a Place with its postal address: only the parts the event has. */
function locationOf(event: SheltuhEvent): JsonLdObject {
  const place = placeNameParts(event.suburb, event.state);
  const street = event.venueAddress.trim();
  const name = event.venueName.trim();
  return {
    "@type": "Place",
    ...(name ? { name } : {}),
    address: {
      "@type": "PostalAddress",
      ...(street ? { streetAddress: street } : {}),
      ...(place ? { addressLocality: place.suburb } : {}),
      // "OT" (the external territories) is the site's own grouping, not a region's name.
      ...(place && place.state !== "OT" ? { addressRegion: place.state } : {}),
      addressCountry: "AU",
    },
  };
}

/**
 * The names in the organiser's Line-up sections (lib/event-sections.ts), as the page lists them: the only performers
 * the event names itself. Never the organiser (who hosts, rather than performs). Each once, in order.
 */
function performersOf(event: SheltuhEvent): JsonLdObject[] {
  const names = (event.sections ?? []).flatMap((section) => (section.type === "lineup" ? section.items.map((item) => item.name.trim()) : []));
  // A line-up entry is a band, a DJ, a designer or a speaker: PerformingGroup is the type Google reads for any of them.
  return [...new Set(names.filter(Boolean))].map((name) => ({ "@type": "PerformingGroup", name }));
}

/**
 * A published event as schema.org `Event` JSON-LD. `origin` (the configured
 * site origin) makes its links absolute; without one they stay paths, as the
 * page's canonical does. `now` decides whether anything is still on offer.
 * `cardImage`: the path of the event's 1200 × 630 link-preview card
 * (app/events/[slug]/opengraph-image.tsx), listed after its photos: a large
 * image even when the photo itself is small.
 *
 * Every published event is `EventScheduled` (there is no cancelled or
 * postponed state: an event that is off is unpublished, and has no page) and
 * in person.
 */
export function eventJsonLd(
  event: SheltuhEvent,
  { origin, now, cardImage }: { origin: string | undefined; now: number; cardImage?: string },
): JsonLdObject {
  const zone = eventZone(event.timeZone);
  const url = absoluteUrl(`/events/${encodeURIComponent(event.slug)}`, origin);
  const startDate = isoInZone(event.startsAt, zone);
  const endDate = event.endsAt ? isoInZone(event.endsAt, zone) : null;
  const description = plainExcerpt(plainText(event.description), JSON_LD_DESCRIPTION_MAX);
  // Each photo's 1280 px copy (lib/event-photo-sizes.ts: the photo as stored can be small, or very large), then the
  // card. A URL that isn't an event photo's (the demo's stock photos) is used as it is.
  const images = [
    ...[event.imageUrl, ...(event.extraPhotos ?? []).map((photo) => photo.url)]
      .filter((image): image is string => Boolean(image))
      .map((image) => eventPhotoUrl(image, EVENT_PHOTO_DEFAULT_WIDTH)),
    ...(cardImage ? [cardImage] : []),
  ].map((image) => absoluteUrl(image, origin));
  const performers = performersOf(event);
  const organiserHref = organiserProfileHref(event);
  const offers = offersOf(event, url, now);
  return {
    "@context": SCHEMA,
    "@type": "Event",
    name: event.title,
    ...(description ? { description } : {}),
    url,
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    eventStatus: `${SCHEMA}/EventScheduled`,
    eventAttendanceMode: `${SCHEMA}/OfflineEventAttendanceMode`,
    location: locationOf(event),
    ...(images.length > 0 ? { image: images } : {}),
    ...(performers.length > 0 ? { performer: performers } : {}),
    organizer: {
      "@type": "Organization",
      name: event.organiserName,
      ...(organiserHref ? { url: absoluteUrl(organiserHref, origin) } : {}),
    },
    ...(offers ? { offers } : {}),
  };
}
