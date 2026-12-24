import type { EventListParams } from "~/api/events";
import {
  ALL_ZONES,
  dateKeyPlusDays,
  distanceKm,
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
  resolveMapCoordinates,
  zonedEndOfDay,
  type Coordinates,
  type EventCategory,
  type SheltuhEvent,
} from "~/shared";
import { feedGoingCount } from "./card-labels";
import type { PagedQuery } from "./paged-events";

/**
 * The fan side's filters (When, Price, Scene) and what each asks the API for, plus what's checked on the phone
 * where the API can't (plan §2.3, API gaps 1 and 2): Tonight, This weekend and a single day by each event's own
 * zone, a price range by the buyer's all-inclusive total, the area, and any order but soonest first. Scene's filters and Search's are separate state built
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

/** App v8 D1's Area: all of Melbourne (no filter), near where the phone is, or one of its suburbs. */
export type AreaFilter = "any" | "near" | AreaSuburb;
export type AreaSuburb = "cbd" | "fitzroy" | "collingwood" | "brunswick" | "st-kilda";

/** The area with no filter: the feed is Melbourne's. */
export const AREA = "Melbourne";
/** D1's suburbs, in its order, each with the names an event's suburb goes by (lower case). */
export const AREA_SUBURBS: readonly { value: AreaSuburb; label: string; names: readonly string[] }[] = [
  { value: "cbd", label: "CBD", names: ["melbourne", "melbourne cbd", "cbd"] },
  { value: "fitzroy", label: "Fitzroy", names: ["fitzroy"] },
  { value: "collingwood", label: "Collingwood", names: ["collingwood"] },
  { value: "brunswick", label: "Brunswick", names: ["brunswick"] },
  { value: "st-kilda", label: "St Kilda", names: ["st kilda", "saint kilda"] },
];
/** How far "Near me" reaches. */
export const NEAR_KM = 5;

/** App v8 D1's Sort by: Soonest (the API's own order), Nearest and Most going (put in order on the phone). */
export type SortBy = "soonest" | "nearest" | "going";
export const SORTS: readonly { value: SortBy; label: string }[] = [
  { value: "soonest", label: "Soonest" },
  { value: "nearest", label: "Nearest" },
  { value: "going", label: "Most going" },
];

export interface EventFilters {
  when: WhenFilter;
  area: AreaFilter;
  price: PriceFilter;
  category: EventCategory | null;
  sort: SortBy;
  /**
   * Where the phone is, for Near me and Nearest (null until one is chosen and the phone says). It stays in memory:
   * never sent to the API or stored.
   */
  here: Coordinates | null;
}

export const NO_FILTERS: EventFilters = { when: { kind: "any" }, area: "any", price: ANY_PRICE, category: null, sort: "soonest", here: null };

/** Whether these need to know where the phone is. */
export function needsHere(filters: Pick<EventFilters, "area" | "sort">): boolean {
  return filters.area === "near" || filters.sort === "nearest";
}

export function isAnyPrice(price: PriceFilter): boolean {
  return price.minCents === 0 && price.maxCents === null;
}

export function hasFilters(filters: EventFilters): boolean {
  return narrows(filters) || filters.sort !== "soonest";
}

/** Whether any filter leaves events out (an order never does: with only that, an empty feed is just empty). */
export function narrows(filters: EventFilters): boolean {
  return filters.when.kind !== "any" || filters.area !== "any" || !isAnyPrice(filters.price) || filters.category !== null;
}

/** A key that changes exactly when the filters do. */
export function filtersKey(filters: EventFilters): string {
  const when =
    filters.when.kind === "day" ? `day:${filters.when.date}` : filters.when.kind === "week" ? `week:${filters.when.from}` : filters.when.kind;
  // Where the phone is counts only when it's used.
  const here = needsHere(filters) && filters.here ? `${filters.here.lat},${filters.here.lng}` : "";
  return `${when}|${filters.area}|${filters.price.minCents}-${filters.price.maxCents ?? ""}|${filters.category ?? ""}|${filters.sort}|${here}`;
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

/** An event is in the area: its suburb by name, in Victoria (Fitzroy is a suburb of Adelaide too), or within NEAR_KM. */
export function matchesArea(event: SheltuhEvent, area: AreaFilter, here: Coordinates | null): boolean {
  if (area === "any") return true;
  if (area === "near") {
    const km = distanceFrom(event, here);
    return km !== null && km <= NEAR_KM;
  }
  if (event.state !== undefined && event.state !== "VIC") return false;
  const suburb = event.suburb.trim().toLowerCase();
  return AREA_SUBURBS.some((known) => known.value === area && known.names.includes(suburb));
}

/** How far the event is, in km: from its pin, or its suburb's centre; null when neither (or the phone) is known. */
function distanceFrom(event: SheltuhEvent, here: Coordinates | null): number | null {
  const at = here ? resolveMapCoordinates(event) : null;
  return here && at ? distanceKm(here, at) : null;
}

/**
 * The order a sort puts events in, or undefined for the API's own (soonest first). What has no number to go by (an
 * event that can't be placed, or one with no count sent) comes last, and ties go to the sooner: a count withheld
 * below 3 is never told apart from none.
 */
export function sortOrder(sort: SortBy, here: Coordinates | null): ((a: SheltuhEvent, b: SheltuhEvent) => number) | undefined {
  const sooner = (a: SheltuhEvent, b: SheltuhEvent) => Date.parse(a.startsAt) - Date.parse(b.startsAt);
  if (sort === "going") return (a, b) => (feedGoingCount(b) ?? 0) - (feedGoingCount(a) ?? 0) || sooner(a, b);
  if (sort === "nearest" && here) {
    return (a, b) => {
      const [near, far] = [distanceFrom(a, here), distanceFrom(b, here)];
      if (near === null || far === null) return Number(near === null) - Number(far === null) || sooner(a, b);
      return near - far || sooner(a, b);
    };
  }
  return undefined;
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
  if (filters.area !== "any") checks.push((event) => matchesArea(event, filters.area, filters.here));
  const order = sortOrder(filters.sort, filters.here);
  return {
    params,
    ...(order ? { order } : {}),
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

/** The area's words: "Near me", "Fitzroy"; null for all of Melbourne. */
export function areaLabel(area: AreaFilter): string | null {
  if (area === "any") return null;
  if (area === "near") return "Near me";
  return AREA_SUBURBS.find((known) => known.value === area)?.label ?? null;
}

/** The sort's words: "Nearest first", "Most going first"; null for the usual order. */
export function sortLabel(sort: SortBy): string | null {
  if (sort === "nearest") return "Nearest first";
  return sort === "going" ? "Most going first" : null;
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

/** The filters other than When, under the heading: "Fitzroy · Free · Live music · Nearest first"; "" when none. */
export function otherFiltersLine(filters: EventFilters): string {
  return [areaLabel(filters.area), priceLabel(filters.price), categoryName(filters.category), sortLabel(filters.sort)].filter(Boolean).join(" · ");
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
