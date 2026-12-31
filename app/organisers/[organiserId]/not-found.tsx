import type { Metadata } from "next";
import OrganiserUnavailable from "@/components/organisers/OrganiserUnavailable";
import { isApiConfigured } from "@/lib/api/client";
import { ORGANISER_UNAVAILABLE_TITLE } from "@/lib/organiser-profile";

/**
 * Its tab title, "Organiser not available — Sheltüh" (the h1's words, in the "… — Sheltüh" form of a missing
 * event's "Page not found — Sheltüh"). Next takes a 404's metadata from the deepest not-found file's own export,
 * not the page's generateMetadata, so without this the tab had the site's default title. No robots of its own:
 * Next adds noindex to every 404, as on the root not-found page.
 */
export const metadata: Metadata = { title: ORGANISER_UNAVAILABLE_TITLE };

/**
 * An organiser profile that isn't public (page.tsx's notFound(): unknown, pending, rejected or suspended, or in the
 * demo not a sample organiser), sent with a 404: the profile's own "isn't available" page, not the site's "Lost?".
 */
export default function OrganiserNotFound() {
  return <OrganiserUnavailable demo={!isApiConfigured} />;
}
