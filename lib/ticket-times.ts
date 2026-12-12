import {
  eventSpansDays,
  eventZone,
  formatEventDateKey,
  formatEventDateShort,
  formatEventDateTimeRange,
  formatEventTime,
  formatEventWeekday,
  formatTimeZoneLabel,
} from "@/lib/format";
import { cachedDateTimeFormat, PLATFORM_TIME_ZONE, type StateCode } from "@/lib/time-zones";

/*
 * Dates and times as the tickets write them, for the site's ticket surfaces
 * (components/tickets/). The ticket email has the same formats on the server
 * (lib/server/ticket-email.ts: formatStubTime, formatInfoTime); these are
 * their browser-safe twins, built on lib/format.ts so they share its zone
 * handling. Everything is in the event's own zone (Melbourne when it has none).
 */

interface Clock {
  hour: string;
  minute: string;
  meridiem: string;
}

/** "7:30 pm" in the zone, as its parts (the whole string as `hour` if it isn't a clock time). */
function clock(iso: string, timeZone: string): Clock {
  const shown = formatEventTime(iso, timeZone);
  const match = /^(\d{1,2}):(\d{2})[\s  ]*([ap]m)$/.exec(shown);
  return match ? { hour: match[1], minute: match[2], meridiem: match[3] } : { hour: shown, minute: "", meridiem: "" };
}

/** "5" for 5:00, "7:30" for 7:30. */
const compact = (c: Clock) => (c.minute === "00" || c.minute === "" ? c.hour : `${c.hour}:${c.minute}`);

const DAY_MS = 24 * 60 * 60 * 1000;

/** One day in the zone, as the ticket email judges it (lib/format.ts eventSpansDays): an end at exactly 12:00 am closes the start's day. */
const sameDay = (startIso: string, endIso: string, timeZone: string) => !eventSpansDays(startIso, endIso, timeZone);

/**
 * The ticket's TIME: "5–9 pm" (one meridiem), "7:30–11 pm", "11 am–2 pm",
 * "5 pm" (no end), "9 pm–2 am" (overnight: the day is in DATE). No spaces
 * round the en dash; one before am / pm. An event that runs a day or more
 * shows its start alone.
 */
export function ticketStubTime(startIso: string, endIso?: string, timeZone?: string | null): string {
  const zone = eventZone(timeZone);
  const start = clock(startIso, zone);
  const alone = `${compact(start)} ${start.meridiem}`.trim();
  if (!endIso) return alone;
  const overnight = !sameDay(startIso, endIso, zone);
  if (overnight && Date.parse(endIso) - Date.parse(startIso) >= DAY_MS) return alone;
  const end = clock(endIso, zone);
  if (!overnight && start.meridiem === end.meridiem) return `${compact(start)}–${compact(end)} ${end.meridiem}`;
  return `${alone}–${compact(end)} ${end.meridiem}`;
}

/**
 * The ticket's last entry, after "Last entry" on its date line: "8 pm", "8:30 pm", in the event's zone, and
 * "midnight" in words, as the event page says it (lib/format.ts formatEventPageLastEntry). An event that runs a day
 * or more shows its start alone in TIME (ticketStubTime), so a last entry on another day than the start says its
 * weekday there ("Sun 8 pm"); an overnight event's TIME already shows both ends, so it doesn't.
 */
export function ticketLastEntry(lastIso: string, startIso: string, endIso?: string, timeZone?: string | null): string {
  const zone = eventZone(timeZone);
  const last = clock(lastIso, zone);
  const midnight = last.hour === "12" && last.minute === "00" && last.meridiem === "am";
  const shown = midnight ? "midnight" : `${compact(last)} ${last.meridiem}`.trim();
  const longEvent = !!endIso && Date.parse(endIso) - Date.parse(startIso) >= DAY_MS;
  if (!longEvent || formatEventDateKey(lastIso, zone) === formatEventDateKey(startIso, zone)) return shown;
  return `${formatEventWeekday(lastIso, zone)} ${shown}`;
}

/** The ticket's DATE: "Sat 14 Nov". */
export function ticketStubDate(startIso: string, timeZone?: string | null): string {
  return formatEventDateShort(startIso, eventZone(timeZone));
}

