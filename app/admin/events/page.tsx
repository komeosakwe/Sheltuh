import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import AdminPage from "@/components/admin/AdminPage";
import { NEW_EVENT_HREF } from "@/components/admin/AdminSubNav";
import { adminButtonClass } from "@/components/admin/admin-ui";
import EventQueue from "@/components/admin/EventQueue";
import { LoadingState } from "@/components/ui/ProgressLoader";

export const metadata: Metadata = { title: "Events — Sheltüh admin" };

export default function AdminEventsPage() {
  return (
    <AdminPage
      crumbs={[{ href: "/admin", label: "Admin" }]}
      title="Events"
      spacing={48}
      intro="Approve publishes the event and emails the organiser’s followers. Ask for changes or reject sends your note to the organiser."
      action={
        <Link href={NEW_EVENT_HREF} className={adminButtonClass("primary", "px-6")}>
          + New event
        </Link>
      }
      width="wide"
    >
      {/* The filters live in the URL (useSearchParams), so the queue renders on the client. */}
      <Suspense fallback={<LoadingState text="Loading…" />}>
        <EventQueue />
      </Suspense>
    </AdminPage>
  );
}
