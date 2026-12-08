import { eventZone, formatEventDateKey } from "./format";
import { getMinBuyerTotalCents, isFreeEvent } from "./pricing";
import { cachedDateTimeFormat, localToUtcIso, PLATFORM_TIME_ZONE, wallClockParts, ZONES_BY_STATE } from "./time-zones";
import type { SheltuhEvent } from "./types";

/**
 * The pure date and price filters over events: the map's When and Price
 * filters, the home's This weekend window, and the native app's feed and
 * search (mobile/shared-modules.json). No sample data and no React:
 * lib/scene-map-filters.ts and lib/home-sections.ts re-export what they
 * used to define, so web callers are unchanged.
 */

export type TimeFilter = "all" | "tonight" | "weekend" | "date";
export type ScenePricingFilter = "all" | "free" | "under25";

/** "Under A$25": the cheapest all-inclusive ticket on sale (the buyer's total, fee included) is below this. */
export const UNDER_PRICE_CENTS = 2500;

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The calendar date `days` after a yyyy-mm-dd (calendar arithmetic: a daylight-saving day is still one day). */
export function dateKeyPlusDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * Same calendar date as `now`, in the event's own zone: tonight in Perth is
 * Perth's today, which can be a different date from Melbourne's.
 */
export function isTonight(event: SheltuhEvent, now: Date): boolean {
  const zone = eventZone(event.timeZone);
  return formatEventDateKey(event.startsAt, zone) === formatEventDateKey(now.toISOString(), zone);
}

/**
 * The nearest upcoming Saturday–Sunday, in the event's own zone's calendar.
 * If `now` falls on a Saturday or Sunday there, that weekend (today onward)
 * counts — otherwise it's the coming one.
 */
export function isThisWeekend(event: SheltuhEvent, now: Date): boolean {
  const zone = eventZone(event.timeZone);
  const weekday = cachedDateTimeFormat("en-AU", { timeZone: zone, weekday: "short" }).format(now);
  const dayIndex = WEEKDAY_INDEX[weekday] ?? 0;
  let startOffset: number;
  let endOffset: number;
  if (dayIndex === 0) {
    startOffset = 0;
    endOffset = 0;
  } else if (dayIndex === 6) {
    startOffset = 0;
    endOffset = 1;
  } else {
    startOffset = 6 - dayIndex;
    endOffset = startOffset + 1;
  }
  const todayKey = formatEventDateKey(now.toISOString(), zone);
  const startKey = dateKeyPlusDays(todayKey, startOffset);
  const endKey = dateKeyPlusDays(todayKey, endOffset);
  const eventKey = formatEventDateKey(event.startsAt, zone);
  return eventKey >= startKey && eventKey <= endKey;
}

/**
 * `dateKey` is a yyyy-mm-dd, as produced by an `<input type="date">`, matched
 * against the event's start date in its own zone (as the feed's `onOrAfter`).
 */
export function isOnDate(event: SheltuhEvent, dateKey: string): boolean {
  return formatEventDateKey(event.startsAt, eventZone(event.timeZone)) === dateKey;
}

export function matchesTimeFilter(event: SheltuhEvent, filter: TimeFilter, now: Date, specificDate: string): boolean {
  if (filter === "all") return true;
  if (filter === "tonight") return isTonight(event, now);
  // The home's one weekend rule (Fri 17:00 to Sun, including events already running), so the home's
  // "See all this weekend" lists the same events as its This weekend section.
  if (filter === "weekend") return isOpenThisWeekend(event, now);
  return specificDate === "" || isOnDate(event, specificDate);
}

export function matchesPricing(event: SheltuhEvent, filter: ScenePricingFilter): boolean {
  if (filter === "all") return true;
  if (filter === "free") return isFreeEvent(event);
  // No ticket types yet: no price, so not "under" anything.
  const minTotalCents = getMinBuyerTotalCents(event);
  return minTotalCents !== null && minTotalCents < UNDER_PRICE_CENTS;
}

/**
 * A weekend in one zone's wall clock, as UTC instants (ms): the platform's
 * (Australia/Melbourne) for the heading, or an event's own (weekendWindow).
 */
