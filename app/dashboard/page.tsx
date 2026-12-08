import type { Metadata } from "next";
import OverviewContent from "@/components/dashboard/overview/OverviewContent";
import { Page } from "@/components/ui/Section";

export const metadata: Metadata = { title: "Overview — Sheltüh" };

/**
 * The organiser dashboard's home, the Overview (Latte's FINAL frame 807:11407). The events list is
 * the Events tab, /dashboard/events.
 */
export default function DashboardPage() {
  return (
    <Page padding="subNav">
      <OverviewContent />
    </Page>
  );
}
