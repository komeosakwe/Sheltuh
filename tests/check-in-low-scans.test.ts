import { describe, expect, it } from "vitest";
import { fewScannedAtDoor, fewScannedNotice, fewScannedOverall } from "@/lib/check-in/low-scans";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const event = { startsAt: "2026-10-17T08:00:00.000Z", endsAt: "2026-10-17T12:00:00.000Z" };
const start = Date.parse(event.startsAt);
const end = Date.parse(event.endsAt);

describe("fewScannedAtDoor", () => {
  const at = (checkedIn: number, ticketsSold: number, now: number) => fewScannedAtDoor({ checkedIn, ticketsSold }, event, now);

  it("from 30 minutes after the start until the end", () => {
    expect(at(2, 140, start + 30 * MINUTE - 1)).toBe(false);
    expect(at(2, 140, start + 30 * MINUTE)).toBe(true);
    expect(at(2, 140, end - 1)).toBe(true);
    expect(at(2, 140, end)).toBe(false);
  });

  it("only under 10% checked in", () => {
    expect(at(13, 140, start + 60 * MINUTE)).toBe(true);
    expect(at(14, 140, start + 60 * MINUTE)).toBe(false);
  });

  it("only with at least 20 sold", () => {
    expect(at(0, 19, start + 60 * MINUTE)).toBe(false);
    expect(at(0, 20, start + 60 * MINUTE)).toBe(true);
    expect(at(0, 0, start + 60 * MINUTE)).toBe(false);
  });
});

describe("fewScannedNotice", () => {
  it.each([
    [2, 140, "Only 2 of 140 tickets are checked in."],
    [1, 140, "Only 1 of 140 tickets is checked in."],
    [0, 1400, "None of 1,400 tickets are checked in."],
  ])("%i of %i", (checkedIn, ticketsSold, words) => {
    expect(fewScannedNotice({ checkedIn, ticketsSold })).toBe(
      `${words} If people are already inside, their tickets weren’t scanned.`,
    );
  });
});

describe("fewScannedOverall", () => {
  const after = (checkedIn: number, ticketsSold: number, now: number) => fewScannedOverall({ checkedIn, ticketsSold }, event, now);

  it("once the event has ended, under 10% checked in", () => {
    expect(after(2, 140, end - 1)).toBe(false);
    expect(after(2, 140, end)).toBe(true);
    expect(after(14, 140, end)).toBe(false);
    expect(after(0, 0, end)).toBe(false);
  });

  it("not once check-in times may have been cleared (the count then reads 0)", () => {
    expect(after(0, 140, end + 729 * DAY)).toBe(true);
    expect(after(0, 140, end + 730 * DAY)).toBe(false);
  });
});
