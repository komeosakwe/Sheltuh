import {
  cachedDateTimeFormat,
  offsetMinutesAt,
  PLATFORM_TIME_ZONE,
  wallClockParts,
  zoneLabel,
  zoneShortLabel,
  type StateCode,
} from "./time-zones";

// Every amount of money people read, on the site, in the emails and in the app, is one of the two below. Words only:
// Stripe gets integer cents, and the CSV exports plain numbers (lib/server/csv.ts).
const wholeDollars = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 0 });
const dollarsAndCents = new Intl.NumberFormat("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "A$1,204", and a real minus sign for a negative: "−A$12". */
function audWords(cents: number, format: Intl.NumberFormat): string {
  return `${cents < 0 ? "−" : ""}A$${format.format(Math.abs(cents) / 100)}`;
}

/**
 * Formats integer cents as an Australian dollar amount, e.g. 3200 -> "A$32",
 * 150 -> "A$1.50", 2985000 -> "A$29,850". Whole-dollar amounts drop the decimals.
 */
export function formatAud(cents: number): string {
  return audWords(cents, cents % 100 === 0 ? wholeDollars : dollarsAndCents);
}

/** Always two decimals ("A$24.00", "A$29,850.00"): for order summaries, totals and reports, where figures line up. */
export function formatAudExact(cents: number): string {
  return audWords(cents, dollarsAndCents);
}

/**
 * Every date/time formatter takes an optional IANA `timeZone`, defaulting to
 * the platform's (Australia/Melbourne, lib/time-zones.ts): the output never
 * depends on the browser's or server's own zone.
 */
interface ZoneFormatters {
  weekday: Intl.DateTimeFormat;
  dayMonth: Intl.DateTimeFormat;
  time: Intl.DateTimeFormat;
  /** yyyy-mm-dd in the zone, used only to compare two instants' calendar days. */
  dateKey: Intl.DateTimeFormat;
  badgeMonth: Intl.DateTimeFormat;
}

const formattersByZone = new Map<string, ZoneFormatters>();

/** The zone's formatters, built once per zone. Throws RangeError for a zone the runtime doesn't know. */
function formattersFor(timeZone: string): ZoneFormatters {
  let formatters = formattersByZone.get(timeZone);
  if (!formatters) {
    formatters = {
      weekday: cachedDateTimeFormat("en-AU", { timeZone, weekday: "short" }),
      dayMonth: cachedDateTimeFormat("en-AU", { timeZone, day: "numeric", month: "short" }),
      time: cachedDateTimeFormat("en-AU", { timeZone, hour: "numeric", minute: "2-digit", hour12: true }),
      dateKey: cachedDateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }),
      badgeMonth: cachedDateTimeFormat("en-AU", { timeZone, month: "short" }),
    };
    formattersByZone.set(timeZone, formatters);
  }
  return formatters;
}

/** "2026-09-25" in the zone's local time (Melbourne by default) — for date comparisons, not display. */
export function formatEventDateKey(isoLike: string, timeZone: string = PLATFORM_TIME_ZONE): string {
  return formattersFor(timeZone).dateKey.format(new Date(isoLike));
}

/**
 * The calendar day ("2026-09-25", in the zone; Melbourne by default) an event's
 * end belongs to. An end at exactly 12:00 am closes the day before, so an
 * 8:00 pm – 12:00 am event sits on one date. Shared by the ticket email
 * (lib/server/ticket-email.ts) and the site's tickets (lib/ticket-times.ts).
 */
export function formatEventEndDateKey(endIsoLike: string, timeZone: string = PLATFORM_TIME_ZONE): string {
  const end = new Date(endIsoLike);
  const atMidnight = wallClockParts(end, timeZone).time === "00:00";
  return formattersFor(timeZone).dateKey.format(atMidnight ? new Date(end.getTime() - 60_000) : end);
}

/** Whether an event runs past the day it starts on, in the zone (overnight or multi-day; an end at 12:00 am doesn't count). */
export function eventSpansDays(startIsoLike: string, endIsoLike?: string, timeZone: string = PLATFORM_TIME_ZONE): boolean {
  return !!endIsoLike && formatEventDateKey(startIsoLike, timeZone) < formatEventEndDateKey(endIsoLike, timeZone);
}

/** e.g. "Fri 25 Sep" — in the zone (Melbourne by default), no year, no comma. `isoLike` is a real UTC instant. */
export function formatEventDateShort(isoLike: string, timeZone: string = PLATFORM_TIME_ZONE): string {
  const date = new Date(isoLike);
  const { weekday, dayMonth } = formattersFor(timeZone);
  return `${weekday.format(date)} ${dayMonth.format(date)}`;
}

