import { describe, expect, it } from "vitest";
import type { PaceEvent, SalesPace } from "@/lib/api/types";
import {
  arrivalSessions,
  busiest,
  daysBeforeLabel,
  describePace,
  earlierSoldBy,
  formatSpan,
  halfArrivedBy,
  hourSpan,
  paceCheckpoints,
  paceStart,
  soldBy,
  soldBySinceFirst,
} from "@/lib/insights";

const POINTS = [
  { daysBefore: 20, tickets: 5, total: 5 },
  { daysBefore: 12, tickets: 3, total: 8 },
  { daysBefore: 0, tickets: 2, total: 10 },
];

function earlier(overrides: Partial<PaceEvent> = {}): PaceEvent {
  return {
    eventId: "e1",
    title: "Vol. 1",
    startsAt: "2026-05-16T09:00:00.000Z",
    timeZone: "Australia/Melbourne",
    ticketsSold: 50,
    atThisPoint: 10,
    capacity: 80,
    points: POINTS,
    ...overrides,
  };
}

function pace(overrides: Partial<SalesPace> = {}): SalesPace {
  return { ticketsSold: 8, capacity: 100, daysBefore: 12, points: POINTS.slice(0, 2), earlierEvents: [], usual: null, ...overrides };
}

describe("sales pace sums", () => {
  it("a day without sales keeps the last total", () => {
    expect([25, 20, 15, 12, 1, 0].map((day) => soldBy(POINTS, day))).toEqual([0, 5, 5, 8, 8, 10]);
  });

  it("before a first sale there's no figure, not 0", () => {
    expect(soldBySinceFirst(POINTS, 21)).toBeNull();
    expect(soldBySinceFirst(POINTS, 20)).toBe(5);
  });

  it("today, an earlier event is read at exactly this point, not at the end of that day", () => {
    const event = earlier({ atThisPoint: 6 });
    expect(earlierSoldBy(event, 12, 12)).toBe(6);
    expect(earlierSoldBy(event, 12, 13)).toBe(8);
    expect(earlierSoldBy(event, 12, null)).toBe(8);
    expect(earlierSoldBy(earlier({ atThisPoint: null }), 12, 12)).toBeNull();
    expect(earlierSoldBy(earlier({ atThisPoint: 0 }), 12, 12)).toBe(0);
  });

  it("an earlier event's total never goes down at today: days further out stop at this point's figure", () => {
    // Day 12 by the calendar ended after the moment exactly 11 days and a bit before.
    const totals = (event: PaceEvent) => [25, 20, 12, 11, 1, 0].map((day) => earlierSoldBy(event, day, 11));
    expect(totals(earlier({ atThisPoint: 6 }))).toEqual([null, 5, 6, 6, 8, 10]);
    expect(totals(earlier({ atThisPoint: 8 }))).toEqual([null, 5, 8, 8, 8, 10]);
    // Nothing sold by then, or not on sale: no figure for the days before either.
    expect(totals(earlier({ atThisPoint: 0 }))).toEqual([null, null, null, 0, 8, 10]);
    expect(totals(earlier({ atThisPoint: null }))).toEqual([null, null, null, null, 8, 10]);
  });

  it("the chart starts at the longest sale, 90 days at most unless this event is longer, and never at 0", () => {
    expect(paceStart(pace({ earlierEvents: [earlier({ points: [{ daysBefore: 40, tickets: 1, total: 1 }] })] }))).toBe(40);
    expect(paceStart(pace({ earlierEvents: [earlier({ points: [{ daysBefore: 300, tickets: 1, total: 1 }] })] }))).toBe(90);
    expect(paceStart(pace({ points: [{ daysBefore: 200, tickets: 1, total: 1 }] }))).toBe(200);
    expect(paceStart(pace({ points: [], daysBefore: 0 }))).toBe(1);
  });

  it("the table's days stay within the chart", () => {
    expect(paceCheckpoints(20, null)).toEqual([20, 14, 7, 3, 1, 0]);
    // The chart's first day and today, each once.
    expect(paceCheckpoints(20, 12)).toEqual([20, 14, 12, 7, 3, 1, 0]);
    expect(paceCheckpoints(14, 14)).toEqual([14, 7, 3, 1, 0]);
    expect([0, 1, 14, 365].map(daysBeforeLabel)).toEqual(["Event day", "1 day before", "14 days before", "A year or more before"]);
  });
});

