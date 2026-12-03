"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import DashFrame from "@/components/dashboard/ui/DashFrame";
import AccountSidebar from "./AccountSidebar";
import AccountTabs from "./AccountTabs";
import { useAccountNav } from "./useAccountNav";

/** The Accept ticket page: signed out, the panel has no sidebar or tabs (Latte's 1201 "Accept 1 not signed in"). */
const ACCEPT_PATH = "/tickets/accept";

/**
 * The customer account area's frame (Latte's 1120 and 1201 frames; docs/design/account-dashboard.md): the shared
 * dashboard frame (components/dashboard/ui/DashFrame.tsx, also the organiser area's) with the black sidebar on a
 * desktop (AccountSidebar, which can be tucked in) and, below 1024px, the Account tabs row across the top of the
 * panel (AccountTabs).
 *
 * `bare`: no frame, just the page (DashFrame's `bare`): the ticket page (/checkout/success) asks for it for a visitor
 * who isn't signed in (only the order's link). The Accept page, signed out, keeps the panel without the account's
 * way round (no sidebar, no tabs): there's no account to go round yet.
 */
export default function AccountShell({ children, bare }: { children: ReactNode; bare?: boolean }) {
  const pathname = usePathname() ?? "";
  const { account, items, summary } = useAccountNav(pathname);
  const signedIn = account.auth.configured && account.auth.status === "signed-in";
  const noWayRound = pathname === ACCEPT_PATH && !signedIn;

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
