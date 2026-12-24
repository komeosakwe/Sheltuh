import { describe, expect, it } from "vitest";
import {
  LAST_ENTRY_DATE_MESSAGE,
  LAST_ENTRY_RANGE_MESSAGE,
  LAST_ENTRY_TIME_MESSAGE,
  lastEntryDate,
  lastEntryInput,
  lastEntryNeedsDate,
  lastEntryProblem,
  resolveLastEntry,
} from "@/lib/last-entry";

// Last entry's date and range on local wall-clock times (lib/last-entry.ts).

const start = { date: "2027-03-06", time: "20:00" };
const end = { date: "2027-03-06", time: "23:30" };
const overnightEnd = { date: "2027-03-07", time: "03:00" };
/** Sat 6 Mar 8 pm to Mon 8 Mar 11 pm: a festival, 51 hours. */
const festivalEnd = { date: "2027-03-08", time: "23:00" };

describe("lastEntryDate", () => {
  it("is the start's date for a time at or after the start", () => {
    expect(lastEntryDate(start, "22:30")).toBe("2027-03-06");
    expect(lastEntryDate(start, "20:00")).toBe("2027-03-06");
  });

  it("is the next day for a time earlier in the day than the start", () => {
    expect(lastEntryDate(start, "01:00")).toBe("2027-03-07");
    expect(lastEntryDate(start, "19:59")).toBe("2027-03-07");
    // Across a month and a year.
    expect(lastEntryDate({ date: "2027-02-28", time: "21:00" }, "00:30")).toBe("2027-03-01");
    expect(lastEntryDate({ date: "2028-02-28", time: "21:00" }, "00:30")).toBe("2028-02-29");
    expect(lastEntryDate({ date: "2027-12-31", time: "22:00" }, "02:00")).toBe("2028-01-01");
  });

  it("is null for a start or time that isn't valid yet", () => {
    expect(lastEntryDate({ date: "", time: "20:00" }, "22:00")).toBeNull();
    expect(lastEntryDate({ date: "2027-03-06", time: "" }, "22:00")).toBeNull();
    expect(lastEntryDate(start, "")).toBeNull();
    expect(lastEntryDate(start, "24:00")).toBeNull();
    expect(lastEntryDate(start, "9:00")).toBeNull();
  });

  it("lastEntryInput gives the API's body field", () => {
    expect(lastEntryInput(start, "01:00")).toEqual({ date: "2027-03-07", time: "01:00" });
    expect(lastEntryInput(start, "")).toBeNull();
  });
});

/** A time typed alone (an event under 24 hours: no date asked for). */
const at = (time: string) => ({ date: "", time });

describe("lastEntryProblem: the range", () => {
  it("takes a time from the start up to before the end", () => {
    expect(lastEntryProblem(start, end, at("20:00"))).toBeNull();
    expect(lastEntryProblem(start, end, at("22:30"))).toBeNull();
    expect(lastEntryProblem(start, end, at("23:29"))).toBeNull();
  });

  it("refuses the end itself and anything after it", () => {
    expect(lastEntryProblem(start, end, at("23:30"))).toBe(LAST_ENTRY_RANGE_MESSAGE);
    expect(lastEntryProblem(start, end, at("23:45"))).toBe(LAST_ENTRY_RANGE_MESSAGE);
  });

  it("a time before the start falls on the next day: outside a same-day event, inside an overnight one", () => {
    expect(lastEntryProblem(start, end, at("19:00"))).toBe(LAST_ENTRY_RANGE_MESSAGE);
    expect(lastEntryProblem(start, overnightEnd, at("01:00"))).toBeNull();
    expect(lastEntryProblem(start, overnightEnd, at("03:00"))).toBe(LAST_ENTRY_RANGE_MESSAGE);
    expect(lastEntryProblem(start, overnightEnd, at("04:00"))).toBe(LAST_ENTRY_RANGE_MESSAGE);
  });

  it("says nothing while the start or end isn't valid (their own errors do), or when nothing is typed", () => {
    expect(lastEntryProblem(start, { date: "", time: "" }, at("22:00"))).toBeNull();
    expect(lastEntryProblem({ date: "", time: "" }, end, at("22:00"))).toBeNull();
    expect(lastEntryProblem(start, end, at(""))).toBeNull();
  });

  it("has the message the API returns", () => {
    expect(LAST_ENTRY_RANGE_MESSAGE).toBe("Last entry must be between the start and the end.");
  });
});

