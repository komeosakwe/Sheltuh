import type { Metadata } from "next";
import AdminPage from "@/components/admin/AdminPage";
import AdminShareCounts from "@/components/admin/AdminShareCounts";

export const metadata: Metadata = { title: "Shares — Sheltüh admin" };

/** How often events are shared, and how (docs/architecture.md, "Share counts"). Gated by app/admin/layout.tsx. */
export default function AdminSharesPage() {
  return (
    <AdminPage
      crumbs={[{ href: "/admin", label: "Admin" }]}
      title="Shares"
      intro="How often each event is shared, and how: the Share button, copied links, story cards, the ticket page’s More ways and the app. Counts only: nobody who shared is recorded."
    >
      <AdminShareCounts />
    </AdminPage>
  );
}
