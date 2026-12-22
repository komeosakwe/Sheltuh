import { checkoutDraft, checkoutOpened, draftFigures, draftLines, draftSeats, isEmptyDraft, openNativeCheckout, MAX_SEATS, OPEN_GUARD_MS } from "~/fan/checkout/checkout-draft";
import { adaptPublicEvent, calculateOrderSummary } from "~/shared";
import { publicEvent, ticket } from "./fan-fixtures";
import { siteUrl } from "~/ui/legal";

const EVENT = adaptPublicEvent(
  publicEvent(1, {
    title: "Neon Static",
    ticketTypes: [ticket({ id: "t1", name: "Early", priceCents: 2300 }), ticket({ id: "t2", name: "Door", priceCents: 3000 }), ticket({ id: "f1", name: "Free", priceCents: 0 })],
  }),
);

beforeEach(() => checkoutDraft.clear());

describe("openNativeCheckout", () => {
  it("a double tap opens one checkout: the second press does nothing until the screen is up, the draft's dropped or time passes", async () => {
    const push = jest.fn();
    await Promise.all([
      openNativeCheckout({ push }, EVENT, { eventId: EVENT.id, quantities: { t1: 2 } }),
      openNativeCheckout({ push }, EVENT, { eventId: EVENT.id, quantities: { t2: 1 } }),
    ]);
    expect(push).toHaveBeenCalledTimes(1);
    expect(checkoutDraft.get()?.quantities).toEqual({ t1: 2 });
    // The screen is up: Checkout opens again (after it's closed).
    checkoutOpened();
    await openNativeCheckout({ push }, EVENT, { eventId: EVENT.id, quantities: { t2: 1 } });
    expect(push).toHaveBeenCalledTimes(2);
    // Closed (the draft dropped): again.
    checkoutDraft.clear();
    await openNativeCheckout({ push }, EVENT, { eventId: EVENT.id, quantities: { t1: 1 } });
    expect(push).toHaveBeenCalledTimes(3);
    // The screen never came: Checkout works again once OPEN_GUARD_MS have gone.
    const now = jest.spyOn(Date, "now").mockReturnValue(Date.now() + OPEN_GUARD_MS);
    try {
      await openNativeCheckout({ push }, EVENT, { eventId: EVENT.id, quantities: { t1: 1 } });
      expect(push).toHaveBeenCalledTimes(4);
    } finally {
      now.mockRestore();
    }
  });

  it("keeps the chosen counts (never a price), the tracking code and the web fallback, then opens /checkout", async () => {
    const push = jest.fn();
    await openNativeCheckout({ push }, EVENT, { eventId: EVENT.id, quantities: { t1: 2, t2: 0 } }, "k7m2qx");
    expect(push).toHaveBeenCalledWith("/checkout");
    const draft = checkoutDraft.get();
    expect(draft?.quantities).toEqual({ t1: 2 });
    expect(draft?.trackingCode).toBe("k7m2qx");
    expect(draft?.seats).toBeUndefined();
    expect(draft?.webCheckoutUrl).toBe(`${siteUrl("")}/events/event-1?ref=k7m2qx#tickets`);
    expect(draftLines(draft!)).toEqual([{ ticketTypeId: "t1", quantity: 2 }]);
  });

  it("without a tracking code: no ref on the fallback", async () => {
    await openNativeCheckout({ push: jest.fn() }, EVENT, { eventId: EVENT.id, quantities: { t1: 1 } });
    expect(checkoutDraft.get()?.webCheckoutUrl).toBe(`${siteUrl("")}/events/event-1#tickets`);
    expect(checkoutDraft.get()).not.toHaveProperty("trackingCode");
  });

  it("hands seats on as CheckoutSeatsInput, at most 10, and drops an empty seat list", async () => {
    const seats = Array.from({ length: 12 }, (_, i) => ({ seatId: `s${i}`, ticketTypeId: "t2" }));
    await openNativeCheckout({ push: jest.fn() }, EVENT, { eventId: EVENT.id, quantities: {}, seats: { mapVersion: 7, seats } });
    const draft = checkoutDraft.get()!;
    expect(draftSeats(draft)).toEqual({ mapVersion: 7, seatIds: seats.slice(0, MAX_SEATS).map((seat) => seat.seatId) });
    expect(draftLines(draft)).toEqual([]);

    // The first checkout's screen came up (and closed): another opens.
    checkoutOpened();
    await openNativeCheckout({ push: jest.fn() }, EVENT, { eventId: EVENT.id, quantities: { t1: 1 }, seats: { mapVersion: 7, seats: [] } });
    expect(checkoutDraft.get()).not.toHaveProperty("seats");
  });
});

describe("draftFigures (before the server answers)", () => {
  it("are the shared lib/fees.ts figures the panel shows", async () => {
    await openNativeCheckout({ push: jest.fn() }, EVENT, { eventId: EVENT.id, quantities: { t1: 2, t2: 1 } });
    const figures = draftFigures(checkoutDraft.get()!);
    const early = calculateOrderSummary(2300, 2, "buyer-pays");
    const door = calculateOrderSummary(3000, 1, "buyer-pays");
    expect(figures.lines.map((line) => [line.name, line.quantity, line.lineTotalCents])).toEqual([
      ["Early", 2, early.totalCents],
      ["Door", 1, door.totalCents],
    ]);
    expect(figures.totalCents).toBe(early.totalCents + door.totalCents);
    expect(figures.buyerFeeCents).toBe(early.buyerFeeCents + door.buyerFeeCents);
    // A$23 buyer-pays: 6% + A$0.50 → A$24.88 each.
    expect(figures.lines[0]?.unitTotalCents).toBe(2488);
  });

  it("count seats by tier, with their labels", async () => {
    await openNativeCheckout({ push: jest.fn() }, EVENT, {
      eventId: EVENT.id,
      quantities: {},
      seats: { mapVersion: 1, seats: [{ seatId: "a", ticketTypeId: "t2", label: "Row F · Seat 12" }, { seatId: "b", ticketTypeId: "t2" }] },
    });
    const [line] = draftFigures(checkoutDraft.get()!).lines;
    expect(line).toMatchObject({ key: "t2", quantity: 2, seats: ["Row F · Seat 12"] });
  });

  it("free tickets cost nothing and carry no fee", async () => {
    await openNativeCheckout({ push: jest.fn() }, EVENT, { eventId: EVENT.id, quantities: { f1: 3 } });
    expect(draftFigures(checkoutDraft.get()!)).toMatchObject({ totalCents: 0, buyerFeeCents: 0 });
  });

  it("an empty draft is empty", async () => {
    await openNativeCheckout({ push: jest.fn() }, EVENT, { eventId: EVENT.id, quantities: { t1: 0 } });
    expect(isEmptyDraft(checkoutDraft.get()!)).toBe(true);
  });
});
