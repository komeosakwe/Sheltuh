import { describe, expect, it } from "vitest";
import {
  cardCta,
  cardDateLabel,
  cardGoing,
  cardRowGoing,
  cardState,
  categoryLabel,
  demoGoing,
  GOING_COUNT_MIN,
  hasEnded,
  placeLabel,
  placeParts,
  signalLabel,
  startDateTimeLine,
  startLabel,
} from "@/lib/event-card";
import { getSampleGoing } from "@/lib/sample-going";
import type { SheltuhEvent, TicketType } from "@/lib/types";

/* The pure card helpers (docs/design/mobile-redesign.md §2.3, §6.2). */

const ticket = (priceCents: number, extra: Partial<TicketType> = {}): TicketType => ({
  id: `t${priceCents}`,
  name: "GA",
  priceCents,
  feePolicy: "buyer-pays",
  quantityAvailable: 10,
  ...extra,
});

const event = (overrides: Partial<SheltuhEvent> = {}): SheltuhEvent => ({
  id: "e",
  slug: "e",
  title: "E",
  description: "d",
  category: "theatre",
  suburb: "Coburg",
  venueName: "The Depot Theatre",
  venueAddress: "a",
  // Sat 24 Oct 2026, 7:30 pm to 10:30 pm AEDT.
  startsAt: "2026-10-24T08:30:00.000Z",
  endsAt: "2026-10-24T11:30:00.000Z",
  organiserName: "o",
  poster: { pattern: "rings", background: "#000000", primary: "#ffffff", secondary: "#ff4800" },
  ticketTypes: [ticket(3000)],
  ...overrides,
});
const external = (externalFree: boolean) =>
  event({ ticketTypes: [], ticketingMode: "external", externalTicketUrl: "https://dice.fm/x", externalFree, externalProvider: "DICE" });

const BEFORE = new Date("2026-10-20T00:00:00.000Z");

describe("categoryLabel and placeLabel", () => {
  it("labels the category, falling back to its raw value", () => {
    expect(categoryLabel(event())).toBe("Theatre");
    expect(categoryLabel(event({ category: "mystery" as SheltuhEvent["category"] }))).toBe("mystery");
  });

  it("joins venue and suburb with its state (owner decision D4), never leaving a dangling separator", () => {
    expect(placeLabel(event())).toBe("The Depot Theatre · Coburg, VIC");
    expect(placeLabel(event({ venueName: "" }))).toBe("Coburg, VIC");
    expect(placeLabel(event({ venueName: "", suburb: "" }))).toBe("");
    expect(placeLabel(event({ suburb: "Northbridge", state: "WA" }))).toBe("The Depot Theatre · Northbridge, WA");
    // The table's name for a shared one already carries its state: not said twice.
    expect(placeLabel(event({ suburb: "Richmond NSW", state: "NSW" }))).toBe("The Depot Theatre · Richmond, NSW");
  });

  it("placeParts: the venue and \"Suburb, STATE\" apart, for a line each", () => {
    expect(placeParts(event())).toEqual({ venue: "The Depot Theatre", place: { suburb: "Coburg", state: "VIC" } });
    expect(placeParts(event({ suburb: "Richmond NSW", state: "NSW" }))).toEqual({
      venue: "The Depot Theatre",
      place: { suburb: "Richmond", state: "NSW" },
    });
    expect(placeParts(event({ venueName: "" }))).toEqual({ venue: "", place: { suburb: "Coburg", state: "VIC" } });
    expect(placeParts(event({ venueName: "", suburb: "" }))).toEqual({ venue: "", place: null });
  });
});

describe("cardDateLabel (Melbourne time)", () => {
  it("is the start's date and time before it starts, and after it ends", () => {
    expect(cardDateLabel(event(), BEFORE)).toEqual({ date: "Sat 24 Oct", time: "7:30 pm", zone: "" });
    expect(cardDateLabel(event(), new Date("2026-10-25T00:00:00.000Z"))).toEqual({ date: "Sat 24 Oct", time: "7:30 pm", zone: "" });
  });

  it("says a multi-day event under way is on now, until its end date", () => {
    const run = event({ startsAt: "2026-10-15T00:00:00.000Z", endsAt: "2026-11-01T08:00:00.000Z" });
    expect(cardDateLabel(run, BEFORE)).toEqual({ running: "Now on · until Sun 1 Nov" });
  });

  it("says an event ending later today is on until its end time", () => {
    expect(cardDateLabel(event(), new Date("2026-10-24T09:00:00.000Z"))).toEqual({ running: "Now on · until 10:30 pm" });
  });

  it("an event with no end time is never 'now on'", () => {
    expect(cardDateLabel(event({ endsAt: undefined }), new Date("2026-10-24T09:00:00.000Z"))).toEqual({
      date: "Sat 24 Oct",
      time: "7:30 pm",
      zone: "",
    });
  });
});

