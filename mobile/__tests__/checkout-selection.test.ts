import {
  checkoutButton,
  checkoutSelection,
  clampQuantities,
  feeInclusionLine,
  initialQuantities,
  loweredWords,
  orderWords,
  quantityWords,
  selectionLimit,
  selectionTotals,
  stepTo,
  totalWords,
} from "~/fan/checkout/selection";
import { adaptPublicEvent, FREE_TICKETS_LIMIT_TEXT, MAX_QUANTITY_PER_TYPE, type PublicTicketType, type TicketType } from "~/shared";
import { publicEvent, ticket } from "./fan-fixtures";

/** The event's ticket types as the app holds them (adapted from the API's). */
function types(...tickets: PublicTicketType[]): TicketType[] {
  return adaptPublicEvent(publicEvent(1, { ticketTypes: tickets })).ticketTypes;
}

function only(ticketTypes: TicketType[], id: string): TicketType {
  const found = ticketTypes.find((type) => type.id === id);
  if (!found) throw new Error(`no ticket type ${id}`);
  return found;
}

describe("the buy panel's selection", () => {
  describe("where it starts (P1)", () => {
    it("starts the only type on sale at 1", () => {
      expect(initialQuantities(types(ticket({ id: "a" })))).toEqual({ a: 1 });
    });

    it("counts only types on sale: sold out and waiting ones aside", () => {
      const ticketTypes = types(
        ticket({ id: "a", soldOut: true }),
        ticket({ id: "b" }),
        ticket({ id: "c", opensAfter: { ticketTypeId: "b", name: "Early" } }),
      );
      expect(initialQuantities(ticketTypes)).toEqual({ b: 1 });
    });

    it("starts at nothing with two or more on sale, or when preselecting is off", () => {
      expect(initialQuantities(types(ticket({ id: "a" }), ticket({ id: "b" })))).toEqual({});
      expect(initialQuantities(types(ticket({ id: "a" })), false)).toEqual({});
    });

    it("never starts a seated type", () => {
      expect(initialQuantities(types(ticket({ id: "a", seated: true })))).toEqual({});
    });
  });

  describe("limits (the shared stepperLimit)", () => {
    it("holds a paid type to 8 per booking, or what's left", () => {
      const ticketTypes = types(ticket({ id: "a" }), ticket({ id: "b", remaining: 3 }));
      expect(selectionLimit(only(ticketTypes, "a"), ticketTypes, {})).toEqual({ cap: MAX_QUANTITY_PER_TYPE, reason: "Up to 8 per booking." });
      expect(selectionLimit(only(ticketTypes, "b"), ticketTypes, {})).toEqual({ cap: 3, reason: "Only 3 left." });
    });

    it("counts a group ticket in groups, up to 20 people", () => {
      const ticketTypes = types(ticket({ id: "g", admits: 4, quantityAvailable: 40 }));
      expect(selectionLimit(only(ticketTypes, "g"), ticketTypes, {}).cap).toBe(5);
    });

    it("holds free tickets to 4 across every free type", () => {
      const ticketTypes = types(ticket({ id: "a", priceCents: 0 }), ticket({ id: "b", priceCents: 0 }), ticket({ id: "p" }));
      expect(selectionLimit(only(ticketTypes, "b"), ticketTypes, { a: 3, p: 2 })).toEqual({ cap: 1, reason: FREE_TICKETS_LIMIT_TEXT });
      expect(selectionLimit(only(ticketTypes, "p"), ticketTypes, { a: 4 }).cap).toBe(MAX_QUANTITY_PER_TYPE);
    });

    it("holds none of a type that isn't on sale", () => {
      const ticketTypes = types(ticket({ id: "a", soldOut: true }), ticket({ id: "b", opensAfter: { ticketTypeId: "a", name: "Early" } }));
      expect(selectionLimit(only(ticketTypes, "a"), ticketTypes, {})).toEqual({ cap: 0, reason: "Sold out." });
      expect(selectionLimit(only(ticketTypes, "b"), ticketTypes, {})).toEqual({ cap: 0, reason: "Opens after Early." });
    });
  });

  describe("money (lib/fees.ts)", () => {
    it("totals each line's all-inclusive price, the fee stated once", () => {
      // A$23 → A$24.88; A$30 → A$32.30; a free one adds nothing.
      const ticketTypes = types(ticket({ id: "a" }), ticket({ id: "b", priceCents: 3000 }), ticket({ id: "f", priceCents: 0 }));
      const totals = selectionTotals(ticketTypes, { a: 2, b: 1, f: 1 });
      expect(totals).toEqual({ subtotalCents: 7600, buyerFeeCents: 606, totalCents: 8206, people: 4 });
      expect(feeInclusionLine(totals)).toBe("Includes A$6.06 in booking fees.");
      // The app's own checkout: the total is the button.
      expect(checkoutButton(ticketTypes, { a: 2, b: 1, f: 1 }, false)).toEqual({
        label: "Checkout · A$82.06",
        hint: "Includes A$6.06 in booking fees. Opens checkout",
      });
      // While Checkout opens the web's (where the buyer chooses again): plain "Checkout", no total to carry over.
      expect(checkoutButton(ticketTypes, { a: 2, b: 1, f: 1 }, true)).toEqual({
        label: "Checkout",
        hint: "Includes A$6.06 in booking fees. Opens checkout in a browser",
      });
    });

    it("says no booking fee when the host pays it, and Free for a free order", () => {
      const ticketTypes = types(ticket({ id: "a", feePolicy: "organiser-absorbs" }), ticket({ id: "f", priceCents: 0 }));
      expect(checkoutButton(ticketTypes, { a: 2 }, false)).toEqual({ label: "Checkout · A$46.00", hint: "No booking fee. Opens checkout" });
      expect(checkoutButton(ticketTypes, { f: 2 }, false)).toEqual({ label: "Checkout · Free", hint: "No booking fee. Opens checkout" });
      expect(checkoutButton(ticketTypes, { f: 2 }, true)).toEqual({ label: "Checkout", hint: "No booking fee. Opens checkout in a browser" });
      expect(checkoutButton(ticketTypes, {}, false)).toEqual({ label: "Checkout", hint: "Choose tickets first" });
      expect(checkoutButton(ticketTypes, {}, true)).toEqual({ label: "Checkout", hint: "Choose tickets first" });
    });

    it("counts a group's people", () => {
      const ticketTypes = types(ticket({ id: "g", priceCents: 8000, admits: 4, quantityAvailable: 40 }));
      expect(selectionTotals(ticketTypes, { g: 2 })).toMatchObject({ totalCents: 17060, people: 8 });
    });
  });

  describe("words (the web selector's, §7.1)", () => {
    const ticketTypes = types(
      ticket({ id: "a", name: "Early" }),
      ticket({ id: "g", name: "Group of 4", priceCents: 8000, admits: 4, quantityAvailable: 40 }),
      ticket({ id: "l", name: "Last", remaining: 2 }),
    );

    it("says a count, a group's as groups", () => {
      expect(quantityWords(only(ticketTypes, "a"), 2)).toBe("2");
      expect(quantityWords(only(ticketTypes, "g"), 1)).toBe("1 group");
      expect(quantityWords(only(ticketTypes, "g"), 2)).toBe("2 groups");
      expect(orderWords(ticketTypes, { a: 1, g: 2 })).toBe("Early × 1, Group of 4 × 2 groups");
    });

    it("says the total with the fee, without one, or Free", () => {
      expect(totalWords({ subtotalCents: 4600, buyerFeeCents: 376, totalCents: 4976 })).toBe("Total A$49.76 incl. booking fees.");
      expect(totalWords({ subtotalCents: 5000, buyerFeeCents: 0, totalCents: 5000 })).toBe("Total A$50 incl. booking fees.");
      expect(totalWords({ subtotalCents: 0, buyerFeeCents: 0, totalCents: 0 })).toBe("Total: Free.");
    });

    it("says one type's new count and the total", () => {
      expect(stepTo(only(ticketTypes, "a"), ticketTypes, {}, 1)).toEqual({ quantities: { a: 1 }, announcement: "Early: 1. Total A$24.88 incl. booking fees." });
    });

    it("says what changed and what the order holds with several types", () => {
      expect(stepTo(only(ticketTypes, "g"), ticketTypes, { a: 1 }, 1).announcement).toBe(
        "Added 1 Group of 4. Your order: Early × 1, Group of 4 × 1 group. Total A$110.18 incl. booking fees.",
      );
      expect(stepTo(only(ticketTypes, "a"), ticketTypes, { a: 2, g: 1 }, 1).announcement).toBe(
        "Removed 1 Early. Your order: Early × 1, Group of 4 × 1 group. Total A$110.18 incl. booking fees.",
      );
    });

    it("says when nothing is chosen any more", () => {
      expect(stepTo(only(ticketTypes, "a"), ticketTypes, { a: 1 }, 0)).toEqual({ quantities: {}, announcement: "Early: 0. No tickets chosen." });
    });

    it("adds the reason when a press reaches the cap, and says only the reason at it", () => {
      expect(stepTo(only(ticketTypes, "l"), ticketTypes, { l: 1 }, 2).announcement).toBe("Last: 2. Total A$49.76 incl. booking fees. Only 2 left.");
      expect(stepTo(only(ticketTypes, "l"), ticketTypes, { l: 2 }, 3)).toEqual({ quantities: null, announcement: "Last: 2. Only 2 left." });
      expect(stepTo(only(ticketTypes, "a"), ticketTypes, {}, -1)).toEqual({ quantities: null, announcement: "Early: 0." });
    });
  });

  describe("a reload", () => {
    it("lowers a count to its new cap and says why", () => {
      const ticketTypes = types(ticket({ id: "a", name: "Early", remaining: 3 }), ticket({ id: "b", name: "Door" }));
      const { quantities, lowered } = clampQuantities(ticketTypes, { a: 5, b: 2 });
      expect(quantities).toEqual({ a: 3, b: 2 });
      expect(lowered.map(loweredWords)).toEqual(["Early: now 3. Only 3 left."]);
    });

    it("drops a type that sold out, and quietly one that's gone", () => {
      const ticketTypes = types(ticket({ id: "a", name: "Early", soldOut: true }));
      const { quantities, lowered } = clampQuantities(ticketTypes, { a: 2, gone: 1 });
      expect(quantities).toEqual({});
      expect(lowered.map(loweredWords)).toEqual(["Early: now 0. Sold out."]);
    });

    it("holds free tickets to the cap in the event's order", () => {
      const ticketTypes = types(ticket({ id: "a", name: "Entry", priceCents: 0 }), ticket({ id: "b", name: "Friend", priceCents: 0 }));
      const { quantities, lowered } = clampQuantities(ticketTypes, { a: 3, b: 3 });
      expect(quantities).toEqual({ a: 3, b: 1 });
      expect(lowered.map(loweredWords)).toEqual([`Friend: now 1. ${FREE_TICKETS_LIMIT_TEXT}`]);
    });
  });

  it("hands on the chosen types alone, never a price", () => {
    expect(checkoutSelection("e1", { a: 2, b: 0 })).toEqual({ eventId: "e1", quantities: { a: 2 } });
  });
});
