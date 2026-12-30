import OrganiserUnavailable from "@/components/organisers/OrganiserUnavailable";
import { isApiConfigured } from "@/lib/api/client";

/**
 * An organiser page with nothing to show (page.tsx calls notFound()): unknown,
 * not (or no longer) approved, or not one of the demo's sample organisers.
 * Served with a 404, the page's metadata the noindex "not available".
 */
export default function OrganiserNotFound() {
  return <OrganiserUnavailable demo={!isApiConfigured} />;
}
