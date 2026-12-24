import type { Metadata } from "next";
import { LoadingIndicator } from "@/components/ui/ProgressLoader";
import { Page } from "@/components/ui/Section";
import { Suspense } from "react";
import PayoutsPanel from "@/components/dashboard/PayoutsPanel";

export const metadata: Metadata = { title: "Payouts — Sheltüh" };

export default function PayoutsPage() {
  return (
    <Page padding="subNav">
      {/* Latte's FINAL Payouts frame (807:11867, 390): the head, the Next payout card with the account row, the total, then History. */}
      <div className="flex max-w-3xl flex-col gap-6">
        <div data-account-head="" className="flex flex-col gap-2">
          <h1 className="dash-h1 break-words">Payouts</h1>
          <p className="dash-body-s text-muted md:dash-body-m">Money from ticket sales, paid to your bank account.</p>
        </div>
        <Suspense fallback={<LoadingIndicator />}>
          <PayoutsPanel />
        </Suspense>
      </div>
    </Page>
  );
}