describe("lastEntryProblem: never dropped half-typed", () => {
  it("a partly typed time (the input's badInput: its value reads as blank) needs finishing or clearing", () => {
    expect(LAST_ENTRY_TIME_MESSAGE).toBe("Enter a full time, or clear it.");
    expect(lastEntryProblem(start, end, { ...at(""), timePartial: true })).toBe(LAST_ENTRY_TIME_MESSAGE);
    // Even with the start missing: what's typed isn't sent as none.
    expect(lastEntryProblem({ date: "", time: "" }, end, { ...at(""), timePartial: true })).toBe(LAST_ENTRY_TIME_MESSAGE);
  });

  it("a time that isn't one", () => {
    expect(lastEntryProblem(start, end, at("9:00"))).toBe(LAST_ENTRY_TIME_MESSAGE);
    expect(lastEntryProblem(start, end, at("24:00"))).toBe(LAST_ENTRY_TIME_MESSAGE);
  });

  it("for an event of 24 hours or more: a missing or partly typed date, or a date with no time", () => {
    expect(LAST_ENTRY_DATE_MESSAGE).toBe("Enter a full date, or clear it.");
    expect(lastEntryProblem(start, festivalEnd, at("21:00"))).toBe(LAST_ENTRY_DATE_MESSAGE);
    expect(lastEntryProblem(start, festivalEnd, { date: "2027-03-08", time: "21:00", datePartial: true })).toBe(LAST_ENTRY_DATE_MESSAGE);
    expect(lastEntryProblem(start, festivalEnd, { date: "2027-03-08", time: "" })).toBe(LAST_ENTRY_TIME_MESSAGE);
    // A shorter event asks for no date: a leftover one, or a partly typed one, doesn't count.
    expect(lastEntryProblem(start, end, { date: "2027-03-06", time: "" })).toBeNull();
    expect(lastEntryProblem(start, end, { date: "", time: "22:00", datePartial: true })).toBeNull();
  });
});

describe("lastEntryNeedsDate (24 hours or more on the wall clock)", () => {
  it("asks for a date only for an event of 24 hours or more", () => {
    expect(lastEntryNeedsDate(start, end)).toBe(false);
    expect(lastEntryNeedsDate(start, overnightEnd)).toBe(false);
    expect(lastEntryNeedsDate(start, { date: "2027-03-07", time: "19:59" })).toBe(false);
    expect(lastEntryNeedsDate(start, { date: "2027-03-07", time: "20:00" })).toBe(true);
    expect(lastEntryNeedsDate(start, festivalEnd)).toBe(true);
    // Across a month.
    expect(lastEntryNeedsDate({ date: "2027-02-28", time: "10:00" }, { date: "2027-03-01", time: "10:00" })).toBe(true);
  });

  it("not while the start or end isn't valid yet", () => {
    expect(lastEntryNeedsDate({ date: "", time: "" }, festivalEnd)).toBe(false);
    expect(lastEntryNeedsDate(start, { date: "2027-03-08", time: "" })).toBe(false);
  });
});

describe("resolveLastEntry (the API's body field)", () => {
  it("under 24 hours: the time on the start's date, or the next day when earlier than the start; a typed date is ignored", () => {
    expect(resolveLastEntry(start, end, at("22:30"))).toEqual({ date: "2027-03-06", time: "22:30" });
    expect(resolveLastEntry(start, overnightEnd, { date: "2027-03-09", time: "01:00" })).toEqual({ date: "2027-03-07", time: "01:00" });
  });

  it("24 hours or more: the date and time as typed, so a festival's Sunday 9 pm stays on Sunday", () => {
    expect(resolveLastEntry(start, festivalEnd, { date: "2027-03-08", time: "21:00" })).toEqual({ date: "2027-03-08", time: "21:00" });
    expect(lastEntryProblem(start, festivalEnd, { date: "2027-03-08", time: "21:00" })).toBeNull();
    // Its range is checked on the typed date.
    expect(lastEntryProblem(start, festivalEnd, { date: "2027-03-08", time: "23:30" })).toBe(LAST_ENTRY_RANGE_MESSAGE);
    expect(lastEntryProblem(start, festivalEnd, { date: "2027-03-06", time: "19:00" })).toBe(LAST_ENTRY_RANGE_MESSAGE);
  });

  it("null when it can't be worked out", () => {
    expect(resolveLastEntry(start, end, at(""))).toBeNull();
    expect(resolveLastEntry(start, festivalEnd, at("21:00"))).toBeNull();
    expect(resolveLastEntry({ date: "", time: "" }, end, at("21:00"))).toBeNull();
  });
});
