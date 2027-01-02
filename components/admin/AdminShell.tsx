"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/ui/Section";
import { accountKey } from "@/lib/auth/account";
import { useAuth } from "@/lib/auth/AuthContext";
import AdminGate from "./AdminGate";
import { AdminOwnerProvider } from "./AdminSessionExpired";
import AdminFrame from "./AdminFrame";
import { isSalesRolePath, useSalesOnly } from "./sales-access";

/**
 * Every admin page's frame (app/admin/layout.tsx). An admin gets the admin
 * console's frame (AdminFrame: the sidebar with the places, the page in its panel). The sales role gets
 * the same frame on the sales tracker's pages (and the content board's, while it's on) only; on any other admin page it's
 * refused like a member. Anyone else (signed out, a member, the demo, still
 * loading) gets an "Admin" heading and AdminGate's message instead, and no
 * admin page is rendered at all. The API checks the role on every request regardless.
 */
export default function AdminShell({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const pathname = usePathname();
  const salesOnly = useSalesOnly();
  const isAdmin = auth.configured && auth.status === "signed-in" && auth.isAdmin;

  if (!isAdmin && !(salesOnly && isSalesRolePath(pathname))) {
    return (
      <div className="mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-20">
        <div className="flex max-w-2xl flex-col gap-8">
          <PageHeader flush size="md" eyebrow="Sheltüh" title="Admin" />
          {/* No admin content inside: AdminGate only shows why there's none. */}
          <AdminGate>{null}</AdminGate>
        </div>
      </div>
    );
  }

  // The admin these pages are open as: an expired-session sign-in is locked to
  // them. Keyed by account: if another admin signs in (another tab), every
  // admin page is mounted afresh as them, so nothing on screen (a reason
  // being typed, a confirmation open, an event being edited) is ever acted on
  // with the other admin's session. The same admin signing in again keeps it all.
  return (
    <AdminOwnerProvider key={accountKey(auth) ?? ""}>
      <AdminFrame>{children}</AdminFrame>
    </AdminOwnerProvider>
  );
}
