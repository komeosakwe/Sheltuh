import { describe, expect, it } from "vitest";
import { fewScannedAtDoor, fewScannedNotice } from "@/lib/check-in/low-scans";

const MINUTE = 60_000;
const event = { startsAt: "2026-10-17T08:00:00.000Z", endsAt: "2026-10-17T12:00:00.000Z" };
const start = Date.parse(event.startsAt);
const end = Date.parse(event.endsAt);

describe("fewScannedAtDoor", () => {
  const at = (checkedIn: number, ticketsSold: number, now: number) => fewScannedAtDoor({ checkedIn, ticketsSold, recent: [] }, event, now);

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

  it("not while people are being let in: a big door still filling up", () => {
    const now = start + 40 * MINUTE;
    const scanned = (result: "admitted" | "invalid", minutesAgo: number) =>
      fewScannedAtDoor(
        { checkedIn: 90, ticketsSold: 1000, recent: [{ result, at: new Date(now - minutesAgo * MINUTE).toISOString() }] },
        event,
        now,
      );
    expect(scanned("admitted", 9)).toBe(false);
    expect(scanned("admitted", 10)).toBe(true);
    expect(scanned("invalid", 1)).toBe(true);
  });
});

describe("fewScannedNotice", () => {
  it.each([
    [2, 140, "Only 2 of 140 tickets are checked in."],
    [1, 140, "Only 1 of 140 tickets is checked in."],
    [0, 1400, "None of 1,400 tickets are checked in."],
  ])("%i of %i", (checkedIn, ticketsSold, words) => {
    expect(fewScannedNotice({ checkedIn, ticketsSold })).toBe(
      `${words} If more people are already inside, their tickets weren’t scanned.`,
    );
  });
});
