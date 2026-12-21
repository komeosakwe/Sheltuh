import { localToUtcIso, PLATFORM_TIME_ZONE, wallClockParts } from "./time-zones";
import type { SheltuhEvent } from "./types";

/**
 * Keeps the demo's sample events upcoming. They're written with fixed dates
 * (lib/sample-events.ts, lib/sample-events-more.ts), a twelve-week schedule
 * from Friday 25 Sep 2026; once that week has passed, the whole schedule moves
 * on by whole weeks, so it always starts in the current week (Melbourne time)
 * and every list, map and feed in the demo has events in it. Whole weeks keep
 * each event on its weekday and at its wall-clock time in its own zone.
 */

/** The Monday of the written schedule's first week (Neon Static, the first sample, is on its Friday). */
export const SAMPLE_SCHEDULE_FIRST_MONDAY = "2026-09-21";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days since 1 Jan 1970 of a "YYYY-MM-DD" calendar date. */
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00.000Z`) / DAY_MS;

/** How many whole weeks the schedule moves at `now` (ms): 0 until its first week, then one more every Monday in Melbourne. */
export function sampleScheduleWeeks(now: number): number {
  const today = dayNumber(wallClockParts(new Date(now), PLATFORM_TIME_ZONE).date);
  return Math.max(0, Math.floor((today - dayNumber(SAMPLE_SCHEDULE_FIRST_MONDAY)) / 7));
}

/**
 * The event `weeks` weeks later: the same weekday and wall-clock start in its
 * own zone (so across a daylight-saving change the UTC instant moves by an
 * hour), with its end and last entry the same time after the start as before.
 */
export function sampleEventWeeksLater(event: SheltuhEvent, weeks: number): SheltuhEvent {
  if (weeks === 0) return event;
  const zone = event.timeZone ?? PLATFORM_TIME_ZONE;
  const { date, time } = wallClockParts(event.startsAt, zone);
  const laterDate = new Date((dayNumber(date) + weeks * 7) * DAY_MS).toISOString().slice(0, 10);
  const moveMs = Date.parse(localToUtcIso(laterDate, time, zone)) - Date.parse(event.startsAt);
  const moved = (iso: string) => new Date(Date.parse(iso) + moveMs).toISOString();
  return {
    ...event,
    startsAt: moved(event.startsAt),
    ...(event.endsAt ? { endsAt: moved(event.endsAt) } : {}),
    ...(event.lastEntryAt ? { lastEntryAt: moved(event.lastEntryAt) } : {}),
  };
}
