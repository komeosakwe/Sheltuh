"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { PageHeader } from "@/components/ui/Section";
import { accountKey } from "@/lib/auth/account";
import { useAuth } from "@/lib/auth/AuthContext";
import AdminGate from "./AdminGate";
import { AdminOwnerProvider } from "./AdminSessionExpired";
import AdminFrame from "./AdminFrame";
import { useAdminSummary } from "./AdminSummaryProvider";
import TwoStepGate from "./TwoStepGate";

/**
 * Every admin page's frame (app/admin/layout.tsx). An admin gets the admin
 * console's frame (AdminFrame: the sidebar with the places, the page in its panel). Anyone else (signed out, a member, the demo, still
 * loading) gets an "Admin" heading and AdminGate's message instead, and no
 * admin page is rendered at all.
 *
 * While ADMIN_REQUIRE_MFA is on, an admin whose session hasn't entered a two-step sign-in code gets
 * TwoStepGate instead (the admin counts' 403 `mfa_required` says so: AdminSummaryProvider): they enter a
 * code, or set up their authenticator app, and the pages follow, with focus on the page's panel.
 */
export default function AdminShell({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const isAdmin = auth.configured && auth.status === "signed-in" && auth.isAdmin;
  const summary = useAdminSummary();
  const needsCode = isAdmin && Boolean(summary?.mfaRequired);
  const passedGate = useRef(false);

  // The code's form has gone, and focus with it: the page that replaced it takes it.
  useEffect(() => {
    if (needsCode || !passedGate.current) return;
    passedGate.current = false;
    document.querySelector<HTMLElement>("[data-admin-main]")?.focus();
  }, [needsCode]);

  if (!isAdmin) {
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

  if (needsCode) {
    return (
      <div className="mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-20">
        <div className="flex max-w-2xl flex-col gap-8">
          <PageHeader flush size="md" eyebrow="Sheltüh" title="Admin" />
          <TwoStepGate
            key={accountKey(auth) ?? ""}
            onPassed={async () => {
              passedGate.current = true;
              await summary?.refresh();
            }}
          />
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
