import type { EventListParams } from "~/api/events";
import {
  ALL_ZONES,
  dateKeyPlusDays,
  EVENT_CATEGORIES,
  formatAud,
  formatEventDateKey,
  formatEventDateShort,
  formatLongWeekdayDate,
  getMinBuyerTotalCents,
  isFreeEvent,
  isOnDate,
  isOpenThisWeekend,
  isTonight,
  latestWeekendEnd,
  localToUtcIso,
  PLATFORM_TIME_ZONE,
  zonedEndOfDay,
  type EventCategory,
  type SheltuhEvent,
} from "~/shared";
import type { PagedQuery } from "./paged-events";

/**
 * The fan side's filters (When, Price, Scene) and what each asks the API for, plus what's checked on the phone
 * where the API can't (plan §2.3, API gaps 1 and 2): Tonight, This weekend and a single day by each event's own
 * zone, and a price range by the buyer's all-inclusive total. Scene's filters and Search's are separate state built
 * from this one model.
 */

export type WhenFilter =
  | { kind: "any" }
  | { kind: "tonight" }
  | { kind: "weekend" }
  /** App v8's This week: today and the six days after it (`from`, the platform zone's today when chosen). */
  | { kind: "week"; from: string }
  | { kind: "day"; date: string };

/** The seven dates This week covers, from `from`. */
export function weekDates(from: string): string[] {
  return Array.from({ length: 7 }, (_, offset) => dateKeyPlusDays(from, offset));
}

/**
 * A price range on the buyer's all-inclusive total (the event's "From" price, booking fee included: lib/pricing.ts
 * over lib/fees.ts), both ends included, in cents. `maxCents` null: no upper end ("A$100+"). Free events are A$0,
 * so a range from 0 includes them; { 0, 0 } is free events only, and { 0, null } is any price (no filter).
 */
export interface PriceFilter {
  minCents: number;
  maxCents: number | null;
}

export const ANY_PRICE: PriceFilter = { minCents: 0, maxCents: null };

export interface EventFilters {
  when: WhenFilter;
  price: PriceFilter;
  category: EventCategory | null;
}

export const NO_FILTERS: EventFilters = { when: { kind: "any" }, price: ANY_PRICE, category: null };

export function isAnyPrice(price: PriceFilter): boolean {
  return price.minCents === 0 && price.maxCents === null;
}

export function hasFilters(filters: EventFilters): boolean {
  return filters.when.kind !== "any" || !isAnyPrice(filters.price) || filters.category !== null;
}

/** A key that changes exactly when the filters do. */
export function filtersKey(filters: EventFilters): string {
  const when =
    filters.when.kind === "day" ? `day:${filters.when.date}` : filters.when.kind === "week" ? `week:${filters.when.from}` : filters.when.kind;
  return `${when}|${filters.price.minCents}-${filters.price.maxCents ?? ""}|${filters.category ?? ""}`;
}

/** The last instant any Australian zone is still on its own `dateKeyIn(zone)`. */
function latestEndOfDay(dateKeyIn: (zone: string) => string): number {
  return Math.max(...ALL_ZONES.map((zone) => zonedEndOfDay(dateKeyIn(zone), zone)));
}

/**
 * The price slider's stops (App v8's stepped `Price range`): Free, A$20, A$50, A$100, then "A$100+" (no upper end).
 * `PRICE_TOP_CENTS` is the last priced stop.
 */
export const PRICE_STOPS_CENTS: readonly number[] = [0, 2000, 5000, 10000];
export const PRICE_TOP_CENTS = 10000;
/** The index of "A$100+", the last stop. */
export const PRICE_OPEN_STOP = PRICE_STOPS_CENTS.length;

/** A stop's price: index 0 is Free, the last is null ("A$100+", no upper end). */
export function priceAtStop(index: number): number | null {
  return index >= PRICE_OPEN_STOP ? null : (PRICE_STOPS_CENTS[Math.max(0, index)] ?? 0);
}

/** The stop a price sits on (prices between stops round down; none can come from the slider). */
export function stopOfPrice(cents: number | null): number {
  if (cents === null) return PRICE_OPEN_STOP;
  let stop = 0;
  PRICE_STOPS_CENTS.forEach((value, index) => {
    if (cents >= value) stop = index;
  });
  return stop;
}

/** A stop's words on the slider: "Free", "A$30", "A$100+". */
export function stopLabel(index: number): string {
  const cents = priceAtStop(index);
  if (cents === null) return `${formatAud(PRICE_TOP_CENTS)}+`;
  return cents === 0 ? "Free" : formatAud(cents);
}

/** The thumbs may meet only at Free (free events only); anywhere else they stay a step apart. */
export const pricesMayMeetAt = (index: number) => index === 0;

