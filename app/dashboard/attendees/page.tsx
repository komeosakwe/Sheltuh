import type { Metadata } from "next";
import AttendeesContent from "@/components/dashboard/attendees/AttendeesContent";
import { Page } from "@/components/ui/Section";

export const metadata: Metadata = { title: "Attendees — Sheltüh" };

/** Who's coming, event by event: the organiser nav's Attendees place (FINAL "Org / Sidebar · 1201" 807:16303). */
export default function AttendeesPage() {
  return (
    <Page padding="subNav">
      <AttendeesContent />
    </Page>
  );
}
