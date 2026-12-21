import type { Metadata } from "next";
import NewsletterConfirm from "@/components/newsletter/NewsletterConfirm";

// The emailed link carries its token in the fragment. next.config.ts also sends
// noindex and no-referrer for this path, as for /waitlist.
export const metadata: Metadata = {
  title: "Confirm your weekly email — Sheltüh",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function NewsletterConfirmPage() {
  return (
    // The site's page edges, with a left-aligned max-w-2xl column.
    <div className="mx-auto max-w-6xl px-5 sm:px-8">
      <div className="flex max-w-2xl flex-col">
        <NewsletterConfirm />
      </div>
    </div>
  );
}
