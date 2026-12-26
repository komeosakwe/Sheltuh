import { afterEach, describe, expect, it } from "vitest";
import {
  formatAud,
  formatAudExact,
  formatDayWithYear,
  formatLongDate,
  formatLongDateAfterDays,
  formatShortAgo,
  formatDayTime,
  formatMessageTime,
  formatDateBadge,
  formatEventDateKey,
  formatEventDateShort,
  formatEventDateTimeRange,
  formatEventPageLastEntry,
  formatEventTime,
  formatEventWhen,
  formatTimeAgo,
  formatTimeZoneLabel,
  eventZone,
  sameClockAsPlatform,
  zoneSuffix,
  toDateTimeInputParts,
  toMelbourneDateTimeInputParts,
} from "../lib/format";

describe("Melbourne date/time formatting (real UTC instants, AEST/AEDT-aware)", () => {
  it("formats an AEST (winter) instant as Melbourne local time", () => {
    // 2026-09-25T10:00:00Z is AEST (+10) -> 8:00pm local on the same UTC date.
    expect(formatEventDateShort("2026-09-25T10:00:00.000Z")).toBe("Fri 25 Sept");
    expect(formatEventTime("2026-09-25T10:00:00.000Z")).toBe("8:00 pm");
  });

  it("formats an AEDT (daylight saving) instant as Melbourne local time", () => {
    // 2026-10-08T08:00:00Z is AEDT (+11) -> 7:00pm local.
    expect(formatEventDateShort("2026-10-08T08:00:00.000Z")).toBe("Thu 8 Oct");
    expect(formatEventTime("2026-10-08T08:00:00.000Z")).toBe("7:00 pm");
  });

  it("renders a same-day range without repeating the date", () => {
    // Paper Moon Ceramics Lab: 10:00am - 1:00pm AEST, same Melbourne day.
    expect(formatEventDateTimeRange("2026-10-03T00:00:00.000Z", "2026-10-03T03:00:00.000Z")).toBe(
      "Sat 3 Oct, 10:00 am – 1:00 pm",
    );
  });

  it("spells out the end date when the Melbourne-local day changes", () => {
    // Neon Static: 8:00pm Fri 25 Sep AEST through to 12:00am Sat 26 Sep.
    expect(formatEventDateTimeRange("2026-09-25T10:00:00.000Z", "2026-09-25T14:00:00.000Z")).toBe(
      "Fri 25 Sept, 8:00 pm – Sat 26 Sept, 12:00 am",
    );
  });

  it("computes the Melbourne calendar day, which can differ from the UTC one", () => {
    // Analog Print Weekend start: 2026-11-20T23:00:00Z is 10:00am AEDT on Nov 21.
    expect(formatEventDateKey("2026-11-20T23:00:00.000Z")).toBe("2026-11-21");
  });
});