describe("sales pace in words", () => {
  const usual = { events: 3, lowest: 20, median: 35, highest: 60 };

  it.each([
    [61, "Ahead of your usual pace"],
    [60, "On your usual pace"],
    [20, "On your usual pace"],
    [19, "Behind your usual pace"],
  ])("%i sold against 20 to 60: %s", (ticketsSold, verdict) => {
    expect(describePace(pace({ ticketsSold, usual, earlierEvents: [earlier()] })).verdict).toBe(verdict);
  });

  it("says how many events the usual rests on", () => {
    const { detail } = describePace(pace({ usual, earlierEvents: Array.from({ length: 5 }, (_, i) => earlier({ eventId: `e${i}` })) }));
    expect(detail).toBe(
      "At this point 3 of your earlier events had sold 20 to 60, with 35 in the middle. Only events that were on sale by then and went on to sell 30 or more tickets are counted.",
    );
  });

  it("once it's over, says which events were counted", () => {
    expect(describePace(pace({ daysBefore: null, usual, earlierEvents: [earlier()] })).detail).toBe(
      "3 of your earlier events sold 20 to 60, with 35 in the middle. Only events that sold 30 or more tickets are counted.",
    );
  });

  it("no usual: gives no verdict and never says what's usual", () => {
    const few = describePace(pace({ earlierEvents: [earlier()] }));
    expect(few.verdict).toBeNull();
    expect(few.detail).toMatch(/^We can’t say what’s usual for you yet\./);
    expect(describePace(pace()).detail).toMatch(/^There’s no earlier event to compare with yet\./);
  });

  it("no earlier event was on sale this far ahead: says that", () => {
    expect(describePace(pace({ earlierEvents: [earlier({ atThisPoint: null })] })).detail).toBe(
      "None of your earlier events was on sale this far ahead, so there’s nothing to compare with yet.",
    );
  });

  it("the headline: to go, today, over, nothing sold, more sold than on offer", () => {
    expect(describePace(pace()).headline).toBe("8 of 100 tickets sold, 12 days to go");
    expect(describePace(pace({ daysBefore: 1 })).headline).toBe("8 of 100 tickets sold, 1 day to go");
    expect(describePace(pace({ daysBefore: 0 })).headline).toBe("8 of 100 tickets sold, and it’s today");
    expect(describePace(pace({ daysBefore: null })).headline).toBe("8 of 100 tickets sold");
    expect(describePace(pace({ ticketsSold: 0, daysBefore: null })).headline).toBe("No tickets sold");
    expect(describePace(pace({ ticketsSold: 0 })).headline).toBe("No tickets sold yet, 12 days to go");
    expect(describePace(pace({ ticketsSold: 120 })).headline).toBe("120 tickets sold, 12 days to go");
  });
});

describe("sale times", () => {
  it("names a busiest only when one stands out", () => {
    expect(busiest([{ orders: 1 }, { orders: 3 }])).toEqual({ orders: 3 });
    expect(busiest([{ orders: 3 }, { orders: 3 }])).toBeNull();
    expect(busiest([{ orders: 0 }])).toBeNull();
  });

  it("hours cross noon and midnight", () => {
    expect([0, 11, 12, 23].map(hourSpan)).toEqual(["12 am to 1 am", "11 am to 12 pm", "12 pm to 1 pm", "11 pm to 12 am"]);
  });
});

describe("arrivals", () => {
  const at = (time: string, people: number) => ({ at: `2027-02-20T${time}:00.000Z`, people });

  it("fills the empty quarter hours in with 0", () => {
    const [bars, ...rest] = arrivalSessions({ minutes: 15, buckets: [at("09:00", 4), at("09:45", 2)] });
    expect(rest).toEqual([]);
    expect(bars.slice(0, 4).map((bar) => bar.people)).toEqual([4, 0, 0, 2]);
  });

  it("a gap of 6 hours starts another picture", () => {
    expect(arrivalSessions({ minutes: 15, buckets: [at("02:00", 1), at("09:00", 5)] })).toHaveLength(2);
  });

  it("a long day is put into longer bars, with nobody lost", () => {
    const buckets = Array.from({ length: 80 }, (_, i) => ({ at: new Date(Date.parse("2027-02-20T00:15:00Z") + i * 900_000).toISOString(), people: 1 }));
    const [bars] = arrivalSessions({ minutes: 15, buckets });
    expect(bars.length).toBeLessThanOrEqual(37);
    expect(bars.reduce((sum, bar) => sum + bar.people, 0)).toBe(80);
  });

  it("half in by the end of the quarter hour that got there", () => {
    expect(halfArrivedBy({ minutes: 15, buckets: [at("09:00", 4), at("09:15", 4), at("09:30", 1)] })).toBe("2027-02-20T09:30:00.000Z");
    expect(halfArrivedBy({ minutes: 15, buckets: [] })).toBeNull();
  });
});

it("how long a release took, to two units at most", () => {
  const minute = 60_000;
  expect([0.5, 1, 90, 120, 26 * 60, 48 * 60, 200 * 60].map((n) => formatSpan(n * minute))).toEqual([
    "Under a minute",
    "1 minute",
    "1 hour 30 minutes",
    "2 hours",
    "1 day 2 hours",
    "2 days",
    "8 days",
  ]);
});
