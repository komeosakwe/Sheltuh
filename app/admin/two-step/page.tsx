import type { Metadata } from "next";
import AdminPage from "@/components/admin/AdminPage";
import TwoStepSettings from "@/components/admin/TwoStepSettings";

export const metadata: Metadata = { title: "Two-step sign-in — Sheltüh admin" };

/** An admin's own two-step sign-in (gated, in the admin frame, by app/admin/layout.tsx). */
export default function AdminTwoStepPage() {
  return (
    <AdminPage
      crumbs={[{ href: "/admin", label: "Admin" }]}
      title="Two-step sign-in"
      intro="A code from an authenticator app, as well as your password, when you sign in to admin."
      width="narrow"
    >
      <TwoStepSettings />
    </AdminPage>
  );
}