/** e.g. "Fri 25 Sep 2026" — formatEventDateShort with the year, always: a receipt's date, read years later. */
export function formatDateShortYear(isoLike: string, timeZone: string = PLATFORM_TIME_ZONE): string {
  return `${formatEventDateShort(isoLike, timeZone)} ${formatEventDateKey(isoLike, timeZone).slice(0, 4)}`;
}

/** e.g. "25 Sep" — the day and month in the zone (Melbourne by default), as in formatEventDateShort without the weekday. */
export function formatDayMonth(isoLike: string, timeZone: string = PLATFORM_TIME_ZONE): string {
  return formattersFor(timeZone).dayMonth.format(new Date(isoLike));
}

/** e.g. "8:00 pm" — in the zone (Melbourne by default). */
export function formatEventTime(isoLike: string, timeZone: string = PLATFORM_TIME_ZONE): string {
  return formattersFor(timeZone).time.format(new Date(isoLike)).toLowerCase();
}

/**
 * The card's compact time, as the redesign's cards draw it: "5pm", "7:30pm", "12am", in the
 * zone (Melbourne by default), shown as written (never in capitals). Whole hours drop ":00",
 * and there's no space before am/pm.
 */
export function formatEventTimeCompact(isoLike: string, timeZone: string = PLATFORM_TIME_ZONE): string {
  return formatEventTime(isoLike, timeZone)
    .replace(/[\s\u202f]+/g, "")
    .replace(/:00(?=[ap]m$)/, "");
}

/** e.g. "Fri" — the short weekday in the zone (Melbourne by default), as in formatEventDateShort. */
export function formatEventWeekday(isoLike: string, timeZone: string = PLATFORM_TIME_ZONE): string {
  return formattersFor(timeZone).weekday.format(new Date(isoLike));
}

/**
 * Today's date in words, as the organiser Overview's greeting draws it: "Tuesday, 17 November", in
 * the zone (Melbourne by default), no year.
 */
