"use client";

import { useId, useState } from "react";
import { ChevronDownIcon } from "@/components/dashboard/ui/icons";
import { HowWeCountText } from "./Notes";
import { StatDefinitions } from "./StatGrid";

/**
 * The analytics overview's "How we count": closed, its heading and one line; open, the whole explanation (the same as
 * an event's report has) and what each number on the page is (`labels`). The button is the heading, stretched over the
 * line too.
 */
export default function HowWeCount({ labels }: { labels: string[] }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <section aria-labelledby={`${id}-title`} className="border-t border-grey-500 pt-3">
      <div className="relative">
        <h2 id={`${id}-title`} className="dash-h4">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-panel`}
            aria-describedby={open ? undefined : `${id}-line`}
            onClick={() => setOpen((now) => !now)}
            className="flex min-h-11 w-full items-center justify-between gap-4 text-left after:absolute after:inset-0 after:content-['']"
          >
            How we count
            <ChevronDownIcon
              className={`-me-1 size-6 motion-safe:transition-transform motion-safe:duration-200 ${open ? "rotate-180" : ""}`.trim()}
            />
          </button>
        </h2>
        {!open && (
          <p id={`${id}-line`} className="dash-body-s pr-10 text-muted">
            Page views, not unique visitors. Today&rsquo;s numbers are still adding up.
          </p>
        )}
      </div>
      <div id={`${id}-panel`} hidden={!open} className="text-sm">
        <HowWeCountText />
        <h3 className="mt-5 mb-3 font-semibold">How these are worked out</h3>
        <StatDefinitions labels={labels} />
      </div>
    </section>
  );
}
