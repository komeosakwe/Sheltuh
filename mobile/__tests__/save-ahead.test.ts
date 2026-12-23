import { act, renderHook, waitFor } from "@testing-library/react-native";
import { ApiError } from "~/api/client";
import type { EncryptedStorage } from "~/auth/encrypted-storage";
import { forgetSaveAheadPause, SAVE_AHEAD, saveTicketsAhead, ticketsAhead } from "~/fan/tickets/save-ahead";
import { createTicketsCache, TICKETS_CACHE_NAME } from "~/fan/tickets/tickets-cache";
import { useMyTickets } from "~/fan/tickets/useMyTickets";
import type { MyTicketItem, MyTicketOrderItem } from "~/shared";
import { fakeApi } from "./fan-fixtures";

const NOW = Date.parse("2026-12-12T00:00:00Z");
const DAY = 24 * 60 * 60_000;
const orderId = (n: number) => `ord_${String(n).padStart(32, "0")}`;
const TRANSFER = "44444444-4444-4444-8444-444444444444";

function item(n: number, inDays: number, extra: Partial<MyTicketOrderItem> = {}): MyTicketOrderItem {
  return {
    kind: "order", section: "upcoming", orderId: orderId(n), status: "paid", totalCents: 2300, ticketCount: 1, heldCount: 1, pendingCount: 0, checkedInCount: 0,
    eventTitle: `Event ${n}`, eventListed: true, eventStartsAt: new Date(NOW + inDays * DAY).toISOString(), ...extra,
  };
}
const received: MyTicketItem = {
  kind: "received", section: "upcoming", transferId: TRANSFER, reference: "#1A2B3C4D", status: "valid", fromName: "Sam", holderName: "Alex", acceptedAt: "2026-12-01T00:00:00Z",
  ticketTypeName: "Entry", eventTitle: "Sent on", eventListed: true, eventStartsAt: new Date(NOW + 1.5 * DAY).toISOString(),
};
const order = (code = "7KQM-2HXD") => ({ status: "paid", reference: "#7C1F2E0A", eventTitle: "Event", subtotalCents: 2150, buyerFeeCents: 150, totalCents: 2300, tickets: [{ ticketCode: code, ticketTypeName: "Entry" }] });

function memory() {
  const data = new Map<string, string>();
  const storage: EncryptedStorage = {
    getItem: async (name) => data.get(name) ?? null,
    setItem: async (name, value) => void data.set(name, value),
    removeItem: async (name) => void data.delete(name),
    wipe: async () => data.clear(),
  };
  return { data, cache: createTicketsCache(storage) };
}

