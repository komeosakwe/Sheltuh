import type { Metadata } from "next";
import { Suspense } from "react";
import SalesAdminPage from "@/components/admin/sales/SalesAdminPage";
import SalesCrm from "@/components/admin/sales/SalesCrm";
import { LoadingState } from "@/components/ui/ProgressLoader";

export const metadata: Metadata = { title: "Sales — Sheltüh admin" };

export default function AdminSalesPage() {
  return (
    <Suspense
      fallback={
        <SalesAdminPage title="Sales" spacing={24}>
          <LoadingState text="Loading sales…" />
        </SalesAdminPage>
      }
    >
      <SalesCrm />
    </Suspense>
  );
}
