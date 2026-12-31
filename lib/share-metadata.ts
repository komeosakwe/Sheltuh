import type { Metadata, ResolvingMetadata } from "next";
import { formatEventDateKey, formatEventDateShort, formatEventTime, zoneSuffix } from "./format";
import { plainText } from "./formatted-text";
import { eventPlaceName, placeNameParts } from "./place";
import type { StateCode } from "./time-zones";
import { ORGANISER_PAGE_TITLE, ORGANISER_UNAVAILABLE_TITLE, organiserPageTitle, organiserProfilePath } from "./organiser-profile";

/**
 * Link-preview metadata (Open Graph, Twitter/X cards, canonical) for public
 * pages: what a crawler such as facebookexternalhit, iMessage or Slack reads
 * when someone shares a link. Pure functions over data the public page
 * already shows; the live reads are in lib/server/share-metadata.ts.
 *
 * Absolute URLs are built from the configured site origin
 * (NEXT_PUBLIC_SITE_URL), never the request's Host header. Without one (a
 * demo deployment), paths stay relative and Next resolves them against
 * metadataBase (app/layout.tsx), or its own fallback.
 */

export const SITE_NAME = "Sheltüh";
export const OG_LOCALE = "en_AU";

/**
 * Longest description an excerpt is cut to (at a word, with an ellipsis): about what Google shows of a meta
 * description, so a search result isn't cut mid-sentence; link previews show 2 lines, less than this.
 */
export const SHARE_DESCRIPTION_MAX = 155;

/** The configured public origin ("https://sheltuh.com.au"), or undefined when unset or not a URL. */
export function siteOrigin(value: string | undefined = process.env.NEXT_PUBLIC_SITE_URL): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/** `path` on `origin` when there is one; otherwise the path, for metadataBase to resolve. */
export function absoluteUrl(path: string, origin: string | undefined): string {
  if (/^https?:\/\//i.test(path)) return path;
  return origin ? `${origin.replace(/\/+$/, "")}${path.startsWith("/") ? "" : "/"}${path}` : path;
}

/**
 * Plain text for a meta description: whitespace (newlines included) collapsed,
 * control characters dropped, and cut at a word boundary with an ellipsis
 * when longer than `max` characters.
 */
export function plainExcerpt(text: string, max: number): string {
  const plain = text
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= max) return plain;
  if (max < 2) return "";
  const cut = plain.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  // Don't throw away more than a third of the room to end on a whole word.
  const trimmed = lastSpace > max * 0.66 ? cut.slice(0, lastSpace) : cut;
  return `${trimmed.replace(/[\s.,;:!?–—-]+$/u, "")}…`;
}

/** The fields of a public event that its link preview uses: nothing about tickets, buyers or the organiser's account. */
export interface EventShareFields {
  slug: string;
  title: string;
  description: string;
  venueName: string;
  suburb: string;
  startsAt: string;
  /** The zone the start is shown in (the event's own; absent: Melbourne). */
  timeZone?: string;
  /** The event's state, for the zone's name (the ACT's "Canberra time"; absent: VIC). */
  state?: StateCode;
  /**
   * The approved cover image's address, when it has one: live, the versioned
   * path of GET /api/events/{id}/image (new when the photo changes); demo, a
   * path under public/. The preview card (app/events/[slug]/opengraph-image.tsx)
   * draws the photo itself, so this is only its cache key and, in demo, its source.
   */
  imageUrl?: string;
  /**
   * Another published event has the same title (ignoring case and the spaces around it): another date of the same
   * event, or the same act in another city. Its page title then names its place and date (eventPageTitle).
   */
  titleShared?: boolean;
}

/**
 * "Sat 6 Mar 2027, 8:00 pm", in the event's zone (Melbourne by default),
 * always with the year (a preview may be read long after). Outside
 * Melbourne's zone it names the zone: "Sat 6 Mar 2027, 8:00 pm Perth time"
 * (zoneSuffix; pass the state for the ACT's "Canberra time").
 */