export function formatLongWeekdayDate(date: Date, timeZone: string = PLATFORM_TIME_ZONE): string {
  const parts = cachedDateTimeFormat("en-AU", { timeZone, weekday: "long", day: "numeric", month: "long" }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")}, ${part("day")} ${part("month")}`;
}

/**
 * A day, in the zone (Melbourne by default): "Sat 26 Sep", with the year
 * when it isn't `now`'s year there ("Fri 25 Sep 2025").
 */
export function formatDayWithYear(
  isoLike: string,
  now: Date = new Date(),
  timeZone: string = PLATFORM_TIME_ZONE,
): string {
  const { dateKey } = formattersFor(timeZone);
  const year = dateKey.format(new Date(isoLike)).slice(0, 4);
  const day = formatEventDateShort(isoLike, timeZone);
  return year === dateKey.format(now).slice(0, 4) ? day : `${day} ${year}`;
}

/** A day in full, in the zone (Melbourne by default): "8 December 2026". */
export function formatLongDate(isoLike: string, timeZone: string = PLATFORM_TIME_ZONE): string {
  return cachedDateTimeFormat("en-AU", { timeZone, day: "numeric", month: "long", year: "numeric" }).format(new Date(isoLike));
}

/**
 * The day `days` calendar days after `isoLike`'s day in the zone (Melbourne by default), in full: "7 January 2027".
 * Counted in the zone's dates, not 24-hour steps, so a daylight-saving change in between never moves it a day.
 */
export function formatLongDateAfterDays(isoLike: string, days: number, timeZone: string = PLATFORM_TIME_ZONE): string {
  const [year, month, day] = formattersFor(timeZone).dateKey.format(new Date(isoLike)).split("-").map(Number);
  // Midday UTC on that calendar date, formatted in UTC: the date itself, whatever the zone.
  return formatLongDate(new Date(Date.UTC(year, month - 1, day + days, 12)).toISOString(), "UTC");
}

/**
 * A message's (or report's) time, in the zone (Melbourne by default):
 * "8:05 pm" on the same local day as `now`, otherwise "Fri 25 Sep, 8:05 pm",
 * plus the year when it isn't this year ("Fri 25 Sep 2025, 8:05 pm").
 */
export function formatMessageTime(
  isoLike: string,
  now: Date = new Date(),
  timeZone: string = PLATFORM_TIME_ZONE,
): string {
  const { dateKey } = formattersFor(timeZone);
  const sameDay = dateKey.format(new Date(isoLike)) === dateKey.format(now);
  return sameDay ? formatEventTime(isoLike, timeZone) : formatDayTime(isoLike, now, timeZone);
}

/**
 * A day and time, in the zone (Melbourne by default), always with the day:
 * "Fri 25 Sep, 8:05 pm", plus the year when it isn't `now`'s ("Fri 25 Sep
 * 2025, 8:05 pm"). For logs, where "8:05 pm" alone would be ambiguous once
 * the day has passed.
 */
export function formatDayTime(isoLike: string, now: Date = new Date(), timeZone: string = PLATFORM_TIME_ZONE): string {
  return `${formatDayWithYear(isoLike, now, timeZone)}, ${formatEventTime(isoLike, timeZone)}`;
}

/**
 * Splits a UTC instant into the {date, time} shape needed for
 * <input type="date">/<input type="time"> values, in `timeZone`'s local
 * time — never the browser's own zone. This is the frontend counterpart of
 * the backend's localToUtcIso: editing and re-saving an event unchanged must
 * round-trip through the same zone on both ends, or the stored instant
 * silently shifts by the difference between the two zones' offsets.
 */
export function toDateTimeInputParts(isoLike: string, timeZone: string): { date: string; time: string } {
  return wallClockParts(isoLike, timeZone);
}

/** toDateTimeInputParts in Australia/Melbourne, the counterpart of melbourneLocalToUtcIso. */
export function toMelbourneDateTimeInputParts(isoLike: string): { date: string; time: string } {
  return toDateTimeInputParts(isoLike, PLATFORM_TIME_ZONE);
}

/**
 * "Fri 25 Sep, 8:00 pm" for a single instant, or a range when `endIsoLike`
 * is given: same-day events collapse to "Fri 25 Sep, 8:00 pm – 11:00 pm";
 * events crossing midnight (in the zone's local time, Melbourne by default —
 * a UTC day boundary can fall on a different local date) spell out the end
 * date too, e.g. "Fri 25 Sep, 8:00 pm – Sat 26 Sep, 12:00 am".
 */
export function formatEventDateTimeRange(
  isoLike: string,
  endIsoLike?: string,
  timeZone: string = PLATFORM_TIME_ZONE,
): string {
  const startLabel = `${formatEventDateShort(isoLike, timeZone)}, ${formatEventTime(isoLike, timeZone)}`;
  if (!endIsoLike) return startLabel;

  const { dateKey } = formattersFor(timeZone);
  const sameDay = dateKey.format(new Date(isoLike)) === dateKey.format(new Date(endIsoLike));
  if (sameDay) {
    return `${startLabel} – ${formatEventTime(endIsoLike, timeZone)}`;
  }
  return `${startLabel} – ${formatEventDateShort(endIsoLike, timeZone)}, ${formatEventTime(endIsoLike, timeZone)}`;
}

/**
 * The event page's date line (components/EventDetailsView.tsx), also on the
 * printable QR sign: formatEventDateTimeRange in the event's zone, "Fri 25
 * Sep, 8:00 pm – Sat 26 Sep, midnight", with midnight said in words (people
 * misread "12:00 am"). The formatter always writes the hour as "12:00 am" for
 * midnight, so this is a whole-word swap. The zone is named beside it, by
 * formatTimeZoneLabel.
 */
export function formatEventPageWhen(startsAt: string, endsAt: string | undefined, timeZone: string): string {
  return formatEventDateTimeRange(startsAt, endsAt, timeZone).replace(/\b12:00 am\b/g, "midnight");
}

/**
 * The event page's last entry (under its date line, after "Last entry"), in
 * the event's zone and written like formatEventPageWhen's times: "10:30 pm"
 * for an event within one day (eventSpansDays: an end at midnight closes the
 * start's day) on the start's own date; otherwise with its date too ("Sat 26
 * Sep, 1:00 am", "Fri 25 Sep, 10:30 pm"), so an overnight or multi-day event's
 * last entry can't be read as another night's. Midnight is said in words.
 */
export function formatEventPageLastEntry(lastEntryAt: string, startsAt: string, endsAt: string | undefined, timeZone: string): string {
  const time = formatEventTime(lastEntryAt, timeZone).replace(/\b12:00 am\b/, "midnight");
  const sameDay = formatEventDateKey(lastEntryAt, timeZone) === formatEventDateKey(startsAt, timeZone);
  if (sameDay && !eventSpansDays(startsAt, endsAt, timeZone)) return time;
  return `${formatEventDateShort(lastEntryAt, timeZone)}, ${time}`;
}

/**
 * The date chip's day and month, in the zone's local time (Melbourne by
 * default), in sentence case as written (owner decision, 13 Nov 2026):
 * `{ range: "3", month: "Oct" }` for one day (an end on the same local date
 * counts as one day), `{ range: "19–25", month: "Oct" }` for a span within a
 * month, and `{ range: "30 Oct–2", month: "Nov" }` for a span across months.
 */
export function formatDateBadge(
  isoLike: string,
  endIsoLike?: string,
  timeZone: string = PLATFORM_TIME_ZONE,
): { range: string; month: string } {
  const { dateKey, badgeMonth } = formattersFor(timeZone);
  const start = new Date(isoLike);
  const startKey = dateKey.format(start);
  const startDay = String(Number(startKey.slice(8, 10)));
  const startMonth = badgeMonth.format(start);
  if (!endIsoLike) return { range: startDay, month: startMonth };

  const end = new Date(endIsoLike);
  const endKey = dateKey.format(end);
  if (endKey <= startKey) return { range: startDay, month: startMonth };
  const endDay = String(Number(endKey.slice(8, 10)));
  if (endKey.slice(0, 7) === startKey.slice(0, 7)) return { range: `${startDay}–${endDay}`, month: startMonth };
  return { range: `${startDay} ${startMonth}–${endDay}`, month: badgeMonth.format(end) };
}

/**
 * The event page's time zone label (docs/design/mobile-redesign.md §6.5),
 * whichever is in effect at the start: "Melbourne time (AEDT)" or "(AEST)"
 * by default, "Perth time (AWST)", or a UTC offset where the abbreviation
 * isn't a familiar one ("Lord Howe Island time (UTC+11:00)"). Pass the
 * state for the ACT's "Canberra time". See zoneLabel in lib/time-zones.ts.
 */
export function formatTimeZoneLabel(
  isoLike: string,
  timeZone: string = PLATFORM_TIME_ZONE,
  state?: StateCode | null,
): string {
  return zoneLabel(timeZone, isoLike, state);
}

/** The zone to show an event's own times in: its `timeZone`, or the platform's when it has none (absent means Melbourne). */
export function eventZone(timeZone?: string | null): string {
  return timeZone ?? PLATFORM_TIME_ZONE;
}

/**
 * The zone note for a compact date line (a card, a list row, an order): ""
 * for an event in the platform's zone, so a Melbourne event's line reads
 * exactly as before, and otherwise a space and the zone's city: " Perth
 * time", " Canberra time" (with the ACT's state). Append it to the time:
 * "Sat 21 Nov, 8:00 pm Perth time".
 *
 * With `instant` (the event's start; Round 2, owner decision R0): also ""
 * when the event's clock reads the same as Melbourne's at that instant, so
 * Sydney, Canberra and Hobart never say it, Brisbane only in Melbourne's
 * summer, and Adelaide, Darwin and Perth always. The same on the server and
 * in every browser (it depends on the event alone, never the viewer's zone).
 * Without it (emails, wallet passes, link previews, orders, admin screens):
 * any zone but Melbourne's is named, as before.
 */
export function zoneSuffix(timeZone?: string | null, state?: StateCode | null, instant?: string | Date): string {
  const zone = eventZone(timeZone);
  if (zone === PLATFORM_TIME_ZONE) return "";
  if (instant !== undefined && sameClockAsPlatform(zone, instant)) return "";
  return ` ${zoneShortLabel(zone, state)}`;
}

/** Whether `timeZone`'s clock reads the same as Melbourne's at `instant` (false for an instant that isn't one). */
export function sameClockAsPlatform(timeZone: string, instant: string | Date): boolean {
  const ms = typeof instant === "string" ? Date.parse(instant) : instant.getTime();
  if (!Number.isFinite(ms)) return false;
  return offsetMinutesAt(ms, timeZone) === offsetMinutesAt(ms, PLATFORM_TIME_ZONE);
}

/**
 * formatEventDateTimeRange in the event's zone (Melbourne when it has none),
 * naming any zone but Melbourne's (zoneSuffix): "Sat 21 Nov, 8:00 pm – 11:00
 * pm Perth time", and a Melbourne event's range exactly as before.
 */
export function formatEventWhen(
  startsAt: string,
  endsAt?: string,
  timeZone?: string | null,
  state?: StateCode | null,
): string {
  return `${formatEventDateTimeRange(startsAt, endsAt, eventZone(timeZone))}${zoneSuffix(timeZone, state)}`;
}

/**
 * How long ago an instant was, briefly, for lists ("Published by the
 * organiser · 2 h ago"): "just now" under a minute, "14 min ago", "2 h ago"
 * under two days, then "3 days ago". A time in the future (clock skew) is
 * "just now".
 */
export function formatTimeAgo(isoLike: string, now: number = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(isoLike)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

/**
 * How long ago, as short as a conversation list's corner allows (Latte's Messages frames: "2h",
 * "1d", "3d", "1w"): "now" under a minute, then minutes, hours under a day, days under a week,
 * then weeks. A time in the future (clock skew) is "now". Visual only: pair it with the full
 * time for screen readers (formatMessageTime).
 */
export function formatShortAgo(isoLike: string, now: number = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(isoLike)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return `${Math.floor(days / 7)}w`;
}
