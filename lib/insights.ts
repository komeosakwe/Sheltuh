import type { Arrivals, PaceEvent, PacePoint, SalesPace } from "@/lib/api/types";
import { formatCount } from "./analytics-format";

/**
 * The sums and words behind Pro's reports (docs/architecture.md, "Pro plan";
 * the shapes: EventInsights in lib/api/types.ts). Nothing here draws a
 * conclusion the API said there's too little for.
 */

// ---------------------------------------------------------------------------
// Sales pace
// ---------------------------------------------------------------------------

/** The chart starts this many days out at most, unless this event has been selling for longer. */
const PACE_DAYS = 90;
const CHECKPOINTS = [365, 180, 90, 60, 30, 21, 14, 7, 3, 1, 0];

/** How many days before the event the pace chart starts. At least 1, so there's a line to draw. */
export function paceStart(pace: SalesPace): number {
  const first = (points: PacePoint[]) => points[0]?.daysBefore ?? 0;
  const own = Math.max(first(pace.points), pace.daysBefore ?? 0);
  const longest = Math.max(own, ...pace.earlierEvents.map((e) => first(e.points)));
  return Math.max(1, Math.min(longest, Math.max(own, PACE_DAYS)));
}

/** Tickets sold up to and including that day: a day with no sales keeps the last total. */
export function soldBy(points: readonly PacePoint[], daysBefore: number): number {
  let total = 0;
  for (const point of points) {
    if (point.daysBefore < daysBefore) break;
    total = point.total;
  }
  return total;
}

/** soldBy, or null before the first sale: from the sales alone, "none sold" and "not on sale yet" look the same, so it's never called 0. */
export function soldBySinceFirst(points: readonly PacePoint[], daysBefore: number): number | null {
  const total = soldBy(points, daysBefore);
  return total === 0 ? null : total;
}

/**
 * What an earlier event had sold that many days before. On the day this event
 * is at now (`today`) it's the API's figure for exactly this point, not that
 * whole day's total, so it can be read beside this event's. A day further out
 * is never more than that: a whole day by the calendar can end after this
 * point, and a running total can't go down. Null when nothing had sold, or it
 * wasn't on sale yet.
 */
export function earlierSoldBy(event: PaceEvent, daysBefore: number, today: number | null): number | null {
  if (daysBefore === today) return event.atThisPoint;
  const total = soldBySinceFirst(event.points, daysBefore);
  if (total === null || today === null || daysBefore < today) return total;
  return Math.min(total, event.atThisPoint ?? 0) || null;
}

/** The days the numbers table lists: the chart's first, today, and a few round ones between. */
export function paceCheckpoints(start: number, today: number | null): number[] {
  const days = new Set([start, ...CHECKPOINTS, ...(today === null ? [] : [today])]);
  return [...days].filter((day) => day <= start).sort((a, b) => b - a);
}

/** "Event day", "1 day before", "14 days before". */
export function daysBeforeLabel(days: number): string {
  if (days === 0) return "Event day";
  if (days >= 365) return "A year or more before";
  return days === 1 ? "1 day before" : `${formatCount(days)} days before`;
}

export interface PaceSummary {
  headline: string;
  /** Against the usual range; null when there's no usual. */
  verdict: string | null;
  detail: string;
}

/** Where sales stand, in words. "Usual" only when the API could say what that is. */
export function describePace(pace: SalesPace): PaceSummary {
  const { ticketsSold: sold, capacity, daysBefore, usual } = pace;
  const started = daysBefore === null;
  const tickets = sold === 1 ? "ticket" : "tickets";
  const sales =
    sold === 0
      ? started
        ? "No tickets sold"
        : "No tickets sold yet"
      : capacity > sold
        ? `${formatCount(sold)} of ${formatCount(capacity)} tickets sold`
        : `${formatCount(sold)} ${tickets} sold`;
  const when = started ? "" : daysBefore === 0 ? ", and it’s today" : `, ${daysBefore === 1 ? "1 day" : `${formatCount(daysBefore)} days`} to go`;
  const headline = `${sales}${when}`;

  if (!usual) {
    return {
      headline,
      verdict: null,
      detail:
        pace.earlierEvents.length === 0
          ? "There’s no earlier event to compare with yet. Once one of your events with sales is over, your next ones are shown against it."
          : pace.earlierEvents.every((event) => event.atThisPoint === null)
            ? "None of your earlier events was on sale this far ahead, so there’s nothing to compare with yet."
            : `We can’t say what’s usual for you yet. That takes 3 earlier events with 30 or more tickets sold${
                started ? "" : " that were on sale this far ahead"
              }. Here’s how each one went.`,
    };
  }
  const { lowest, median, highest, events } = usual;
  const position = sold > highest ? "above" : sold < lowest ? "below" : "within";
  const verdict = started
    ? { above: "More than you usually sell", below: "Less than you usually sell", within: "About what you usually sell" }[position]
    : { above: "Ahead of your usual pace", below: "Behind your usual pace", within: "On your usual pace" }[position];
  const range =
    lowest !== highest
      ? `sold ${formatCount(lowest)} to ${formatCount(highest)}, with ${formatCount(median)} in the middle`
      : highest === 0
        ? "sold none"
        : `sold ${formatCount(highest)}${events === 1 ? "" : " each"}`;
  const which = `${formatCount(events)} of your earlier events`;
  return {
    headline,
    verdict,
    detail: started
      ? `${which} ${range}. Only events that sold 30 or more tickets are counted.`
      : `At this point ${which} had ${range}. Only events that were on sale by then and went on to sell 30 or more tickets are counted.`,
  };
}