export function shareDate(isoLike: string, timeZone?: string, state?: StateCode): string {
  return `${formatEventDateShort(isoLike, timeZone)} ${formatEventDateKey(isoLike, timeZone).slice(0, 4)}, ${formatEventTime(isoLike, timeZone)}${zoneSuffix(timeZone, state)}`;
}

/** "Sat 6 Mar 2027, 8:00 pm · The Tote, Collingwood, VIC. Four bands, one warehouse." (the suburb as "Suburb, STATE", owner decision D4) */
export function eventShareDescription(event: EventShareFields): string {
  const place = [event.venueName.trim(), eventPlaceName(event)].filter(Boolean).join(", ");
  const lead = [shareDate(event.startsAt, event.timeZone, event.state), place].filter(Boolean).join(" · ");
  const room = SHARE_DESCRIPTION_MAX - lead.length - 2;
  // Without its formatting markers (lib/formatted-text.ts), measured after they're gone.
  const excerpt = room > 20 ? plainExcerpt(plainText(event.description), room) : "";
  return excerpt ? `${lead}. ${excerpt}` : lead;
}

/** The share images a page inherits (app/opengraph-image.tsx, app/twitter-image.tsx), for pages without their own. */
export interface InheritedShareImages {
  openGraph: NonNullable<NonNullable<Metadata["openGraph"]>["images"]>;
  twitter: NonNullable<NonNullable<Metadata["twitter"]>["images"]>;
}

/**
 * The parent segments' resolved share images. A page that sets `openGraph` or
 * `twitter` replaces the parent's whole object (Next merges metadata
 * shallowly), images included, so a page without its own image passes these on.
 * (A page whose segment has its own opengraph-image / twitter-image file passes
 * `null` to pageShareMetadata instead: see there.)
 */
export async function inheritedShareImages(parent: ResolvingMetadata | undefined): Promise<InheritedShareImages> {
  if (!parent) return { openGraph: [], twitter: [] };
  try {
    const resolved = await parent;
    return { openGraph: resolved.openGraph?.images ?? [], twitter: resolved.twitter?.images ?? [] };
  } catch {
    return { openGraph: [], twitter: [] };
  }
}

/**
 * A page's title, description, canonical URL and link preview, with the
 * inherited share image.
 *
 * `images: null` leaves the `images` key out of `openGraph` and `twitter`
 * altogether, for a page whose segment has its own opengraph-image /
 * twitter-image file: Next uses that file's image only when the page's own
 * metadata has no `images` property at all (resolve-metadata's
 * mergeStaticMetadata checks `hasOwnProperty('images')`), even an empty one.
 */
export function pageShareMetadata(
  page: { title: string; description: string; path: string },
  origin: string | undefined,
  images: InheritedShareImages | null,
): Metadata {
  const url = absoluteUrl(page.path, origin);
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      url,
      title: page.title,
      description: page.description,
      siteName: SITE_NAME,
      locale: OG_LOCALE,
      ...(images ? { images: images.openGraph } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: page.title,
      description: page.description,
      ...(images ? { images: images.twitter } : {}),
    },
  };
}

/**
 * An event page's title: "{title} — Sheltüh". An event whose title another published event shares adds its suburb
 * (as the page shows it, unless the title already names it) and short date, so each has a title of its own:
 * "Malcolm Todd, Perth · Sat 14 Feb — Sheltüh".
 */
export function eventPageTitle(event: Pick<EventShareFields, "title" | "suburb" | "state" | "startsAt" | "timeZone" | "titleShared">): string {
  if (!event.titleShared) return `${event.title} — ${SITE_NAME}`;
  const suburb = placeNameParts(event.suburb, event.state)?.suburb ?? "";
  const named = suburb !== "" && event.title.toLocaleLowerCase("en-AU").includes(suburb.toLocaleLowerCase("en-AU"));
  const place = suburb && !named ? `, ${suburb}` : "";
  return `${event.title}${place} · ${formatEventDateShort(event.startsAt, event.timeZone)} — ${SITE_NAME}`;
}

