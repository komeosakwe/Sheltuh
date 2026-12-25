import type { Metadata } from "next";
import AdminPage from "@/components/admin/AdminPage";
import SalesTracker from "@/components/admin/sales/SalesTracker";

export const metadata: Metadata = { title: "Sales — Sheltüh admin" };

export default function AdminSalesPage() {
  return (
    <AdminPage crumbs={[{ href: "/admin", label: "Admin" }]} title="Sales" intro="Start with the orange button in each column.">
      <SalesTracker />
    </AdminPage>
  );
}
