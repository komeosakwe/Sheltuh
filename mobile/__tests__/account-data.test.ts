import { checkoutAttempts } from "~/api/checkout";
import { deviceAccountData } from "~/auth/account-data";
import { checkoutDraft } from "~/fan/checkout/checkout-draft";
import { createRecentSearches } from "~/fan/recent-searches";
import { seatCheckout } from "~/fan/seats/handoff";
import { chooseTicket, chosenTicket } from "~/fan/tickets/tickets-store";
import type { MyTicketItem } from "~/shared";

const mockCache = { wipe: jest.fn(async () => undefined) };
const mockPending = { wipe: jest.fn(async () => undefined) };
const mockLost = { wipe: jest.fn(async () => undefined) };
jest.mock("~/fan/checkout/pending-device", () => ({ devicePendingPayments: () => mockPending, deviceLostBookings: () => mockLost }));
jest.mock("~/fan/tickets/device", () => ({ deviceTicketsCache: () => mockCache }));
let mockSearches: string | null = null;
const mockRecent = createRecentSearches({
  read: async () => mockSearches,
  write: async (text) => void (mockSearches = text),
  remove: async () => void (mockSearches = null),
});
jest.mock("~/fan/recent-searches-file", () => ({ deviceRecentSearches: () => mockRecent }));

const ITEM: MyTicketItem = {
  kind: "order",
  section: "upcoming",
  orderId: `ord_${"a".repeat(32)}`,
  status: "paid",
  totalCents: 0,
  ticketCount: 1,
  heldCount: 1,
  pendingCount: 0,
  checkedInCount: 0,
  eventTitle: "Neon Static",
  eventListed: true,
};

describe("the account's data on the phone", () => {
  it("a wipe forgets the chosen ticket, the checkout attempts' keys and the Tickets cache", async () => {
    chooseTicket("acct-1", ITEM);
    const reset = jest.spyOn(checkoutAttempts, "reset");
    await deviceAccountData().wipe();
    expect(chosenTicket("acct-1")).toBeNull();
    expect(reset).toHaveBeenCalledWith();
    expect(mockCache.wipe).toHaveBeenCalled();
    expect(mockPending.wipe).toHaveBeenCalled();
    expect(mockLost.wipe).toHaveBeenCalled();
  });

  it("a wipe clears recent searches: a session that ends by itself doesn't leave them for the next account", async () => {
    await mockRecent.add("drag bingo");
    expect(mockSearches).toBe('["drag bingo"]');
    await deviceAccountData().wipe();
    expect(await mockRecent.list()).toEqual([]);
    expect(mockSearches).toBeNull();
  });

  it("wipes the orders still being paid even when the Tickets cache's wipe fails, and says it failed", async () => {
    mockPending.wipe.mockClear();
    mockLost.wipe.mockClear();
    mockCache.wipe.mockRejectedValueOnce(new Error("keychain unavailable"));
    await expect(deviceAccountData().wipe()).rejects.toThrow("keychain unavailable");
    expect(mockPending.wipe).toHaveBeenCalledTimes(1);
    expect(mockLost.wipe).toHaveBeenCalledTimes(1);
  });

  it("a wipe drops the checkout's draft and the seat picker's hand-off (held seats, how a checkout ended)", async () => {
    const clearDraft = jest.spyOn(checkoutDraft, "clear");
    seatCheckout.keep("event-1", { mapVersion: 1, selectedIds: ["B1"], gaQuantities: {} });
    seatCheckout.finish("event-2", { kind: "released" });
    await deviceAccountData().wipe();
    expect(clearDraft).toHaveBeenCalled();
    expect(checkoutDraft.get()).toBeNull();
    expect(seatCheckout.kept("event-1")).toBeUndefined();
    expect(seatCheckout.takeReturn("event-2")).toBeUndefined();
  });
});
