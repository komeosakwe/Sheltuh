import { checkoutAttempts } from "~/api/checkout";
import { deviceAccountData } from "~/auth/account-data";
import { checkoutDraft } from "~/fan/checkout/checkout-draft";
import { seatCheckout } from "~/fan/seats/handoff";
import { chooseTicket, chosenTicket } from "~/fan/tickets/tickets-store";
import type { MyTicketItem } from "~/shared";

const mockCache = { wipe: jest.fn(async () => undefined) };
jest.mock("~/fan/tickets/device", () => ({ deviceTicketsCache: () => mockCache }));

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
