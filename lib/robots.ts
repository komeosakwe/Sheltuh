import type { MetadataRoute } from "next";
import { absoluteUrl } from "./share-metadata";

/**
 * robots.txt (app/robots.ts): which paths crawlers may fetch. Pure, so it's
 * tested as data (tests/seo-routes.test.ts).
 *
 * Everything is allowed except the areas below. A rule is a path prefix (`*`
 * matches anything, `$` the end of the path), and the longest matching rule
 * wins, so an `allow` inside a disallowed area needs to be the longer one.
 */

/**
 * Areas that are not public pages: signed-in areas (they render nothing for a
 * crawler), the pages emailed links and checkout open, the seat picker (it
 * repeats its event's page), and search results (one page per query).
 *
 * Member profiles (/members) and an event's share page are left out on
 * purpose: they are `noindex` (their own metadata), which only works while a
 * crawler may fetch the page and read it. A profile's address can be linked
 * from elsewhere, and a disallowed page that is linked can still be listed by
 * its address alone.
 */
export const ROBOTS_DISALLOW = [
  "/admin",
  "/dashboard",
  "/account",
  "/messages",
  "/profile",
  "/saved",
  "/tickets",
  "/following",
  "/checkout",
  "/auth/",
  "/signed-in",
  "/invite",
  "/organisers/join",
  "/waitlist/",
  "/holder-messages/",
  "/events/*/seats",
  "/search",
  "/ingest/",
  "/api/",
] as const;

/**
 * The API routes inside /api/ that public pages are made of, so a search
 * engine that renders a page gets what a visitor gets: the event feed, one
 * event, trending and an organiser's profile (all public, the same for every
 * caller), and the images public pages show (event photos, organiser logos
 * and covers), which must be fetchable to appear in results at all. Nothing
 * here takes or returns anything about a person: no member photos, attendee
 * lists, orders or account routes.
 */
export const ROBOTS_ALLOW_API = [
  "/api/events$",
  "/api/events?",
  "/api/events/slug/",
  "/api/events/trending",
  "/api/events/*/image",
  "/api/events/*/photos/",
  "/api/organisers/*/profile",
  "/api/organisers/*/logo",
  "/api/organisers/*/cover",
] as const;

/**
 * The rules for every crawler, and where the sitemap is: only with a
 * configured site origin, since robots.txt needs the sitemap's full address.
 */
export function buildRobots(origin: string | undefined): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: ["/", ...ROBOTS_ALLOW_API], disallow: [...ROBOTS_DISALLOW] },
    ...(origin ? { sitemap: absoluteUrl("/sitemap.xml", origin) } : {}),
  };
}