export interface WeekendWindow {
  start: number;
  end: number;
  /** It's already the weekend (Fri 17:00 or later): the window starts now. */
  during: boolean;
}

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/**
 * The Sunday (yyyy-mm-dd) that ends this weekend in the platform's calendar:
 * today on a Sunday, otherwise the coming one. From Monday 00:00 it's next
 * week's.
 */
function platformSunday(nowMs: number): string {
  const weekday = WEEKDAY[cachedDateTimeFormat("en-US", { timeZone: PLATFORM_TIME_ZONE, weekday: "short" }).format(nowMs)] ?? 0;
  return dateKeyPlusDays(wallClockParts(new Date(nowMs), PLATFORM_TIME_ZONE).date, weekday === 0 ? 0 : 7 - weekday);
}

/**
 * The instant `time` ("HH:mm") on `date` shows in `timeZone`, plus `ms`.
 * DST-safe (localToUtcIso); Fri 17:00 and Sun 23:59 are never in an hour a
 * clock change skips or repeats in an Australian zone (those are 2–3 am).
 */
function zonedInstant(date: string, time: string, timeZone: string, ms = 0): number {
  return Date.parse(localToUtcIso(date, time, timeZone)) + ms;
}

/** The last instant (ms) of `dateKey` (yyyy-mm-dd) in `timeZone`: 23:59:59.999 there. */
export function zonedEndOfDay(dateKey: string, timeZone: string): number {
  return zonedInstant(dateKey, "23:59", timeZone, 59_999);
}

/**
 * "This weekend" (docs/design/home.md §6.3) in `timeZone`'s wall clock
 * (the platform's, Melbourne, by default): the weekend the home's heading
 * names (Melbourne's dates), from that Friday 17:00 to Sunday 23:59:59.999
 * local to the zone. Before Friday 17:00 there: not yet `during`. From
 * then: `during`, starting now. A Perth event's weekend runs to Sunday
 * midnight in Perth, three hours after Melbourne's in summer.
 *
 * The dates are always the platform's, so every zone's window is the same
 * weekend as the heading: where the zone's Sunday ends before now (Norfolk
 * Island, an hour ahead, late on a Melbourne Sunday) the window is empty
 * (`start` after `end`).
 */
export function weekendWindow(now: Date, timeZone: string = PLATFORM_TIME_ZONE): WeekendWindow {
  const nowMs = now.getTime();
  const sunday = platformSunday(nowMs);
  const end = zonedEndOfDay(sunday, timeZone);
  const fridayEvening = zonedInstant(dateKeyPlusDays(sunday, -2), "17:00", timeZone);
  const during = nowMs >= fridayEvening;
  return { start: during ? nowMs : fridayEvening, end, during };
}

/** Every zone an Australian event may use (lib/time-zones.ts ZONES_BY_STATE), once each. */
export const ALL_ZONES: readonly string[] = [...new Set<string>(Object.values(ZONES_BY_STATE).flat())];

/**
 * The latest end of this weekend in any zone an event may use: the Cocos
 * (Keeling) Islands' Sunday midnight, 4½ hours after Melbourne's in summer.
 * Loading events up to it reaches every event's own weekend.
 */
export function latestWeekendEnd(now: Date): number {
  return Math.max(...ALL_ZONES.map((zone) => weekendWindow(now, zone).end));
}

const startMs = (event: SheltuhEvent) => Date.parse(event.startsAt);
const endMs = (event: SheltuhEvent) => Date.parse(event.endsAt ?? event.startsAt);

/** Whether `event` is open at any time during `window`: never for an empty window (its weekend is over there). */
export function openDuring(event: SheltuhEvent, window: WeekendWindow): boolean {
  return window.start <= window.end && startMs(event) <= window.end && endMs(event) >= window.start;
}

/**
 * Whether `event` is on this weekend, in its own zone's wall clock (Fri 17:00 to Sun 23:59): the
 * home's This weekend section and its "This weekend" date filter share this one rule.
 */
export function isOpenThisWeekend(event: SheltuhEvent, now: Date): boolean {
  return openDuring(event, weekendWindow(now, eventZone(event.timeZone)));
}
