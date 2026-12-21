import { describe, expect, it } from "vitest";
import { eventSpansDays, formatEventEndDateKey } from "@/lib/format";
import { formatTicketTime, ticketEmailWhen } from "@/lib/server/ticket-email";
import { ticketInfoWhen, ticketLastEntry, ticketStubDate, ticketStubTime, ticketWhenLine, ticketZoneLabel } from "@/lib/ticket-times";

// 14 Nov 2026 is in daylight time (AEDT, UTC+11): 5 pm Melbourne is 06:00Z.
const FIVE = "2026-11-14T06:00:00.000Z";
const NINE = "2026-11-14T10:00:00.000Z";

describe("ticket times (the site's twins of the ticket email's formats)", () => {
  it("TIME: one meridiem when both share it, both when they differ, the start alone without an end", () => {
    expect(ticketStubTime(FIVE, NINE)).toBe("5–9 pm");
    expect(ticketStubTime("2026-11-14T08:30:00.000Z", "2026-11-14T12:00:00.000Z")).toBe("7:30–11 pm");
    expect(ticketStubTime("2026-11-14T00:00:00.000Z", "2026-11-14T03:00:00.000Z")).toBe("11 am–2 pm");
    expect(ticketStubTime(FIVE)).toBe("5 pm");
  });

  it("TIME: overnight keeps both ends; a day or more shows the start alone", () => {
    expect(ticketStubTime("2026-11-14T10:00:00.000Z", "2026-11-14T15:00:00.000Z")).toBe("9 pm–2 am");
    expect(ticketStubTime(FIVE, "2026-11-16T06:00:00.000Z")).toBe("5 pm");
  });

  it("DATE and the zone: Melbourne's abbreviation, any other zone by name; all in the event's own zone", () => {
    expect(ticketStubDate(FIVE)).toBe("Sat 14 Nov");
    expect(ticketZoneLabel(FIVE)).toBe("AEDT");
    expect(ticketZoneLabel("2026-06-14T06:00:00.000Z")).toBe("AEST");
    expect(ticketZoneLabel(FIVE, "Australia/Perth")).toBe("Perth time (AWST)");
    // 06:00Z is 2 pm in Perth.
    expect(ticketStubTime(FIVE, NINE, "Australia/Perth")).toBe("2–6 pm");
  });

  it("the page's date line, as the frames write it", () => {
    expect(ticketWhenLine(FIVE, NINE)).toBe("Sat 14 Nov · 5:00 – 9:00 pm AEDT");
    expect(ticketWhenLine("2026-11-14T00:00:00.000Z", "2026-11-14T03:00:00.000Z")).toBe("Sat 14 Nov · 11:00 am – 2:00 pm AEDT");
    expect(ticketWhenLine(FIVE)).toBe("Sat 14 Nov · 5:00 pm AEDT");
    expect(ticketWhenLine("2026-11-14T10:00:00.000Z", "2026-11-14T15:00:00.000Z")).toBe("Sat 14 Nov, 9:00 pm – Sun 15 Nov, 2:00 am AEDT");
    expect(ticketWhenLine(FIVE, NINE, "Australia/Perth")).toBe("Sat 14 Nov · 2:00 – 6:00 pm Perth time (AWST)");
  });

  it("an end at exactly 12:00 am is the same day, as the ticket email has it", () => {
    // Sat 6 Mar 2027, 8 pm to midnight AEDT (UTC+11): 09:00Z to 13:00Z.
    const EIGHT = "2027-03-06T09:00:00.000Z";
    const MIDNIGHT = "2027-03-06T13:00:00.000Z";
    expect(ticketWhenLine(EIGHT, MIDNIGHT)).toBe("Sat 6 Mar · 8:00 pm – 12:00 am AEDT");
    expect(ticketStubTime(EIGHT, MIDNIGHT)).toBe("8 pm–12 am");
    expect(formatTicketTime(EIGHT, MIDNIGHT)).toBe("8:00 pm – 12:00 am AEDT");
    // A minute past midnight is the next day.
    expect(ticketWhenLine(EIGHT, "2027-03-06T13:01:00.000Z")).toBe("Sat 6 Mar, 8:00 pm – Sun 7 Mar, 12:01 am AEDT");
    // In the event's zone: midnight in Perth (UTC+8) is 16:00Z, still Sat 6 Mar there.
    expect(ticketWhenLine("2027-03-06T12:00:00.000Z", "2027-03-06T16:00:00.000Z", "Australia/Perth")).toBe("Sat 6 Mar · 8:00 pm – 12:00 am Perth time (AWST)");
  });

  it("the shared rule: the end's day, and whether an event spans days", () => {
    expect(formatEventEndDateKey("2027-03-06T13:00:00.000Z")).toBe("2027-03-06");
    expect(formatEventEndDateKey("2027-03-06T13:01:00.000Z")).toBe("2027-03-07");
    expect(eventSpansDays("2027-03-06T09:00:00.000Z", "2027-03-06T13:00:00.000Z")).toBe(false);
    expect(eventSpansDays("2027-03-06T09:00:00.000Z", "2027-03-06T13:01:00.000Z")).toBe(true);
    // Two days later at midnight still spans: Sat 8 pm to Mon 12:00 am closes on Sun.
    expect(eventSpansDays("2027-03-06T09:00:00.000Z", "2027-03-07T13:00:00.000Z")).toBe(true);
    expect(eventSpansDays("2027-03-06T09:00:00.000Z")).toBe(false);
  });

  it("last entry: the TIME's format, in the event's zone", () => {
    // 8 pm AEDT is 09:00Z; 8:30 pm is 09:30Z.
    expect(ticketLastEntry("2026-11-14T09:00:00.000Z", FIVE, NINE)).toBe("8 pm");
    expect(ticketLastEntry("2026-11-14T09:30:00.000Z", FIVE, NINE)).toBe("8:30 pm");
    expect(ticketLastEntry("2026-11-14T09:00:00.000Z", FIVE)).toBe("8 pm");
    // Equal to the start is allowed.
    expect(ticketLastEntry(FIVE, FIVE, NINE)).toBe("5 pm");
    // Perth (UTC+8): 12:00Z is 8 pm there, 5 pm in Melbourne.
    const PERTH_START = "2026-11-14T09:00:00.000Z";
    expect(ticketLastEntry("2026-11-14T12:00:00.000Z", PERTH_START, "2026-11-14T13:00:00.000Z", "Australia/Perth")).toBe("8 pm");
    expect(ticketLastEntry("2026-11-14T12:30:00.000Z", PERTH_START, undefined, "Australia/Perth")).toBe("8:30 pm");
  });

  it("last entry: midnight in words, as the event page says it (never '12 am')", () => {
    // Sat 9 pm to Sun 3 am AEDT, last entry midnight (13:00Z).
    expect(ticketLastEntry("2026-11-14T13:00:00.000Z", "2026-11-14T10:00:00.000Z", "2026-11-14T16:00:00.000Z")).toBe("midnight");
    // A festival's: with its weekday (Sat 5 pm to Mon 5 pm; midnight that starts Sunday).
    expect(ticketLastEntry("2026-11-14T13:00:00.000Z", FIVE, "2026-11-16T06:00:00.000Z")).toBe("Sun midnight");
    // Noon and 12:30 am stay as they are.
    expect(ticketLastEntry("2026-11-14T01:00:00.000Z", "2026-11-14T00:00:00.000Z", NINE)).toBe("12 pm");
    expect(ticketLastEntry("2026-11-14T13:30:00.000Z", "2026-11-14T10:00:00.000Z", "2026-11-14T16:00:00.000Z")).toBe("12:30 am");
  });

  it("last entry: an overnight event's next-day time has no weekday (TIME shows both ends)", () => {
    // Sat 9 pm to Sun 3 am AEDT, last entry 1 am Sun.
    expect(ticketLastEntry("2026-11-14T14:00:00.000Z", "2026-11-14T10:00:00.000Z", "2026-11-14T16:00:00.000Z")).toBe("1 am");
  });

  it("last entry: an event of a day or more says the weekday when it's on another day than the start", () => {
    // Sat 14 Nov 5 pm to Mon 16 Nov 5 pm AEDT.
    const END = "2026-11-16T06:00:00.000Z";
    expect(ticketLastEntry("2026-11-15T09:00:00.000Z", FIVE, END)).toBe("Sun 8 pm");
    expect(ticketLastEntry("2026-11-15T09:30:00.000Z", FIVE, END)).toBe("Sun 8:30 pm");
    // Same day as the start: no weekday.
    expect(ticketLastEntry("2026-11-14T09:00:00.000Z", FIVE, END)).toBe("8 pm");
    // Exactly 24 hours counts.
    expect(ticketLastEntry("2026-11-15T03:00:00.000Z", FIVE, "2026-11-15T06:00:00.000Z")).toBe("Sun 2 pm");
    // The day is the event's zone's: 15:00Z Sat is 11 pm Sat in Perth, but 2 am Sun in Melbourne.
    const PERTH_START = "2026-11-14T09:00:00.000Z"; // 5 pm Sat, Perth
    const PERTH_END = "2026-11-16T09:00:00.000Z";
    expect(ticketLastEntry("2026-11-14T15:00:00.000Z", PERTH_START, PERTH_END, "Australia/Perth")).toBe("11 pm");
    expect(ticketLastEntry("2026-11-15T12:00:00.000Z", PERTH_START, PERTH_END, "Australia/Perth")).toBe("Sun 8 pm");
  });
});

