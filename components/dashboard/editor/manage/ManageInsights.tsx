"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getEventAnalytics } from "@/lib/api/analytics";
import type { GetToken } from "@/lib/api/client";
import type { AnalyticsTotals } from "@/lib/api/types";
import { soldLine, viewsLine } from "./manage-summary";

export type InsightsState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; totals: Pick<AnalyticsTotals, "views" | "orders" | "ticketsSold" | "conversionRate"> };

/**
 * The event's numbers for the Manage page (its whole life so far: GET
 * /organisers/me/events/{id}/analytics, lib/api/analytics.ts): the views and
 * conversion in the Insights box, the orders on the tabs. Read once per event
 * (none for `null`); a failure is said in the box, never swallowed.
 */
export function useEventInsights(eventId: string | null, getToken: GetToken): InsightsState {
  const [loaded, setLoaded] = useState<{ eventId: string; state: InsightsState } | null>(null);

  useEffect(() => {
    // No event to read (a new one, or the editor isn't the Manage page): nothing is asked for.
    if (eventId === null) return;
    let cancelled = false;
    getEventAnalytics(eventId, getToken)
      .then((analytics) => {
        if (!cancelled) setLoaded({ eventId, state: { kind: "ready", totals: analytics.totals } });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ eventId, state: { kind: "error" } });
      });
    return () => {
      cancelled = true;
    };
  }, [eventId, getToken]);

  return loaded?.eventId === eventId ? loaded.state : { kind: "loading" };
}

/**
 * The grey box under the settings (frame: "Insights", surface/muted, radius 16, 24px in): "86 / 120 sold ·
 * 595 views · 8.7% conversion" in Mono/S text/secondary, then "See insights →" (Body/S Strong) to the
 * event's report. Sold and places come from the event itself; the views and conversion once they've
 * loaded (said politely as they arrive). Before it's live there's nothing to count: "Not live yet · no
 * sales or views" (frame 807:11533), or for a draft never sent "Not published yet · no sales or views"
 * and "Insights show after you publish" (frame 807:12470).
 */
export function InsightsBox({
  insightsHref,
  sold,
  spots,
  external,
  state,
  stage = "live",
}: {
  insightsHref: string;
  sold: number;
  spots: number;
  /** Tickets sold on another site: no sales here to count. */
  external: boolean;
  state: InsightsState;
  /** Live (or ended, or sold out): the numbers. Not live yet, or never published: the frames' lines. */
  stage?: "live" | "not_live" | "draft";
}) {
  const sales = external ? null : soldLine(sold, spots);
  const views =
    state.kind === "ready"
      ? viewsLine(state.totals.views, state.totals.conversionRate)
      : state.kind === "loading"
        ? "Loading views…"
        : "Views couldn’t be loaded. See insights for them.";
  const line =
    stage === "draft"
      ? "Not published yet · no sales or views"
      : stage === "not_live"
        ? "Not live yet · no sales or views"
        : [sales, views].filter(Boolean).join(" · ");
  return (
    <section aria-label="Insights" data-insights-box="" className="flex flex-col gap-2 rounded-card bg-surface p-6 text-foreground">
      <p aria-live="polite" className="font-mono text-xs leading-[1.3] break-words text-muted">
        {line}
      </p>
      {stage === "draft" ? (
        <p className="text-sm leading-[1.3] font-medium tracking-[-0.0075em]">Insights show after you publish</p>
      ) : (
        <Link
          href={insightsHref}
          className="inline-flex min-h-11 w-fit items-center text-sm leading-[1.3] font-medium tracking-[-0.0075em] underline-offset-4 hover:underline sm:min-h-0"
        >
          See insights<span aria-hidden="true">&nbsp;→</span>
        </Link>
      )}
    </section>
  );
}
