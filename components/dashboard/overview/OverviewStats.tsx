import type { ReactNode } from "react";
import type { OrganiserOverview } from "@/lib/api/types";
import { formatWeekCount } from "@/lib/organiser-dashboard";

/**
 * One of the Overview's stat cards (Latte's FINAL "Stat" in 807:11407 and 807:11772): white, a 1px border/subtle
 * edge, radius 16, the number over its name, 8px apart and centred.
 *
 * - From 768px: 24px above and below and 16 at the sides; the number Heading/H2 (Bold 32), the name Body/S
 *   text/secondary in the frame's 69px-wide box, so it runs onto two or three lines ("Tickets / this week").
 * - Phones: 16 above and below and 8 at the sides; the number Mobile/H3 (Bold 20), the name centred across the card.
 *
 * A figure and its name, read in turn (not headings).
 */
function StatCard({ value, label }: { value: ReactNode; label: ReactNode }) {
  return (
    <div
      data-stat-card="plain"
      className="flex min-w-0 flex-col items-center gap-2 rounded-card border border-surface-border bg-card px-2 py-4 text-foreground md:px-4 md:py-6"
    >
      <p className="dash-h4 break-words whitespace-nowrap md:dash-h2">{value}</p>
      <p className="dash-body-s w-full text-center break-words text-muted md:w-[69px] md:text-left">{label}</p>
    </div>
  );
}

/**
 * The three cards in a row (the 390 frame 807:11772 too): 8px apart on a phone, 16 from 768px. Each is at least
 * 4.75rem wide, so with larger text they drop to fewer a row rather than spill out of their cards.
 */
export function StatCards({ tickets, views, followers }: { tickets: ReactNode; views: ReactNode; followers: ReactNode }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,4.75rem),1fr))] items-start gap-2 md:grid-cols-3 md:gap-4">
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
 * views" for short on a phone, as the 390 frame says it). All are the last 7 Melbourne days, today included (the API's
 * `thisWeek`); followers are a count only. Views the API says may be short (some days not counted yet, or some views
 * not recorded) get a line under the cards saying so, rather than passing a low number off as the whole.
 */
export default function OverviewStats({ week }: { week: OrganiserOverview["thisWeek"] }) {
  const viewsShort = week.viewsUnreliable || !week.viewsComplete;
  return (
    <section aria-label="This week" className="flex flex-col gap-3">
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