describe("ticketInfoWhen (the ticket page's When row, the ticket email's ticketEmailWhen)", () => {
  it("a same-day event: the date in full and its time line", () => {
    expect(ticketInfoWhen("2026-11-14T06:00:00.000Z", "2026-11-14T10:00:00.000Z")).toEqual({
      date: "Saturday 14 November 2026",
      lines: ["5:00 – 9:00 pm AEDT"],
    });
    expect(ticketInfoWhen("2026-11-14T06:00:00.000Z")).toEqual({ date: "Saturday 14 November 2026", lines: ["5:00 pm AEDT"] });
  });

  it("an overnight event: the run of days, then its start and end on their own lines", () => {
    expect(ticketInfoWhen("2027-03-05T10:00:00.000Z", "2027-03-05T15:00:00.000Z")).toEqual({
      date: "Friday 5 March – Saturday 6 March 2027",
      lines: ["Starts Friday 5 March, 9:00 pm AEDT", "Ends Saturday 6 March, 2:00 am AEDT"],
    });
  });

  it("an end at exactly midnight closes the day before; a run into the new year names both years", () => {
    // Fri 5 Mar 9 pm to Sun 7 Mar 12:00 am AEDT: the last day is Saturday.
    expect(ticketInfoWhen("2027-03-05T10:00:00.000Z", "2027-03-06T13:00:00.000Z").date).toBe("Friday 5 March – Saturday 6 March 2027");
    expect(ticketInfoWhen("2026-12-31T10:00:00.000Z", "2027-01-01T05:00:00.000Z").date).toBe("Thursday 31 December 2026 – Friday 1 January 2027");
  });

  it("another zone names itself, and each end keeps its own across daylight saving's end", () => {
    expect(ticketInfoWhen("2026-11-14T06:00:00.000Z", "2026-11-14T10:00:00.000Z", "Australia/Perth", "WA").lines).toEqual(["2:00 – 6:00 pm Perth time (AWST)"]);
    expect(ticketInfoWhen("2027-04-02T09:00:00.000Z", "2027-04-04T06:00:00.000Z").lines).toEqual([
      "Starts Friday 2 April, 8:00 pm AEDT",
      "Ends Sunday 4 April, 4:00 pm AEST",
    ]);
  });

  it("says what the ticket email says", () => {
    for (const [start, end] of [
      ["2026-11-14T06:00:00.000Z", "2026-11-14T10:00:00.000Z"],
      ["2027-03-05T10:00:00.000Z", "2027-03-05T15:00:00.000Z"],
      ["2027-04-02T09:00:00.000Z", "2027-04-04T06:00:00.000Z"],
      ["2026-11-14T06:00:00.000Z", undefined],
    ] as const) {
      expect(ticketInfoWhen(start, end)).toEqual(ticketEmailWhen(start, end));
    }
  });

  // Every other zone the page names: Perth (no daylight time), Adelaide (half an hour off, with daylight time), Lord
  // Howe (half an hour of daylight time) and the ACT (Sydney's clock, its own state), across a summer night, an
  // overnight run and daylight saving's end.
  it.each([
    ["Perth", "Australia/Perth", "WA"],
    ["Adelaide", "Australia/Adelaide", "SA"],
    ["Lord Howe", "Australia/Lord_Howe", "NSW"],
    ["the ACT", "Australia/Sydney", "ACT"],
  ] as const)("says what the ticket email says in %s", (_, timeZone, state) => {
    for (const [start, end] of [
      ["2026-11-14T06:00:00.000Z", "2026-11-14T10:00:00.000Z"],
      ["2027-03-05T10:00:00.000Z", "2027-03-05T15:00:00.000Z"],
      ["2027-04-02T09:00:00.000Z", "2027-04-04T06:00:00.000Z"],
      ["2027-07-10T08:00:00.000Z", "2027-07-10T12:30:00.000Z"],
      ["2026-11-14T06:00:00.000Z", undefined],
    ] as const) {
      expect(ticketInfoWhen(start, end, timeZone, state)).toEqual(ticketEmailWhen(start, end, { timeZone, state }));
    }
  });
});