/**
 * The price the filter compares: the buyer's all-inclusive "From" total (shared lib/pricing over lib/fees.ts), 0 for
 * a free event (an external one included), null when there's none to compare (no ticket types yet, or an external
 * paid event, whose organiser's price isn't a Sheltüh total): those match no range, as they matched no Under A$25.
 */
function buyerPrice(event: SheltuhEvent): number | null {
  if (isFreeEvent(event)) return 0;
  return getMinBuyerTotalCents(event);
}

export function matchesPrice(event: SheltuhEvent, price: PriceFilter): boolean {
  if (isAnyPrice(price)) return true;
  const cents = buyerPrice(event);
  return cents !== null && cents >= price.minCents && (price.maxCents === null || cents <= price.maxCents);
}

/**
 * What the feed asks the API for and checks on the phone. The API takes the category, a day's `onOrAfter`, Search's
 * words (`q`) and `pricing` (free events only, or a range above Free: only events with a paid ticket can be in it);
 * Tonight, This weekend, a single day and a price range are checked here, and the read stops once events start after
 * the window's latest end in any zone.
 */
export function filterQuery(filters: EventFilters, now: Date, q = ""): PagedQuery {
  const params: EventListParams = {};
  const words = q.trim();
  if (words) params.q = words;
  const { price } = filters;
  if (filters.category) params.category = filters.category;
  if (price.minCents === 0 && price.maxCents === 0) params.pricing = "free";
  else if (price.minCents > 0) params.pricing = "paid";
  const checks: ((event: SheltuhEvent) => boolean)[] = [];
  let windowEnd: number | undefined;
  const { when } = filters;
  if (when.kind === "tonight") {
    checks.push((event) => isTonight(event, now));
    windowEnd = latestEndOfDay((zone) => formatEventDateKey(now.toISOString(), zone));
  } else if (when.kind === "weekend") {
    checks.push((event) => isOpenThisWeekend(event, now));
    windowEnd = latestWeekendEnd(now);
  } else if (when.kind === "week") {
    const dates = weekDates(when.from);
    checks.push((event) => dates.some((date) => isOnDate(event, date)));
    windowEnd = latestEndOfDay(() => dates[dates.length - 1] ?? when.from);
  } else if (when.kind === "day") {
    params.onOrAfter = when.date;
    checks.push((event) => isOnDate(event, when.date));
    windowEnd = latestEndOfDay(() => when.date);
  }
  // Free only is the API's own filter; any other range is checked here.
  if (!isAnyPrice(price) && price.maxCents !== 0) checks.push((event) => matchesPrice(event, price));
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
  if (when.kind === "week") return "This week";
  if (when.kind === "day") return dayLabel(when.date);
  return null;
}

/** The range's ends in words: "Free" / "A$10", and "A$30" / "A$100+". */
function priceEnds(price: PriceFilter): { low: string; high: string } {
  return {
    low: price.minCents === 0 ? "Free" : formatAud(price.minCents),
    high: price.maxCents === null ? stopLabel(PRICE_OPEN_STOP) : formatAud(price.maxCents),
  };
}

/** The Price chip's and the feed's words: "Free", "Free – A$30", "A$10 – A$30", "A$10+"; null for any price. */
export function priceLabel(price: PriceFilter): string | null {
  if (isAnyPrice(price)) return null;
  const { low, high } = priceEnds(price);
  if (price.maxCents === null) return `${low}+`;
  return price.minCents === price.maxCents ? low : `${low} – ${high}`;
}

/** The same for a screen reader: "Free", "Free to A$30", "A$10 or more"; "any" for any price. */
export function priceSpoken(price: PriceFilter): string {
  if (isAnyPrice(price)) return "any";
  const { low, high } = priceEnds(price);
  if (price.maxCents === null) return `${low} or more`;
  return price.minCents === price.maxCents ? low : `${low} to ${high}`;
}

/** The Price sheet's button, the chosen range as the Figma's A7 writes it: "Free → A$30", "Free only", "Any price". */
export function priceRangeTitle(price: PriceFilter): string {
  if (isAnyPrice(price)) return "Any price";
  if (price.maxCents === 0) return "Free only";
  const { low, high } = priceEnds(price);
  return price.maxCents === null && price.minCents >= PRICE_TOP_CENTS ? high : `${low} → ${high}`;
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
  if (when.kind === "week") return "For you this week";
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
  return Array.from({ length: count }, (_, index) => {
    const date = dateKeyPlusDays(today, index);
    const [weekday = "", dayNumber = ""] = dayLabel(date).split(" ");
    return { date, weekday: index === 0 ? "Today" : weekday, day: dayNumber, spoken: index === 0 ? `Today, ${daySpoken(date)}` : daySpoken(date) };
  });
}