/**
 * The zone after a time: its abbreviation for an event on Melbourne's clock
 * ("AEDT", "AEST"), and the named zone anywhere else ("Perth time (AWST)"),
 * as the ticket email does.
 */
export function ticketZoneLabel(startIso: string, timeZone?: string | null, state?: StateCode | null): string {
  const zone = eventZone(timeZone);
  const label = formatTimeZoneLabel(startIso, zone, state);
  if (zone !== PLATFORM_TIME_ZONE) return label;
  return /\(([^)]+)\)\s*$/.exec(label)?.[1] ?? label;
}

/**
 * The My ticket page's date line: "Sat 14 Nov · 5:00 – 9:00 pm AEDT" when
 * both times share a meridiem on the same day (the first one dropped),
 * "Sat 14 Nov · 11:00 am – 2:00 pm AEDT" otherwise, "Sat 14 Nov · 5:00 pm
 * AEDT" with no end, and for an event that crosses midnight both days in
 * full ("Fri 25 Sep, 9:00 pm – Sat 26 Sep, 2:00 am AEST"). An end at exactly
 * 12:00 am is the same day: "Sat 6 Mar · 8:00 pm – 12:00 am AEDT".
 */
export function ticketWhenLine(startIso: string, endIso?: string, timeZone?: string | null, state?: StateCode | null): string {
  const zone = eventZone(timeZone);
  const label = ticketZoneLabel(startIso, timeZone, state);
  const day = formatEventDateShort(startIso, zone);
  if (!endIso) return `${day} · ${formatEventTime(startIso, zone)} ${label}`;
  if (!sameDay(startIso, endIso, zone)) return `${formatEventDateTimeRange(startIso, endIso, zone)} ${label}`;
  const start = clock(startIso, zone);
  const end = clock(endIso, zone);
  if (start.minute && start.meridiem === end.meridiem) return `${day} · ${start.hour}:${start.minute} – ${end.hour}:${end.minute} ${end.meridiem} ${label}`;
  return `${day} · ${formatEventTime(startIso, zone)} – ${formatEventTime(endIso, zone)} ${label}`;
}

/** "Saturday 14 November", with " 2026" when `year`: the parts in the zone, joined without commas (as the ticket email writes them). */
function longDate(iso: string, timeZone: string, year: boolean): string {
  const parts = cachedDateTimeFormat("en-AU", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(year ? { year: "numeric" as const } : {}),
  }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return [part("weekday"), part("day"), part("month"), year ? part("year") : ""].filter(Boolean).join(" ");
}

/**
 * The ticket page's When row (the ticket email's, lib/server/ticket-email.ts ticketEmailWhen): the date in full
 * ("Saturday 14 November 2026"), then for a same-day event its time line ("5:00 – 9:00 pm AEDT", as
 * ticketWhenLine writes it), and for an overnight or multi-day event the run of days ("Friday 5 March – Saturday 6
 * March 2027", an end at exactly 12:00 am closing the day before) with its start and end on their own lines, each
 * with its own zone: "Starts Friday 5 March, 9:00 pm AEDT" / "Ends Saturday 6 March, 2:00 am AEDT".
 */
export function ticketInfoWhen(startIso: string, endIso?: string, timeZone?: string | null, state?: StateCode | null): { date: string; lines: string[] } {
  const zone = eventZone(timeZone);
  if (!endIso || sameDay(startIso, endIso, zone)) {
    const day = formatEventDateShort(startIso, zone);
    const line = ticketWhenLine(startIso, endIso, timeZone, state);
    return { date: longDate(startIso, zone, true), lines: [line.startsWith(`${day} · `) ? line.slice(day.length + 3) : line] };
  }
  const midnightEnd = formatEventTime(endIso, zone) === "12:00 am";
  const lastDay = new Date(Date.parse(endIso) - (midnightEnd ? 60_000 : 0)).toISOString();
  const sameYear = formatEventDateKey(startIso, zone).slice(0, 4) === formatEventDateKey(lastDay, zone).slice(0, 4);
  const at = (iso: string) => `${longDate(iso, zone, false)}, ${formatEventTime(iso, zone)} ${ticketZoneLabel(iso, timeZone, state)}`;
  return {
    date: `${longDate(startIso, zone, !sameYear)} – ${longDate(lastDay, zone, true)}`,
    lines: [`Starts ${at(startIso)}`, `Ends ${at(endIso)}`],
  };
}
