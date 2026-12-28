import type { Metadata } from "next";
import ProfilePageContent from "@/components/account/ProfilePageContent";

export const metadata: Metadata = { title: "Your profile — Sheltüh" };

// Rendered per request, never prerendered: proxy.ts gives this page a Content Security Policy with a fresh nonce,
// which Next puts on its scripts while rendering (a prerendered page would have none). lib/csp.ts.
export const dynamic = "force-dynamic";

export default function ProfilePage() {
  return <ProfilePageContent />;
}
