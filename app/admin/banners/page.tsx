import type { Metadata } from "next";
import AdminCoverLibrary from "@/components/admin/AdminCoverLibrary";
import AdminPage from "@/components/admin/AdminPage";

export const metadata: Metadata = { title: "Banners — Sheltüh admin" };

export default function AdminBannersPage() {
  return (
    <AdminPage
      crumbs={[{ href: "/admin", label: "Admin" }]}
      title="Banners"
      intro="Default banners hosts can pick for the top of their page. Hosts using one keep it if you hide or delete it."
    >
      <AdminCoverLibrary />
    </AdminPage>
  );
}