/**
 * A static public page's metadata: its own title and description, and a canonical URL and og:url at its own path,
 * so a link with a query string (`?utm_source=…`, a filter) is read as the same page. The inherited share image
 * (app/opengraph-image.tsx) is passed on.
 */
export async function staticPageMetadata(
  page: { title: string; description: string; path: string },
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const resolved = await parent;
  return pageShareMetadata(
    page,
    siteOrigin(),
    await inheritedShareImages(Promise.resolve(resolved)),
  );
}

/**
 * A published event's metadata: its page title (eventPageTitle), a plain-text
 * description (date, venue, an excerpt), canonical and og:url at its public
 * address (lib/event-url.ts's shape: no query string, so a tracking `?ref=` is
 * never canonical). No images: the segment's opengraph-image and
 * twitter-image files supply the branded card (the cover photo, title, date
 * and place), the one og:image and twitter:image.
 */
export function eventMetadata(event: EventShareFields, origin: string | undefined): Metadata {
  return pageShareMetadata(
    {
      title: eventPageTitle(event),
      description: eventShareDescription(event),
      path: `/events/${encodeURIComponent(event.slug)}`,
    },
    origin,
    null,
  );
}

/** No robots indexing or following, for a page that isn't (or is no longer) public. */
export const NOINDEX: Metadata["robots"] = { index: false, follow: false };

/**
 * Kept out of search results, its links still followed: a public page that isn't worth a result of its own (sign
 * in, sign up, a password reset, the swipe tool, an Australia page with no events yet). Crawlers must still be
 * allowed to fetch it (never in lib/robots.ts' disallow list), or they can't read this.
 */
export const NOINDEX_FOLLOW: Metadata["robots"] = { index: false, follow: true };

/**
 * An unknown slug, or an event that isn't published (draft, in review,
 * rejected or unpublished): the same metadata for all of them, so nothing
 * tells them apart, and nothing about the event.
 */
export const EVENT_NOT_FOUND_METADATA: Metadata = { title: `Event not found — ${SITE_NAME}`, robots: NOINDEX };

/**
 * The event couldn't be read (a database error): a generic title only. Not
 * noindex, so a passing outage doesn't drop a real event from search.
 */
export const EVENT_METADATA_UNAVAILABLE: Metadata = { title: SITE_NAME };

/** The fields of an approved organiser's public profile that its link preview uses. */
export interface OrganiserShareFields {
  organiserId: string;
  /** Their page's address, when they have one: the canonical URL is `/organisers/{slug}`. */
  slug?: string;
  displayName: string;
  description: string;
  /** When they have a logo, its version (changes with the logo): the preview card's cache key. */
  logoVersion?: string;
}

/**
 * An approved organiser's profile: "{name} — Sheltüh", an excerpt of their
 * bio, canonical. No images: the segment's opengraph-image and twitter-image
 * files supply the card (their name and logo).
 */
export function organiserMetadata(organiser: OrganiserShareFields, origin: string | undefined): Metadata {
  const bio = plainExcerpt(plainText(organiser.description), SHARE_DESCRIPTION_MAX);
  return pageShareMetadata(
    {
      title: organiserPageTitle(organiser.displayName),
      description: bio || `Events by ${organiser.displayName} on ${SITE_NAME}.`,
      path: organiserProfilePath(organiser.organiserId, organiser.slug),
    },
    origin,
    null,
  );
}

/** Unknown, pending, rejected or suspended: one title for all, never indexed (as the page's own "not available"). */
export const ORGANISER_NOT_FOUND_METADATA: Metadata = { title: ORGANISER_UNAVAILABLE_TITLE, robots: NOINDEX };

/** The organiser couldn't be read (a database error): the generic title only, not noindex. */
export const ORGANISER_METADATA_UNAVAILABLE: Metadata = { title: ORGANISER_PAGE_TITLE };
