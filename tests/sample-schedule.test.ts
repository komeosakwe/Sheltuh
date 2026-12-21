import { describe, expect, it } from "vitest";
import { isUpcomingEvent } from "@/lib/data";
import { sampleEvents } from "@/lib/sample-events";
import { sampleEventWeeksLater, sampleScheduleWeeks } from "@/lib/sample-schedule";
import { PLATFORM_TIME_ZONE, wallClockParts } from "@/lib/time-zones";
import type { SheltuhEvent } from "@/lib/types";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The sample events as the demo shows them at `now`. (The tests' own `sampleEvents` keep their written dates: vitest.config.mts.) */
const scheduleAt = (now: number) => sampleEvents.map((event) => sampleEventWeeksLater(event, sampleScheduleWeeks(now)));

const find = (events: SheltuhEvent[], slug: string) => {
  const event = events.find((e) => e.slug === slug);
  if (!event) throw new Error(`no sample ${slug}`);
  return event;
};

const weekday = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-AU", { weekday: "short", timeZone }).format(new Date(iso));

describe("the demo's sample schedule moves on by whole weeks", () => {
  it("keeps the written dates in the tests (SAMPLE_EVENTS_AS_WRITTEN)", () => {
    expect(find(sampleEvents, "neon-static").startsAt).toBe("2026-09-25T10:00:00.000Z");
  });

  it("stays put until its first week has passed, then moves one week every Monday in Melbourne", () => {
    expect(sampleScheduleWeeks(Date.parse("2026-01-01T00:00:00Z"))).toBe(0);
    // Sun 27 Sep 2026, 11:59 pm AEST: still the first week.
    expect(sampleScheduleWeeks(Date.parse("2026-09-27T13:59:00Z"))).toBe(0);
    // Mon 28 Sep, midnight AEST (Sunday in UTC): the second.
    expect(sampleScheduleWeeks(Date.parse("2026-09-27T14:00:00Z"))).toBe(1);
    // Mon 21 Dec 2026 in Melbourne: 13 weeks on.
    expect(sampleScheduleWeeks(Date.parse("2026-12-21T01:00:00Z"))).toBe(13);
  });

  it("keeps each event's weekday and wall-clock time across daylight saving, and its length and last entry", () => {
    // Neon Static: Fri 25 Sep, 8 pm AEST, written. 13 weeks on: Fri 25 Dec, 8 pm AEDT, an hour earlier in UTC.
    const written = find(sampleEvents, "neon-static");
    const moved = sampleEventWeeksLater(written, 13);
    expect(moved.startsAt).toBe("2026-12-25T09:00:00.000Z");
    expect(wallClockParts(moved.startsAt, PLATFORM_TIME_ZONE)).toEqual({ date: "2026-12-25", time: "20:00" });
    expect(Date.parse(moved.endsAt ?? "") - Date.parse(moved.startsAt)).toBe(
      Date.parse(written.endsAt ?? "") - Date.parse(written.startsAt),
    );
    expect(wallClockParts(moved.lastEntryAt ?? "", PLATFORM_TIME_ZONE).time).toBe("22:30");
    // An interstate one keeps its own zone's time: Brisbane has no daylight saving, so exactly 13 weeks.
    const brisbane = find(sampleEvents, "valley-risograph-fair");
    expect(Date.parse(sampleEventWeeksLater(brisbane, 13).startsAt) - Date.parse(brisbane.startsAt)).toBe(13 * 7 * DAY_MS);
    // Nothing else changes, and no week is no change.
    expect({ ...moved, startsAt: written.startsAt, endsAt: written.endsAt, lastEntryAt: written.lastEntryAt }).toEqual(written);
    expect(sampleEventWeeksLater(written, 0)).toBe(written);
  });

  it("always has upcoming events, every one starting in or after the current week (each day for two years)", () => {
    const from = Date.parse("2026-09-20T00:00:00Z");
    const checkedWeeks = new Set<number>();
    for (let now = from; now < from + 730 * DAY_MS; now += DAY_MS) {
      const events = scheduleAt(now);
      const upcoming = events.filter((event) => isUpcomingEvent(event, new Date(now)));
      // At least eleven of the twelve weeks are still to come.
      expect(upcoming.length, new Date(now).toISOString()).toBeGreaterThan(events.length / 2);
      const earliest = Math.min(...events.map((event) => Date.parse(event.startsAt)));
      expect(now - earliest, new Date(now).toISOString()).toBeLessThan(7 * DAY_MS);
      // Each week's schedule once (the same all week): every event on its written weekday and time.
      const weeks = sampleScheduleWeeks(now);
      if (checkedWeeks.has(weeks)) continue;
      checkedWeeks.add(weeks);
      for (const event of events) {
        const zone = event.timeZone ?? PLATFORM_TIME_ZONE;
        const written = find(sampleEvents, event.slug);
        expect(weekday(event.startsAt, zone)).toBe(weekday(written.startsAt, zone));
        expect(wallClockParts(event.startsAt, zone).time).toBe(wallClockParts(written.startsAt, zone).time);
      }
    }
    expect(checkedWeeks.size).toBeGreaterThan(100);
  });

  it("is the same schedule an hour before its first event (the browser clock the demo's e2e specs install)", () => {
    const now = Date.parse("2026-12-21T01:00:00Z");
    const firstStart = Math.min(...scheduleAt(now).map((event) => Date.parse(event.startsAt)));
    expect(sampleScheduleWeeks(firstStart - 60 * 60 * 1000)).toBe(sampleScheduleWeeks(now));
  });
});