// ---------------------------------------------------------------------------
// When tickets sell
// ---------------------------------------------------------------------------

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** 1 (Monday) to 7 (Sunday). */
export function weekdayName(weekday: number): string {
  return WEEKDAYS[weekday - 1] ?? "";
}

/** 0 → "12 am", 19 → "7 pm", 24 → "12 am". */
export function hourLabel(hour: number): string {
  const h = hour % 24;
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "am" : "pm"}`;
}

/** 19 → "7 pm to 8 pm". */
export function hourSpan(hour: number): string {
  return `${hourLabel(hour)} to ${hourLabel(hour + 1)}`;
}

/** The row with the most orders, or null when there are none or two rows share the most. */
export function busiest<T extends { orders: number }>(rows: readonly T[]): T | null {
  const most = Math.max(0, ...rows.map((row) => row.orders));
  const top = rows.filter((row) => row.orders === most);
  return most > 0 && top.length === 1 ? top[0] : null;
}

// ---------------------------------------------------------------------------
// Arrivals
// ---------------------------------------------------------------------------

export interface ArrivalBar {
  /** When it starts, and how long it is. */
  at: string;
  minutes: number;
  people: number;
}

/** A gap this long starts another chart: the next day of an event, or a test scan the day before. */
const SESSION_GAP_MS = 6 * 60 * 60_000;
/** More bars than this and they're put together into longer ones. */
const MAX_BARS = 36;
/** And fewer are followed by empty ones, so one scan isn't a bar as wide as the page. */
const MIN_BARS = 8;

/** The arrivals as unbroken runs of bars, empty times filled in with 0. */
export function arrivalSessions({ buckets, minutes }: Pick<Arrivals, "buckets" | "minutes">): ArrivalBar[][] {
  const step = minutes * 60_000;
  const runs: { from: number; to: number; people: Map<number, number> }[] = [];
  for (const bucket of buckets) {
    const at = Date.parse(bucket.at);
    const last = runs[runs.length - 1];
    if (last && at - last.to < SESSION_GAP_MS) {
      last.to = at;
      last.people.set(at, bucket.people);
    } else {
      runs.push({ from: at, to: at, people: new Map([[at, bucket.people]]) });
    }
  }
  return runs.map(({ from, to, people }) => {
    const count = (to - from) / step + 1;
    const each = [1, 2, 4, 8, 16].find((size) => count / size <= MAX_BARS) ?? 32;
    // Longer bars start on their own round times (a half hour on the hour or half past).
    const long = each * step;
    const start = Math.floor(from / long) * long;
    const bars: ArrivalBar[] = [];
    for (let at = start; at <= to || bars.length < MIN_BARS; at += long) {
      let sum = 0;
      for (let quarter = at; quarter < at + long; quarter += step) sum += people.get(quarter) ?? 0;
      bars.push({ at: new Date(at).toISOString(), minutes: each * minutes, people: sum });
    }
    return bars;
  });
}

/** When half of everyone scanned had been: the end of the quarter hour that got there. Null with nobody scanned. */
export function halfArrivedBy({ buckets, minutes }: Pick<Arrivals, "buckets" | "minutes">): string | null {
  const all = buckets.reduce((sum, bucket) => sum + bucket.people, 0);
  let so = 0;
  for (const bucket of buckets) {
    so += bucket.people;
    if (all > 0 && so * 2 >= all) return new Date(Date.parse(bucket.at) + minutes * 60_000).toISOString();
  }
  return null;
}

// ---------------------------------------------------------------------------
// Ticket releases
// ---------------------------------------------------------------------------

const plural = (n: number, unit: string) => `${formatCount(n)} ${unit}${n === 1 ? "" : "s"}`;

/** How long something took, to two units at most: "3 days 8 hours", "12 days", "41 minutes". */
export function formatSpan(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "Under a minute";
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 === 0 ? plural(hours, "hour") : `${plural(hours, "hour")} ${plural(minutes % 60, "minute")}`;
  const days = Math.floor(hours / 24);
  return days >= 7 || hours % 24 === 0 ? plural(days, "day") : `${plural(days, "day")} ${plural(hours % 24, "hour")}`;
}
