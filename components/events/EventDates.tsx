"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDownIcon } from "@/components/checkout/icons";
import { ArrowRightIcon } from "@/components/home/icons";
import CategoryTag from "@/components/ui/CategoryTag";
import { formatDateBadge, formatDayWithYear, formatEventDateShort, formatEventTime, formatEventWeekday, zoneSuffix } from "@/lib/format";
import { placeName } from "@/lib/place";
import type { EventGroupDate, SheltuhEvent } from "@/lib/types";

/**
 * "Choose a date" on the page of an event with several (docs/architecture.md, "Dates of the same event"): one card
 * with the date on screen, which opens the others under it, soonest first, each a link to its own event page, since
 * each date has its own tickets. Choosing another opens that page afresh, so no ticket choice comes with it
 * (app/events/[slug]/page.tsx keys the page by its slug). Nothing for an event with one date.
 */
export default function EventDates({ event, now = new Date() }: { event: SheltuhEvent; now?: Date }) {
  const dates = event.group?.dates ?? [];
  if (dates.length < 2) return null;
  return (
    <nav aria-labelledby="event-dates-title" data-event-dates="" className="mt-1">
      <h2 id="event-dates-title" className="heading-h4">
        Choose a date
      </h2>
      {/* Keyed, so another date's page starts with its own list closed. */}
      <DatePicker key={event.id} dates={dates} currentId={event.id} now={now} />
    </nav>
  );
}

/**
 * A native disclosure, so it works before JavaScript loads and says whether it's open. The list pushes the page down
 * and is never cut short or scrolled inside itself: nothing sits under the phone's buy bar, and a swipe always moves
 * the page.
 */
function DatePicker({ dates, currentId, now }: { dates: EventGroupDate[]; currentId: string; now: Date }) {
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const current = dates.find((date) => date.eventId === currentId);
  const others = dates.filter((date) => date !== current);
  // Open from the start when there's nothing to buy for the date on screen. Decided once: it never opens or closes
  // by itself while someone reads the page.
  const [startsOpen] = useState(() => current !== undefined && statusOf(current, now) !== null);
  // One width for every date block in the list, wider when any of them has a year.
  const wide = dates.some((date) => yearOf(date, now) !== "");

  function closeOnEscape(event: KeyboardEvent) {
    if (event.key !== "Escape" || !details.current?.open) return;
    details.current.open = false;
    summary.current?.focus();
  }

  const status = current ? statusOf(current, now) : null;
  const count = `${dates.length} dates`;
  return (
    <details ref={details} open={startsOpen} onKeyDown={closeOnEscape} className="group/dates mt-2">
      <summary
        ref={summary}
        aria-current={current ? "page" : undefined}
        className="group/date @container block cursor-pointer list-none rounded-xl [&::-webkit-details-marker]:hidden"
      >
        {/* Black in both themes, outlined on Dark's black page. The ink scope is inside the summary, so the focus ring
            around it keeps the page's colour. */}
        <span
          data-surface="ink"
          className="flex items-center gap-2.5 rounded-xl border border-ink p-1 pr-3 group-hover/date:bg-hover motion-safe:transition-colors motion-safe:duration-200 dark:border-foreground"
        >
          {current ? (
            <DateParts date={current} now={now} wide={wide} current>
              <span className="sr-only">This date</span>{" "}
              {status && <CategoryTag tone="neutral">{status}</CategoryTag>}{" "}
              {/* No room for both on the narrowest phones: still said to a screen reader. */}
              <span className={`text-xs leading-5 whitespace-nowrap ${status ? "sr-only @xs:not-sr-only" : ""}`.trim()}>
                {count}
              </span>
            </DateParts>
          ) : (
            <span className="body-m min-w-0 flex-1 py-2.5 pl-1.5 font-bold">{count}</span>
          )}
          <ChevronDownIcon className="size-4 shrink-0 group-open/dates:rotate-180 motion-safe:transition-transform motion-safe:duration-150" />
        </span>
      </summary>
      <ul className="mt-2 flex flex-col gap-2">
        {others.map((date) => (
          <DateLink key={date.eventId} date={date} now={now} wide={wide} />
        ))}
      </ul>
    </details>
  );
}

