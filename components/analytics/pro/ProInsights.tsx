"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import ProNote from "@/components/pro/ProNote";
import { PRO_HREF } from "@/components/pro/pro-copy";
import { Button } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import { ApiError, type GetToken } from "@/lib/api/client";
import { getEventInsights } from "@/lib/api/pro";
import type { AnalyticsEventSummary, EventInsights } from "@/lib/api/types";
import { useHostPlan } from "@/lib/auth/useHostPlan";
import { backLinkClass, useKeyedLoad } from "../shared";
import ArrivalsPanel from "./ArrivalsPanel";
import SalesPacePanel from "./SalesPacePanel";
import SalesTimesPanel from "./SalesTimesPanel";
import TicketReleasesPanel from "./TicketReleasesPanel";

const HEADING_ID = "pro-insights";

/** Whether an event can have Pro's reports: its tickets are sold here. */
function soldHere(event: AnalyticsEventSummary): boolean {
  return event.ticketingMode !== "external";
}

/** The way down to the reports from the top of a long page, for a host who has them. */
export function ProInsightsJump({ event }: { event: AnalyticsEventSummary }) {
  const { plan } = useHostPlan();
  if (plan?.plan !== "pro" || !event.everPublished || !soldHere(event)) return null;
  return (
    <a href={`#${HEADING_ID}`} className={backLinkClass}>
      Pro insights
    </a>
  );
}

/**
 * Pro's reports on one event, under the free ones: sales pace, when tickets
 * sell, arrivals and ticket releases. Nothing at all (and no request but the
 * plan's) for a host without Pro, unless they could buy it: then one line.
 */
export default function ProInsights({ event, getToken }: { event: AnalyticsEventSummary; getToken: GetToken }) {
  const { plan, refetch } = useHostPlan();
  if (!plan || !soldHere(event)) return null;
  if (plan.plan !== "pro") {
    return plan.billing.available ? <ProNote priceCents={plan.billing.priceCents}>See sales pace, sale times, arrivals and ticket releases</ProNote> : null;
  }
  return <Reports key={event.eventId} eventId={event.eventId} getToken={getToken} onNoPro={refetch} />;
}

function Reports({ eventId, getToken, onNoPro }: { eventId: string; getToken: GetToken; onNoPro: () => Promise<void> }) {
  const [attempt, setAttempt] = useState(0);
  const load = useCallback(() => getEventInsights(eventId, getToken), [eventId, getToken]);
  const { loading, error, data } = useKeyedLoad<EventInsights>(`${eventId}|${attempt}`, load);
  const ended = error instanceof ApiError && error.status === 402;

  // Pro ended since the plan was read: read it again, and this gives way to what the new one says.
  useEffect(() => {
    if (ended) void onNoPro();
  }, [ended, onNoPro]);

  return (
    <section aria-labelledby={HEADING_ID} aria-busy={loading || undefined} data-pro-insights="" className="flex flex-col gap-12 sm:gap-16">
      <div className="flex flex-col gap-2 border-t border-foreground pt-5">
        <h2 id={HEADING_ID} tabIndex={-1} className="dash-h3 scroll-mt-24 outline-offset-2">
          Pro insights
        </h2>
        <p className="text-sm text-muted">These cover the event&rsquo;s whole life, whatever the dates above.</p>
      </div>
      {body()}
    </section>
  );

  function body() {
    if (ended) {
      return (
        <Notice role="status">
          Pro isn&rsquo;t on for your account any more.{" "}
          <Link href={PRO_HREF} className="font-semibold underline underline-offset-4">
            See your plan
          </Link>
        </Notice>
      );
    }
    if (error) {
      return (
        <div>
          <Notice tone="danger" role="alert">
            {error instanceof ApiError && error.status === 429 ? error.message : "Couldn’t load your Pro insights."}
          </Notice>
          <Button variant="outline" size="lg" className="mt-3" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        </div>
      );
    }
    if (!data) {
      return (
        <div className="min-h-96">
          <LoadingState text="Loading Pro insights…" />
        </div>
      );
    }
    const started = data.salesPace.daysBefore === null;
    return (
      <>
        <SalesPacePanel pace={data.salesPace} />
        <SalesTimesPanel times={data.salesTimes} event={data.event} started={started} />
        <ArrivalsPanel arrivals={data.arrivals} event={data.event} />
        <TicketReleasesPanel releases={data.releases} event={data.event} now={data.generatedAt} />
      </>
    );
  }
}
