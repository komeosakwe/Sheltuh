import { adaptPublicEvent } from "~/shared";
import {
  feedHeading,
  filterQuery,
  filtersKey,
  hasFilters,
  NO_FILTERS,
  otherFiltersLine,
  stripDays,
  UNDER_PRICE_LABEL,
  type EventFilters,
} from "~/fan/filters";
import { publicEvent, ticket } from "./fan-fixtures";

/** Wed 11 Nov 2026, noon in Melbourne. */
const NOW = new Date("2026-11-11T01:00:00.000Z");
const at = (filters: Partial<EventFilters>) => ({ ...NO_FILTERS, ...filters });

describe("the feed's filters", () => {
  it("asks the API for what it can filter: the category, Free and a day's onOrAfter", () => {
    expect(filterQuery(NO_FILTERS, NOW)).toEqual({ params: {} });
    expect(filterQuery(at({ category: "art", price: "free" }), NOW)).toEqual({ params: { category: "art", pricing: "free" } });
    expect(filterQuery(at({ when: { kind: "day", date: "2026-11-14" } }), NOW).params).toEqual({ onOrAfter: "2026-11-14" });
  });

  it("checks Under A$25 on the buyer's all-inclusive total: A$23 (A$24.88) is in, A$24 (A$25.94) isn't", () => {
    const { predicate } = filterQuery(at({ price: "under25" }), NOW);
    expect(UNDER_PRICE_LABEL).toBe("Under A$25");
    expect(predicate?.(adaptPublicEvent(publicEvent(1)))).toBe(true);
    expect(predicate?.(adaptPublicEvent(publicEvent(2, { ticketTypes: [ticket({ priceCents: 2400 })] })))).toBe(false);
  });

  it("checks Tonight in each event's own zone, and stops after the last zone's midnight", () => {
    const { predicate, windowEnd } = filterQuery(at({ when: { kind: "tonight" } }), NOW);
    expect(predicate?.(adaptPublicEvent(publicEvent(1, { startsAt: "2026-11-11T09:00:00.000Z" })))).toBe(true);
    expect(predicate?.(adaptPublicEvent(publicEvent(2, { startsAt: "2026-11-12T09:00:00.000Z" })))).toBe(false);
    // Perth's (and Cocos Islands') Wednesday ends after Melbourne's.
    expect(windowEnd).toBeGreaterThan(Date.parse("2026-11-11T15:59:59.999Z"));
  });

  it("sends Search's words as q, trimmed, alongside the filters", () => {
    expect(filterQuery(at({ price: "free", category: "art" }), NOW, "  zine fair ")).toEqual({ params: { category: "art", pricing: "free", q: "zine fair" } });
    expect(filterQuery(NO_FILTERS, NOW, "   ")).toEqual({ params: {} });
  });

  it("checks a single day in each event's own zone: Perth's late Saturday is in, Melbourne's early Sunday isn't", () => {
    const { params, predicate, windowEnd } = filterQuery(at({ when: { kind: "day", date: "2026-11-14" } }), NOW);
    expect(params).toEqual({ onOrAfter: "2026-11-14" });
    const perthLate = adaptPublicEvent(
      publicEvent(1, { timeZone: "Australia/Perth", state: "WA", startsAt: "2026-11-14T15:00:00.000Z", endsAt: "2026-11-14T15:30:00.000Z" }),
    );
    const melbourneEarlySunday = adaptPublicEvent(publicEvent(2, { startsAt: "2026-11-14T14:00:00.000Z", endsAt: "2026-11-14T16:00:00.000Z" }));
    const brisbaneSaturday = adaptPublicEvent(publicEvent(3, { timeZone: "Australia/Brisbane", state: "QLD" }));
    expect(predicate?.(perthLate)).toBe(true);
    expect(predicate?.(melbourneEarlySunday)).toBe(false);
    expect(predicate?.(brisbaneSaturday)).toBe(true);
    expect(windowEnd).toBeGreaterThanOrEqual(Date.parse("2026-11-14T15:59:59.999Z"));
  });

  it("keeps This weekend to each zone's own weekend over the DST change (start: 4 Oct 2026; end: 5 Apr 2026)", () => {
    const fridayBeforeStart = new Date("2026-10-02T02:00:00.000Z");
    const start = filterQuery(at({ when: { kind: "weekend" } }), fridayBeforeStart);
    // Sunday 11:30pm in Melbourne (AEDT, +11 from that morning) is in; 12:30am Monday isn't.
    expect(start.predicate?.(adaptPublicEvent(publicEvent(1, { startsAt: "2026-10-04T12:30:00.000Z", endsAt: "2026-10-04T12:45:00.000Z" })))).toBe(true);
    expect(start.predicate?.(adaptPublicEvent(publicEvent(2, { startsAt: "2026-10-04T13:30:00.000Z", endsAt: "2026-10-04T14:00:00.000Z" })))).toBe(false);
    // Brisbane has no DST: Sunday 11:30pm there is 13:30Z, and it's in.
    expect(
      start.predicate?.(
        adaptPublicEvent(publicEvent(3, { timeZone: "Australia/Brisbane", state: "QLD", startsAt: "2026-10-04T13:30:00.000Z", endsAt: "2026-10-04T13:45:00.000Z" })),
      ),
    ).toBe(true);

    const fridayBeforeEnd = new Date("2026-04-03T02:00:00.000Z");
    const end = filterQuery(at({ when: { kind: "weekend" } }), fridayBeforeEnd);
    // Sunday 11:30pm in Melbourne (AEST, +10 from that morning) is 13:30Z, and it's in; 12:30am Monday isn't.
    expect(end.predicate?.(adaptPublicEvent(publicEvent(4, { startsAt: "2026-04-05T13:30:00.000Z", endsAt: "2026-04-05T13:45:00.000Z" })))).toBe(true);
    expect(end.predicate?.(adaptPublicEvent(publicEvent(5, { startsAt: "2026-04-05T14:30:00.000Z", endsAt: "2026-04-05T15:00:00.000Z" })))).toBe(false);
    // The read stops after Perth's Sunday night (+8): later than Melbourne's.
    expect(end.windowEnd).toBeGreaterThanOrEqual(Date.parse("2026-04-05T15:59:59.999Z"));
  });

  it("names the feed for its When, and lists the rest under it", () => {
    expect(feedHeading(NO_FILTERS)).toBe("For you");
    expect(feedHeading(at({ when: { kind: "tonight" } }))).toBe("For you tonight");
    expect(feedHeading(at({ when: { kind: "weekend" } }))).toBe("For you this weekend");
    expect(feedHeading(at({ when: { kind: "day", date: "2026-11-14" } }))).toBe("For you on Sat 14 Nov");
    expect(otherFiltersLine(at({ price: "free", category: "live-music" }))).toBe("Free · Live music");
    expect(otherFiltersLine(NO_FILTERS)).toBe("");
    expect(hasFilters(NO_FILTERS)).toBe(false);
    expect(filtersKey(at({ when: { kind: "day", date: "2026-11-14" } }))).not.toBe(filtersKey(at({ when: { kind: "day", date: "2026-11-15" } })));
  });

  it("offers 14 days from today in the platform's calendar", () => {
    const days = stripDays(NOW);
    expect(days).toHaveLength(14);
    expect(days[0]).toMatchObject({ date: "2026-11-11", weekday: "Today", day: "11" });
    expect(days[3]).toMatchObject({ date: "2026-11-14", weekday: "Sat", day: "14", spoken: "Saturday, 14 November" });
  });
});
