import type { Metadata } from "next";
import { Suspense } from "react";
import AdminPage from "@/components/admin/AdminPage";
import SalesCrm from "@/components/admin/sales/SalesCrm";
import { LoadingState } from "@/components/ui/ProgressLoader";

export const metadata: Metadata = { title: "Sales — Sheltüh admin" };

export default function AdminSalesPage() {
  return (
    <Suspense
      fallback={
        <AdminPage crumbs={[{ href: "/admin", label: "Admin" }]} title="Sales" spacing={24}>
          <LoadingState text="Loading sales…" />
        </AdminPage>
      }
    >
      <SalesCrm />
    </Suspense>
  );
}
