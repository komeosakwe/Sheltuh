import type { JsonLdObject } from "./event-json-ld";
import { categoryCrumb } from "./listing-pages";
import { absoluteUrl } from "./share-metadata";
import type { SheltuhEvent } from "./types";

/**
 * An event page's breadcrumb: Home › its category's Australia page › the event (SEO spec, 31 Dec 2026). The same
 * trail is the visible nav (components/events/EventBreadcrumb.tsx) and the page's BreadcrumbList structured data, so
 * the data never says more than the page shows.
 *
 * The city step adds the event's city between Home and the category (Home › Melbourne › Live music › the event,
 * pointing at /melbourne/live-music) once events have a stored city: that's the one place to change.
 */

export interface Crumb {
  name: string;
  /** A path on this site: "/live-music". */
  href: string;
}

export function eventBreadcrumb(event: Pick<SheltuhEvent, "category" | "title" | "slug">): Crumb[] {
  return [
    { name: "Home", href: "/" },
    categoryCrumb(event.category),
    { name: event.title, href: `/events/${encodeURIComponent(event.slug)}` },
  ];
}

/** The trail as schema.org BreadcrumbList JSON-LD, each item's link absolute with the site's origin (paths without one). */
export function breadcrumbJsonLd(crumbs: readonly Crumb[], origin: string | undefined): JsonLdObject {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: crumb.name,
      item: absoluteUrl(crumb.href, origin),
    })),
  };
}