describe("toMelbourneDateTimeInputParts — ignores the runtime's own timezone", () => {
  const originalTz = process.env.TZ;

  afterEach(() => {
    process.env.TZ = originalTz;
  });

  it("splits an AEST instant into Melbourne-local date/time input values", () => {
    // 2026-09-25T10:00:00Z is 8:00pm AEST (+10) on the same UTC calendar date.
    expect(toMelbourneDateTimeInputParts("2026-09-25T10:00:00.000Z")).toEqual({
      date: "2026-09-25",
      time: "20:00",
    });
  });

  it("splits an AEDT instant into Melbourne-local date/time input values", () => {
    // 2026-10-08T08:00:00Z is 7:00pm AEDT (+11).
    expect(toMelbourneDateTimeInputParts("2026-10-08T08:00:00.000Z")).toEqual({
      date: "2026-10-08",
      time: "19:00",
    });
  });

  it("rolls over to the next Melbourne calendar day near a UTC/local date boundary", () => {
    // 2026-11-20T23:00:00Z is 10:00am AEDT on Nov 21 — a different date than the UTC instant's.
    expect(toMelbourneDateTimeInputParts("2026-11-20T23:00:00.000Z")).toEqual({
      date: "2026-11-21",
      time: "10:00",
    });
  });

  it("produces the same result regardless of the browser/runtime's own timezone", () => {
    // The stored instant is a fixed point in time; only the *display* timezone
    // (always Australia/Melbourne here) may determine the date/time parts —
    // never process.env.TZ / the host's local zone. This is the exact bug:
    // the old isoToDateTimeParts used `new Date().getHours()` etc., which
    // read back in the browser's own zone instead of Melbourne's.
    const instant = "2026-09-25T10:00:00.000Z";
    const expected = { date: "2026-09-25", time: "20:00" };

    for (const tz of ["UTC", "America/New_York", "Pacific/Auckland", "Asia/Kolkata"]) {
      process.env.TZ = tz;
      expect(toMelbourneDateTimeInputParts(instant)).toEqual(expected);
    }
  });

  it("round-trips DST-adjacent dates (AEDT start, 2026-10-04 02:00 -> 03:00 local)", () => {
    // 2026-10-04T02:30:00Z is 1:30pm AEDT on Oct 4 (already past the 2am->3am
    // spring-forward, which happened at 2026-10-04T02:00:00Z in UTC-anchored
    // terms — see lib/server/melbourne-time.ts for the inverse).
    expect(toMelbourneDateTimeInputParts("2026-10-04T02:30:00.000Z")).toEqual({
      date: "2026-10-04",
      time: "13:30",
    });
  });

  it("round-trips DST-adjacent dates (AEDT end, just after the fall-back)", () => {
    // 2026-04-04T16:00:00Z is 2:00am AEST on Apr 5, just after clocks fall
    // back from AEDT — still unambiguous as a UTC instant.
    expect(toMelbourneDateTimeInputParts("2026-04-04T16:00:00.000Z")).toEqual({
      date: "2026-04-05",
      time: "02:00",
    });
  });
});

describe("formatDateBadge (phone home date badge, Melbourne time)", () => {
  it("shows a single day as its date and month", () => {
    // 2026-10-03T00:00Z is 11:00 am on Sat 3 Oct in Melbourne (AEDT).
    expect(formatDateBadge("2026-10-03T00:00:00.000Z")).toEqual({ range: "3", month: "Oct" });
  });

  it("counts an end on the same Melbourne date as one day", () => {
    expect(formatDateBadge("2026-10-03T00:00:00.000Z", "2026-10-03T03:00:00.000Z")).toEqual({ range: "3", month: "Oct" });
  });

  it("uses the Melbourne date, not the UTC one", () => {
    // 2026-10-02T14:00Z is 1:00 am on Sat 3 Oct in Melbourne, still 2 Oct in UTC.
    expect(formatDateBadge("2026-10-02T14:00:00.000Z")).toEqual({ range: "3", month: "Oct" });
  });

  it("shows a span within a month as a day range", () => {
    expect(formatDateBadge("2026-10-19T00:00:00.000Z", "2026-10-25T08:00:00.000Z")).toEqual({
      range: "19–25",
      month: "Oct",
    });
  });

  it("names the start month when a span crosses into the next month", () => {
    expect(formatDateBadge("2026-10-30T00:00:00.000Z", "2026-11-02T08:00:00.000Z")).toEqual({
      range: "30 Oct–2",
      month: "Nov",
    });
  });
});

describe("formatMessageTime (Melbourne time)", () => {
  it("shows just the time on the same Melbourne day, and the date too otherwise", () => {
    // 9:05 am AEST on Sat 26 Sep; "now" later that Melbourne day (but a different UTC date).
    const sent = "2026-09-25T23:05:00.000Z";
    expect(formatMessageTime(sent, new Date("2026-09-26T10:00:00.000Z"))).toBe("9:05 am");
    expect(formatMessageTime(sent, new Date("2026-09-26T15:00:00.000Z"))).toBe(`${formatEventDateShort(sent)}, 9:05 am`);
    expect(formatEventDateShort(sent)).toMatch(/^Sat 26 Sept?$/);
  });

  it("adds the year only when it isn't the current Melbourne year", () => {
    const lastYear = "2025-12-31T12:30:00.000Z"; // 11:30 pm AEDT on Wed 31 Dec 2025
    const now = new Date("2026-01-01T02:00:00.000Z"); // 1 pm AEDT on 1 Jan 2026
    expect(formatMessageTime(lastYear, now)).toBe(`${formatEventDateShort(lastYear)} 2025, 11:30 pm`);
    expect(formatDayWithYear(lastYear, now)).toMatch(/^Wed 31 Dec 2025$/);
    // Same instant seen from later that Melbourne year: no year.
    expect(formatDayWithYear(lastYear, new Date("2025-12-31T05:00:00.000Z"))).toMatch(/^Wed 31 Dec$/);
  });
});

