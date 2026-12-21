import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import AdminPage from "@/components/admin/AdminPage";
import { EVENT_MESSAGES_HREF, SEND_EMAIL_HREF, TICKET_TRANSFERS_HREF } from "@/components/admin/AdminSubNav";
import EmailOutbox from "@/components/admin/EmailOutbox";
import { T } from "@/components/admin/admin-ui";
import { LoadingState } from "@/components/ui/ProgressLoader";

export const metadata: Metadata = { title: "Emails — Sheltüh admin" };

const linkClass = "inline-flex min-h-11 items-center font-medium underline underline-offset-4 hover:decoration-2";

export default function AdminEmailsPage() {
  return (
    <AdminPage
      crumbs={[{ href: "/admin", label: "Admin" }]}
      title="Emails"
      intro="Failed sends retry for about 9 hours (6 attempts), then wait here for a manual resend. A resend goes to the address on the order unless you change it."
    >
      {/* The filter lives in the URL (useSearchParams), so the list renders on the client. */}
      <Suspense fallback={<LoadingState text="Loading…" />}>
        <EmailOutbox />
      </Suspense>
      {/* The email tools the frame has no place for: organisers' messages to ticket holders, emailing an
          organiser yourself, and tickets sent on to someone else. */}
      <nav aria-label="More email tools" className={`flex flex-wrap items-center gap-x-6 border-t border-surface-border pt-4 ${T.bodyS}`}>
        <Link href={EVENT_MESSAGES_HREF} className={linkClass}>
          Event messages
        </Link>
        <Link href={SEND_EMAIL_HREF} className={linkClass}>
          Send an email
        </Link>
        <Link href={TICKET_TRANSFERS_HREF} className={linkClass}>
          Ticket transfers
        </Link>
      </nav>
    </AdminPage>
  );
}
