import { adaptPublicEvent } from "~/shared";
import {
  ANY_PRICE,
  weekDates,
  whenLabel,
  feedHeading,
  filterQuery,
  filtersKey,
  hasFilters,
  NO_FILTERS,
  otherFiltersLine,
  PRICE_OPEN_STOP,
  priceAtStop,
  priceLabel,
  priceRangeTitle,
  priceSpoken,
  stopLabel,
  stopOfPrice,
  stripDays,
  type EventFilters,
  type PriceFilter,
} from "~/fan/filters";
import { publicEvent, ticket } from "./fan-fixtures";

/** Wed 11 Nov 2026, noon in Melbourne. */
const NOW = new Date("2026-11-11T01:00:00.000Z");
const at = (filters: Partial<EventFilters>) => ({ ...NO_FILTERS, ...filters });
const range = (minCents: number, maxCents: number | null): PriceFilter => ({ minCents, maxCents });
const FREE = range(0, 0);
/** A$23 buyer-pays: A$24.88 all in. */
const at23 = adaptPublicEvent(publicEvent(1));
const costing = (priceCents: number) => adaptPublicEvent(publicEvent(priceCents, { ticketTypes: [ticket({ priceCents })] }));

describe("the feed's filters", () => {
  it("asks the API for what it can filter: the category, free events only and a day's onOrAfter", () => {
    expect(filterQuery(NO_FILTERS, NOW)).toEqual({ params: {} });
    expect(filterQuery(at({ category: "art", price: FREE }), NOW)).toEqual({ params: { category: "art", pricing: "free" } });
    expect(filterQuery(at({ when: { kind: "day", date: "2026-11-14" } }), NOW).params).toEqual({ onOrAfter: "2026-11-14" });
  });

  it("checks a price range on the buyer's all-inclusive total, both ends in: A$23 (A$24.88) is up to A$25, A$24 (A$25.94) isn't", () => {
    const { params, predicate } = filterQuery(at({ price: range(0, 2500) }), NOW);
    expect(params).toEqual({});
    expect(predicate?.(at23)).toBe(true);
    expect(predicate?.(costing(2400))).toBe(false);
    // Free events are A$0: in any range from Free.
    expect(predicate?.(costing(0))).toBe(true);
    // A$27 is A$29.12 all in, A$28 is A$30.18: the fee decides it, not the ticket's face value.
    const { predicate: to30 } = filterQuery(at({ price: range(2500, 3000) }), NOW);
    expect([costing(2300), costing(2400), costing(2700), costing(2800), costing(0)].map((event) => to30?.(event))).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
  });

  it("asks the API for paid events once the range starts above Free, and leaves no upper end at A$100+", () => {
    const { params, predicate } = filterQuery(at({ price: range(1000, null) }), NOW);
    expect(params).toEqual({ pricing: "paid" });
    expect(predicate?.(costing(20000))).toBe(true);
    expect(predicate?.(costing(500))).toBe(false);
  });

  it("never matches an event with no price to compare: no ticket types yet, or an external event's own price", () => {
    const { predicate } = filterQuery(at({ price: range(0, 10000) }), NOW);
    expect(predicate?.(adaptPublicEvent(publicEvent(3, { ticketTypes: [] })))).toBe(false);
    const external = adaptPublicEvent(publicEvent(4, { ticketingMode: "external", ticketTypes: [], externalPriceFromCents: 2000 }));
    expect(predicate?.(external)).toBe(false);
    const externalFree = adaptPublicEvent(publicEvent(5, { ticketingMode: "external", ticketTypes: [], externalFree: true }));
    expect(predicate?.(externalFree)).toBe(true);
  });

  it("matches a suburb by name in Victoria only, and Near me within 5 km", () => {
    const inSuburb = (suburb: string, state: "VIC" | "SA" = "VIC") => adaptPublicEvent(publicEvent(1, { suburb, state }));
    const fitzroy = filterQuery(at({ area: "fitzroy" }), NOW);
    // The API has no area filter: nothing is asked of it.
    expect(fitzroy.params).toEqual({});
    expect([inSuburb(" Fitzroy "), inSuburb("Fitzroy", "SA"), inSuburb("Brunswick")].map((event) => fitzroy.predicate?.(event))).toEqual([true, false, false]);
    expect(filterQuery(at({ area: "cbd" }), NOW).predicate?.(inSuburb("Melbourne"))).toBe(true);
    const near = filterQuery(at({ area: "near", here: { lat: -37.7667, lng: 144.96 } }), NOW);
    expect([inSuburb("Brunswick"), inSuburb("St Kilda")].map((event) => near.predicate?.(event))).toEqual([true, false]);
    // Not known where the phone is: nothing's near.
    expect(filterQuery(at({ area: "near" }), NOW).predicate?.(inSuburb("Brunswick"))).toBe(false);
  });

  it("sorts on the phone: nearest first with what can't be placed last, most going first, and soonest is the API's own", () => {
    const brunswick = adaptPublicEvent(publicEvent(1, { suburb: "Brunswick" }));
    const stKilda = adaptPublicEvent(publicEvent(2, { suburb: "St Kilda" }));
    const nowhere = adaptPublicEvent(publicEvent(3, { suburb: "Nowhere at all", state: undefined }));
    const here = { lat: -37.8676, lng: 144.9809 };
    const nearest = filterQuery(at({ sort: "nearest", here }), NOW);
    expect([nowhere, brunswick, stKilda].sort(nearest.order).map((event) => event.id).slice(0, 2)).toEqual([stKilda.id, brunswick.id]);
    expect(filterQuery(NO_FILTERS, NOW).order).toBeUndefined();
    const busy = adaptPublicEvent(publicEvent(4, { goingCount: 40 }));
    const quiet = adaptPublicEvent(publicEvent(5));
    expect([quiet, busy].sort(filterQuery(at({ sort: "going" }), NOW).order).map((event) => event.id)).toEqual([busy.id, quiet.id]);
  });

  it("where the phone is changes the feed only when Near me or Nearest uses it", () => {
    const here = { lat: -37.8, lng: 144.9 };
    expect(filtersKey(at({ here }))).toBe(filtersKey(NO_FILTERS));
    expect(filtersKey(at({ here, sort: "nearest" }))).not.toBe(filtersKey(at({ sort: "nearest" })));
    // An order alone counts as something to clear.
    expect(hasFilters(at({ sort: "going" }))).toBe(true);
    expect(otherFiltersLine(at({ area: "st-kilda", sort: "going" }))).toBe("St Kilda · Most going first");
  });

  it("runs over App v8's stops: Free, A$20, A$50, A$100 and A$100+", () => {
    expect([0, 1, 2, 3].map(priceAtStop)).toEqual([0, 2000, 5000, 10000]);
    expect(PRICE_OPEN_STOP).toBe(4);
    expect(priceAtStop(PRICE_OPEN_STOP)).toBeNull();
    expect([0, 1, 2, 3, PRICE_OPEN_STOP].map(stopLabel)).toEqual(["Free", "A$20", "A$50", "A$100", "A$100+"]);
    expect([stopOfPrice(0), stopOfPrice(2000), stopOfPrice(5000), stopOfPrice(10000), stopOfPrice(null)]).toEqual([0, 1, 2, 3, PRICE_OPEN_STOP]);
  });

  it("words the range for the chip, a screen reader and the sheet's button", () => {
    expect([priceLabel(ANY_PRICE), priceSpoken(ANY_PRICE), priceRangeTitle(ANY_PRICE)]).toEqual([null, "any", "Any price"]);
    expect([priceLabel(FREE), priceSpoken(FREE), priceRangeTitle(FREE)]).toEqual(["Free", "Free", "Free only"]);
    expect([priceLabel(range(0, 3000)), priceSpoken(range(0, 3000)), priceRangeTitle(range(0, 3000))]).toEqual([
      "Free – A$30",
      "Free to A$30",
      "Free → A$30",
    ]);
    expect([priceLabel(range(1000, 3000)), priceRangeTitle(range(1000, 3000))]).toEqual(["A$10 – A$30", "A$10 → A$30"]);
    expect([priceLabel(range(1000, null)), priceSpoken(range(1000, null)), priceRangeTitle(range(1000, null))]).toEqual([
      "A$10+",
      "A$10 or more",
      "A$10 → A$100+",
    ]);
    expect(priceRangeTitle(range(10000, null))).toBe("A$100+");
  });

  it("checks Tonight in each event's own zone, and stops after the last zone's midnight", () => {
    const { predicate, windowEnd } = filterQuery(at({ when: { kind: "tonight" } }), NOW);
    expect(predicate?.(adaptPublicEvent(publicEvent(1, { startsAt: "2026-11-11T09:00:00.000Z" })))).toBe(true);
    expect(predicate?.(adaptPublicEvent(publicEvent(2, { startsAt: "2026-11-12T09:00:00.000Z" })))).toBe(false);
    // Perth's (and Cocos Islands') Wednesday ends after Melbourne's.
    expect(windowEnd).toBeGreaterThan(Date.parse("2026-11-11T15:59:59.999Z"));
  });

  it("sends Search's words as q, trimmed, alongside the filters", () => {
    expect(filterQuery(at({ price: FREE, category: "art" }), NOW, "  zine fair ")).toEqual({ params: { category: "art", pricing: "free", q: "zine fair" } });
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

  it("keeps This week to the seven days from the day it was chosen (App v8's Date chips)", () => {
    expect(weekDates("2026-11-11")).toEqual(["2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15", "2026-11-16", "2026-11-17"]);
    const week = at({ when: { kind: "week", from: "2026-11-11" } });
    const { predicate } = filterQuery(week, NOW);
    // Tue 17 Nov, 8pm in Melbourne is in; Wed 18 Nov, 8pm isn't.
    expect(predicate?.(adaptPublicEvent(publicEvent(1, { startsAt: "2026-11-17T09:00:00.000Z", endsAt: "2026-11-17T11:00:00.000Z" })))).toBe(true);
    expect(predicate?.(adaptPublicEvent(publicEvent(2, { startsAt: "2026-11-18T09:00:00.000Z", endsAt: "2026-11-18T11:00:00.000Z" })))).toBe(false);
    expect([whenLabel(week.when), feedHeading(week)]).toEqual(["This week", "For you this week"]);
    expect(filtersKey(week)).not.toBe(filtersKey(at({ when: { kind: "weekend" } })));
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
    expect(otherFiltersLine(at({ price: FREE, category: "live-music" }))).toBe("Free · Live music");
    expect(otherFiltersLine(at({ price: range(0, 3000) }))).toBe("Free – A$30");
    expect(hasFilters(at({ price: range(0, 3000) }))).toBe(true);
    expect(filtersKey(at({ price: range(0, 3000) }))).not.toBe(filtersKey(at({ price: range(0, 3500) })));
    expect(filtersKey(at({ price: range(0, null) }))).toBe(filtersKey(NO_FILTERS));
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
