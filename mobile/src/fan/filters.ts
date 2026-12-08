import type { EventListParams } from "~/api/events";
import {
  EVENT_CATEGORIES,
  formatAud,
  formatEventDateKey,
  formatEventDateShort,
  formatLongWeekdayDate,
  isOnDate,
  isOpenThisWeekend,
  isTonight,
  latestWeekendEnd,
  localToUtcIso,
  matchesPricing,
  PLATFORM_TIME_ZONE,
  UNDER_PRICE_CENTS,
  ZONES_BY_STATE,
  type EventCategory,
  type SheltuhEvent,
} from "~/shared";
import type { PagedQuery } from "./paged-events";

/**
 * The fan side's filters (When, Price, Scene) and what each asks the API for, plus what's checked on the phone
 * where the API can't (plan §2.3, API gaps 1 and 2): Tonight, This weekend and a single day by each event's own
 * zone, and Under A$25 by the buyer's all-inclusive total. Scene's filters and Search's are separate state built
 * from this one model.
 */

export type WhenFilter = { kind: "any" } | { kind: "tonight" } | { kind: "weekend" } | { kind: "day"; date: string };
export type PriceFilter = "any" | "free" | "under25";

export interface EventFilters {
  when: WhenFilter;
  price: PriceFilter;
  category: EventCategory | null;
}

export const NO_FILTERS: EventFilters = { when: { kind: "any" }, price: "any", category: null };

export function hasFilters(filters: EventFilters): boolean {
  return filters.when.kind !== "any" || filters.price !== "any" || filters.category !== null;
}

/** A key that changes exactly when the filters do. */
export function filtersKey(filters: EventFilters): string {
  const when = filters.when.kind === "day" ? `day:${filters.when.date}` : filters.when.kind;
  return `${when}|${filters.price}|${filters.category ?? ""}`;
}

/** Every zone an Australian event may use, once each. */
const ALL_ZONES: readonly string[] = [...new Set<string>(Object.values(ZONES_BY_STATE).flat())];

/** 23:59:59.999 on `dateKey` in `zone`. */
function endOfDay(dateKey: string, zone: string): number {
  return Date.parse(localToUtcIso(dateKey, "23:59", zone)) + 59_999;
}

/** The last instant any Australian zone is still on its own `dateKeyIn(zone)`. */
function latestEndOfDay(dateKeyIn: (zone: string) => string): number {
  return Math.max(...ALL_ZONES.map((zone) => endOfDay(dateKeyIn(zone), zone)));
}

/** The price under which "Under A$25" counts, as the shared filter has it ("A$25"). */
export const UNDER_PRICE_LABEL = `Under ${formatAud(UNDER_PRICE_CENTS)}`;

/**
 * What the feed asks the API for and checks on the phone. The API takes the category, Free (`pricing=free`), a
 * day's `onOrAfter` and Search's words (`q`); Tonight, This weekend, a single day and Under A$25 are checked here,
 * and the read stops once events start after the window's latest end in any zone.
 */
export function filterQuery(filters: EventFilters, now: Date, q = ""): PagedQuery {
  const params: EventListParams = {};
  const words = q.trim();
  if (words) params.q = words;
  if (filters.category) params.category = filters.category;
  if (filters.price === "free") params.pricing = "free";
  const checks: ((event: SheltuhEvent) => boolean)[] = [];
  let windowEnd: number | undefined;
  const { when } = filters;
  if (when.kind === "tonight") {
    checks.push((event) => isTonight(event, now));
    windowEnd = latestEndOfDay((zone) => formatEventDateKey(now.toISOString(), zone));
  } else if (when.kind === "weekend") {
    checks.push((event) => isOpenThisWeekend(event, now));
    windowEnd = latestWeekendEnd(now);
  } else if (when.kind === "day") {
    params.onOrAfter = when.date;
    checks.push((event) => isOnDate(event, when.date));
    windowEnd = latestEndOfDay(() => when.date);
  }
  if (filters.price === "under25") checks.push((event) => matchesPricing(event, "under25"));
  return {
    params,
    ...(checks.length > 0 ? { predicate: (event: SheltuhEvent) => checks.every((check) => check(event)) } : {}),
    ...(windowEnd !== undefined ? { windowEnd } : {}),
  };
}

/** Noon on a yyyy-mm-dd in the platform's zone: an instant that's on that date there. */
function middayOf(dateKey: string): Date {
  return new Date(localToUtcIso(dateKey, "12:00", PLATFORM_TIME_ZONE));
}

/** "Sat 14 Nov". */
export function dayLabel(dateKey: string): string {
  return formatEventDateShort(middayOf(dateKey).toISOString(), PLATFORM_TIME_ZONE);
}

/** "Saturday, 14 November", for a screen reader. */
export function daySpoken(dateKey: string): string {
  return formatLongWeekdayDate(middayOf(dateKey), PLATFORM_TIME_ZONE);
}

/** The When value's words: "Tonight", "This weekend", "Sat 14 Nov"; null for any time. */
export function whenLabel(when: WhenFilter): string | null {
  if (when.kind === "tonight") return "Tonight";
  if (when.kind === "weekend") return "This weekend";
  if (when.kind === "day") return dayLabel(when.date);
  return null;
}

export function priceLabel(price: PriceFilter): string | null {
  if (price === "free") return "Free";
  if (price === "under25") return UNDER_PRICE_LABEL;
  return null;
}

export function categoryName(category: EventCategory | null): string | null {
  if (!category) return null;
  return EVENT_CATEGORIES.find((entry) => entry.value === category)?.label ?? category;
}

/** The feed's heading: "For you", or "For you tonight", "For you this weekend", "For you on Sat 14 Nov". */
export function feedHeading(filters: EventFilters): string {
  const { when } = filters;
  if (when.kind === "tonight") return "For you tonight";
  if (when.kind === "weekend") return "For you this weekend";
  if (when.kind === "day") return `For you on ${dayLabel(when.date)}`;
  return "For you";
}

/** The filters other than When, under the heading: "Free · Live music"; "" when none. */
export function otherFiltersLine(filters: EventFilters): string {
  return [priceLabel(filters.price), categoryName(filters.category)].filter(Boolean).join(" · ");
}

export interface StripDay {
  /** yyyy-mm-dd in the platform's calendar. */
  date: string;
  /** "Fri", or "Today". */
  weekday: string;
  /** "13". */
  day: string;
  /** "Friday, 13 November". */
  spoken: string;
}

/** The DayStrip's days: `count` days from today, in the platform's calendar. */
export function stripDays(now: Date, count = 14): StripDay[] {
  const today = formatEventDateKey(now.toISOString(), PLATFORM_TIME_ZONE);
  const [year, month, day] = today.split("-").map(Number);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + index)).toISOString().slice(0, 10);
    const [weekday = "", dayNumber = ""] = dayLabel(date).split(" ");
    return { date, weekday: index === 0 ? "Today" : weekday, day: dayNumber, spoken: index === 0 ? `Today, ${daySpoken(date)}` : daySpoken(date) };
  });
}
