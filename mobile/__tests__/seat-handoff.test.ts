import { ApiError } from "~/api/client";
import { checkoutBody } from "~/api/checkout";
import { getSeatAvailability, getSeatMap } from "~/api/seating";
import {
  BUSY_MESSAGE,
  CLIENT_BUSY_MESSAGE,
  EXPIRED_MESSAGE,
  MAP_CHANGED_MESSAGE,
  RELEASE_FAILED_MESSAGE,
  RELEASED_MESSAGE,
  returnMessage,
  seatCheckout,
  seatCheckoutRequest,
  seatReturnFromError,
} from "~/fan/seats/handoff";
import { buildSeatModel } from "~/fan/seats/model";
import { fakeApi } from "./fan-fixtures";
import { availability, MAP_VERSION, seatedEvent, SEATED_ID, seatMapRecord } from "./seat-fixtures";

const model = (ga = false) => buildSeatModel(SEATED_ID, seatMapRecord(), seatedEvent({}, { ga }).ticketTypes);

afterEach(() => seatCheckout.clearAll());

describe("the hand-off to checkout", () => {
  it("carries the map version and the seat ids in map order, and no price", () => {
    const request = seatCheckoutRequest(model(), "event-7", ["BX1", "B2", "A3"], {});
    expect(request.eventId).toBe(SEATED_ID);
    expect(request.slug).toBe("event-7");
    expect(request.seats).toEqual({ mapVersion: MAP_VERSION, seatIds: ["A3", "B2", "BX1"] });
    expect(request.lineItems).toEqual([]);
    expect(request.seatLines.map((line) => [line.line, line.spoken])).toEqual([
      ["Box A · Seat 1", "Box A, Seat 1"],
      ["Stalls · Row A · Seat 3", "Stalls, Row A, Seat 3"],
      ["Stalls · Row B · Seat 2", "Stalls, Row B, Seat 2"],
    ]);
    expect(JSON.stringify(request)).not.toMatch(/price|cents|total/i);
  });

  it("adds a mixed event's general admission lines above 0 only", () => {
    const request = seatCheckoutRequest(model(true), "event-7", ["B1"], { ga: 2, gone: 3 });
    expect(request.lineItems).toEqual([{ ticketTypeId: "ga", quantity: 2 }]);
    expect(seatCheckoutRequest(model(true), "event-7", ["B1"], { ga: 0 }).lineItems).toEqual([]);
  });

  it("drops ids that aren't on the map", () => {
    expect(seatCheckoutRequest(model(), "event-7", ["B1", "nope"], {}).seats.seatIds).toEqual(["B1"]);
  });

  it("goes into the checkout's body exactly as the API reads it", () => {
    const request = seatCheckoutRequest(model(true), "event-7", ["B2", "B1"], { ga: 1 });
    const body = checkoutBody({ seats: request.seats, lineItems: request.lineItems, buyerEmail: "fan@example.com", buyerName: "Fan" });
    expect(body).toEqual({
      seats: { mapVersion: MAP_VERSION, seatIds: ["B1", "B2"] },
      lineItems: [{ ticketTypeId: "ga", quantity: 1 }],
      buyerEmail: "fan@example.com",
      buyerName: "Fan",
      paymentUi: "payment_sheet",
    });
    // A seats-only order sends no empty lineItems (the API reads seats alone).
    const seatsOnly = checkoutBody({ seats: request.seats, lineItems: [], buyerEmail: "fan@example.com", buyerName: "Fan" });
    expect(seatsOnly).not.toHaveProperty("lineItems");
  });

  it("keeps the request in memory for the checkout, and hands the outcome back once", () => {
    const request = seatCheckoutRequest(model(), "event-7", ["B1"], {});
    seatCheckout.put(request);
    expect(seatCheckout.get(SEATED_ID)).toBe(request);
    seatCheckout.keep(SEATED_ID, { mapVersion: MAP_VERSION, selectedIds: ["B1"], gaQuantities: {} });
    seatCheckout.finish(SEATED_ID, { kind: "expired" });
    expect(seatCheckout.get(SEATED_ID)).toBeUndefined();
    expect(seatCheckout.kept(SEATED_ID)?.selectedIds).toEqual(["B1"]);
    expect(seatCheckout.takeReturn(SEATED_ID)).toEqual({ kind: "expired" });
    expect(seatCheckout.takeReturn(SEATED_ID)).toBeUndefined();
    seatCheckout.finish(SEATED_ID, { kind: "done" });
    expect(seatCheckout.kept(SEATED_ID)).toBeUndefined();
  });
});

