import { track, type OrganiserCtaLocation } from "@/lib/analytics";
import { googleTagOrganiserApplicationSubmitted, googleTagOrganiserCtaClick } from "@/lib/google-tag";

/**
 * The For organisers funnel, reported to usage analytics (PostHog, lib/analytics.ts) and Google Tag Manager
 * (lib/google-tag.ts) alike: which "Create your event" button was pressed, and that an application went in. Never a
 * name, email or id. Each does nothing where its service is off (demo mode, no key, Do Not Track).
 */

export function reportOrganiserCtaClick(location: OrganiserCtaLocation): void {
  track("organiser_cta_click", { cta_location: location });
  googleTagOrganiserCtaClick(location);
}

export function reportOrganiserApplicationSubmitted(resubmitted: boolean): void {
  track("organiser_application_submitted", { resubmitted });
  googleTagOrganiserApplicationSubmitted(resubmitted);
}
