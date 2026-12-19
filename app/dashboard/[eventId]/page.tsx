import type { Metadata } from "next";
import { Page } from "@/components/ui/Section";
import EditEventPageContent from "@/components/dashboard/EditEventPageContent";

export const metadata: Metadata = { title: "Manage event — Sheltüh" };

/**
 * An organiser's event, the Manage event page (Latte's FINAL frame 807:11475): EditEventPageContent has the
 * way back, the h1 (which says whether it can be edited) and the editor.
 */
export default function EditEventPage() {
  return (
    <Page padding="subNav">
      <EditEventPageContent />
    </Page>
  );
}
