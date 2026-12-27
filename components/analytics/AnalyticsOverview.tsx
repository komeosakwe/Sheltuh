"use client";

import { useCallback, useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import DashEmptyState from "@/components/dashboard/ui/DashEmptyState";
import { TicketIcon } from "@/components/dashboard/ui/icons";
import { Notice } from "@/components/ui/Section";
import { viewsCoverage, isViewsUnreliable, unreliableDays } from "@/lib/analytics-data";
import { daysInRange, formatCount } from "@/lib/analytics-format";
import { rangeLabel, rangeSearch, toQuery } from "@/lib/analytics-range";
import { downloadAnalyticsOverviewCsv, getAnalyticsOverview } from "@/lib/api/analytics";
import type { GetToken } from "@/lib/api/client";
import type { AnalyticsOverview as Overview, AnalyticsOverviewEvent } from "@/lib/api/types";
import { eventZone, formatEventDateShort } from "@/lib/format";
import AnalyticsGate, { NotApprovedOrganiser } from "./AnalyticsGate";
import EventRows from "./EventRows";
import EventTable from "./EventTable";
import ExportCsvButton from "./ExportCsvButton";
import HowWeCount from "./HowWeCount";
import MetricGrid, { widestValue } from "./MetricGrid";
import OutboundClicks from "./OutboundClicks";
import { ViewsFootnote } from "./Notes";
import AnalyticsTopBar from "./AnalyticsTopBar";
import RangeControls from "./RangeControls";
import ReportSection from "./ReportSection";
import { buildStats, failureKind, rangeErrorMessage, useKeyedLoad, type EventReportRow } from "./shared";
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
 * The page's head: "Analytics" (Bold 28, 32 from 768px) and its line (Body/S, 16px from 768px, text/secondary) close under it. The H1
 * is in text/primary, like every other dashboard page's.
 */
function header() {
  return (
    <div data-analytics-head="" className="flex min-w-0 flex-col gap-1">
      <h1 className="dash-h2 break-words">Analytics</h1>
      <p className="dash-body-s text-muted md:text-base">Orders, sales and page views across your events.</p>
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
  // The toolbar's search: narrows By event by title.
  const [search, setSearch] = useState("");
  // The events that are open in By event: kept through a search, a new range and a failed load, to compare the same ones.
  const [openEvents, setOpenEvents] = useState<ReadonlySet<string>>(() => new Set());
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

  function toggleEvent(eventId: string) {
    setOpenEvents((now) => {
      const next = new Set(now);
      if (!next.delete(eventId)) next.add(eventId);
      return next;
    });
  }

  return (
    // Room for •••'s panel, which the dashboard's frame would cut off under a short report (an error, no events).
    <div className={`flex flex-col gap-4 ${menuShown ? "min-h-160" : ""}`.trim()}>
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
    return (
      <OverviewBody data={data} busy={loading || stale} search={search} openEvents={openEvents} onToggleEvent={toggleEvent} />
    );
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

function OverviewBody({
  data,
  busy,
  search,
  openEvents,
  onToggleEvent,
}: {
  data: Overview;
  busy: boolean;
  search: string;
  openEvents: ReadonlySet<string>;
  onToggleEvent: (eventId: string) => void;
}) {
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
  // Null (no section, nothing in the rows) when the organiser has no external event.
  const clicks = data.outboundClicks ?? null;
  const rows = data.events.map((event) => eventRow(event, counted, days));
  // Every event's, not only the ones a search shows, so the columns don't move while typing.
  const digits = widestValue([...stats, ...rows.flatMap((row) => row.stats)]);
  const shownIds = new Set(shown.map((event) => event.eventId));
  const shownRows = rows.filter((row) => shownIds.has(row.eventId));

  return (
    <div aria-busy={busy || undefined} className={`@container flex flex-col gap-5 ${busy ? "opacity-60" : ""}`.trim()}>
      <div>
        <MetricGrid stats={stats} digits={digits} />
        <div className="text-xs text-muted">
          <ViewsFootnote
            coverage={coverage}
            viewsTrackedSince={data.viewsTrackedSince}
            unreliable={unreliableDays(data.byDay)}
            unreliableRange={isViewsUnreliable(data) || isViewsUnreliable(data.totals)}
          />
        </div>
      </div>
      {clicks && (
        <OutboundClicks
          clicks={clicks}
          range={data.range}
          days={days}
          previousLabel={data.previous ? previousLabelFor(data.range) : undefined}
          intro="Clicks on “Buy tickets” links. Those sales happen on other sites, so they aren’t in the sales numbers above."
          compact
        />
      )}
      <ReportSection title="By event" titleId="by-event" action={<CompareEventsLink comparable={comparable} />}>
        {shownRows.length > 0 && (
          <>
            {/* From 768px of the page's own column all six numbers fit beside the name; under that, rows that open.
                display:none takes the other out of the accessibility tree. */}
            <div className="@3xl:hidden">
              <EventRows label={EVENTS_LABEL} rows={shownRows} digits={digits} open={openEvents} onToggle={onToggleEvent} />
            </div>
            <div className="hidden @3xl:block">
              <EventTable caption={EVENTS_LABEL} rows={shownRows} />
            </div>
          </>
        )}
        {shownRows.length === 0 && (
          <p role="status" className="dash-body-s text-muted">
            No events match &ldquo;{search.trim()}&rdquo;.
          </p>
        )}
        {searching && shownRows.length > 0 && (
          <p className="mt-3 dash-body-s text-muted">
            Showing {formatCount(shownRows.length)} of {formatCount(data.events.length)} events. The numbers above are for
            every event.
          </p>
        )}
        <CompareEventsNote comparable={comparable} />
        {data.eventsTruncated && (
          <p className="mt-3 text-xs text-muted">
            Only your first 500 events are listed. The totals above include every event.
          </p>
        )}
      </ReportSection>
      <HowWeCount labels={[...stats.map((stat) => stat.label), ...(clicks ? ["Ticket link clicks"] : [])]} />
    </div>
  );
}

const EVENTS_LABEL = "Views and sales by event";

/** An event's row in By event, its values formatted as the summary's are. */
function eventRow(event: AnalyticsOverviewEvent, viewsCounted: boolean, days: number): EventReportRow {
  return {
    eventId: event.eventId,
    title: event.title || "Untitled event",
    date: formatEventDateShort(event.startsAt, eventZone(event.timeZone)),
    status: event.status,
    views: viewsCounted ? formatCount(event.totals.views) : null,
    ticketsSold: formatCount(event.totals.ticketsSold),
    stats: buildStats({ totals: event.totals, viewsCounted, previousViewsCounted: false, days, withFees: false }),
    clicks: event.outboundClicks ? formatCount(event.outboundClicks.total) : null,
    href: `/dashboard/events/${encodeURIComponent(event.eventId)}/analytics`,
  };
}
