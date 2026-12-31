import type { Metadata } from "next";
import SalesAdminPage from "@/components/admin/sales/SalesAdminPage";
import SalesMailConnected from "@/components/admin/sales/SalesMailConnected";

// Google sends the admin back here with a one-time code in the URL. next.config.ts also sends no-referrer for it.
export const metadata: Metadata = { title: "Connect Gmail — Sheltüh admin", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function AdminSalesConnectedPage() {
  return (
    <SalesAdminPage crumbs={[{ href: "/admin/sales", label: "Sales" }]} title="Connect Gmail">
      <SalesMailConnected />
    </SalesAdminPage>
  );
}