/** Another date: a link to its page, sold out or not (the waitlist is there). */
function DateLink({ date, now, wide }: { date: EventGroupDate; now: Date; wide: boolean }) {
  const status = statusOf(date, now);
  return (
    <li className="@container">
      <Link
        href={`/events/${date.slug}`}
        className={`group/date flex items-center gap-2.5 rounded-xl border border-surface-border bg-card p-1 pr-3 hover:bg-hover motion-safe:transition-colors motion-safe:duration-200 ${status ? "text-muted" : "text-foreground"}`}
      >
        <DateParts date={date} now={now} wide={wide}>
          {status && <CategoryTag tone="neutral">{status}</CategoryTag>}
        </DateParts>
        {!status && (
          <ArrowRightIcon className="size-4 shrink-0 motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover/date:translate-x-0.5" />
        )}
      </Link>
    </li>
  );
}

/**
 * The date block, then the venue (one line, cut off when it's long) with `children` at its right, and the place and
 * start time under them. Read out in that order: "Wed 13 Jan The Tote Collingwood, VIC, 8:00 pm Sold out".
 * With very large text on a phone (a card under 16rem), the venue wraps instead and `children` go last.
 */
function DateParts({
  date,
  now,
  wide,
  current = false,
  children,
}: {
  date: EventGroupDate;
  now: Date;
  wide: boolean;
  current?: boolean;
  children: ReactNode;
}) {
  const { startsAt, timeZone } = date;
  const place = placeName(date.suburb, date.state);
  // Without a venue's name, its place is the bold line.
  const venue = date.venueName.trim();
  // "Perth time", only where the clock differs from Melbourne's.
  const zone = zoneSuffix(timeZone, date.state, startsAt);
  const { range: day, month } = formatDateBadge(startsAt, undefined, timeZone);
  return (
    <>
      <span
        className={`flex min-h-12 shrink-0 flex-col items-center justify-center rounded-control font-mono text-xs leading-3 ${wide ? "w-18" : "w-12"} ${current ? "bg-signal text-signal-foreground" : "bg-surface"}`}
      >
        <span>{formatEventWeekday(startsAt, timeZone)}</span> <span className="font-sans text-xl leading-5 font-bold">{day}</span>{" "}
        <span className="whitespace-nowrap">{[month, yearOf(date, now)].filter(Boolean).join(" ")}</span>
      </span>{" "}
      <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2">
        <span className="col-span-2 min-w-0 text-base leading-5 font-bold break-words @3xs:col-span-1 @3xs:truncate">{venue || place}</span>{" "}
        <span className={`col-span-2 row-start-2 font-mono text-xs leading-4 break-words ${current ? "" : "text-muted"}`.trim()}>
          {venue && place && `${place}, `}
          {/* The time and its zone stay together, and move to the next line as one when they must. */}
          <span className="inline-block">
            {formatEventTime(startsAt, timeZone)}
            {zone}
          </span>
        </span>{" "}
        <span className="col-span-2 row-start-3 flex flex-wrap items-center gap-x-2 @3xs:col-span-1 @3xs:col-start-2 @3xs:row-start-1 @3xs:flex-nowrap">
          {children}
        </span>
      </span>
    </>
  );
}

/** "Ended" before "Sold out". Only the date on screen is listed once it's over, unless the page was open when another ended. */
function statusOf(date: EventGroupDate, now: Date): "Ended" | "Sold out" | null {
  if (Date.parse(date.endsAt) <= now.getTime()) return "Ended";
  return date.soldOut ? "Sold out" : null;
}

/** "2027" when formatDayWithYear, the site's rule, shows the year; otherwise "". */
function yearOf({ startsAt, timeZone }: EventGroupDate, now: Date): string {
  return formatDayWithYear(startsAt, now, timeZone).slice(formatEventDateShort(startsAt, timeZone).length).trim();
}