describe("saving tickets ahead for a door with no signal", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    forgetSaveAheadPause();
  });
  afterEach(() => jest.useRealTimers());

  it("picks the held tickets of events within 7 days, soonest first, 5 at most", () => {
    const list = [item(1, 6.9), item(2, 7.1), item(3, 1), received, item(4, 2, { heldCount: 0 }), item(5, 2, { status: "refunded" }), item(6, -0.1), item(7, 2, { section: "past" }), item(8, 1, { eventStartsAt: undefined })];
    expect(ticketsAhead(list, NOW).map((one) => (one.kind === "order" ? one.orderId : one.transferId))).toEqual([orderId(6), orderId(3), TRANSFER, orderId(1)]);
    expect(ticketsAhead([1, 2, 3, 4, 5, 6, 7].map((n) => item(n, n * 0.5)), NOW)).toHaveLength(SAVE_AHEAD.most);
  });

  it("saves each ticket's code, one request at a time, and asks for none again within the hour", async () => {
    const { cache } = memory();
    let out = 0;
    let most = 0;
    const api = fakeApi(async (path) => {
      most = Math.max(most, (out += 1));
      await Promise.resolve();
      out -= 1;
      return path.includes("received") ? { ...received, ticket: { ticketCode: "8LRN-3JYE", ticketTypeName: "Entry", checkedInAt: null } } : order();
    });
    await saveTicketsAhead(api, "acct-1", [item(1, 1), item(2, 2), received], cache, cache.epoch());
    expect(most).toBe(1);
    expect((await cache.readView("acct-1", `order:${orderId(1)}`))?.view).toMatchObject({ tickets: [{ ticketCode: "7KQM-2HXD" }] });
    expect((await cache.readView("acct-1", `received:${TRANSFER}`))?.view).toMatchObject({ ticket: { ticketCode: "8LRN-3JYE" } });
    expect(api.calls).toHaveLength(3);
    await saveTicketsAhead(api, "acct-1", [item(1, 1), item(2, 2), received], cache, cache.epoch());
    expect(api.calls).toHaveLength(3);
    jest.setSystemTime(NOW + SAVE_AHEAD.freshMs);
    await saveTicketsAhead(api, "acct-1", [item(1, 1)], cache, cache.epoch());
    expect(api.calls).toHaveLength(4);
  });

  it("two lists loading at once ask once", async () => {
    const { cache } = memory();
    const api = fakeApi(() => order());
    await Promise.all([1, 2].map(() => saveTicketsAhead(api, "acct-1", [item(1, 1)], cache, cache.epoch())));
    expect(api.calls).toHaveLength(1);
  });

  it("too many (429): stops, and asks for nothing until Retry-After has passed", async () => {
    const { cache } = memory();
    let busy = true;
    const api = fakeApi(() => {
      if (busy) throw new ApiError(429, "Too many.", undefined, undefined, 30_000);
      return order();
    });
    const save = () => saveTicketsAhead(api, "acct-1", [item(1, 1), item(2, 2)], cache, cache.epoch());
    await save();
    expect(api.calls).toHaveLength(1);
    busy = false;
    jest.setSystemTime(NOW + 29_000);
    await save();
    expect(api.calls).toHaveLength(1);
    jest.setSystemTime(NOW + 30_000);
    await save();
    expect(api.calls).toHaveLength(3);
  });

  it("no connection ends this go; an unknown order is dropped and the rest go on", async () => {
    const { cache } = memory();
    const offline = fakeApi(() => {
      throw new ApiError(0, "offline");
    });
    await saveTicketsAhead(offline, "acct-1", [item(1, 1), item(2, 2)], cache, cache.epoch());
    expect(offline.calls).toHaveLength(1);
    const api = fakeApi((path) => {
      if (path.includes(orderId(1))) throw new ApiError(404, "Order not found.");
      return order();
    });
    await saveTicketsAhead(api, "acct-1", [item(1, 1), item(2, 2)], cache, cache.epoch());
    expect(await cache.readView("acct-1", `order:${orderId(1)}`)).toBeNull();
    expect(await cache.readView("acct-1", `order:${orderId(2)}`)).not.toBeNull();
  });

  it("a sign-out while one is on its way: its answer isn't saved, and no more are asked for", async () => {
    const { cache, data } = memory();
    let answer: (value: unknown) => void = () => undefined;
    const api = fakeApi(() => new Promise((resolve) => (answer = resolve)));
    const saving = saveTicketsAhead(api, "acct-1", [item(1, 1), item(2, 2)], cache, cache.epoch());
    await waitFor(() => expect(api.calls).toHaveLength(1));
    await cache.wipe();
    answer(order());
    await saving;
    expect(data.has(TICKETS_CACHE_NAME)).toBe(false);
    expect(api.calls).toHaveLength(1);
  });

  it("happens as the tickets list loads", async () => {
    const { cache } = memory();
    const api = fakeApi((path) => (path === "/me/tickets" ? { items: [item(1, 1), item(2, 30)], counts: { upcoming: 2, past: 0 } } : order()));
    const { unmount } = await renderHook(() => useMyTickets(api, "acct-1", cache, { enabled: true, onSignedOut: jest.fn() }));
    await waitFor(async () => expect(await cache.readView("acct-1", `order:${orderId(1)}`)).not.toBeNull());
    expect(api.calls.filter((call) => call.path.startsWith("/orders/"))).toHaveLength(1);
    await act(async () => unmount());
  });
});
