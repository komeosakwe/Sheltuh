"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import DashEmptyState from "@/components/dashboard/ui/DashEmptyState";
import { TicketIcon } from "@/components/dashboard/ui/icons";
import { Notice, Panel } from "@/components/ui/Section";
import { viewsCoverage, isViewsUnreliable, unreliableDays } from "@/lib/analytics-data";
import { daysInRange, formatCount } from "@/lib/analytics-format";
import { rangeLabel, rangeSearch, toQuery } from "@/lib/analytics-range";
import { downloadAnalyticsOverviewCsv, getAnalyticsOverview } from "@/lib/api/analytics";
import type { GetToken } from "@/lib/api/client";
import type { AnalyticsOverview as Overview } from "@/lib/api/types";
import { eventZone, formatAudExact, formatEventDateShort } from "@/lib/format";
import AnalyticsGate, { NotApprovedOrganiser } from "./AnalyticsGate";
import DataTable from "./DataTable";
import ExportCsvButton from "./ExportCsvButton";
import { ValueOrNoData } from "./NoData";
import OutboundClicks from "./OutboundClicks";
import { AnalyticsPrivacyNote, ViewsFootnote } from "./Notes";
import AnalyticsTopBar from "./AnalyticsTopBar";
import RangeControls from "./RangeControls";
import { STATUS_LABEL, buildStats, failureKind, rangeErrorMessage, rowConversion, useKeyedLoad } from "./shared";
import StatGrid from "./StatGrid";
import { previousLabelFor } from "./TimeSeriesChart";
import { useAnalyticsRange } from "./useAnalyticsRange";
import { LoadingState } from "@/components/ui/ProgressLoader";
import CompareEventsLink, { CompareEventsNote } from "./pro/CompareEventsLink";

const PATH = "/dashboard/analytics";

/** /dashboard/analytics (docs/design/favourites-analytics.md §5.18): every one of the organiser's events. */
export default function AnalyticsOverview() {
  // The organiser nav (app/dashboard/layout.tsx) is the way back to Your events.
  return (
    <AnalyticsGate title="Analytics" returnTo={PATH}>
      {(getToken) => <OverviewReport getToken={getToken} />}
    </AnalyticsGate>
  );
}

/**
 * The page's head (Latte's FINAL 807:11685): "Analytics" (Heading/H1, 40, -6%) and, 24px under it, its line (Body/M,
 * text/secondary). The frame draws the H1 in text/secondary; the owner flagged that as looking faded, so it's in
 * text/primary like every other dashboard page's H1 (Events, Payouts, Settings 434:7610).
 */
function header() {
  return (
    <div data-analytics-head="" className="flex min-w-0 flex-col gap-6">
      <h1 className="dash-h1 break-words">Analytics</h1>
      <p className="dash-body-m text-muted">Orders, sales and page views across your events.</p>
    </div>
  );
}

function OverviewReport({ getToken }: { getToken: GetToken }) {
  const { range, setRange, today } = useAnalyticsRange({ allowAllTime: false, defaultPreset: "30d" });
  const [attempt, setAttempt] = useState(0);
  const query = useMemo(() => toQuery(range, today), [range, today]);
  const key = `${rangeSearch(range)}|${attempt}`;
  // `attempt` is part of the key, so Try again reloads.
  const load = useCallback(() => getAnalyticsOverview(getToken, query), [getToken, query]);
  const { loading, error, data, stale } = useKeyedLoad<Overview>(key, load);
  const label = rangeLabel(range);
  const failure = error ? failureKind(error) : null;
  // The top bar's search (807:11697): narrows the By event table by title.
  const [search, setSearch] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [dismissedRangeError, setDismissedRangeError] = useState<string | null>(null);

  if (failure === "forbidden") {
    return (
      <>
        {header()}
        <NotApprovedOrganiser />
      </>
    );
  }

  const rangeError = rangeErrorMessage(error);
  const controls = (
    <RangeControls
      value={range}
      onChange={setRange}
      allowAllTime={false}
      busy={loading}
      today={today}
      rangeError={rangeError}
      stacked
    />
  );

  const exportButton = data && !error && data.events.length > 0 && (
    <ExportCsvButton
      rangeLabel={label}
      filename={`sheltuh-analytics_${data.range.from}_${data.range.to}.csv`}
      fetchCsv={() => downloadAnalyticsOverviewCsv(getToken, query)}
    />
  );

  // A range the API refused opens ••• so its message on To is seen; closing it puts that message away.
  const menuShown = menuOpen || (rangeError !== null && rangeError !== dismissedRangeError);
  function setMenuShown(open: boolean) {
    setMenuOpen(open);
    if (!open) setDismissedRangeError(rangeError);
  }

  // 24px between the head, the top bar and what follows, as the FINAL Analytics frame (807:11685) spaces them.
  return (
    <div className="flex flex-col gap-6">
      {header()}
      <AnalyticsTopBar
        query={search}
        onQueryChange={setSearch}
        menuOpen={menuShown}
        onMenuOpenChange={setMenuShown}
        menu={
          <>
            {controls}
            {exportButton}
          </>
        }
      />
      {renderResults()}
      <p role="status" className="sr-only">
        {data && !loading && !error ? `Showing ${label}.` : ""}
      </p>
    </div>
  );

  function renderResults() {
    if (error) {
      return (
        <div>
          <Notice tone="danger" role="alert">
            Couldn&rsquo;t load analytics.
          </Notice>
          <Button variant="outline" size="lg" className="mt-3" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        </div>
      );
    }
    if (!data) {
      return (
        <div aria-busy="true" className="min-h-96">
          <LoadingState text="Loading analytics…" />
        </div>
      );
    }
    if (data.events.length === 0) {
      return (
        <DashEmptyState
          name="analytics"
          icon={TicketIcon}
          title="No orders yet"
          headingLevel={2}
        >
          When people buy tickets, each order shows up here with the buyer, tickets and money in. You can export it as a
          CSV.
        </DashEmptyState>
      );
    }
    return <OverviewBody data={data} busy={loading || stale} search={search} />;
  }
}

