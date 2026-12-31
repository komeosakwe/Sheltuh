import type { Metadata } from "next";
import { Suspense } from "react";
import ProPlanPage from "@/components/pro/ProPlanPage";
import { LoadingIndicator } from "@/components/ui/ProgressLoader";
import { Page } from "@/components/ui/Section";

export const metadata: Metadata = { title: "Your plan — Sheltüh" };

export default function DashboardProPage() {
  return (
    <Page padding="subNav">
      {/* Coming back from Stripe is in the URL (useSearchParams), so it renders on the client. */}
      <Suspense fallback={<LoadingIndicator label="Loading your plan" />}>
        <ProPlanPage />
      </Suspense>
    </Page>
  );
}
