import type { Metadata } from "next";
import AccountContent from "@/components/account/AccountContent";
import { SETTINGS_HEAD } from "@/components/account/account-heads";
import AccountPageHead from "@/components/account/AccountPageHead";

export const metadata: Metadata = { title: "Settings — Sheltüh" };

// Rendered per request, never prerendered: proxy.ts gives this page a Content Security Policy with a fresh nonce,
// which Next puts on its scripts while rendering (a prerendered page would have none). lib/csp.ts.
export const dynamic = "force-dynamic";

export default function AccountPage() {
  return (
    <>
      <AccountPageHead {...SETTINGS_HEAD} />
      <AccountContent />
    </>
  );
}