describe("formatDayTime (Melbourne time, always with the day)", () => {
  it("keeps the day even on the same day, and adds the year when it's not this year", () => {
    const now = new Date("2026-09-26T10:00:00.000Z");
    // The month's abbreviation depends on the ICU data ("Sep" / "Sept").
    const sameDay = "2026-09-25T23:05:00.000Z";
    expect(formatDayTime(sameDay, now)).toBe(`${formatEventDateShort(sameDay)}, 9:05 am`);
    expect(formatDayTime(sameDay, now)).toMatch(/^Sat 26 Sept?, 9:05 am$/);
    const lastYear = "2025-09-25T13:30:00.000Z";
    expect(formatDayTime(lastYear, now)).toBe(`${formatEventDateShort(lastYear)} 2025, 11:30 pm`);
  });
});

describe("formatTimeZoneLabel (the event page's zone, at the event's start)", () => {
  it("AEST before daylight saving starts (4 Oct 2026), AEDT after", () => {
    expect(formatTimeZoneLabel("2026-09-25T10:00:00.000Z")).toBe("Melbourne time (AEST)");
    expect(formatTimeZoneLabel("2026-10-24T08:00:00.000Z")).toBe("Melbourne time (AEDT)");
  });

  it("AEST again once daylight saving ends (5 Apr 2026)", () => {
    expect(formatTimeZoneLabel("2026-04-10T08:00:00.000Z")).toBe("Melbourne time (AEST)");
  });
});

