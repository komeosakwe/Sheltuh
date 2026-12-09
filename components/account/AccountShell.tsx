"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import DashFrame from "@/components/dashboard/ui/DashFrame";
import AccountSidebar from "./AccountSidebar";
import AccountTabs from "./AccountTabs";
import { useAccountNav } from "./useAccountNav";

/**
 * Pages that, signed out, have the panel without the sidebar or tabs: the Accept ticket page (Latte's 1201 "Accept
 * 1 not signed in") and Delete your account (its public explainer, and once the account is deleted).
 */
const NO_WAY_ROUND_SIGNED_OUT = new Set(["/tickets/accept", "/account/delete"]);

/**
 * The customer account area's frame (Latte's 1120 and 1201 frames; docs/design/account-dashboard.md): the shared
 * dashboard frame (components/dashboard/ui/DashFrame.tsx, also the organiser area's) with the black sidebar on a
 * desktop (AccountSidebar, which can be tucked in) and, below 1024px, the Account tabs row across the top of the
 * panel (AccountTabs).
 *
 * `bare`: no frame, just the page (DashFrame's `bare`): the ticket page (/checkout/success) asks for it for a visitor
 * who isn't signed in (only the order's link). The Accept and Delete your account pages, signed out, keep the panel
 * without the account's way round (no sidebar, no tabs): there's no account to go round.
 */
export default function AccountShell({ children, bare }: { children: ReactNode; bare?: boolean }) {
  const pathname = usePathname() ?? "";
  const { account, items, summary } = useAccountNav(pathname);
  // Signed out (or no accounts here, the demo); not while the session is still loading, so a signed-in
  // visitor's sidebar doesn't flash away and back.
  const signedOut = !account.auth.configured || account.auth.status === "signed-out";
  const noWayRound = NO_WAY_ROUND_SIGNED_OUT.has(pathname) && signedOut;

  return (
    <DashFrame
      area="account"
      bare={bare}
      sidebar={noWayRound ? null : <AccountSidebar account={account} items={items} summary={summary} />}
      top={
        noWayRound ? null : (
          <div className="lg:hidden">
            <AccountTabs items={items} />
          </div>
        )
      }
    >
      {children}
    </DashFrame>
  );
}
