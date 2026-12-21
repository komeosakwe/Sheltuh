import { checkoutBody } from "~/api/checkout";
import { checkoutDraft, draftFigures, draftLines, draftSeats, openNativeCheckout } from "~/fan/checkout/checkout-draft";
import { seatPickerLook } from "~/fan/seats/options";
import { seatCheckoutRequest, seatDraftSelection, seatReturnFromCancel, seatReturnFromOutcome } from "~/fan/seats/handoff";
import { buildSeatModel } from "~/fan/seats/model";
import type { CustomerOrder } from "~/shared";
import { MAP_VERSION, seatedEvent, SEATED_ID, seatMapRecord } from "./seat-fixtures";

/**
 * The seat picker's request → the native checkout's draft → POST …/checkout's body (src/fan/seats/handoff.ts
 * seatDraftSelection): the server's createSeatedCheckout reads `seats: {mapVersion, seatIds}` and `lineItems`.
 */
const event = (ga = false) => seatedEvent({}, { ga });
const model = (ga = false) => buildSeatModel(SEATED_ID, seatMapRecord(), event(ga).ticketTypes);

afterEach(() => checkoutDraft.clear());

describe("the seat picker → native checkout adapter", () => {
  it("ships with Continue opening the native checkout", () => {
    expect(seatPickerLook.continueOpensWeb).toBe(false);
  });

  it("turns the picker's request into the checkout's seats, each with its tier and its line, in map order", () => {
    const request = seatCheckoutRequest(model(), "event-7", ["BX1", "B2", "A3"], {});
    expect(seatDraftSelection(request)).toEqual({
      eventId: SEATED_ID,
      quantities: {},
      seats: {
        mapVersion: MAP_VERSION,
        seats: [
          { seatId: "A3", ticketTypeId: "prem", label: "Stalls · Row A · Seat 3" },
          { seatId: "B2", ticketTypeId: "std", label: "Stalls · Row B · Seat 2" },
          { seatId: "BX1", ticketTypeId: "std", label: "Box A · Seat 1" },
        ],
      },
    });
  });

  it("sends exactly the request's seats and general admission (the server's createSeatedCheckout body)", async () => {
    const request = seatCheckoutRequest(model(true), "event-7", ["B2", "B1", "A4"], { ga: 2 });
    await openNativeCheckout({ push: jest.fn() }, event(true), seatDraftSelection(request), null);
    const draft = checkoutDraft.get();
    if (!draft) throw new Error("no draft");
    expect(draftSeats(draft)).toEqual(request.seats);
    expect(draftLines(draft)).toEqual(request.lineItems);
    expect(checkoutBody({ seats: draftSeats(draft), lineItems: draftLines(draft), buyerEmail: "fan@example.com", buyerName: "Fan" })).toEqual({
      seats: { mapVersion: MAP_VERSION, seatIds: ["A4", "B1", "B2"] },
      lineItems: [{ ticketTypeId: "ga", quantity: 2 }],
      buyerEmail: "fan@example.com",
      buyerName: "Fan",
      paymentUi: "payment_sheet",
    });
  });

  it("opens the checkout with the seats counted by tier and labelled in the summary, and no price sent", async () => {
    const push = jest.fn();
    const request = seatCheckoutRequest(model(), "event-7", ["A3", "B1", "B2"], {});
    await openNativeCheckout({ push }, event(), seatDraftSelection(request), "abc234");
    expect(push).toHaveBeenCalledWith("/checkout");
    const draft = checkoutDraft.get();
    if (!draft) throw new Error("no draft");
    expect(draft.trackingCode).toBe("abc234");
    // The web's fallback for a seated event is its seat page.
    expect(draft.webCheckoutUrl).toMatch(/\/events\/event-7\/seats\?ref=abc234$/);
    const lines = draftFigures(draft).lines.map((line) => [line.name, line.quantity, line.seats]);
    expect(lines).toEqual([
      ["Standard", 2, ["Stalls · Row B · Seat 1", "Stalls · Row B · Seat 2"]],
      ["Premium", 1, ["Stalls · Row A · Seat 3"]],
    ]);
    expect(JSON.stringify(draft.seats)).not.toMatch(/price|cents|total/i);
  });
});

describe("how a seated checkout ends, for the picker", () => {
  const PAID = { status: "paid" } as CustomerOrder;

  it("from its outcome: tickets → done, time's up → expired, anything else nothing", () => {
    expect(seatReturnFromOutcome({ kind: "done", order: PAID })).toEqual({ kind: "done" });
    expect(seatReturnFromOutcome({ kind: "time_up" })).toEqual({ kind: "expired" });
    expect(seatReturnFromOutcome({ kind: "processing" })).toBeNull();
    expect(seatReturnFromOutcome({ kind: "sold_out", seated: true })).toBeNull();
    expect(seatReturnFromOutcome({ kind: "check_inbox", hours: 24 })).toBeNull();
  });

  it("from Close's cancel: released, paid → done, no answer → release_failed, processing nothing", () => {
    expect(seatReturnFromCancel({ status: "released", eventTitle: "x" })).toEqual({ kind: "released" });
    expect(seatReturnFromCancel({ status: "paid", eventTitle: "x" })).toEqual({ kind: "done" });
    expect(seatReturnFromCancel(null)).toEqual({ kind: "release_failed" });
    expect(seatReturnFromCancel({ status: "processing", eventTitle: "x" })).toBeNull();
  });
});