describe("formatters in another event zone (Perth: AWST, no daylight saving; Adelaide: ACST/ACDT)", () => {
  // 2026-01-15T11:30:00Z is 7:30 pm AWST (+8) in Perth, 10:00 pm ACDT (+10:30)
  // in Adelaide and 10:30 pm AEDT (+11) in Melbourne, all on Thu 15 Jan.
  const summer = "2026-01-15T11:30:00.000Z";
  // 2026-08-12T15:00:00Z is 11:00 pm AWST on Wed 12 Aug in Perth, but
  // 12:30 am ACST and 1:00 am AEST on Thu 13 Aug in Adelaide and Melbourne.
  const winterLate = "2026-08-12T15:00:00.000Z";

  it("formats the day and time in the given zone", () => {
    expect(formatEventTime(summer, "Australia/Perth")).toBe("7:30 pm");
    expect(formatEventTime(summer, "Australia/Adelaide")).toBe("10:00 pm");
    expect(formatEventTime(summer)).toBe("10:30 pm");
    expect(formatEventDateShort(winterLate, "Australia/Perth")).toBe("Wed 12 Aug");
    expect(formatEventDateShort(winterLate, "Australia/Adelaide")).toBe("Thu 13 Aug");
    expect(formatEventTime(winterLate, "Australia/Adelaide")).toBe("12:30 am");
    expect(formatEventDateKey(winterLate, "Australia/Perth")).toBe("2026-08-12");
    expect(formatEventDateKey(winterLate, "Australia/Adelaide")).toBe("2026-08-13");
  });

  it("decides 'same day' in the given zone", () => {
    // 9:00 pm to 11:00 pm in Perth; in Melbourne that ends after midnight.
    const start = "2026-08-12T13:00:00.000Z";
    expect(formatEventDateTimeRange(start, winterLate, "Australia/Perth")).toBe("Wed 12 Aug, 9:00 pm – 11:00 pm");
    expect(formatEventDateTimeRange(start, winterLate, "Australia/Adelaide")).toBe(
      "Wed 12 Aug, 10:30 pm – Thu 13 Aug, 12:30 am",
    );
    expect(formatDateBadge(start, winterLate, "Australia/Perth")).toEqual({ range: "12", month: "Aug" });
    expect(formatDateBadge(start, winterLate, "Australia/Adelaide")).toEqual({ range: "12–13", month: "Aug" });
    const now = new Date("2026-08-12T14:00:00.000Z"); // 10:00 pm in Perth, 12:00 am (13 Aug) in Melbourne
    expect(formatMessageTime(start, now, "Australia/Perth")).toBe("9:00 pm");
    expect(formatMessageTime(start, now)).toBe("Wed 12 Aug, 11:00 pm");
    expect(formatDayTime(start, now, "Australia/Perth")).toBe("Wed 12 Aug, 9:00 pm");
    expect(formatDayWithYear("2025-12-31T17:00:00.000Z", now, "Australia/Perth")).toBe("Thu 1 Jan");
    expect(formatDayWithYear("2025-12-31T15:00:00.000Z", now, "Australia/Perth")).toBe("Wed 31 Dec 2025");
  });

  it("splits an instant into the zone's date/time input values", () => {
    expect(toDateTimeInputParts(summer, "Australia/Perth")).toEqual({ date: "2026-01-15", time: "19:30" });
    expect(toDateTimeInputParts(summer, "Australia/Adelaide")).toEqual({ date: "2026-01-15", time: "22:00" });
    expect(toDateTimeInputParts(winterLate, "Australia/Adelaide")).toEqual({ date: "2026-08-13", time: "00:30" });
    expect(toDateTimeInputParts(summer, "Australia/Melbourne")).toEqual(toMelbourneDateTimeInputParts(summer));
  });

  it("labels the zone with its city and abbreviation", () => {
    expect(formatTimeZoneLabel(summer, "Australia/Perth")).toBe("Perth time (AWST)");
    expect(formatTimeZoneLabel(winterLate, "Australia/Perth")).toBe("Perth time (AWST)");
    expect(formatTimeZoneLabel(summer, "Australia/Adelaide")).toBe("Adelaide time (ACDT)");
    expect(formatTimeZoneLabel(winterLate, "Australia/Adelaide")).toBe("Adelaide time (ACST)");
    expect(formatTimeZoneLabel(summer, "Australia/Sydney", "ACT")).toBe("Canberra time (AEDT)");
  });

  it("leaves Melbourne output unchanged: no zone is the same as Australia/Melbourne", () => {
    const now = new Date("2026-09-26T10:00:00.000Z");
    for (const iso of [summer, winterLate, "2026-10-03T16:00:00.000Z", "2026-04-04T15:30:00.000Z", "2025-12-31T12:30:00.000Z"]) {
      const tz = "Australia/Melbourne";
      expect(formatEventDateKey(iso)).toBe(formatEventDateKey(iso, tz));
      expect(formatEventDateShort(iso)).toBe(formatEventDateShort(iso, tz));
      expect(formatEventTime(iso)).toBe(formatEventTime(iso, tz));
      expect(formatDayWithYear(iso, now)).toBe(formatDayWithYear(iso, now, tz));
      expect(formatMessageTime(iso, now)).toBe(formatMessageTime(iso, now, tz));
      expect(formatDayTime(iso, now)).toBe(formatDayTime(iso, now, tz));
      expect(formatEventDateTimeRange(iso, winterLate)).toBe(formatEventDateTimeRange(iso, winterLate, tz));
      expect(formatDateBadge(iso, winterLate)).toEqual(formatDateBadge(iso, winterLate, tz));
      expect(formatTimeZoneLabel(iso)).toBe(formatTimeZoneLabel(iso, tz));
    }
    expect(formatEventTime(winterLate)).toBe("1:00 am");
    expect(formatEventDateShort(winterLate)).toBe("Thu 13 Aug");
    expect(formatTimeZoneLabel(summer)).toBe("Melbourne time (AEDT)");
  });
});

