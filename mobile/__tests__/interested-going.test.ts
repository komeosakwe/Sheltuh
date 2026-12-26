import { ApiError, SignedOutError } from "~/api/client";
import { getMyGoing, setMyGoing, sheltuhMine } from "~/api/going";
import { initialQuantities, isOnSale } from "~/fan/checkout/selection";
import { gaCap } from "~/fan/seats/selection";
import { panelRow } from "~/fan/ticket-panel";
import { TICKETS_IN_BASKETS, ticketsHeld } from "~/fan/tickets-held";
import { goingRowLines } from "~/fan/EventDetails";
import { shownGoingCounts } from "~/fan/useGoing";
import { GOING_ENDED, GOING_EXTERNAL, GOING_FAILED, GOING_NEEDS_PROFILE, GOING_SIGN_IN, GOING_TOO_MANY, goingFailureText } from "~/fan/useImGoing";
import { adaptPublicEvent } from "~/shared";
import { eventId, fakeApi, publicEvent, ticket } from "./fan-fixtures";

const ID = eventId(1);
const SHELTUH = { id: ID, ticketingMode: "sheltuh" as const };
const EXTERNAL = { id: ID, ticketingMode: "external" as const };
const NO_TICKET = { going: false, eligible: false, hasProfile: false };

describe("the going row's numbers (Who's going and the ticketless count, never added together)", () => {
  it.each([
    [{ count: 113, closed: false, countHidden: false, interestedCount: 5 }, 113, 5, ["113 ticket holders going", "5 say they’re going"]],
    [{ count: 0, closed: false, countHidden: true, interestedCount: 4 }, null, 4, ["4 say they’re going"]],
    [{ count: 0, closed: true, countHidden: false, interestedCount: 7 }, null, 7, ["7 say they’re going"]],
    [{ count: 12, closed: false, countHidden: false, interestedCount: null }, 12, null, ["12 going"]],
    [{ count: 1204, closed: false, countHidden: false }, 1204, null, ["1,204 going"]],
    [{ count: 0, closed: false, countHidden: true, interestedCount: null }, null, null, ["Who’s going?"]],
    [{ count: 0, closed: true, countHidden: false, interestedCount: null }, null, null, ["Who’s going?"]],
    // Never a number from a broken answer.
    [{ count: 1.5, closed: false, countHidden: false, interestedCount: -2 }, null, null, ["Who’s going?"]],
  ])("%j", (summary, going, saying, lines) => {
    // The list opens whenever Who's Going is on, whatever its count.
    expect(shownGoingCounts(summary)).toEqual({ going, saying, ...(summary.closed ? {} : { list: true }) });
    expect(goingRowLines({ going, saying }, false)).toEqual(lines);
  });
});

describe("which going a Sheltüh-ticketed event's button changes", () => {
  it("a ticket holder with a profile: Who's Going, going there or not", () => {
    expect(sheltuhMine({ going: true, eligible: true, hasProfile: true }, null)).toEqual({ going: true, canSet: true, via: "whos", blocked: null });
    expect(sheltuhMine({ going: false, eligible: true, hasProfile: true }, { interested: true, open: true })).toEqual({ going: false, canSet: true, via: "whos", blocked: null });
  });

  it("anyone else: the ticketless interest, while it's open", () => {
    expect(sheltuhMine(NO_TICKET, { interested: false, open: true })).toEqual({ going: false, canSet: true, via: "interest", blocked: "ticket" });
    expect(sheltuhMine(NO_TICKET, { interested: true, open: true })).toEqual({ going: true, canSet: true, via: "interest", blocked: "ticket" });
    expect(sheltuhMine({ going: false, eligible: true, hasProfile: false }, { interested: false, open: true })).toMatchObject({ via: "interest", blocked: "profile" });
  });

  it("no interest to offer (closed, or not readable): nothing to press, as before", () => {
    expect(sheltuhMine(NO_TICKET, { interested: false, open: false })).toEqual({ going: false, canSet: false, via: "whos", blocked: "ticket" });
    expect(sheltuhMine(NO_TICKET, null)).toEqual({ going: false, canSet: false, via: "whos", blocked: "ticket" });
  });
});

