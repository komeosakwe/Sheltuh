"use client";

import type { ReactNode } from "react";
import AccountShell from "@/components/account/AccountShell";
import { useAuth } from "@/lib/auth/AuthContext";

/**
 * The My ticket page's frame (/checkout/success; Latte's 1201 "My ticket" frames): signed in, the account frame with
 * its sidebar (AccountShell), as the member's other ticket pages have; for a visitor with only the order's link
 * (and in the demo), a panel of its own on the muted page. The same elements either way, so the page isn't
 * remounted when the session resolves.
 */
export default function TicketPageFrame({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const framed = auth.configured && auth.status === "signed-in";
  return (
    <AccountShell bare={!framed}>
      {/* The panel (16 / 24 padding on phones, where it's full-bleed; radius 16 from 768) only when there's no frame. */}
      <div className={framed ? "contents" : "bg-surface md:px-6 md:pt-6 md:pb-8 xl:px-16 xl:pt-8 xl:pb-16"}>
        <div className={framed ? "contents" : "mx-auto max-w-328 bg-background px-4 py-6 md:rounded-card md:p-6 lg:pt-14 lg:pr-10 lg:pb-10 lg:pl-12"}>
          <div className="max-w-240">{children}</div>
        </div>
      </div>
    </AccountShell>
  );
}