describe("an event's compact line names a zone other than Melbourne's (zoneSuffix, formatEventWhen)", () => {
  // Fri 15 Jan 2026: 7:30 pm AWST in Perth, 10:00 pm ACDT in Adelaide, 10:30 pm AEDT in Melbourne.
  const summer = "2026-01-15T11:30:00.000Z";
  const summerEnd = "2026-01-15T12:30:00.000Z";

  it("defaults the zone to Melbourne", () => {
    expect(eventZone(undefined)).toBe("Australia/Melbourne");
    expect(eventZone(null)).toBe("Australia/Melbourne");
    expect(eventZone("Australia/Perth")).toBe("Australia/Perth");
  });

  it("Perth: the city's name after the time", () => {
    expect(zoneSuffix("Australia/Perth")).toBe(" Perth time");
    expect(formatEventWhen(summer, summerEnd, "Australia/Perth", "WA")).toBe("Thu 15 Jan, 7:30 pm – 8:30 pm Perth time");
  });

  it("Adelaide: in its own daylight-saving time", () => {
    expect(zoneSuffix("Australia/Adelaide", "SA")).toBe(" Adelaide time");
    expect(formatEventWhen(summer, undefined, "Australia/Adelaide", "SA")).toBe("Thu 15 Jan, 10:00 pm Adelaide time");
  });

  it("the ACT says Canberra; any zone but Melbourne's is named, Sydney's included", () => {
    expect(zoneSuffix("Australia/Sydney", "ACT")).toBe(" Canberra time");
    expect(zoneSuffix("Australia/Sydney", "NSW")).toBe(" Sydney time");
  });

  it("with the start instant (Round 2, R0): nothing when the event's clock reads as Melbourne's then", () => {
    const winter = "2026-06-13T09:30:00.000Z";
    expect(zoneSuffix("Australia/Sydney", "NSW", summer)).toBe("");
    expect(zoneSuffix("Australia/Sydney", "ACT", summer)).toBe("");
    expect(zoneSuffix("Australia/Hobart", "TAS", summer)).toBe("");
    expect(zoneSuffix("Australia/Brisbane", "QLD", summer)).toBe(" Brisbane time");
    expect(zoneSuffix("Australia/Brisbane", "QLD", winter)).toBe("");
    expect(zoneSuffix("Australia/Perth", "WA", summer)).toBe(" Perth time");
    expect(zoneSuffix("Australia/Adelaide", "SA", new Date(winter))).toBe(" Adelaide time");
    expect(zoneSuffix("Australia/Darwin", "NT", winter)).toBe(" Darwin time");
    expect(zoneSuffix("Australia/Melbourne", "VIC", summer)).toBe("");
    // Not an instant: as without one.
    expect(zoneSuffix("Australia/Sydney", "NSW", "soon")).toBe(" Sydney time");
    // Without one (emails, wallet passes, link previews, orders, admin): as before.
    expect(zoneSuffix("Australia/Sydney", "NSW")).toBe(" Sydney time");
    expect(formatEventWhen(summer, undefined, "Australia/Sydney", "NSW")).toBe("Thu 15 Jan, 10:30 pm Sydney time");
  });

  // Lord Howe Island is UTC+11 in summer (as Melbourne's AEDT) but UTC+10:30 in winter (Melbourne's AEST is +10).
  it("Lord Howe Island: the same clock as Melbourne in summer (no suffix), half an hour ahead in winter (named)", () => {
    const winter = "2026-06-13T09:30:00.000Z";
    expect(sameClockAsPlatform("Australia/Lord_Howe", summer)).toBe(true);
    expect(sameClockAsPlatform("Australia/Lord_Howe", winter)).toBe(false);
    expect(zoneSuffix("Australia/Lord_Howe", "NSW", summer)).toBe("");
    expect(zoneSuffix("Australia/Lord_Howe", "NSW", winter)).toBe(" Lord Howe Island time");
  });

  it("Melbourne (or no zone): nothing added, the line exactly as before", () => {
    expect(zoneSuffix(undefined)).toBe("");
    expect(zoneSuffix("Australia/Melbourne", "VIC")).toBe("");
    expect(formatEventWhen(summer, summerEnd)).toBe(formatEventDateTimeRange(summer, summerEnd));
    expect(formatEventWhen(summer, summerEnd, "Australia/Melbourne", "VIC")).toBe("Thu 15 Jan, 10:30 pm – 11:30 pm");
  });
});

