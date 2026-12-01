import { isUpcomingEvent } from "@/lib/data";
import { eventZone } from "@/lib/format";
import {
  cachedDateTimeFormat,
  localToUtcIso,
  PLATFORM_TIME_ZONE,
  wallClockParts,
  ZONES_BY_STATE,
  type StateCode,
} from "@/lib/time-zones";
import type { SheltuhEvent } from "@/lib/types";

/**
 * The home page's sections (docs/design/mobile-redesign.md §6.3): which
 * events each section shows, so that every event appears at most once on the
 * page.
 */

/** Cards per section at most (grids fill 3×2 or 2×3). */
const SECTION_MAX = 6;
/** "Popular right now" shows only with at least this many upcoming trending events. */
export const TRENDING_MIN = 3;

/** Why an event is trending. Never a raw view count, and a going count only when the server sends one. */
export type TrendingSignal = { kind: "going"; count: number } | { kind: "just-announced" } | { kind: "popular" };

export interface TrendingItem {
  event: SheltuhEvent;
  signal: TrendingSignal;
}

/**
 * The home's featured carousel (redesign PR 3): "Popular right now" from
 * real trending data, or, when that's too thin, "Coming up" with the soonest
 * events left (even one: a young marketplace has few). Events that aren't trending are never called popular.
 */
export type PopularSection =
  | { kind: "popular"; items: TrendingItem[] }
  /** `acrossAustralia`: a state was chosen and none of these is in it. */
  | { kind: "coming"; items: SheltuhEvent[]; acrossAustralia: boolean };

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

export interface HomeSections {
  /** Any event at all hasn't ended (false: the site has nothing upcoming, so the page says so). */
  anyUpcoming: boolean;
  weekend: {
    window: WeekendWindow;
    /** `cards`: show them. `hidden`: render nothing (Coming up shows what's next). */
    status: "cards" | "hidden";
    items: SheltuhEvent[];
    /**
     * The server's thresholded going counts for the weekend's events that are also trending with
     * one (TrendingSignal "going"), by event id, for the cards' going strip. Live only has counts for
     * those; the rest have none (the demo's cards use their sample counts).
     */
    going: Record<string, number>;
  };
  /**
   * "From organisers you follow" (signed-in members who follow someone):
   * upcoming events of followed organisers not already above. Empty when
   * there are none (hidden).
   */
  following: SheltuhEvent[];
  /** Popular right now, or its Coming up fallback; null when nothing is left to show. */
  popular: PopularSection | null;
}

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The calendar date `days` after a yyyy-mm-dd (calendar arithmetic, no clock involved). */
function addDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * The Sunday (yyyy-mm-dd) that ends this weekend in the platform's calendar:
 * today on a Sunday, otherwise the coming one. From Monday 00:00 it's next
 * week's.
 */
function platformSunday(nowMs: number): string {
  const weekday = WEEKDAY[cachedDateTimeFormat("en-US", { timeZone: PLATFORM_TIME_ZONE, weekday: "short" }).format(nowMs)] ?? 0;
  return addDays(wallClockParts(new Date(nowMs), PLATFORM_TIME_ZONE).date, weekday === 0 ? 0 : 7 - weekday);
}

/**
 * The instant `time` ("HH:mm") on `date` shows in `timeZone`, plus `ms`.
 * DST-safe (localToUtcIso); Fri 17:00 and Sun 23:59 are never in an hour a
 * clock change skips or repeats in an Australian zone (those are 2–3 am).
 */
function zonedInstant(date: string, time: string, timeZone: string, ms = 0): number {
  return Date.parse(localToUtcIso(date, time, timeZone)) + ms;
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
  const end = zonedInstant(sunday, "23:59", timeZone, 59_999);
  const fridayEvening = zonedInstant(addDays(sunday, -2), "17:00", timeZone);
  const during = nowMs >= fridayEvening;
  return { start: during ? nowMs : fridayEvening, end, during };
}

/** Every zone an Australian event may use (lib/time-zones.ts ZONES_BY_STATE), once each. */
const ALL_ZONES: readonly string[] = [...new Set<string>(Object.values(ZONES_BY_STATE).flat())];

/**
 * The latest end of this weekend in any zone an event may use: the Cocos
 * (Keeling) Islands' Sunday midnight, 4½ hours after Melbourne's in summer.
 * Loading events up to it reaches every event's own weekend.
 */