describe("hasEnded", () => {
  it("at its end time, or at its start when it has none", () => {
    expect(hasEnded(event(), new Date("2026-10-24T11:29:59.000Z"))).toBe(false);
    expect(hasEnded(event(), new Date("2026-10-24T11:30:00.000Z"))).toBe(true);
    expect(hasEnded(event({ endsAt: undefined }), new Date("2026-10-24T08:30:00.000Z"))).toBe(true);
  });
});

describe("cardCta (§6.2.3: the first matching row wins)", () => {
  const soldOut = (extra: Partial<SheltuhEvent> = {}) =>
    event({ soldOut: true, ticketTypes: [ticket(3000, { soldOut: true, remaining: 0 })], ...extra });
  const seated = (extra: Partial<SheltuhEvent> = {}) =>
    event({ seating: { version: 2 }, ticketTypes: [ticket(3000, { seated: true })], ...extra });

  it.each<[string, SheltuhEvent, ReturnType<typeof cardCta>]>([
    ["1 ended", event({ endsAt: "2026-10-19T00:00:00.000Z", startsAt: "2026-10-18T00:00:00.000Z" }), null],
    ["1 ended, sold out", soldOut({ endsAt: "2026-10-19T00:00:00.000Z", startsAt: "2026-10-18T00:00:00.000Z" }), null],
    ["2 external, free", external(true), { label: "Free tickets", href: "/events/e", tone: "signal" }],
    ["3 external, paid", external(false), { label: "Buy tickets", href: "/events/e", tone: "signal" }],
    ["4 no tiers yet", event({ ticketTypes: [] }), null],
    ["5 sold out", soldOut(), { label: "Join waitlist", href: "/events/e#tickets", tone: "outline" }],
    ["5 sold out, seated", seated({ soldOut: true, ticketTypes: [ticket(3000, { seated: true, soldOut: true })] }), { label: "Join waitlist", href: "/events/e#tickets", tone: "outline" }],
    ["6 seated, on sale", seated(), { label: "Choose seats", href: "/events/e/seats", tone: "signal" }],
    ["7 every on-sale tier free", event({ ticketTypes: [ticket(0), ticket(1500, { soldOut: true })] }), { label: "Free tickets", href: "/events/e#tickets", tone: "signal" }],
    ["8 paid", event({ ticketTypes: [ticket(0), ticket(1500)] }), { label: "Buy tickets", href: "/events/e#tickets", tone: "signal" }],
  ])("%s", (_label, e, expected) => {
    expect(cardCta(e, BEFORE)).toEqual(expected);
  });

  it("never links a card out to another site", () => {
    for (const e of [external(true), external(false)]) expect(cardCta(e, BEFORE)?.href).toMatch(/^\/events\//);
  });
});

describe("cardGoing (§6.2.5; Refinement 22 Oct 2026): a count, real or a labelled sample, or absent", () => {
  it("demo: the fictional sample's count, flagged as a sample, and no names or initials", () => {
    const sample = getSampleGoing("e");
    expect(demoGoing("e")).toEqual({ count: sample.count });
    expect(cardGoing(event(), "demo")).toEqual({ count: sample.count, sample: true });
  });

  it("live: only the server's thresholded count, the event's own first, else trending's, with no names", () => {
    expect(cardGoing(event(), "live")).toBeNull();
    expect(cardGoing(event({ goingCount: 5 }), "live")).toEqual({ count: 5, sample: false });
    expect(cardGoing(event({ goingCount: 5 }), "live", { kind: "popular" })).toEqual({ count: 5, sample: false });
    expect(cardGoing(event({ goingCount: 5 }), "live", { kind: "going", count: 12 })).toEqual({ count: 5, sample: false });
    expect(cardGoing(event({ goingCount: 5, whosGoingShown: false }), "live")).toBeNull();
    expect(cardGoing(event(), "live", { kind: "popular" })).toBeNull();
    expect(cardGoing(event(), "live", { kind: "going", count: 12 })).toEqual({ count: 12, sample: false });
  });

  it("never a number below the privacy threshold of three", () => {
    expect(GOING_COUNT_MIN).toBe(3);
    expect(cardGoing(event(), "live", { kind: "going", count: 2 })).toBeNull();
    expect(cardGoing(event(), "live", { kind: "going", count: 3 })).toEqual({ count: 3, sample: false });
    expect(cardGoing(event({ goingCount: 2 }), "live")).toBeNull();
    expect(cardGoing(event({ goingCount: 3 }), "live")).toEqual({ count: 3, sample: false });
  });

  it("external: never, demo included", () => {
    expect(cardGoing(external(false), "demo")).toBeNull();
    expect(cardGoing(external(false), "live", { kind: "going", count: 12 })).toBeNull();
    expect(cardGoing({ ...external(false), goingCount: 12 }, "live")).toBeNull();
  });

  it("a card's row, external: the feed's own count from three, never the signal's; Sheltüh events as cardGoing", () => {
    expect(cardRowGoing({ ...external(false), goingCount: 12 }, "live")).toEqual({ count: 12, sample: false });
    expect(cardRowGoing({ ...external(false), goingCount: 2 }, "live")).toBeNull();
    expect(cardRowGoing(external(false), "live", { kind: "going", count: 12 })).toBeNull();
    expect(cardRowGoing({ ...external(false), goingCount: 12, whosGoingShown: false }, "live")).toBeNull();
    expect(cardRowGoing({ ...event(), goingCount: 12 }, "live")).toEqual({ count: 12, sample: false });
    expect(cardRowGoing(event(), "live", { kind: "going", count: 12 })).toEqual({ count: 12, sample: false });
  });
});

describe("cardState: one distinct state per card", () => {
  const AFTER = new Date("2100-01-01T00:00:00.000Z");
  it("reads ended, external, coming soon, sold out, seated, free and paid from the data", () => {
    expect(cardState(event(), AFTER)).toBe("ended");
    expect(cardState(external(false), BEFORE)).toBe("external");
    expect(cardState(event({ ticketTypes: [] }), BEFORE)).toBe("coming-soon");
    expect(cardState(event({ soldOut: true, ticketTypes: [ticket(3000, { soldOut: true, remaining: 0 })] }), BEFORE)).toBe("sold-out");
    expect(cardState(event({ seating: { version: 1 }, ticketTypes: [ticket(3000, { seated: true })] }), BEFORE)).toBe("seated");
    expect(cardState(event({ ticketTypes: [ticket(0)] }), BEFORE)).toBe("free");
    expect(cardState(event(), BEFORE)).toBe("paid");
  });
});

describe("signalLabel", () => {
  it("labels the signal; a going count shows in the going row instead, except on an external event", () => {
    expect(signalLabel({ kind: "going", count: 9 }, false)).toBeNull();
    // V9 (visual QA, 22 Oct 2026): the shorter "Popular" (was "Popular this week").
    expect(signalLabel({ kind: "going", count: 9 }, true)).toBe("Popular");
    expect(signalLabel({ kind: "just-announced" }, false)).toBe("Just announced");
    expect(signalLabel({ kind: "popular" }, false)).toBe("Popular");
  });
});

describe("cardDateLabel in the event's own zone", () => {
  // Sat 24 Oct 2026, 7:30 pm AEDT = 4:30 pm AWST (Perth) = 7:00 pm ACDT (Adelaide).
  const perth = event({ state: "WA", timeZone: "Australia/Perth" });
  const adelaide = event({ state: "SA", timeZone: "Australia/Adelaide" });

  it("Perth: the start in Perth time, and says so", () => {
    expect(cardDateLabel(perth, BEFORE)).toEqual({ date: "Sat 24 Oct", time: "4:30 pm", zone: "Perth time" });
    expect(startDateTimeLine(perth)).toBe("Sat 24 Oct, 4:30 pm Perth time");
    // The map's spot list leaves it off (its events are all at one place).
    expect(startDateTimeLine(perth, { zone: false })).toBe("Sat 24 Oct, 4:30 pm");
    expect(startDateTimeLine(event())).toBe("Sat 24 Oct, 7:30 pm");
  });

  it("Adelaide: half an hour behind Melbourne in daylight saving", () => {
    expect(cardDateLabel(adelaide, BEFORE)).toEqual({ date: "Sat 24 Oct", time: "7:00 pm", zone: "Adelaide time" });
  });

  it("a late Perth start is on its own date, not Melbourne's next day", () => {
    // 11:30 pm AWST Sat 24 Oct = 2:30 am AEDT Sun 25 Oct.
    const late = event({ state: "WA", timeZone: "Australia/Perth", startsAt: "2026-10-24T15:30:00.000Z", endsAt: undefined });
    expect(cardDateLabel(late, BEFORE)).toEqual({ date: "Sat 24 Oct", time: "11:30 pm", zone: "Perth time" });
  });

  it("'Now on · until' in the event's zone, naming it with a time", () => {
    // 9:00 am AWST: under way, ending 7:30 pm AWST the same day in Perth.
    expect(cardDateLabel(perth, new Date("2026-10-24T09:00:00.000Z"))).toEqual({ running: "Now on · until 7:30 pm Perth time" });
  });

  it("a Melbourne event is exactly as before", () => {
    const melbourne = event({ state: "VIC", timeZone: "Australia/Melbourne" });
    expect(cardDateLabel(melbourne, BEFORE)).toEqual(cardDateLabel(event(), BEFORE));
    expect(startLabel(melbourne)).toEqual({ date: "Sat 24 Oct", time: "7:30 pm", zone: "" });
  });
  // Round 2 (owner decision R0): one rule, the city only when its clock differs from Melbourne's at the start.
  describe("names the city only when its clock differs from Melbourne's at the start (R0)", () => {
    // Sat 24 Oct 2026 (Melbourne's daylight saving): 7:30 pm AEDT.
    it("Sydney, Canberra and Hobart: the same clock as Melbourne, so no city", () => {
      for (const [state, timeZone] of [
        ["NSW", "Australia/Sydney"],
        ["ACT", "Australia/Sydney"],
        ["TAS", "Australia/Hobart"],
      ] as const) {
        const e = event({ state, timeZone });
        expect(startLabel(e)).toEqual({ date: "Sat 24 Oct", time: "7:30 pm", zone: "" });
        expect(startDateTimeLine(e)).toBe("Sat 24 Oct, 7:30 pm");
        expect(cardDateLabel(e, new Date("2026-10-24T09:00:00.000Z"))).toEqual({ running: "Now on · until 10:30 pm" });
      }
    });

    it("Brisbane: named in Melbourne's summer (an hour behind), not in winter (the same clock)", () => {
      const summer = event({ state: "QLD", timeZone: "Australia/Brisbane" });
      expect(startLabel(summer)).toEqual({ date: "Sat 24 Oct", time: "6:30 pm", zone: "Brisbane time" });
      // Sat 13 Jun 2026, 7:30 pm AEST in both.
      const winter = event({ state: "QLD", timeZone: "Australia/Brisbane", startsAt: "2026-06-13T09:30:00.000Z", endsAt: undefined });
      expect(startLabel(winter)).toEqual({ date: "Sat 13 June", time: "7:30 pm", zone: "" });
    });

    it("Perth, Darwin and Adelaide: always named (Adelaide's half hour too)", () => {
      expect(startLabel(perth).zone).toBe("Perth time");
      expect(startLabel(adelaide).zone).toBe("Adelaide time");
      expect(startLabel(event({ state: "NT", timeZone: "Australia/Darwin" })).zone).toBe("Darwin time");
      const adelaideWinter = event({ state: "SA", timeZone: "Australia/Adelaide", startsAt: "2026-06-13T09:30:00.000Z", endsAt: undefined });
      expect(startLabel(adelaideWinter)).toEqual({ date: "Sat 13 June", time: "7:00 pm", zone: "Adelaide time" });
    });

    it("decided at the start instant: one event names its city on every time it shows, or on none", () => {
      // Sat 4 Apr 2026, 7:00 pm in Brisbane (8:00 pm AEDT in Melbourne) to 5:00 am Sun, after Melbourne's clocks went
      // back at 3:00 am AEDT: by the end the two clocks read the same, but the start's rule holds.
      const e = event({ state: "QLD", timeZone: "Australia/Brisbane", startsAt: "2026-04-04T09:00:00.000Z", endsAt: "2026-04-04T19:00:00.000Z" });
      expect(startLabel(e).zone).toBe("Brisbane time");
      expect(cardDateLabel(e, new Date("2026-04-04T17:00:00.000Z"))).toEqual({ running: "Now on · until 5:00 am Brisbane time" });
    });
  });
});
