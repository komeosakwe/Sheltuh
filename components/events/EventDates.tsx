import Link from "next/link";
import CategoryTag from "@/components/ui/CategoryTag";
import { formatDayWithYear, formatEventTime, zoneSuffix } from "@/lib/format";
import { placeName } from "@/lib/place";
import type { EventGroupDate, SheltuhEvent } from "@/lib/types";

/** This many dates show straight away; past one more than that, the rest are behind "7 more dates". */
export const EVENT_DATES_SHOWN = 5;

/**
 * "Choose a date" on the page of an event with several (docs/architecture.md, "Dates of the same event"): every date
 * and place, soonest first, each a link to its own event page, since each date has its own tickets. The one on screen
 * is marked. Choosing another opens that page afresh, so no ticket choice comes with it (app/events/[slug]/page.tsx
 * keys the page by its slug). Nothing for an event with one date.
 */
export default function EventDates({ event, now = new Date() }: { event: SheltuhEvent; now?: Date }) {
  const dates = event.group?.dates ?? [];
  if (dates.length < 2) return null;
  // One date alone is never hidden: its row takes no more room than the control would.
  const shown = dates.length > EVENT_DATES_SHOWN + 1 ? dates.slice(0, EVENT_DATES_SHOWN) : dates;
  const rest = dates.slice(shown.length);
  const row = (date: EventGroupDate) => (
    <DateRow key={date.eventId} date={date} current={date.eventId === event.id} now={now} />
  );
  return (
    <nav aria-labelledby="event-dates-title" data-event-dates="" className="mt-1">
      <h2 id="event-dates-title" className="heading-h4">
        Choose a date
      </h2>
      <ul className="mt-2 border-t border-surface-border">{shown.map(row)}</ul>
      {rest.length > 0 && (
        // Open from the start when the date on screen is in it, so it's always marked in view.
        <details open={rest.some((date) => date.eventId === event.id)}>
          <summary className="body-s flex min-h-11 w-fit cursor-pointer items-center font-semibold underline underline-offset-4 hover:decoration-2">
            {rest.length} more dates
          </summary>
          <ul className="border-t border-surface-border">{rest.map(row)}</ul>
        </details>
      )}
    </nav>
  );
}

/** One date: when, then where (IBM Plex Mono, the brand's face for dates and places), and "This date", "Ended" or "Sold out". */
function DateRow({ date, current, now }: { date: EventGroupDate; current: boolean; now: Date }) {
  const when = `${formatDayWithYear(date.startsAt, now, date.timeZone)}, ${formatEventTime(date.startsAt, date.timeZone)}`;
  // "Perth time", only where the clock differs from Melbourne's; kept whole when the line wraps.
  const zone = zoneSuffix(date.timeZone, date.state, date.startsAt).trim();
  const where = [date.venueName.trim(), placeName(date.suburb, date.state)].filter(Boolean).join(", ");
  // Only the date on screen is listed once it's over, unless the page has been open since before another ended.
  const ended = Date.parse(date.endsAt) <= now.getTime();
  return (
    <li className="border-b border-surface-border">
      <Link
        href={`/events/${date.slug}`}
        aria-current={current ? "page" : undefined}
        className={`group/date flex min-h-11 items-center justify-between gap-3 px-3 py-2 hover:bg-hover motion-safe:transition-colors motion-safe:duration-200 ${current ? "bg-surface" : ""}`.trim()}
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span
            className={`font-mono text-sm leading-5 break-words text-foreground underline-offset-4 group-hover/date:underline ${current ? "font-semibold" : ""}`.trim()}
          >
            {when}
            {zone && (
              <>
                {" "}
                <span className="whitespace-nowrap">{zone}</span>
              </>
            )}
          </span>{" "}
          {where && <span className="font-mono text-xs leading-4 break-words text-muted">{where}</span>}
        </span>{" "}
        <span className="flex shrink-0 flex-col items-end gap-1">
          {current && <span className="body-s font-semibold text-foreground">This date</span>}{" "}
          {(ended || date.soldOut) && <CategoryTag tone="neutral">{ended ? "Ended" : "Sold out"}</CategoryTag>}
        </span>
      </Link>
    </li>
  );
}
