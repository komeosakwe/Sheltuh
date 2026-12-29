import type { Metadata } from "next";
import PublicProfilePanel from "@/components/dashboard/PublicProfilePanel";
import { Page } from "@/components/ui/Section";

export const metadata: Metadata = { title: "Settings — Sheltüh" };

/**
 * The organiser's Settings (Latte's 434:7610, 492:17553 and 492:17865): "Settings" (Heading/H1) over its line (Body/M,
 * text/secondary), 4px apart and, from 768px, 24px lower than the other pages' heads (the frame's 100px Head with
 * the words at its foot); then the cards, 24px under the head.
 */
export default function DashboardProfilePage() {
  return (
    <Page padding="subNav">
      <div className="flex max-w-240 flex-col gap-6">
        <div data-settings-head="" className="flex flex-col gap-1 md:pt-6">
          <h1 className="dash-h1 break-words">Settings</h1>
          <p className="dash-body-m text-muted">Your organiser profile, team and notifications.</p>
        </div>
        <PublicProfilePanel />
      </div>
    </Page>
  );
}
