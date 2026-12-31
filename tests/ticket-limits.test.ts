import { describe, expect, it } from "vitest";
import {
  FREE_TICKETS_LIMIT_TEXT,
  isLow,
  MAX_PEOPLE_PER_TYPE,
  MAX_QUANTITY_PER_TYPE,
  ownLimit,
  ownLimitHint,
  TICKETS_IN_BASKETS_TEXT,
  remainingUnits,
  stepperLimit,
  stillBookable,
  takenOutText,
} from "../lib/ticket-limits";
import type { TicketType } from "../lib/types";

const single: TicketType = { id: "ga", name: "General admission", priceCents: 3500, feePolicy: "buyer-pays", quantityAvailable: 100 };
const group: TicketType = { id: "grp", name: "Group of 4", priceCents: 12000, feePolicy: "buyer-pays", quantityAvailable: 40, admits: 4 };

describe("a single ticket's limits are unchanged", () => {
  it("caps at 8 per booking, and by what's left", () => {
    expect(ownLimit(single)).toBe(MAX_QUANTITY_PER_TYPE);
    expect(ownLimit({ ...single, quantityAvailable: 5 })).toBe(5);
    expect(ownLimit({ ...single, remaining: 3 })).toBe(3);
    expect(ownLimitHint({ ...single, remaining: 3 })).toBe("Only 3 left.");
    expect(ownLimitHint({ ...single, remaining: 9 })).toBe("Only 9 left. Up to 8 per booking.");
    expect(ownLimitHint(single)).toBe("Up to 8 per booking.");
    expect(isLow({ ...single, remaining: 3 })).toBe(true);
    expect(isLow(single)).toBe(false);
  });
});

describe("a ticket type whose last tickets are all in other people's checkouts", () => {
  it("says so (none can be booked now, but it isn't sold out), and a sold-out one is unchanged", () => {
    const held = { ...single, remaining: 0, soldOut: false };
    expect(ownLimit(held)).toBe(0);
    expect(isLow(held)).toBe(false);
    expect(ownLimitHint(held)).toBe(TICKETS_IN_BASKETS_TEXT);
    expect(ownLimitHint({ ...group, remaining: 0 })).toBe(TICKETS_IN_BASKETS_TEXT);
    expect(ownLimitHint({ ...single, remaining: 0, soldOut: true })).toBe("Up to 0 per booking.");
  });
});

describe("a group ticket's limits are in groups", () => {
  it("caps at 20 people: 5 groups of 4, 10 groups of 2 (but never over 8 tickets)", () => {
    expect(MAX_PEOPLE_PER_TYPE).toBe(20);
    expect(ownLimit(group)).toBe(5);
    expect(ownLimit({ ...group, admits: 2, quantityAvailable: 40 })).toBe(8);
    expect(ownLimit({ ...group, admits: 10, quantityAvailable: 40 })).toBe(2);
  });

  it("is also capped by the capacity and by what's left, in whole groups", () => {
    expect(ownLimit({ ...group, quantityAvailable: 8 })).toBe(2);
    expect(ownLimit({ ...group, remaining: 8 })).toBe(2);
    expect(ownLimit({ ...group, remaining: 4 })).toBe(1);
    expect(remainingUnits({ ...group, remaining: 8 })).toBe(2);
    expect(remainingUnits(group)).toBeUndefined();
  });

  it("caps at the groups left when the server sends 'remaining' above 10 people (12 left, groups of 4)", () => {
    expect(ownLimit({ ...group, remaining: 12 })).toBe(3);
    expect(ownLimitHint({ ...group, remaining: 12 })).toBe("Only 3 groups left.");
  });

  it("says what's left in groups", () => {
    expect(ownLimitHint({ ...group, remaining: 8 })).toBe("Only 2 groups left.");
    expect(ownLimitHint({ ...group, remaining: 4 })).toBe("Only 1 group left.");
    expect(ownLimitHint(group)).toBe("Up to 5 per booking.");
    expect(isLow({ ...group, remaining: 8 })).toBe(true);
    expect(isLow({ ...group, remaining: 0 })).toBe(false);
  });
});

describe("a stepper's limit (the web's ticket selector and the app's)", () => {
  const free: TicketType = { id: "free", name: "Free entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 100 };
  const kids: TicketType = { id: "kids", name: "Kids", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 100 };
  const types = [single, free, kids];

  it("is a paid type's own limit, whatever free tickets are chosen", () => {
    expect(stepperLimit(single, types, { free: 4 })).toEqual({ cap: 8, reason: "Up to 8 per booking." });
    expect(stepperLimit({ ...single, remaining: 3 }, types, {})).toEqual({ cap: 3, reason: "Only 3 left." });
  });

  it("caps free types at 4 in all, counting the other free types but not this one's own", () => {
    expect(FREE_TICKETS_LIMIT_TEXT).toBe("Up to 4 free tickets per booking.");
    expect(stepperLimit(free, types, {})).toEqual({ cap: 4, reason: FREE_TICKETS_LIMIT_TEXT });
    expect(stepperLimit(free, types, { free: 3 })).toEqual({ cap: 4, reason: FREE_TICKETS_LIMIT_TEXT });
    expect(stepperLimit(free, types, { kids: 3, ga: 5 })).toEqual({ cap: 1, reason: FREE_TICKETS_LIMIT_TEXT });
    expect(stepperLimit(kids, types, { free: 4 })).toEqual({ cap: 0, reason: FREE_TICKETS_LIMIT_TEXT });
  });

  it("is the free type's own limit when that's lower", () => {
    expect(stepperLimit({ ...free, remaining: 2 }, types, {})).toEqual({ cap: 2, reason: "Only 2 left." });
    expect(stepperLimit({ ...free, quantityAvailable: 4 }, types, {})).toEqual({ cap: 4, reason: "Up to 4 per booking." });
  });
});

describe("stillBookable (the event read again under a buyer's choice)", () => {
  const early: TicketType = { ...single, id: "early", name: "Early", soldOut: true };
  const late: TicketType = { ...single, id: "late", name: "Late", opensAfter: { ticketTypeId: "ga", name: "GA" } };

  it("takes out what has no stepper any more, by name, and nothing else", () => {
    const few = { ...single, remaining: 1 };
    expect(stillBookable([few, early, late], { [few.id]: 2, early: 1, late: 3 })).toEqual({ selection: { [few.id]: 2 }, gone: ["Early", "Late"] });
    expect(takenOutText(["Early"])).toBe("Early: no longer on sale, so it was taken out of your order.");
    expect(takenOutText(["Early", "Late"])).toBe("Early, Late: no longer on sale, so they were taken out of your order.");
  });

  it("nothing to take out: the same object, so nothing re-renders", () => {
    const selection = { [single.id]: 2, early: 0 };
    expect(stillBookable([single, early, late], selection).selection).toBe(selection);
  });
});
