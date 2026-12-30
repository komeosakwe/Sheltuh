import { EVENT_CATEGORIES, type EventCategory } from "./types";

/**
 * A page per offered category (app/whats-on/[category]/page.tsx), at its own address, so a search engine can
 * find each one: /whats-on/music lists the upcoming Music events. The address is under /whats-on, not /events,
 * because /events/{anything} is an event's page (any title can become a slug, "Category" included).
 *
 * The slug is the label's own words, which can differ from the stored value (`live-music` is "Music"); the
 * stored value stays the one `/events?category=` and the API take. Retired categories (workshop, theatre) have
 * no page: their address is a 404.
 */

/** The category pages' path prefix. */
export const CATEGORY_PAGE_PREFIX = "/whats-on";

/** Each offered category's slug, in EVENT_CATEGORIES' order. */
const SLUGS: Record<string, string> = {
  fashion: "fashion",
  art: "art",
  "live-music": "music",
  "pop-up": "pop-ups",
  "third-space": "third-spaces",
};

export interface CategoryPage {
  slug: string;
  category: EventCategory;
  label: string;
}

/** Every category page, in the order the categories are shown. */
export const CATEGORY_PAGES: readonly CategoryPage[] = EVENT_CATEGORIES.map(({ value, label }) => {
  const slug = SLUGS[value];
  if (!slug) throw new Error(`Category ${value} has no page slug (lib/category-pages.ts).`);
  return { slug, category: value, label };
});

/** The page for a slug from the address, or undefined (unknown, retired, or not in its exact lower-case form). */
export function categoryPageBySlug(slug: string): CategoryPage | undefined {
  return CATEGORY_PAGES.find((page) => page.slug === slug);
}

/** An offered category's page path ("/whats-on/music"), or undefined for a retired or unknown one. */
export function categoryPagePath(category: string): string | undefined {
  const page = CATEGORY_PAGES.find((p) => p.category === category);
  return page ? `${CATEGORY_PAGE_PREFIX}/${page.slug}` : undefined;
}

/** Every category page's path, for the sitemap. */
export const CATEGORY_PAGE_PATHS: readonly string[] = CATEGORY_PAGES.map((page) => `${CATEGORY_PAGE_PREFIX}/${page.slug}`);

/** The page's title, description and heading. Short and plain; the title as the site's other pages ("… — Sheltüh"). */
export function categoryPageCopy(page: CategoryPage): { title: string; description: string; heading: string } {
  return {
    title: `${page.label} events — Sheltüh`,
    description: `${page.label} events across Australia, curated by Sheltüh. The price you see is what you pay.`,
    heading: `${page.label} events.`,
  };
}
