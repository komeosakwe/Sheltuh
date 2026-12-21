import type { Metadata } from "next";
import NewEventPageContent from "@/components/dashboard/NewEventPageContent";

export const metadata: Metadata = { title: "New event — Sheltüh" };

/**
 * A new event (FINAL frames 807:11955, 807:12112, 807:12226 and 807:12351): full screen, outside the organiser
 * frame (lib/organiser-nav.ts isFullScreenOrganiserPath), one white panel on the muted page. The editor draws the
 * panel's header (its title becomes the event's name on the last step) and the sticky action bar.
 */
export default function NewEventPage() {
  return <NewEventPageContent />;
}
