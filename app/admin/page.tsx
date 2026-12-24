import type { Metadata } from "next";
import AdminHub from "@/components/admin/AdminHub";

export const metadata: Metadata = { title: "Admin — Sheltüh" };

/** The admin Overview (gated, in the admin frame, by app/admin/layout.tsx). */
export default function AdminHomePage() {
  return <AdminHub />;
}