export function latestWeekendEnd(now: Date): number {
  return Math.max(...ALL_ZONES.map((zone) => weekendWindow(now, zone).end));
}

/** Whether `event` is open at any time during `window`: never for an empty window (its weekend is over there). */
export function openDuring(event: SheltuhEvent, window: WeekendWindow): boolean {
  return window.start <= window.end && startMs(event) <= window.end && endMs(event) >= window.start;
}

const dayFormatter = cachedDateTimeFormat("en-AU", { timeZone: PLATFORM_TIME_ZONE, weekday: "short", day: "numeric" });
const monthFormatter = cachedDateTimeFormat("en-AU", { timeZone: PLATFORM_TIME_ZONE, month: "short" });
const parts = (instant: number) => {
  const date = new Date(instant);
  const dp = Object.fromEntries(dayFormatter.formatToParts(date).map((p) => [p.type, p.value]));
  return { day: `${dp.weekday} ${dp.day}`, month: monthFormatter.format(date) };
};

/**
 * This weekend's note: "Fri 23 – Sun 25 Oct", "Fri 30 Oct – Sun 1 Nov"
 * across months, and "Until Sun 25 Oct" once the weekend has started.
 */
export function formatWeekendRange(window: WeekendWindow): string {
  const end = parts(window.end);
  if (window.during) return `Until ${end.day} ${end.month}`;
  // The window starts at Friday 17:00, so its start is always the Friday.
  const start = parts(window.start);
  return start.month === end.month
    ? `${start.day} – ${end.day} ${end.month}`
    : `${start.day} ${start.month} – ${end.day} ${end.month}`;
}

const startMs = (event: SheltuhEvent) => Date.parse(event.startsAt);

/**
 * Whether `event` is on this weekend, in its own zone's wall clock (Fri 17:00 to Sun 23:59): the
 * home's This weekend section and its "This weekend" date filter share this one rule.
 */
export function isOpenThisWeekend(event: SheltuhEvent, now: Date): boolean {
  return openDuring(event, weekendWindow(now, eventZone(event.timeZone)));
}
const endMs = (event: SheltuhEvent) => Date.parse(event.endsAt ?? event.startsAt);

/** Soonest start first; ties by id, so the order is stable. The home's one event order. */
export const bySoonest = (a: SheltuhEvent, b: SheltuhEvent) => startMs(a) - startMs(b) || a.id.localeCompare(b.id);

/**
 * `items` with those whose event is in `state` first, each part in its own
 * order (a stable reorder; an event without a state is Victorian). No state:
 * `items` as they are. Owner decision D5: the visitor's saved suburb's state
 * first, worked out in the browser only.
 */
export function preferState<T>(items: T[], state: StateCode | null | undefined, eventOf: (item: T) => SheltuhEvent): T[] {
  if (!state) return items;
  const inState = (item: T) => eventState(eventOf(item)) === state;
  return [...items.filter(inState), ...items.filter((item) => !inState(item))];
}

const itself = (event: SheltuhEvent) => event;

/** How many of Popular right now's first places go to events ticketed through Sheltüh (not on another site). */
export const SHELTUH_TICKETED_FIRST = 2;

/**
 * The trending list with its best events ticketed through Sheltüh moved to the front: the first
 * SHELTUH_TICKETED_FIRST of them (in the list's order, so the visitor's state still comes first among them),
 * then everything else in its order. Fewer Sheltüh-ticketed events: as many as there are.
 */
export function sheltuhTicketedFirst(items: TrendingItem[]): TrendingItem[] {
  const ours = items.filter(({ event }) => event.ticketingMode !== "external").slice(0, SHELTUH_TICKETED_FIRST);
  return [...ours, ...items.filter((item) => !ours.includes(item))];
}

/** An event's state: an event without one is Victorian (as everywhere on the home). */
const eventState = (event: SheltuhEvent): StateCode => event.state ?? "VIC";

/**
 * A title compared loosely: letters and digits only (a Latin letter's accents dropped), lower case, single spaces.
 * "Kofi Stone", "KOFI STONE" and "Kofí  Stone!" are one title, as are "Kofi Stone ☀" and "Kofi Stone ☀️" (an
 * emoji's text or emoji presentation selector, U+FE0E or U+FE0F, is dropped). Other scripts keep their marks, which
 * can be whole vowels: "राम" and "रोम" are two.
 */
function normaliseTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\uFE0E\uFE0F]/g, "")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Who an event is by, as far as the data can tell: its organiser (the id, or the name when there's
 * none) and its normalised title. There's no artist field, so the same act on two organisers'
 * listings counts twice, and one organiser's same-titled shows (a tour) count once. Nothing ever
 * collapses on a blank: a title with no letters or digits ("🎉🎉", "☀️", "™") is compared as entered, and an
 * event with no organiser (neither id nor name) or no title at all is only ever itself.
 */
export function artistKey(event: SheltuhEvent): string {
  const self = `event:${event.id}`;
  // The types say a name is always there, but a record from elsewhere may lack it.
  const organiserName = (event.organiserName ?? "").trim();
  const organiser = event.organiserId ?? (organiserName ? `name:${organiserName}` : self);
  // A title with no letter or digit of its own ("☀️", "™") is compared as entered: never by what normalising makes of
  // it ("™" is "TM" once decomposed, and "☀️" leaves only its selector).
  const entered = event.title.trim();
  const title = (/[\p{L}\p{N}]/u.test(entered) ? normaliseTitle(entered) : "") || entered || self;
  return `${organiser}\u0000${title}`;
}

/** `events` keeping only the first of each artist (artistKey), in their order. */
export function onePerArtist(events: SheltuhEvent[]): SheltuhEvent[] {
  const seen = new Set<string>();
  return events.filter((event) => {
    const key = artistKey(event);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The featured carousel's slides at most. */
export const FEATURED_MAX = 5;

/**
 * Splits the home page's events into its sections (redesign PR 3). Ended events are dropped
 * first.
 * 1. The featured carousel picks its events without claiming them: Popular right now, the trending
 *    events in the server's order, with three or more left (TRENDING_MIN); otherwise "Coming up",
 *    the soonest upcoming (not yet started, then any still running), with even one, so the carousel
 *    shows whenever anything is upcoming. At most FEATURED_MAX. An event in the banner can be in
 *    the sections below too (with few events, its soonest-five fallback would otherwise empty This
 *    weekend).
 * The sections below then claim events in page order, and a later one never shows an event an
 * earlier one did:
 * 2. This weekend: anything open during the weekend, each in its own zone (isOpenThisWeekend); with
 *    a saved state, only that state's (hidden when it has none); one per artist (onePerArtist).
 * 3. From organisers you follow (`following`: the signed-in member's followed organisers'
 *    upcoming events; empty otherwise).
 * `preferredState`: the state of the visitor's saved suburb. This weekend shows only its events;
 * every other section puts them first (preferState) before it takes its share. Absent,
 * Australia-wide soonest first (owner decision D5).
 */
export function selectHomeSections(
  events: SheltuhEvent[],
  trending: TrendingItem[],
  now: Date,
  following: SheltuhEvent[] = [],
  preferredState: StateCode | null = null,
): HomeSections {
  const nowMs = now.getTime();
  const upcoming = events.filter((event) => isUpcomingEvent(event, now)).sort(bySoonest);
  const notStarted = upcoming.filter((event) => startMs(event) > nowMs);

  const claimed = new Set<string>();
  const unclaimed = (event: SheltuhEvent) => !claimed.has(event.id);
  const claim = (list: SheltuhEvent[]) => list.forEach((event) => claimed.add(event.id));

  // 1. The carousel: Popular right now (trending, in the server's order, three or more, the first two places going to
  // events ticketed through Sheltüh), otherwise Coming up (the soonest: not yet started, then any still running), with
  // even one.
  const trendingUpcoming = sheltuhTicketedFirst(
    preferState(
      trending.filter(({ event }) => isUpcomingEvent(event, now)),
      preferredState,
      (item) => item.event,
    ).filter((item, index, list) => list.findIndex((other) => other.event.id === item.event.id) === index),
  );
  const running = upcoming.filter((event) => startMs(event) <= nowMs);
  const soonest = preferState([...notStarted, ...running], preferredState, itself).slice(0, FEATURED_MAX);
  const popular: PopularSection | null =
    trendingUpcoming.length >= TRENDING_MIN
      ? { kind: "popular", items: trendingUpcoming.slice(0, FEATURED_MAX) }
      : soonest.length > 0
        ? {
            kind: "coming",
            items: soonest,
            acrossAustralia: preferredState !== null && soonest.every((event) => (event.state ?? "VIC") !== preferredState),
          }
        : null;

  // 2. This weekend: anything open during the window (owner decision 5), each event in its own
  // zone (a Perth gig at 11 pm on Sunday is this weekend). Events starting inside it come first, by
  // start; then events already running when it opens (exhibitions), by start. The heading, and
  // whether the weekend is on (`during`), are the platform's.
  const window = weekendWindow(now);
  const windows = new Map<string, WeekendWindow>([[PLATFORM_TIME_ZONE, window]]);
  const windowOf = (event: SheltuhEvent): WeekendWindow => {
    const zone = eventZone(event.timeZone);
    let zoneWindow = windows.get(zone);
    if (!zoneWindow) {
      zoneWindow = weekendWindow(now, zone);
      windows.set(zone, zoneWindow);
    }
    return zoneWindow;
  };
  const overlapping = upcoming.filter((event) => openDuring(event, windowOf(event)));
  const alreadyRunning = (event: SheltuhEvent) => (startMs(event) < windowOf(event).start ? 1 : 0);
  // Round 2 (owner decisions B1): with a saved state, only that state's events; then one per artist
  // (artistKey), the first in this order; then the share. Grouping before the cut fills the row with
  // distinct events, and the row is never padded with others.
  const weekendItems = onePerArtist(
    overlapping
      .filter(unclaimed)
      .filter((event) => !preferredState || eventState(event) === preferredState)
      .sort((a, b) => alreadyRunning(a) - alreadyRunning(b) || bySoonest(a, b)),
  ).slice(0, SECTION_MAX);
  // Nothing (left) on, or nothing in the saved state: hide.
  const weekendStatus = weekendItems.length > 0 ? "cards" : "hidden";
  claim(weekendItems);
  const weekendIds = new Set(weekendItems.map((event) => event.id));
  const weekendGoing: Record<string, number> = {};
  for (const { event, signal } of trending) {
    if (signal.kind === "going" && weekendIds.has(event.id)) weekendGoing[event.id] = signal.count;
  }

  // 3. From organisers you follow: soonest first, shown with even one event (the member asked for them).
  const followingItems = preferState(
    following
      .filter((event) => isUpcomingEvent(event, now) && unclaimed(event))
      .sort(bySoonest)
      .filter((event, index, list) => list.findIndex((other) => other.id === event.id) === index),
    preferredState,
    itself,
  ).slice(0, SECTION_MAX);
  claim(followingItems);

  return {
    anyUpcoming: upcoming.length > 0,
    weekend: { window, status: weekendStatus, items: weekendItems, going: weekendGoing },
    following: followingItems,
    popular,
  };
}

/**
 * Every event id the sections show, in page order: the carousel's, then This weekend's and From organisers you
 * follow's (those two never repeat each other; either may repeat a carousel event).
 */
export function shownEventIds(sections: HomeSections): string[] {
  return [
    ...popularEvents(sections.popular).map((event) => event.id),
    ...sections.weekend.items.map((event) => event.id),
    ...sections.following.map((event) => event.id),
  ];
}

/** The events in the popular slot, whichever kind it is. */
export function popularEvents(popular: PopularSection | null): SheltuhEvent[] {
  if (!popular) return [];
  return popular.kind === "popular" ? popular.items.map(({ event }) => event) : popular.items;
}

/** The home's third section's title: Popular right now, or its Coming up fallback. */
export function popularTitle(popular: PopularSection): string {
  return popular.kind === "popular" ? "Popular right now" : popular.acrossAustralia ? "Coming up across Australia" : "Coming up";
}

/** One event in the swipe feed, with the title of the home section it comes from. */
export interface SwipeFeedItem {
  event: SheltuhEvent;
  section: string;
}

/**
 * The swipe feed's events (/swipe): the upcoming events the home's sections
 * show, in their order (the carousel's Popular right now or Coming up, This
 * weekend, then From organisers you follow), each once, with that section's title.
 */
export function swipeFeedEvents(sections: HomeSections): SwipeFeedItem[] {
  const weekend = sections.weekend.status === "cards" ? sections.weekend.items : [];
  const { popular } = sections;
  const popularLabel = popular ? popularTitle(popular) : "";
  const all: SwipeFeedItem[] = [
    ...popularEvents(popular).map((event) => ({ event, section: popularLabel })),
    ...weekend.map((event) => ({ event, section: "This weekend" })),
    ...sections.following.map((event) => ({ event, section: "From organisers you follow" })),
  ];
  const seen = new Set<string>();
  return all.filter(({ event }) => {
    if (seen.has(event.id)) return false;
    seen.add(event.id);
    return true;
  });
}