/** The events whose title has every word of `search` (any case); all of them for an empty search. */
export function eventsMatching<T extends { title: string }>(events: T[], search: string): T[] {
  const words = search.toLocaleLowerCase("en-AU").split(/\s+/).filter(Boolean);
  if (words.length === 0) return events;
  return events.filter((event) => {
    const title = (event.title || "Untitled event").toLocaleLowerCase("en-AU");
    return words.every((word) => title.includes(word));
  });
}

function OverviewBody({ data, busy, search }: { data: Overview; busy: boolean; search: string }) {
  const shown = eventsMatching(data.events, search);
  const comparable = data.events.filter((event) => event.ticketingMode !== "external").length;
  const searching = shown.length !== data.events.length;
  const coverage = viewsCoverage(data.range, data.viewsTrackedSince);
  const counted = coverage !== "none";
  const previousCounted = data.previous ? viewsCoverage(data.previous.range, data.viewsTrackedSince) !== "none" : false;
  const days = daysInRange(data.range.from, data.range.to);
  const stats = buildStats({
    totals: data.totals,
    previous: data.previous?.totals,
    viewsCounted: counted,
    previousViewsCounted: previousCounted,
    days,
    withFees: false,
  });
  // Null (no column, no section) when the organiser has no external event.
  const clicks = data.outboundClicks ?? null;

  return (
    <div aria-busy={busy || undefined} className={`flex flex-col gap-12 sm:gap-16 ${busy ? "opacity-60" : ""}`.trim()}>
      <StatGrid
        stats={stats}
        footnote={
          <ViewsFootnote
            coverage={coverage}
            viewsTrackedSince={data.viewsTrackedSince}
            unreliable={unreliableDays(data.byDay)}
            unreliableRange={isViewsUnreliable(data) || isViewsUnreliable(data.totals)}
          />
        }
      />
      {clicks && (
        <OutboundClicks
          clicks={clicks}
          range={data.range}
          days={days}
          previousLabel={data.previous ? previousLabelFor(data.range) : undefined}
          intro="Clicks on “Buy tickets” links. Those sales happen on other sites, so they aren’t in the sales numbers above."
        />
      )}
      <Panel title="By event" titleId="by-event">
        <CompareEventsLink comparable={comparable} />
        <DataTable
          caption="Views and sales by event"
          columns={[
            { key: "event", label: "Event" },
            { key: "views", label: "Views", numeric: true },
            { key: "orders", label: "Orders", numeric: true },
            { key: "tickets", label: "Tickets", numeric: true },
            { key: "gross", label: "Gross", numeric: true },
            { key: "net", label: "Net", numeric: true },
            { key: "conversion", label: "Conversion", numeric: true },
            ...(clicks ? [{ key: "clicks", label: "Ticket link clicks", numeric: true }] : []),
          ]}
          rows={shown.map((event) => ({
            key: event.eventId,
            header: (
              <span className="flex flex-col">
                <Link
                  href={`/dashboard/events/${encodeURIComponent(event.eventId)}/analytics`}
                  className="inline-flex min-h-6 items-center font-semibold underline-offset-4 hover:underline"
                >
                  {event.title || "Untitled event"}
                </Link>
                <span className="text-xs text-muted">
                  {formatEventDateShort(event.startsAt, eventZone(event.timeZone))} · {STATUS_LABEL[event.status]}
                </span>
              </span>
            ),
            cells: [
              <ValueOrNoData key="v" value={counted ? formatCount(event.totals.views) : null} />,
              formatCount(event.totals.orders),
              formatCount(event.totals.ticketsSold),
              formatAudExact(event.totals.grossCents),
              formatAudExact(event.totals.netCents),
              <ValueOrNoData key="c" value={rowConversion(event.totals, counted)} />,
              // Only external events have a ticket link to click.
              ...(clicks
                ? [<ValueOrNoData key="k" value={event.outboundClicks ? formatCount(event.outboundClicks.total) : null} />]
                : []),
            ],
          }))}
          // The totals are every event's, so they're shown only while the table lists every event.
          totals={searching ? undefined : [
            <ValueOrNoData key="v" value={counted ? formatCount(data.totals.views) : null} />,
            formatCount(data.totals.orders),
            formatCount(data.totals.ticketsSold),
            formatAudExact(data.totals.grossCents),
            formatAudExact(data.totals.netCents),
            <ValueOrNoData key="c" value={rowConversion(data.totals, counted)} />,
            ...(clicks ? [formatCount(clicks.total)] : []),
          ]}
        />
        {shown.length === 0 && (
          <p role="status" className="mt-4 dash-body-s text-muted">
            No events match &ldquo;{search.trim()}&rdquo;.
          </p>
        )}
        {searching && shown.length > 0 && (
          <p className="mt-4 dash-body-s text-muted">
            Showing {formatCount(shown.length)} of {formatCount(data.events.length)} events. The numbers above are for
            every event.
          </p>
        )}
        <CompareEventsNote comparable={comparable} />
        {data.eventsTruncated && (
          <p className="mt-4 text-xs text-muted">
            Only your first 500 events are listed. The totals include every event.
          </p>
        )}
      </Panel>
      <AnalyticsPrivacyNote />
    </div>
  );
}