describe("what the checkout hands back", () => {
  it("reads the seated checkout's refusals", () => {
    const taken = new ApiError(409, "Some seats were taken.", { seats: "x" }, { code: "seats_unavailable", seatIds: ["B1", 3] });
    expect(seatReturnFromError(taken)).toEqual({ kind: "seats_taken", seatIds: ["B1"] });
    const changed = new ApiError(409, "The seat map has changed.", { seatMapVersion: "x" }, { code: "seat_map_changed" });
    expect(seatReturnFromError(changed)).toEqual({ kind: "map_changed" });
    expect(seatReturnFromError(new ApiError(429, "Busy.", undefined, { code: "hold_cap", seatIds: [] }))).toEqual({ kind: "busy", code: "hold_cap" });
    expect(seatReturnFromError(new ApiError(429, "Busy.", undefined, { code: "client_rate_limited" }))).toEqual({ kind: "busy", code: "client_rate_limited" });
    expect(seatReturnFromError(new ApiError(400, "Name.", { buyerName: "x" }))).toBeNull();
    expect(seatReturnFromError(new Error("x"))).toBeNull();
  });

  it("says how each ended, and whether the buyer was charged", () => {
    const m = model();
    expect(returnMessage({ kind: "busy", code: "rate_limited" }, m, [])).toEqual({ text: BUSY_MESSAGE, alert: true });
    expect(returnMessage({ kind: "busy", code: "client_rate_limited" }, m, [])).toEqual({ text: CLIENT_BUSY_MESSAGE, alert: true });
    expect(returnMessage({ kind: "map_changed" }, m, [])).toEqual({ text: MAP_CHANGED_MESSAGE, alert: true });
    expect(returnMessage({ kind: "released" }, m, [])).toEqual({ text: RELEASED_MESSAGE, alert: false });
    expect(returnMessage({ kind: "expired" }, m, [])).toEqual({ text: EXPIRED_MESSAGE, alert: true });
    expect(returnMessage({ kind: "release_failed" }, m, [])).toEqual({ text: RELEASE_FAILED_MESSAGE, alert: true });
    expect(returnMessage({ kind: "done" }, m, [])).toBeNull();
    for (const text of [RELEASED_MESSAGE, EXPIRED_MESSAGE, RELEASE_FAILED_MESSAGE]) expect(text).toMatch(/You weren’t charged\./);
    expect(EXPIRED_MESSAGE).toMatch(/^Your 15 minutes to pay ran out/);
    expect(RELEASE_FAILED_MESSAGE).toMatch(/within 20 minutes/);
    expect(returnMessage({ kind: "seats_taken", seatIds: ["B1"] }, m, ["B1", "B2"])?.text).toMatch(/^Some seats were taken/);
  });
});

describe("the seating reads", () => {
  it("asks for the map at the event's version and availability, with no token", async () => {
    const api = fakeApi((path) => (path.includes("seat-map") ? seatMapRecord() : availability([])));
    await getSeatMap(api, SEATED_ID, MAP_VERSION);
    await getSeatAvailability(api, SEATED_ID);
    expect(api.calls.map((call) => [call.path, call.options.auth])).toEqual([
      [`/events/${SEATED_ID}/seat-map?v=${MAP_VERSION}`, false],
      [`/events/${SEATED_ID}/seat-availability`, false],
    ]);
  });

  it("never puts an id that isn't one in a path", async () => {
    const api = fakeApi(() => undefined);
    await expect(getSeatMap(api, "../admin", 1)).rejects.toMatchObject({ status: 404 });
    await expect(getSeatAvailability(api, "x")).rejects.toMatchObject({ status: 404 });
    expect(api.calls).toEqual([]);
  });
});
