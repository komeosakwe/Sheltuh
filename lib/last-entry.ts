/**
 * Last entry: the latest time people can arrive at an event (`lastEntryAt`,
 * an instant like `startsAt` / `endsAt`; docs/architecture.md, "Ticket note
 * and last entry"). The API takes it as a local `{date, time}` read in the
 * event's zone, like `start` and `end`, and requires
 * `start <= last entry < end` (events_last_entry_check holds the same). The
 * editor asks for a clock time, and for an event of 24 hours or more
 * (lastEntryNeedsDate: a festival's "Sunday 9 pm") a date too; for a shorter
 * one these helpers give it the date. They check the range on local
 * wall-clock times, so no zone is needed (the API checks the instants again,
 * and its field error is always shown).
 */

/** A local date and time as the editor and the API's body carry them. */
export interface LocalDateTimeInput {
  /** YYYY-MM-DD. */
  date: string;
  /** HH:MM, 24-hour. */
  time: string;
}

export const LAST_ENTRY_RANGE_MESSAGE = "Last entry must be between the start and the end.";
/** A time that's partly typed, or that the browser can't read: never dropped (sent as none) on save. */
export const LAST_ENTRY_TIME_MESSAGE = "Enter a full time, or clear it.";
/** The same for the date an event of 24 hours or more asks for. */
export const LAST_ENTRY_DATE_MESSAGE = "Enter a full date, or clear it.";

/** Last entry as the editor holds it: the date (asked for only by lastEntryNeedsDate) and time as typed. */
export interface LastEntryTyped extends LocalDateTimeInput {
  /** The time input holds a partly typed value (its validity.badInput): it reads as "" but isn't empty. */
  timePartial?: boolean;
  /** The same for the date input. */
  datePartial?: boolean;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** `date` (YYYY-MM-DD) plus one calendar day. */
function nextDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/**
 * The date last entry at `time` falls on: the first time that clock time
 * comes round at or after the start. The start's date, or the next day when
 * `time` is earlier in the day than the start (doors at 8 pm, last entry at
 * 1 am). Null when the start or `time` isn't a valid date and time.
 */
export function lastEntryDate(start: LocalDateTimeInput, time: string): string | null {
  if (!DATE.test(start.date) || !TIME.test(start.time) || !TIME.test(time)) return null;
  return time < start.time ? nextDay(start.date) : start.date;
}

/** Last entry at `time` as the API's `lastEntry` body field (lastEntryDate), or null when it can't be worked out. */
export function lastEntryInput(start: LocalDateTimeInput, time: string): LocalDateTimeInput | null {
  const date = lastEntryDate(start, time);
  return date ? { date, time } : null;
}

/** Minutes since 1970 of a local date and time read as UTC: for wall-clock differences, with no zone. */
function wallClockMinutes(at: LocalDateTimeInput): number {
  const [y, m, d] = at.date.split("-").map(Number);
  const [h, min] = at.time.split(":").map(Number);
  return Date.UTC(y, m - 1, d, h, min) / 60_000;
}

const valid = (at: LocalDateTimeInput) => DATE.test(at.date) && TIME.test(at.time);

/**
 * Whether the editor asks for last entry's date as well as its time: the event runs 24 hours or more on the wall
 * clock (a festival), where a clock time alone can't say which day. False while the start or end isn't valid yet.
 */
export function lastEntryNeedsDate(start: LocalDateTimeInput, end: LocalDateTimeInput): boolean {
  return valid(start) && valid(end) && wallClockMinutes(end) - wallClockMinutes(start) >= 24 * 60;
}

/**
 * Last entry as typed, as the API's `lastEntry` body field: the typed date and time for an event of 24 hours or
 * more (lastEntryNeedsDate), otherwise the time on lastEntryDate. Null when it can't be worked out: no time, a time
 * or date that isn't valid, or (for a shorter event) a start that isn't valid yet.
 */
export function resolveLastEntry(start: LocalDateTimeInput, end: LocalDateTimeInput, typed: LocalDateTimeInput): LocalDateTimeInput | null {
  if (!TIME.test(typed.time)) return null;
  if (lastEntryNeedsDate(start, end)) return DATE.test(typed.date) ? { date: typed.date, time: typed.time } : null;
  return lastEntryInput(start, typed.time);
}

/**
 * The editor's last entry problem, or null when there's none:
 * - LAST_ENTRY_TIME_MESSAGE / LAST_ENTRY_DATE_MESSAGE when something is typed that can't be sent (part of a time
 *   or date, or a date with no time), so a save never drops it silently. Not while the start is missing: its own
 *   error says so, and the date can't be worked out without it.
 * - LAST_ENTRY_RANGE_MESSAGE when it isn't at or after the start and before the end, compared as local wall-clock
 *   times (not while the end isn't valid: its own error says so).
 * Blank (no time, nothing partly typed) is fine: none.
 */
export function lastEntryProblem(start: LocalDateTimeInput, end: LocalDateTimeInput, typed: LastEntryTyped): string | null {
  const needsDate = lastEntryNeedsDate(start, end);
  if (typed.timePartial) return LAST_ENTRY_TIME_MESSAGE;
  if (needsDate && typed.datePartial) return LAST_ENTRY_DATE_MESSAGE;
  if (!typed.time) return needsDate && typed.date ? LAST_ENTRY_TIME_MESSAGE : null;
  if (!start.date || !start.time) return null;
  if (!TIME.test(typed.time)) return LAST_ENTRY_TIME_MESSAGE;
  const at = resolveLastEntry(start, end, typed);
  if (!at) return needsDate ? LAST_ENTRY_DATE_MESSAGE : LAST_ENTRY_TIME_MESSAGE;
  if (!valid(start) || !valid(end)) return null;
  const local = `${at.date}T${at.time}`;
  return local >= `${start.date}T${start.time}` && local < `${end.date}T${end.time}` ? null : LAST_ENTRY_RANGE_MESSAGE;
}
