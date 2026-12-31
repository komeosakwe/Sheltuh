import { describe, expect, it } from "vitest";
import { cardTitle, datesLabel, moreDatesLabel, onePerGroup, onePerPlace, sameGroup } from "@/lib/event-group";
import { searchSuggestionGroups } from "@/lib/search-suggestions";
import { sampleEvents } from "@/lib/sample-events";
import { moreFromOrganiser, similarNearby } from "@/lib/similar-events";
import type { SheltuhEvent } from "@/lib/types";

const NOW = new Date("2026-09-01T00:00:00.000Z");
const BASE = sampleEvents.find((event) => event.slug === "neon-static") as SheltuhEvent;

/** An event `day` days after NOW, one of the dates of `group` when given. */
function ev(id: string, day: number, group?: string, extra: Partial<SheltuhEvent> = {}): SheltuhEvent {
  const start = NOW.getTime() + day * 86_400_000;
  return {
    ...BASE,
    id,
    slug: id,
    title: id,
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(start + 3 * 3600_000).toISOString(),
    ...(group ? { group: { id: group, moreDates: 2 } } : {}),
    ...extra,
  };
}
const ids = (events: SheltuhEvent[]) => events.map((event) => event.id);

describe("onePerGroup", () => {
  it("keeps the first date of each group and every ungrouped event, in their order", () => {
    const list = [ev("a1", 1, "a"), ev("x", 2), ev("b1", 3, "b"), ev("a2", 4, "a"), ev("y", 5), ev("b2", 6, "b")];
    expect(ids(onePerGroup(list, NOW))).toEqual(["a1", "x", "b1", "y"]);
  });

  it("gives a sold-out date's card to the group's next date with tickets, in that date's own place", () => {
    const list = [ev("a1", 1, "a", { soldOut: true }), ev("x", 2), ev("a2", 3, "a"), ev("a3", 4, "a")];
    expect(ids(onePerGroup(list, NOW))).toEqual(["x", "a2"]);
  });

  it("keeps the first date when they're all sold out, and never drops the group", () => {
    const list = [ev("a1", 1, "a", { soldOut: true }), ev("a2", 3, "a", { soldOut: true })];
    expect(ids(onePerGroup(list, NOW))).toEqual(["a1"]);
  });

  it("shows a date still to come, even a sold-out one, over one that has ended", () => {
    const list = [ev("past", -3, "a"), ev("next", 3, "a", { soldOut: true })];
    expect(ids(onePerGroup(list, NOW))).toEqual(["next"]);
  });

  it("lets a sold-out date give way only within its own area; an ended one gives way anywhere", () => {
    const area = (event: SheltuhEvent) => event.suburb;
    const here = (id: string, day: number, extra: Partial<SheltuhEvent> = {}) => ev(id, day, "a", { suburb: "here", ...extra });
    const there = (id: string, day: number) => ev(id, day, "a", { suburb: "there" });
    const fold = (list: SheltuhEvent[]) => ids(onePerGroup(list, NOW, (event) => event, area));
    expect(fold([here("out", 1, { soldOut: true }), there("far", 2)])).toEqual(["out"]);
    expect(fold([here("out", 1, { soldOut: true }), there("far", 2), here("near", 3)])).toEqual(["near"]);
    expect(fold([here("past", -3), there("far", 2)])).toEqual(["far"]);
  });

  it("leaves two events with the same title alone unless they're linked", () => {
    const list = [ev("a", 1, undefined, { title: "JME" }), ev("b", 2, undefined, { title: "JME" })];
    expect(onePerGroup(list, NOW)).toEqual(list);
  });

  it("folds anything that holds an event", () => {
    const list = [ev("a1", 1, "a"), ev("a2", 2, "a")].map((event) => ({ event, section: "s" }));
    expect(onePerGroup(list, NOW, (item) => item.event)).toEqual([list[0]]);
  });
});

describe("sameGroup and moreDatesLabel", () => {
  it("matches linked dates only", () => {
    expect(sameGroup(ev("a1", 1, "a"), ev("a2", 2, "a"))).toBe(true);
    expect(sameGroup(ev("a1", 1, "a"), ev("b1", 2, "b"))).toBe(false);
    expect(sameGroup(ev("x", 1), ev("y", 2))).toBe(false);
  });

  it("counts the other dates", () => {
    expect(moreDatesLabel(1)).toBe("+1 more date");
    expect(moreDatesLabel(3)).toBe("+3 more dates");
  });
});

describe("what a card says", () => {
  const with_ = (group: SheltuhEvent["group"], day = 1) => ev("a1", day, undefined, { group });
  it("counts the dates to come, or the cities when each has its own", () => {
    expect(datesLabel(with_({ id: "a", moreDates: 4 }), NOW)).toBe("5 dates");
    expect(datesLabel(with_({ id: "a", moreDates: 1, cities: 2 }), NOW)).toBe("2 cities");
    expect(datesLabel(with_({ id: "a", moreDates: 0 }), NOW)).toBeNull();
    expect(datesLabel(ev("x", 1), NOW)).toBeNull();
    // An ended date isn't one of those to come.
    expect(datesLabel(with_({ id: "a", moreDates: 2, cities: 2 }, -3), NOW)).toBe("+2 more dates");
  });

  it("is named by what the dates share, when their own titles differ", () => {
    expect(cardTitle(with_({ id: "a", moreDates: 1, title: "Fest" }))).toBe("Fest");
    expect(cardTitle(with_({ id: "a", moreDates: 1 }))).toBe("a1");
  });
});

describe("onePerPlace", () => {
  it("is one per group and venue: several nights are one pin, another city its own", () => {
    const brisbane = { venueName: "The Triffid", suburb: "Newstead", state: "QLD" as const };
    const list = [ev("a1", 1, "a"), ev("a2", 2, "a"), ev("a3", 3, "a", brisbane), ev("x", 4), ev("y", 5)];
    expect(ids(onePerPlace(list, NOW))).toEqual(["a1", "a3", "x", "y"]);
  });
});

describe("the lists that fold", () => {
  it("More from {organiser}: not this event's own other dates, and one card per event", () => {
    const list = [ev("mine-2", 1, "mine"), ev("a1", 2, "a"), ev("a2", 3, "a"), ev("x", 4)];
    expect(ids(moreFromOrganiser(ev("mine-1", 0.5, "mine"), list, NOW))).toEqual(["a1", "x"]);
  });

  it("Similar nearby: one card per event, before the row takes its share", () => {
    const other = { organiserName: "Someone else", organiserId: undefined };
    const list = [1, 2, 3, 4].map((day) => ev(`a${day}`, day, "a", other)).concat(ev("x", 5, undefined, other));
    expect(ids(similarNearby(BASE, list, NOW))).toEqual(["a1", "x"]);
  });

  it("the search's Coming up suggests each event once", () => {
    const groups = searchSuggestionGroups([], { events: [ev("a1", 1, "a"), ev("a2", 2, "a"), ev("x", 3), ev("y", 4)], now: NOW });
    expect(groups.find((group) => group.key === "events")?.options.map((option) => option.label)).toEqual(["a1", "x", "y"]);
  });
});
