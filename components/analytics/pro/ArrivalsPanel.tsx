import { Panel } from "@/components/ui/Section";
import { formatCount } from "@/lib/analytics-format";
import type { AnalyticsEventSummary, Arrivals } from "@/lib/api/types";
import { eventZone, formatEventDateShort, formatEventTime } from "@/lib/format";
import { arrivalSessions, halfArrivedBy, type ArrivalBar } from "@/lib/insights";
import { zoneShortLabel } from "@/lib/time-zones";
import CountBars from "../CountBars";
import NumbersTable from "../NumbersTable";

const PEOPLE = ["person", "people"] as const;

/** Why there's no picture: said plainly, and never as nobody coming. */
function nothingToShow({ door, ticketsSold }: Arrivals): string | null {
  if (ticketsSold === 0) return "There are no sold tickets to check in.";
  if (door === "not-yet") return "Nothing scanned yet. Arrivals show here once you scan tickets at the door.";
  if (door === "not-scanned") return "Tickets weren’t scanned at the door, so we can’t say when people arrived.";
  if (door === "deleted") return "Check-ins are deleted 25 months after an event ends, so there’s no record left.";
  return null;
}

/** When people were let in, by the quarter hour their ticket was scanned. */
export default function ArrivalsPanel({ arrivals, event }: { arrivals: Arrivals; event: AnalyticsEventSummary }) {
  const zone = eventZone(event.timeZone);
  const time = (iso: string) => formatEventTime(iso, zone);
  const span = (bar: ArrivalBar) => `${time(bar.at)} to ${time(new Date(Date.parse(bar.at) + bar.minutes * 60_000).toISOString())}`;
  const nothing = nothingToShow(arrivals);
  const sessions = nothing ? [] : arrivalSessions(arrivals);
  const most = Math.max(0, ...arrivals.buckets.map((bucket) => bucket.people));
  const top = arrivals.buckets.filter((bucket) => bucket.people === most);
  const half = arrivals.enough ? halfArrivedBy(arrivals) : null;
  const scanned = `${formatCount(arrivals.checkedIn)} of ${formatCount(arrivals.ticketsSold)} tickets scanned`;

  return (
    <Panel headingLevel={3} title="Arrivals" titleId="arrivals">
      {nothing ? (
        <p className="text-sm text-muted">{nothing}</p>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex max-w-2xl flex-col gap-1 text-sm">
            <p>
              <span className="font-semibold">{scanned}.</span>{" "}
              {arrivals.enough ? (
                <>
                  {top.length === 1 && (
                    <>
                      The busiest {arrivals.minutes} minutes were {span({ at: top[0].at, minutes: arrivals.minutes, people: most })} ({formatCount(most)}{" "}
                      {most === 1 ? "person" : "people"}).{" "}
                    </>
                  )}
                  {half && sessions.length === 1 && <>Half of them were in by {time(half)}.</>}
                </>
              ) : arrivals.door === "few" ? (
                "Most tickets weren’t scanned, so this doesn’t show when people arrived overall."
              ) : (
                "That’s too few to draw much from."
              )}
            </p>
            <p className="text-muted">
              In {zoneShortLabel(zone, event.state)}. Anyone let in without a scan isn&rsquo;t here, and tickets scanned while the phone was
              offline show when it reconnected.
            </p>
          </div>
          {sessions.map((bars) => {
            const middle = bars.length >= 8 ? Math.floor((bars.length - 1) / 2) : null;
            const last = bars.length > 1 ? bars.length - 1 : null;
            const date = formatEventDateShort(bars[0].at, zone);
            return (
              <CountBars
                key={bars[0].at}
                title={sessions.length > 1 ? `People in every ${bars[0].minutes} minutes, ${date}` : `People in every ${bars[0].minutes} minutes`}
                unit={PEOPLE}
                summary={`From ${time(bars[0].at)} on ${date}.`}
                bars={bars.map((bar, i) => ({
                  key: bar.at,
                  label: span(bar),
                  tick: i === 0 || i === middle || i === last ? time(bar.at) : undefined,
                  value: bar.people,
                }))}
              />
            );
          })}
          <NumbersTable
            label="Show the arrivals as a table"
            caption="People let in, by time"
            columns={[
              { key: "time", label: "Time" },
              { key: "people", label: "People", numeric: true },
            ]}
            rows={arrivals.buckets.map((bucket) => ({
              key: bucket.at,
              header: `${sessions.length > 1 ? `${formatEventDateShort(bucket.at, zone)}, ` : ""}${span({ ...bucket, minutes: arrivals.minutes })}`,
              cells: [formatCount(bucket.people)],
            }))}
          />
        </div>
      )}
    </Panel>
  );
}
