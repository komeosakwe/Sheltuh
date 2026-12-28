import OrganiserShell from "@/components/dashboard/OrganiserShell";

// Rendered per request, never prerendered: proxy.ts gives every /dashboard page a Content Security Policy with a fresh nonce,
// which Next puts on its scripts while rendering (a prerendered page would have none). lib/csp.ts.
export const dynamic = "force-dynamic";

/** Every organiser page: the dashboard frame and nav for an approved organiser (not at the door scanner or the seat-map editor), then the page. */
export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return <OrganiserShell>{children}</OrganiserShell>;
}
