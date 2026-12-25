import type { Metadata } from "next";
import { Suspense } from "react";
import CompareEvents from "@/components/analytics/pro/CompareEvents";
import { LoadingIndicator } from "@/components/ui/ProgressLoader";
import { Page } from "@/components/ui/Section";

export const metadata: Metadata = { title: "Compare events — Sheltüh" };

export default function CompareEventsPage() {
  return (
    <Page padding="subNav">
      {/* The chosen events are in the URL (useSearchParams), so it renders on the client. */}
      <Suspense fallback={<LoadingIndicator label="Loading your events" />}>
        <CompareEvents />
      </Suspense>
    </Page>
  );
}
