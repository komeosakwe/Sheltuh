import type { CategoryFilter, PricingFilter } from "./event-filter-params";
import { EVENT_CATEGORIES, type EventCategory } from "./types";

/**
 * The Australia pages: one listing per home tab, each at its own root address (app/{slug}/page.tsx), so a search
 * engine finds each one: /art lists the upcoming Art events across Australia (one with none is noindex and out
 * of the sitemap until it has one: lib/server/listing-pages.ts). Five are categories, each mapped to
 * its stored value (`/live-music` is "Music", stored `live-music`); /free is the Free tab, the `pricing=free`
 * filter rather than a category. Their words are the SEO spec's (31 Dec 2026), with one change: no page promises
 * booking, so the spec's "book your tickets", "book your spot" and "save your spot" (a description's or an intro's)
 * are "get tickets", since some events sell their tickets elsewhere.
 *
 * /events is every event's listing, with its own words here too (EVENTS_PAGE_COPY). Retired categories (workshop,
 * theatre) have no page. The old /whats-on addresses redirect here (next.config.ts).
 */

/** The page's title, description (its meta and link-preview copy), heading (h1) and intro. */
export interface ListingCopy {
  title: string;
  description: string;
  heading: string;
  intro: string;
}

export type ListingSlug = "fashion" | "art" | "live-music" | "pop-ups" | "third-spaces" | "free";

export interface ListingPage extends ListingCopy {
  /** The address's one segment: "art". */
  slug: ListingSlug;
  /** "/art". */
  path: string;
  /** The tab's words: "Music". */
  label: string;
  /** The stored category it lists, or "all" (Free). */
  category: CategoryFilter;
  /** "free" on /free, else "all". */
  pricing: PricingFilter;
}

/** Each offered category's page slug, keyed by its stored value (every value in EVENT_CATEGORIES). */
const CATEGORY_SLUGS: Partial<Record<EventCategory, ListingSlug>> = {
  fashion: "fashion",
  art: "art",
  "live-music": "live-music",
  "pop-up": "pop-ups",
  "third-space": "third-spaces",
};

const COPY: Record<ListingSlug, ListingCopy> = {
  fashion: {
    title: "Fashion Events in Australia: Shows & Tickets | Sheltüh",
    description: "Find runway shows and fashion events across Australia. See who’s going and get tickets on Sheltüh.",
    heading: "Fashion events in Australia",
    intro: "Runways, launches and shows from the people making Australian fashion. Get your seat before the recap hits your feed.",
  },
  art: {
    title: "Art Events & Exhibitions in Australia | Sheltüh",
    description: "Find art events and exhibitions across Australia. See what’s on, see who’s going and get tickets on Sheltüh.",
    heading: "Art events in Australia",
    intro: "Openings, exhibitions and artist-run nights. You don’t need to know anyone to walk in.",
  },
  "live-music": {
    title: "Live Music in Australia: Events & Tickets | Sheltüh",
    description: "Find live music across Australia, from intimate rooms to big nights out. See who’s going and get tickets on Sheltüh.",
    heading: "Live music in Australia",
    intro: "Small rooms, big nights and artists worth hearing first. See who’s going and get tickets.",
  },
  "pop-ups": {
    title: "Pop-Ups & Markets in Australia | Sheltüh",
    description: "Find pop-ups and markets across Australia. See what’s on, see who’s going and plan your weekend on Sheltüh.",
    heading: "Pop-ups and markets in Australia",
    intro: "Here for a weekend, then gone. Find them while they’re still open.",
  },
  "third-spaces": {
    title: "Third Spaces & Community Events in Australia | Sheltüh",
    description: "Find third spaces and community events across Australia. Meet people outside home and work, and see who’s going on Sheltüh.",
    heading: "Third spaces and community events in Australia",
    intro: "A third space is somewhere that isn’t home or work, where you can just show up.",
  },
  free: {
    title: "Free Events in Australia: What’s On | Sheltüh",
    description: "Find free events across Australia, from art and music to pop-ups and community nights. See who’s going and get tickets on Sheltüh.",
    heading: "Free events in Australia",
    intro: "Good nights out that cost nothing to get into. Get tickets and bring someone.",
  },
};

/** /events: every event (it keeps its filters, and the recently ended events after the upcoming ones). */
export const EVENTS_PAGE_COPY: ListingCopy = {
  title: "Events in Australia: What’s On & Tickets | Sheltüh",
  description: "Find events across Australia, from live music and art to fashion and pop-ups. See who’s going and get tickets on Sheltüh.",
  heading: "Events in Australia",
  intro: "Music, art, fashion, pop-ups and the places in between. See who’s going, get tickets and bring your people.",
};

function categoryPage(category: EventCategory, label: string): ListingPage {
  const slug = CATEGORY_SLUGS[category];
  if (!slug) throw new Error(`Category ${category} has no page slug (lib/listing-pages.ts).`);
  return { slug, path: `/${slug}`, label, category, pricing: "all", ...COPY[slug] };
}

/** Every Australia page, in the tabs' order: each offered category, then Free. */
export const LISTING_PAGES: readonly ListingPage[] = [
  ...EVENT_CATEGORIES.map(({ value, label }) => categoryPage(value, label)),
  { slug: "free", path: "/free", label: "Free", category: "all", pricing: "free", ...COPY.free },
];

/** The page for a slug (each app/{slug}/page.tsx reads its own). */
export function listingPage(slug: ListingSlug): ListingPage {
  const page = LISTING_PAGES.find((p) => p.slug === slug);
  if (!page) throw new Error(`No listing page ${slug} (lib/listing-pages.ts).`);
  return page;
}

/** An offered category's page path ("/live-music"), or undefined for a retired or unknown one. */
export function categoryPagePath(category: string): string | undefined {
  return LISTING_PAGES.find((p) => p.category !== "all" && p.category === category)?.path;
}

/**
 * Each page's name in an event page's breadcrumb (Home › Live music › the event): short, in sentence case, so the
 * trail fits a phone's line. The tab's own words ("Music", "Pop Ups") are the home's chips'.
 */
const CRUMB_NAMES: Record<ListingSlug, string> = {
  fashion: "Fashion",
  art: "Art",
  "live-music": "Live music",
  "pop-ups": "Pop-ups",
  "third-spaces": "Third spaces",
  free: "Free events",
};

/**
 * The listing an event belongs under, for its breadcrumb: its category's Australia page ("Live music", /live-music),
 * or for a retired or unknown category (no page of its own) every event's listing ("Events", /events).
 */
export function categoryCrumb(category: string): { name: string; href: string } {
  const page = LISTING_PAGES.find((p) => p.category !== "all" && p.category === category);
  return page ? { name: CRUMB_NAMES[page.slug], href: page.path } : { name: "Events", href: "/events" };
}

/** Every Australia page's path: the sitemap, the cache refresh and the analytics allowlist. */
export const LISTING_PAGE_PATHS: readonly string[] = LISTING_PAGES.map((page) => page.path);
