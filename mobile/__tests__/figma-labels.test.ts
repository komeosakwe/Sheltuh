import { feedMetaLine, tileMetaLine, timeRange, whenLine } from "~/fan/figma-labels";
import { ENDED_TEXT, NOT_ON_SALE_TEXT, ticketsNote } from "~/fan/TicketList";
import { adaptPublicEvent } from "~/shared";
import { publicEvent } from "./fan-fixtures";

/** Wed 11 Nov 2026, noon in Melbourne: before the fixture's Sat 14 Nov, 5–9 pm. */
const NOW = new Date("2026-11-11T01:00:00.000Z");
const event = (overrides: Parameters<typeof publicEvent>[1] = {}) => adaptPublicEvent(publicEvent(1, overrides));

describe("App v8's meta lines", () => {
  it("writes the time range once with its am or pm, or both when they differ", () => {
    expect(timeRange(event())).toBe("5–9 pm");
    expect(timeRange(event({ startsAt: "2026-11-14T00:00:00.000Z", endsAt: "2026-11-14T05:00:00.000Z" }))).toBe("11 am–4 pm");
    expect(timeRange(event({ startsAt: "2026-11-14T08:30:00.000Z", endsAt: "2026-11-14T12:00:00.000Z" }))).toBe("7:30–11 pm");
  });

  it("gives the start alone when the event ends on another day", () => {
    expect(timeRange(event({ endsAt: "2026-11-15T15:00:00.000Z" }))).toBe("5 pm");
  });

  it("joins the date and times for a card's when, the venue for a feed post, the suburb for a tile", () => {
    expect(whenLine(event(), NOW)).toBe("Sat 14 Nov · 5–9 pm");
    expect(feedMetaLine(event(), NOW)).toBe("Sat 14 Nov · 5–9 pm · Interconnect Studio");
    expect(tileMetaLine(event(), NOW)).toBe("Sat 14 Nov · Coburg North");
    expect(tileMetaLine(event({ suburb: "  " }), NOW)).toBe("Sat 14 Nov");
  });

  it("says an event is on while it runs", () => {
    const during = new Date("2026-11-14T07:00:00.000Z");
    expect(whenLine(event(), during)).toMatch(/^Now on/);
    expect(tileMetaLine(event(), during)).toMatch(/^Now on.* · Coburg North$/);
  });
});

describe("the event page's tickets note (no sheet to open)", () => {
  it("is null while the sheet has the tiers", () => {
    expect(ticketsNote(event(), NOW)).toBeNull();
  });

  it("says the event has ended, before anything else", () => {
    expect(ticketsNote(event({ ticketTypes: [] }), new Date("2026-11-15T00:00:00.000Z"))).toBe(ENDED_TEXT);
  });

  it("names an external event's ticketing site, and says when none are on sale yet", () => {
    expect(ticketsNote(event({ ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://tickets.example/x" }), NOW)).toBe(
      "Tickets are sold on the host’s site.",
    );
    expect(ticketsNote(event({ ticketTypes: [] }), NOW)).toBe(NOT_ON_SALE_TEXT);
  });
});
