import { Panel } from "@/components/ui/Section";
import { formatCount } from "@/lib/analytics-format";
import { INSIGHT_MINIMUMS, type AnalyticsEventSummary, type SalesTimes } from "@/lib/api/types";
import { eventZone } from "@/lib/format";
import { busiest, hourLabel, hourSpan, weekdayName } from "@/lib/insights";
import { zoneShortLabel } from "@/lib/time-zones";
import CountBars from "../CountBars";
import NumbersTable from "../NumbersTable";

const ORDERS = ["order", "orders"] as const;
const COLUMNS = [
  { key: "orders", label: "Orders", numeric: true },
  { key: "tickets", label: "Tickets", numeric: true },
];
/** The hours of the week listed when there's enough to rank them. */
const TOP_HOURS = 5;

/** When orders are placed, by hour and by weekday. A "busiest" is named only when the API says there's enough. */
export default function SalesTimesPanel({ times, event, started }: { times: SalesTimes; event: AnalyticsEventSummary; started: boolean }) {
  const zone = zoneShortLabel(eventZone(event.timeZone), event.state);
  const day = times.enough ? busiest(times.byWeekday) : null;
  const hour = times.enough ? busiest(times.byHour) : null;
  const share = (orders: number) => `${formatCount(orders)} of ${formatCount(times.orders)} orders`;
  const top = times.enough
    ? [...times.cells].sort((a, b) => b.orders - a.orders || a.weekday - b.weekday || a.hour - b.hour).slice(0, TOP_HOURS)
    : [];

  return (
    <Panel headingLevel={3} title="When tickets sell" titleId="when-tickets-sell">
      {times.orders === 0 ? (
        <p className="text-sm text-muted">{started ? "No tickets were sold." : "Nothing sold yet. Your sales show here by hour and day."}</p>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex max-w-2xl flex-col gap-1 text-sm">
            {times.enough ? (
              <>
                <p>
                  {day ? (
                    <>
                      <span className="font-semibold">{weekdayName(day.weekday)}</span> is the busiest day ({share(day.orders)}).
                    </>
                  ) : (
                    "No one day stands out."
                  )}{" "}
                  {hour ? (
                    <>
                      <span className="font-semibold">{hourSpan(hour.hour)}</span> is the busiest hour ({share(hour.orders)}).
                    </>
                  ) : (
                    "No one hour stands out."
                  )}
                </p>
              </>
            ) : (
              <p>
                <span className="font-semibold">
                  {formatCount(times.orders)} {times.orders === 1 ? "order" : "orders"}
                  {started ? "" : " so far"}.
                </span>{" "}
                That&rsquo;s too few to say when people tend to buy: it takes {INSIGHT_MINIMUMS.orders}.
              </p>
            )}
            <p className="text-muted">In {zone}.</p>
          </div>
          <div className="grid gap-8 col-lg:grid-cols-12 col-lg:gap-14">
            <div className="min-w-0 col-lg:col-span-7">
              <CountBars
                title="Orders by hour"
                unit={ORDERS}
                bars={times.byHour.map((row) => ({
                  key: String(row.hour),
                  label: hourSpan(row.hour),
                  tick: row.hour % 6 === 0 || row.hour === 23 ? hourLabel(row.hour) : undefined,
                  value: row.orders,
                }))}
              />
            </div>
            <div className="min-w-0 col-lg:col-span-5">
              <CountBars
                title="Orders by weekday"
                unit={ORDERS}
                ticksCentred
                bars={times.byWeekday.map((row) => ({
                  key: String(row.weekday),
                  label: weekdayName(row.weekday),
                  tick: weekdayName(row.weekday).slice(0, 3),
                  tickShort: weekdayName(row.weekday).slice(0, 1),
                  value: row.orders,
                }))}
              />
            </div>
          </div>
          <div className="flex flex-col">
            {top.length > 1 && (
              <NumbersTable
                label="Show the busiest hours of the week"
                caption="Busiest hours of the week"
                columns={[{ key: "when", label: "Day and hour" }, ...COLUMNS]}
                rows={top.map((cell) => ({
                  key: `${cell.weekday}-${cell.hour}`,
                  header: `${weekdayName(cell.weekday)}, ${hourSpan(cell.hour)}`,
                  cells: [formatCount(cell.orders), formatCount(cell.tickets)],
                }))}
              />
            )}
            <NumbersTable
              label="Show the hours as a table"
              caption="Orders and tickets by hour"
              columns={[{ key: "hour", label: "Hour" }, ...COLUMNS]}
              rows={times.byHour
                .filter((row) => row.orders > 0)
                .map((row) => ({
                  key: String(row.hour),
                  header: hourSpan(row.hour),
                  cells: [formatCount(row.orders), formatCount(row.tickets)],
                }))}
              totals={[formatCount(times.orders), formatCount(times.ticketsSold)]}
            />
            <NumbersTable
              label="Show the weekdays as a table"
              caption="Orders and tickets by weekday"
              columns={[{ key: "day", label: "Day" }, ...COLUMNS]}
              rows={times.byWeekday.map((row) => ({
                key: String(row.weekday),
                header: weekdayName(row.weekday),
                cells: [formatCount(row.orders), formatCount(row.tickets)],
              }))}
              totals={[formatCount(times.orders), formatCount(times.ticketsSold)]}
            />
          </div>
        </div>
      )}
    </Panel>
  );
}