describe("formatTimeAgo", () => {
  const now = Date.parse("2026-10-27T10:00:00.000Z");
  it("just now, minutes, hours under two days, then days", () => {
    expect(formatTimeAgo("2026-10-27T09:59:30.000Z", now)).toBe("just now");
    expect(formatTimeAgo("2026-10-27T10:05:00.000Z", now)).toBe("just now"); // a clock a little ahead
    expect(formatTimeAgo("2026-10-27T09:46:00.000Z", now)).toBe("14 min ago");
    expect(formatTimeAgo("2026-10-27T08:00:00.000Z", now)).toBe("2 h ago");
    expect(formatTimeAgo("2026-10-25T11:00:00.000Z", now)).toBe("47 h ago");
    expect(formatTimeAgo("2026-10-24T10:00:00.000Z", now)).toBe("3 days ago");
    expect(formatTimeAgo("not a date", now)).toBe("just now");
  });
});

describe("formatAud", () => {
  it("whole dollars, with cents only when there are some, and a comma in thousands", () => {
    expect(formatAud(0)).toBe("A$0");
    expect(formatAud(3200)).toBe("A$32");
    expect(formatAud(105)).toBe("A$1.05");
    expect(formatAud(150)).toBe("A$1.50");
    expect(formatAud(99_900)).toBe("A$999");
    expect(formatAud(100_000)).toBe("A$1,000");
    expect(formatAud(223_000)).toBe("A$2,230");
    expect(formatAud(123_456)).toBe("A$1,234.56");
    expect(formatAud(123_456_789)).toBe("A$1,234,567.89");
  });

  it("uses a real minus sign for negatives", () => {
    expect(formatAud(-1200)).toBe("−A$12");
  });
});

describe("formatAudExact", () => {
  it("always shows two decimals, unlike formatAud", () => {
    expect(formatAudExact(0)).toBe("A$0.00");
    expect(formatAudExact(2400)).toBe("A$24.00");
    expect(formatAudExact(3200)).toBe("A$32.00");
    expect(formatAudExact(2594)).toBe("A$25.94");
    expect(formatAudExact(5)).toBe("A$0.05");
  });

  it("has a comma in thousands, and a real minus sign for negatives", () => {
    expect(formatAudExact(120_450)).toBe("A$1,204.50");
    expect(formatAudExact(2_985_000)).toBe("A$29,850.00");
    expect(formatAudExact(-1200)).toBe("−A$12.00");
  });
});

describe("formatShortAgo", () => {
  const now = Date.parse("2026-11-21T12:00:00.000Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  it("is the conversation list's short corner time", () => {
    expect(formatShortAgo(ago(30_000), now)).toBe("now");
    expect(formatShortAgo(ago(-60_000), now)).toBe("now");
    expect(formatShortAgo(ago(5 * 60_000), now)).toBe("5m");
    expect(formatShortAgo(ago(2 * 3_600_000), now)).toBe("2h");
    expect(formatShortAgo(ago(26 * 3_600_000), now)).toBe("1d");
    expect(formatShortAgo(ago(3 * 86_400_000), now)).toBe("3d");
    expect(formatShortAgo(ago(7 * 86_400_000), now)).toBe("1w");
    expect(formatShortAgo(ago(20 * 86_400_000), now)).toBe("2w");
    expect(formatShortAgo("not a date", now)).toBe("now");
  });
});

