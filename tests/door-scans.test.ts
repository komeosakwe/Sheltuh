import { describe, expect, it } from "vitest";
import { doorScans, waitlistDeleted } from "@/lib/door-scans";

const DAY = 24 * 60 * 60_000;
const ENDS = "2026-10-17T12:00:00.000Z";
const end = Date.parse(ENDS);
const scans = (checkedIn: number, now: number | null, ticketsSold = 140) => doorScans({ checkedIn, ticketsSold }, ENDS, now);

describe("doorScans", () => {
  it("nothing scanned: not yet, then not scanned, then maybe deleted", () => {
    expect(scans(0, null)).toBe("not-yet");
    expect(scans(0, end - 1)).toBe("not-yet");
    expect(scans(0, end)).toBe("not-scanned");
    expect(scans(0, end + 730 * DAY - 1)).toBe("not-scanned");
    expect(scans(0, end + 730 * DAY)).toBe("deleted");
  });

  it("under 10% scanned is few; from 10% it's counted, before and after the end", () => {
    expect(scans(13, end - 1)).toBe("few-so-far");
    expect(scans(13, end)).toBe("few");
    expect(scans(14, end - 1)).toBe("counted");
    expect(scans(14, end)).toBe("counted");
    expect(scans(140, end)).toBe("counted");
    expect(scans(1, end, 1)).toBe("counted");
  });
});

it("a waitlist is deleted 30 days after the event ends", () => {
  expect(waitlistDeleted(ENDS, null)).toBe(false);
  expect(waitlistDeleted(ENDS, end + 30 * DAY - 1)).toBe(false);
  expect(waitlistDeleted(ENDS, end + 30 * DAY)).toBe(true);
});
