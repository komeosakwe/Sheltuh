import OrganiserUnavailable from "@/components/organisers/OrganiserUnavailable";
import { isApiConfigured } from "@/lib/api/client";

/**
 * An organiser profile that isn't public (page.tsx's notFound(): unknown, pending, rejected or suspended, or in the
 * demo not a sample organiser), sent with a 404: the profile's own "isn't available" page, not the site's "Lost?".
 */
export default function OrganiserNotFound() {
  return <OrganiserUnavailable demo={!isApiConfigured} />;
}