describe("formatEventPageLastEntry (the event page's last entry, in the event's zone)", () => {
  const start = "2026-09-25T10:00:00.000Z"; // 8:00 pm Fri 25 Sep in Melbourne (AEST)
  const end = "2026-09-25T13:30:00.000Z"; // 11:30 pm the same night
  const midnightEnd = "2026-09-25T14:00:00.000Z"; // 12:00 am Sat: still the start's day

  it("is the time alone on the start's own date, for an event within one day", () => {
    expect(formatEventPageLastEntry("2026-09-25T12:30:00.000Z", start, end, "Australia/Melbourne")).toBe("10:30 pm");
    expect(formatEventPageLastEntry(start, start, end, "Australia/Melbourne")).toBe("8:00 pm");
    // No end, or an end at midnight: one day.
    expect(formatEventPageLastEntry("2026-09-25T12:30:00.000Z", start, undefined, "Australia/Melbourne")).toBe("10:30 pm");
    expect(formatEventPageLastEntry("2026-09-25T12:30:00.000Z", start, midnightEnd, "Australia/Melbourne")).toBe("10:30 pm");
  });

  it("reads the time in the event's zone (Perth is two hours behind)", () => {
    expect(formatEventPageLastEntry("2026-09-25T12:30:00.000Z", start, end, "Australia/Perth")).toBe("8:30 pm");
  });

  it("adds the date on another day, with midnight in words", () => {
    const overnight = "2026-09-25T17:00:00.000Z"; // 3:00 am Sat
    expect(formatEventPageLastEntry("2026-09-25T15:00:00.000Z", start, overnight, "Australia/Melbourne")).toMatch(/^Sat 26 Sept?, 1:00 am$/);
    expect(formatEventPageLastEntry("2026-09-25T14:00:00.000Z", start, overnight, "Australia/Melbourne")).toMatch(/^Sat 26 Sept?, midnight$/);
  });

  it("adds the date whenever the event spans days, even on the start's own date", () => {
    // Overnight (to 3:00 am Sat): 10:30 pm Fri says Fri, so it isn't read as Saturday's.
    expect(formatEventPageLastEntry("2026-09-25T12:30:00.000Z", start, "2026-09-25T17:00:00.000Z", "Australia/Melbourne")).toMatch(
      /^Fri 25 Sept?, 10:30 pm$/,
    );
    // A festival, Fri 8:00 pm to Sun 11:00 pm: Fri's and Sun's last entries both say their day.
    const sunday = "2026-09-27T13:00:00.000Z";
    expect(formatEventPageLastEntry("2026-09-25T11:00:00.000Z", start, sunday, "Australia/Melbourne")).toMatch(/^Fri 25 Sept?, 9:00 pm$/);
    expect(formatEventPageLastEntry("2026-09-27T11:00:00.000Z", start, sunday, "Australia/Melbourne")).toMatch(/^Sun 27 Sept?, 9:00 pm$/);
  });
});

describe("formatLongDate", () => {
  it("is the day in full in Melbourne, whatever the UTC date", () => {
    expect(formatLongDate("2026-12-08T03:00:00.000Z")).toBe("8 December 2026");
    // 11:30 pm UTC on 7 Dec is already 8 Dec in Melbourne (AEDT, +11).
    expect(formatLongDate("2026-12-07T23:30:00.000Z")).toBe("8 December 2026");
    expect(formatLongDate("2026-12-07T23:30:00.000Z", "UTC")).toBe("7 December 2026");
  });
});

describe("formatLongDateAfterDays", () => {
  it("counts Melbourne calendar days, across the October daylight-saving change (4 Oct 2026)", () => {
    // 11:30 pm on 20 Sep in Melbourne (AEST, +10). 30 × 24 hours later is 12:30 am on 21 Oct (AEDT, +11): one day too far.
    expect(formatLongDateAfterDays("2026-09-20T13:30:00.000Z", 30)).toBe("20 October 2026");
    // Just after midnight on 21 Sep in Melbourne: still 21 Oct.
    expect(formatLongDateAfterDays("2026-09-20T14:30:00.000Z", 30)).toBe("21 October 2026");
    // 12:30 am on 21 Mar (AEDT). Across the April change back (5 Apr 2026), 30 × 24 hours lands on 11:30 pm on 19 Apr.
    expect(formatLongDateAfterDays("2026-03-20T13:30:00.000Z", 30)).toBe("20 April 2026");
    // And the year end.
    expect(formatLongDateAfterDays("2026-12-08T03:00:00.000Z", 30)).toBe("7 January 2027");
  });
});
