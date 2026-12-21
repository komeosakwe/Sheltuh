import { describe, expect, it } from "vitest";
import * as data from "../lib/data";
import * as eventCard from "../lib/event-card";
import * as filters from "../lib/event-filters";
import * as labels from "../lib/event-labels";
import * as homeSections from "../lib/home-sections";
import * as pricing from "../lib/pricing";
import * as sceneMapFilters from "../lib/scene-map-filters";
import type { SheltuhEvent } from "../lib/types";

/**
 * The pure helpers the native app shares moved into lib/event-filters.ts, lib/event-labels.ts and lib/pricing.ts
 * (mobile/shared-modules.json). The modules they came from re-export them, so every web caller still gets the
 * very same function: pinned here through both import paths, plus a behaviour check through each.
 */

function eventAt(startsAt: string, overrides: Partial<SheltuhEvent> = {}): SheltuhEvent {
  return {
    id: "evt-1",
    slug: "evt-1",
    title: "Test event",
    description: "",
    category: "art",
    suburb: "Fitzroy",
    venueName: "Test venue",
    venueAddress: "1 Test Street, Fitzroy VIC 3065",
    startsAt,
    organiserName: "Test organiser",
    poster: { pattern: "grid", background: "#000", primary: "#fff", secondary: "#fff" },
    ticketTypes: [{ id: "t1", name: "Entry", priceCents: 2300, feePolicy: "buyer-pays", quantityAvailable: 10 }],
    ...overrides,
  };
}

describe("the shared filters keep their old import paths", () => {
  it.each(["isTonight", "isThisWeekend", "isOnDate", "matchesTimeFilter", "matchesPricing"] as const)(
    "lib/scene-map-filters re-exports %s",
    (name) => expect(sceneMapFilters[name]).toBe(filters[name]),
  );

  it.each(["weekendWindow", "latestWeekendEnd", "openDuring", "isOpenThisWeekend"] as const)(
    "lib/home-sections re-exports %s",
    (name) => expect(homeSections[name]).toBe(filters[name]),
  );

  it("lib/data re-exports isFreeEvent from lib/pricing", () => {
    expect(data.isFreeEvent).toBe(pricing.isFreeEvent);
  });

  it.each([
    "categoryLabel",
    "placeLabel",
    "placeParts",
    "startLabel",
    "startDateTimeLine",
    "cardDateLabel",
    "slideFacts",
    "cardMetaParts",
    "cardWhenParts",
    "cardWhereLabel",
    "hasEnded",
    "cardCta",
    "cardState",
    "GOING_COUNT_MIN",
  ] as const)("lib/event-card re-exports %s", (name) => {
    expect(eventCard[name]).toBe(labels[name]);
  });
});

describe("the shared filters behave the same through both paths", () => {
  const now = new Date("2026-11-11T01:00:00.000Z"); // Wed 11 Nov, noon in Melbourne

  it("Under A$25 reads the buyer's all-inclusive total: A$23 (A$24.88) is under, A$24 (A$25.94) isn't", () => {
    const at23 = eventAt("2026-11-14T08:00:00.000Z");
    const at24 = eventAt("2026-11-14T08:00:00.000Z", {
      ticketTypes: [{ id: "t1", name: "Entry", priceCents: 2400, feePolicy: "buyer-pays", quantityAvailable: 10 }],
    });
    for (const matchesPricing of [filters.matchesPricing, sceneMapFilters.matchesPricing]) {
      expect(matchesPricing(at23, "under25")).toBe(true);
      expect(matchesPricing(at24, "under25")).toBe(false);
    }
    expect(filters.UNDER_PRICE_CENTS).toBe(2500);
  });

  it("free: every ticket free, or an external event its organiser marks free; no tickets is neither", () => {
    const free = eventAt("2026-11-14T08:00:00.000Z", {
      ticketTypes: [{ id: "t1", name: "Entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 }],
    });
    const external = eventAt("2026-11-14T08:00:00.000Z", { ticketTypes: [], ticketingMode: "external", externalFree: true });
    for (const isFree of [pricing.isFreeEvent, data.isFreeEvent]) {
      expect(isFree(free)).toBe(true);
      expect(isFree(external)).toBe(true);
      expect(isFree(eventAt("2026-11-14T08:00:00.000Z", { ticketTypes: [] }))).toBe(false);
    }
  });

  it("this weekend: a Saturday night is in, the next Monday isn't, in each event's own zone", () => {
    const saturday = eventAt("2026-11-14T08:00:00.000Z");
    const monday = eventAt("2026-11-16T08:00:00.000Z");
    // 11:30 pm Sunday in Perth is 2:30 am Monday in Melbourne: still Perth's weekend.
    const perthSunday = eventAt("2026-11-15T15:30:00.000Z", { state: "WA", timeZone: "Australia/Perth" });
    for (const isOpen of [filters.isOpenThisWeekend, homeSections.isOpenThisWeekend]) {
      expect(isOpen(saturday, now)).toBe(true);
      expect(isOpen(monday, now)).toBe(false);
      expect(isOpen(perthSunday, now)).toBe(true);
    }
    expect(filters.latestWeekendEnd(now)).toBeGreaterThanOrEqual(Date.parse("2026-11-15T15:59:59.999Z"));
  });

  it("the calendar and zone helpers the app's feed uses", () => {
    expect(filters.dateKeyPlusDays("2026-12-31", 1)).toBe("2027-01-01");
    // 5 Apr 2026: Melbourne's clocks go back, still one calendar day.
    expect(filters.dateKeyPlusDays("2026-04-04", 2)).toBe("2026-04-06");
    // 23:59:59.999 on Sat 14 Nov in Melbourne (AEDT, +11) and Perth (+8).
    expect(filters.zonedEndOfDay("2026-11-14", "Australia/Melbourne")).toBe(Date.parse("2026-11-14T12:59:59.999Z"));
    expect(filters.zonedEndOfDay("2026-11-14", "Australia/Perth")).toBe(Date.parse("2026-11-14T15:59:59.999Z"));
    expect(filters.ALL_ZONES).toContain("Australia/Perth");
    expect(new Set(filters.ALL_ZONES).size).toBe(filters.ALL_ZONES.length);
    expect(filters.weekendWindow(now, "Australia/Perth").end).toBe(filters.zonedEndOfDay("2026-11-15", "Australia/Perth"));
  });
});
