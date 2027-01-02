import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import ContentBoard from "@/components/admin/content/ContentBoard";
import SalesAdminPage from "@/components/admin/sales/SalesAdminPage";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { contentBoardEnabled } from "@/lib/content-board-flag";

export const metadata: Metadata = { title: "Content — Sheltüh admin" };

/** The content board (docs/architecture-content-board.md): a 404 while NEXT_PUBLIC_CONTENT_BOARD is off. */
export default function AdminContentPage() {
  if (!contentBoardEnabled()) notFound();
  return (
    <Suspense
      fallback={
        <SalesAdminPage title="Content" spacing={24}>
          <LoadingState text="Loading content…" />
        </SalesAdminPage>
      }
    >
      <ContentBoard />
    </Suspense>
  );
}
