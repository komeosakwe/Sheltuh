import type { CSSProperties, ReactNode } from "react";
import type { OrganiserOverview } from "@/lib/api/types";
import { formatWeekCount } from "@/lib/organiser-dashboard";

/**
 * One of the Overview's stat cards: a 1px border/subtle edge, radius 16, 12px above and below and 8 at the sides, the
 * number (dash-figure) over its name in Body/S text/secondary, centred. A figure and its name, read in turn (not
 * headings).
 */
function StatCard({ value, label }: { value: string; label: ReactNode }) {
  return (
    <div
      data-stat-card="plain"
      className="@container flex min-w-0 flex-col items-center gap-1 rounded-card border border-surface-border bg-card px-2 py-3 text-center text-foreground"
    >
      <p className="dash-figure">{value}</p>
      <p className="dash-body-s w-full break-words text-muted">{label}</p>
    </div>
  );
}

/** The three cards' places, equal in width and height whatever they hold (the loading page draws them grey). */
export const STAT_GRID = "grid auto-rows-fr grid-cols-[repeat(auto-fit,minmax(min(100%,4.75rem),1fr))] gap-2 md:grid-cols-3 md:gap-3";

/**
 * The three cards in a row. Each is at least 4.75rem wide, so with larger text they drop to fewer a row rather than
 * spill out of their cards; the numbers are sized by the longest, so the three stay alike.
 */
function StatCards({ tickets, views, followers }: { tickets: string; views: string; followers: string }) {
  const digits = Math.max(tickets.length, views.length, followers.length);
  return (
    <div className={STAT_GRID} style={{ "--figure-digits": digits } as CSSProperties}>
      <StatCard value={tickets} label="Tickets this week" />
      <StatCard
        value={views}
        label={
          <>
            <span className="md:hidden">Page views</span>
            <span className="hidden md:inline">Event page views</span>
          </>
        }
      />
      <StatCard value={followers} label="New followers" />
    </div>
  );
}

/**
 * The Overview's three stat cards ("+86 Tickets this week", "+412 Event page views", "+21 New followers"; "Page
 * views" for short on a phone). All are the last 7 Melbourne days, today included (the API's
 * `thisWeek`); followers are a count only. Views the API says may be short (some days not counted yet, or some views
 * not recorded) get a line under the cards saying so, rather than passing a low number off as the whole.
 */
export default function OverviewStats({ week }: { week: OrganiserOverview["thisWeek"] }) {
  const viewsShort = week.viewsUnreliable || !week.viewsComplete;
  return (
    <section aria-label="This week" className="flex flex-col gap-2">
      <StatCards
        tickets={formatWeekCount(week.ticketsSold)}
        views={formatWeekCount(week.views)}
        followers={formatWeekCount(week.newFollowers)}
      />
      {viewsShort && (
        <p data-views-note="" className="dash-body-s text-muted">
          Some of this week’s page views weren’t counted, so the number may be low.
        </p>
      )}
    </section>
  );
}
