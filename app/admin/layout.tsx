import AdminShell from "@/components/admin/AdminShell";

// Rendered per request, never prerendered: proxy.ts gives every /admin page a Content Security Policy with a fresh nonce,
// which Next puts on its scripts while rendering (a prerendered page would have none). lib/csp.ts.
export const dynamic = "force-dynamic";

/**
 * Every /admin page: gated to admins once here (AdminShell, with AdminGate's
 * messages for anyone else, the demo included), with the admin sub-nav and
 * its counts (AdminSummaryProvider, in the root layout beside the main nav).
 */
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return <AdminShell>{children}</AdminShell>;
}
