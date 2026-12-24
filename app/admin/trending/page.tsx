import type { Metadata } from "next";
import { Suspense } from "react";
import AdminPage from "@/components/admin/AdminPage";
import AdminTrendingList from "@/components/admin/AdminTrendingList";
import { LoadingState } from "@/components/ui/ProgressLoader";

export const metadata: Metadata = { title: "Trending — Sheltüh admin" };

export default function AdminTrendingPage() {
  return (
    <AdminPage
      crumbs={[{ href: "/admin", label: "Admin" }]}
      title="Trending"
      intro="What shows in Trending on Discover. Boost an event to the top, or keep one out. Everything else is ranked by sales and saves."
    >
      {/* The view lives in the URL (useSearchParams), so the list renders on the client. */}
      <Suspense fallback={<LoadingState text="Loading…" />}>
        <AdminTrendingList />
      </Suspense>
    </AdminPage>
  );
}
