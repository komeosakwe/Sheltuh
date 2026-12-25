import type { Metadata } from "next";
import AdminPage from "@/components/admin/AdminPage";
import SalesMailConnected from "@/components/admin/sales/SalesMailConnected";

// Google sends the admin back here with a one-time code in the URL. next.config.ts also sends no-referrer for it.
export const metadata: Metadata = { title: "Connect Gmail — Sheltüh admin", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function AdminSalesConnectedPage() {
  return (
    <AdminPage crumbs={[{ href: "/admin", label: "Admin" }, { href: "/admin/sales", label: "Sales" }]} title="Connect Gmail">
      <SalesMailConnected />
    </AdminPage>
  );
}
