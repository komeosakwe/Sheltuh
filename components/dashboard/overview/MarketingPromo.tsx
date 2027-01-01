"use client";

import Link from "next/link";
import { useId, useState } from "react";
import {
  DASHBOARD_PROMO_BODY,
  DASHBOARD_PROMO_DISMISS,
  DASHBOARD_PROMO_LINK,
  DASHBOARD_PROMO_TITLE,
} from "@/components/marketing/marketing-content";
import { CloseIcon } from "@/components/ui/Sheet";
import { MARKETING_HREF } from "@/lib/marketing-flag";

/**
 * The Overview's marketing card (NEXT_PUBLIC_MARKETING_PAGE, lib/marketing-flag.ts; OverviewContent decides whether
 * it shows): "Want a bigger crowd? Our team can run your marketing." and a link to /marketing, in a white card with
 * the 1px edge (GetStarted's), the close button at its top right. A preview: hiding it lasts until the page is left
 * (nothing is stored), and focus then goes to the Overview's heading so it isn't lost with the button.
 */
export default function MarketingPromo({ onHidden }: { onHidden?: () => void }) {
  const titleId = useId();
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <section
      aria-labelledby={titleId}
      data-marketing-promo=""
      className="flex items-start gap-3 rounded-card border border-surface-border bg-card p-4 md:px-6"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4">
        <div className="flex min-w-0 flex-col gap-1 sm:flex-1">
          <h2 id={titleId} className="dash-body-s font-bold break-words md:dash-body-m md:font-bold">
            {DASHBOARD_PROMO_TITLE}
          </h2>
          <p className="dash-body-s break-words text-muted">{DASHBOARD_PROMO_BODY}</p>
        </div>
        <Link
          href={MARKETING_HREF}
          className="dash-body-s inline-flex min-h-6 shrink-0 items-center gap-1 self-start font-medium text-foreground underline underline-offset-2 hover:decoration-2 sm:self-center pointer-coarse:min-h-11"
        >
          {DASHBOARD_PROMO_LINK}
          <span aria-hidden="true">→</span>
        </Link>
      </div>
      <button
        type="button"
        aria-label={DASHBOARD_PROMO_DISMISS}
        onClick={() => {
          setHidden(true);
          onHidden?.();
        }}
        className="-my-2 -me-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground"
      >
        <CloseIcon />
      </button>
    </section>
  );
}
