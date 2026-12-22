import { checkoutAttempts } from "~/api/checkout";
import { deviceAccountData } from "~/auth/account-data";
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
});