describe("the going calls", () => {
  it("reads Who's Going and the interest together; a missing interest route is no interest", async () => {
    const api = fakeApi((path) => {
      if (path === `/events/${ID}/going/me`) return NO_TICKET;
      throw new ApiError(404, "Not found.");
    });
    await expect(getMyGoing(api, SHELTUH)).resolves.toMatchObject({ canSet: false });
    expect(api.calls.map((call) => call.path).sort()).toEqual([`/events/${ID}/going/me`, `/events/${ID}/interested/me`]);
  });

  it("says I'm going without a ticket with PUT …/interested/me and undoes it with DELETE, reading Who's Going after", async () => {
    let interested = false;
    const api = fakeApi((path, options) => {
      if (path === `/events/${ID}/going/me`) return NO_TICKET;
      if (path === `/events/${ID}/interested/me`) {
        if (options.method === "PUT") interested = true;
        if (options.method === "DELETE") interested = false;
        return { interested, open: true };
      }
      throw new Error(`unexpected ${path}`);
    });
    await expect(setMyGoing(api, SHELTUH, true, "interest")).resolves.toMatchObject({ going: true, via: "interest" });
    await expect(setMyGoing(api, SHELTUH, false, "interest")).resolves.toMatchObject({ going: false, via: "interest" });
    expect(api.calls.map((call) => `${call.options.method ?? "GET"} ${call.path}`)).toEqual([
      `PUT /events/${ID}/interested/me`,
      `GET /events/${ID}/going/me`,
      `DELETE /events/${ID}/interested/me`,
      `GET /events/${ID}/going/me`,
    ]);
  });

  it("a change that saved stays saved when the read after it fails; only the change itself can fail", async () => {
    const api = fakeApi((path, options) => {
      if (path === `/events/${ID}/going/me`) throw new ApiError(500, "Server error.");
      return { interested: options.method === "PUT", open: true };
    });
    const known = { going: false, canSet: true, via: "interest", blocked: "profile", ticketName: "Mia" } as const;
    await expect(setMyGoing(api, SHELTUH, true, "interest", known)).resolves.toEqual({ ...known, going: true });
    await expect(setMyGoing(api, SHELTUH, false, "interest", { ...known, going: true })).resolves.toEqual(known);
    await expect(setMyGoing(api, SHELTUH, true, "interest")).resolves.toEqual({ going: true, canSet: true, via: "interest", blocked: null });
    // Who's Going, with the interest unread after it.
    const whos = fakeApi((path) => {
      if (path.endsWith("/interested/me")) throw new ApiError(500, "Server error.");
      return { going: true, eligible: true, hasProfile: true };
    });
    await expect(setMyGoing(whos, SHELTUH, true, "whos")).resolves.toMatchObject({ going: true, via: "whos" });
    const refused = fakeApi(() => {
      throw new ApiError(429, "Too many requests.");
    });
    await expect(setMyGoing(refused, SHELTUH, true, "interest", known)).rejects.toMatchObject({ status: 429 });
  });

  it("an event sold elsewhere is always its external going, whatever the press says", async () => {
    const api = fakeApi(() => ({ going: true, open: true }));
    await setMyGoing(api, EXTERNAL, true, "interest");
    expect(api.calls.map((call) => call.path)).toEqual([`/events/${ID}/external-going/me`]);
  });

  it("a Sheltüh-ticketed event never sends the external going", async () => {
    const api = fakeApi((path) => (path.endsWith("/interested/me") ? { interested: true, open: true } : NO_TICKET));
    await setMyGoing(api, SHELTUH, true, "external");
    expect(api.calls.some((call) => call.path.includes("external-going"))).toBe(false);
  });
});

describe("what a refused going says", () => {
  it.each([
    [new ApiError(401, "Sign in again."), "interest", GOING_SIGN_IN],
    [new SignedOutError(), "interest", GOING_SIGN_IN],
    [new ApiError(403, "Verify your email."), "interest", null],
    [new ApiError(409, "Ended.", undefined, { code: "ended" }), "interest", GOING_ENDED],
    [new ApiError(409, "Elsewhere.", undefined, { code: "external" }), "interest", GOING_EXTERNAL],
    [new ApiError(409, "Create a profile before you show that you're going."), "whos", GOING_NEEDS_PROFILE],
    [new ApiError(429, "Too many requests."), "interest", GOING_TOO_MANY],
    [new ApiError(500, "Server error."), "interest", GOING_FAILED],
    [new Error("boom"), "external", GOING_FAILED],
  ] as const)("%s (%s) → %s", (failure, via, expected) => {
    expect(goingFailureText(failure, via)).toBe(expected);
  });
});

describe("general admission holds: remaining 0 without soldOut", () => {
  const held = adaptPublicEvent(publicEvent(1, { ticketTypes: [ticket({ id: "t1", name: "Early", remaining: 0, soldOut: false })] })).ticketTypes;
  const [heldTicket] = held;
  if (!heldTicket) throw new Error("expected a ticket type");

  it("is held, not sold out (and sold out stays sold out)", () => {
    expect(ticketsHeld(heldTicket)).toBe(true);
    expect(ticketsHeld({ remaining: 0, soldOut: true })).toBe(false);
    expect(ticketsHeld({ remaining: 3, soldOut: false })).toBe(false);
    expect(ticketsHeld({ soldOut: false })).toBe(false);
  });

  it("its panel row says the rest are in other people's baskets, with no stepper; nothing is chosen for it", () => {
    expect(panelRow(heldTicket, held)).toMatchObject({ availability: "held", status: TICKETS_IN_BASKETS });
    expect(isOnSale(heldTicket)).toBe(false);
    expect(initialQuantities(held, true)).toEqual({});
  });

  it("beside the seats, a held standing tier takes none and says why", () => {
    expect(gaCap({ byId: new Map(), tierById: new Map(), gaTiers: [] }, heldTicket, [], {})).toEqual({ cap: 0, reason: TICKETS_IN_BASKETS });
  });
});
