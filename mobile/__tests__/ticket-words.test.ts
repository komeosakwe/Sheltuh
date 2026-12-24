import { qrSide } from "~/fan/tickets/TicketQr";
import { cardWhenLine, listAnnouncement, orderWhenLine, pagerLine, rowLabel, rowStatus, upcomingDetail, whenLine } from "~/fan/tickets/ticket-words";
import { orderView, passesOf, receivedView } from "~/fan/tickets/ticket-view";
import type { CustomerOrder, MyTicketOrderItem, MyTicketReceivedItem, ReceivedTicket } from "~/shared";

const order: MyTicketOrderItem = {
  kind: "order",
  section: "upcoming",
  orderId: `ord_${"a".repeat(32)}`,
  status: "paid",
  totalCents: 4976,
  ticketCount: 2,
  heldCount: 2,
  pendingCount: 0,
  checkedInCount: 0,
  ticketTypeName: "General",
  eventTitle: "Neon Static",
  eventListed: true,
  eventStartsAt: "2026-11-14T09:00:00Z",
  eventEndsAt: "2026-11-14T13:00:00Z",
  venueName: "The Tote",
  suburb: "Collingwood",
};

const received: MyTicketReceivedItem = {
  kind: "received",
  section: "upcoming",
  transferId: "6f1c5f5e-4b7a-4f8e-9d1c-2b3a4c5d6e7f",
  reference: "#1A2B3C4D",
  status: "valid",
  fromName: "Sam",
  holderName: "Alex",
  acceptedAt: "2026-11-01T00:00:00Z",
  ticketTypeName: "General",
  eventTitle: "Neon Static",
  eventListed: true,
};

describe("Tickets words", () => {
  it.each<[string, Partial<MyTicketOrderItem>, string, "muted" | "foreground"]>([
    ["paid", {}, "2 tickets", "muted"],
    ["one ticket, mixed types", { heldCount: 1, ticketTypeName: undefined }, "1 ticket", "muted"],
    ["some checked in", { checkedInCount: 1 }, "Checked in · 1 of 2", "foreground"],
    ["all checked in", { checkedInCount: 2 }, "Checked in", "foreground"],
    ["some on offer", { pendingCount: 1 }, "2 tickets · 1 waiting", "muted"],
    ["refunded", { status: "refunded", refundReason: "refunded" }, "Refunded", "foreground"],
    ["all sent away (one)", { heldCount: 0, ticketCount: 1 }, "Sent. This QR code no longer works.", "foreground"],
    ["all sent away (several)", { heldCount: 0 }, "2 sent. These QR codes no longer work.", "foreground"],
    ["oversold", { status: "oversold_refund_required", refundReason: "oversold" }, "Refunded · no tickets issued", "foreground"],
  ])("an order's status line: %s", (_name, change, text, tone) => {
    expect(rowStatus({ ...order, ...change })).toEqual({ text, tone, ...(change.pendingCount ? { action: true } : {}) });
  });

  it("a received ticket's status line", () => {
    expect(rowStatus(received)).toEqual({ text: "From Sam", tone: "muted" });
    expect(rowStatus({ ...received, checkedInAt: "2026-11-14T10:00:00Z" })).toEqual({ text: "Checked in", tone: "foreground" });
    expect(rowStatus({ ...received, status: "void" })).toEqual({ text: "No longer valid", tone: "foreground" });
  });

  it("a row's label is title, when, venue and status; unlisted is said as no longer listed", () => {
    expect(rowLabel(order)).toBe(`Neon Static, ${whenLine(order)}, The Tote, Collingwood, 2 tickets`);
    expect(whenLine({ ...order, eventListed: false })).toBe("No longer listed");
    expect(rowLabel(received)).toBe("Neon Static, No longer listed, From Sam");
  });

  it("writes the wallet card's date line as F3 does: the start's date and time, ':00' left off", () => {
    expect(cardWhenLine({ ...order, eventStartsAt: "2026-12-19T09:00:00Z", eventTimeZone: undefined })).toBe("Sat 19 Dec · 8 pm");
    expect(cardWhenLine({ ...order, eventStartsAt: "2026-12-19T09:30:00Z", eventTimeZone: undefined })).toBe("Sat 19 Dec · 8:30 pm");
    expect(cardWhenLine({ ...order, eventStartsAt: "2026-12-19T12:00:00Z", eventTimeZone: "Australia/Perth", eventState: "WA" })).toBe("Sat 19 Dec · 8 pm Perth time");
    expect(cardWhenLine({ ...order, eventListed: false })).toBe("No longer listed");
  });

  it("writes Order details' date line as H2 does: the day, then start to end with am/pm said once", () => {
    const base = { ...order, eventTimeZone: undefined };
    expect(orderWhenLine({ ...base, eventStartsAt: "2026-11-14T06:00:00Z", eventEndsAt: "2026-11-14T10:00:00Z" })).toBe("Sat 14 Nov · 5–9 pm");
    expect(orderWhenLine({ ...base, eventStartsAt: "2026-11-13T23:30:00Z", eventEndsAt: "2026-11-14T03:00:00Z" })).toBe("Sat 14 Nov · 10:30 am–2 pm");
    // Past midnight: the start alone.
    expect(orderWhenLine({ ...base, eventStartsAt: "2026-11-14T10:00:00Z", eventEndsAt: "2026-11-14T15:00:00Z" })).toBe("Sat 14 Nov · 9 pm");
    expect(orderWhenLine({ ...base, eventStartsAt: "2026-11-14T06:00:00Z", eventEndsAt: undefined })).toBe("Sat 14 Nov · 5 pm");
    expect(orderWhenLine({ ...order, eventListed: false })).toBe("No longer listed");
  });

  it("says each load once, the pager's place, and Me's detail", () => {
    expect(listAnnouncement({ upcoming: 3, past: 2 })).toBe("Your tickets: 3 upcoming, 2 past.");
    expect(listAnnouncement({ upcoming: 0, past: 0 })).toBe("No tickets yet.");
    expect(pagerLine(1, 4, false)).toBe("Ticket 2 of 4");
    expect(pagerLine(1, 4, true)).toBe("Ticket 2 of 4, checked in");
    expect(upcomingDetail(0)).toBe("None upcoming");
    expect(upcomingDetail(3)).toBe("3 upcoming");
  });
});

describe("QR size", () => {
  it("is 7 or 8 points a module, as whole pixels on the screen", () => {
    expect(qrSide(33, 390, 3)).toBe(264);
    expect(qrSide(33, 320, 2)).toBe(231);
    expect(qrSide(33, 390, 1)).toBe(264);
    // 8pt at 2.625× is 21px: 33 × 21 = 693px, 264pt.
    expect(qrSide(33, 412, 2.625) * 2.625).toBe(693);
    // 8pt at 2.75× is 22px (not 22.0 exactly 8pt): each module stays whole pixels.
    expect((qrSide(33, 412, 2.75) * 2.75) / 33).toBe(22);
    expect(Number.isInteger((qrSide(33, 412, 1.5) * 1.5) / 33)).toBe(true);
  });
});

describe("ticket views", () => {
  const customer: CustomerOrder = {
    status: "paid",
    reference: "#7C1F2E0A",
    eventTitle: "Neon Static",
    email: "fan@example.com",
    maskedEmail: "f***@example.com",
    buyerName: "Alex",
    subtotalCents: 4600,
    buyerFeeCents: 376,
    totalCents: 4976,
    tickets: [
      { ticketCode: "7KQM-2HXD", ticketTypeName: "General", checkedInAt: null },
      {
        ticketCode: "8LRN-3JYE",
        ticketTypeName: "General",
        ticketNumber: 2,
        transfer: { transferId: "t", status: "pending", toName: "Sam", expiresAt: "2026-11-14T00:00:00Z", canCancel: true },
      },
    ],
  };

  it("keeps only what the ticket shows: no email, no transfer ids", () => {
    const shown = orderView(customer);
    expect(JSON.stringify(shown)).not.toContain("fan@example.com");
    expect(JSON.stringify(shown)).not.toContain("transferId");
    expect(shown.eventListed).toBe(true);
    expect(passesOf(shown)).toEqual([
      { ticketCode: "7KQM-2HXD", ticketTypeName: "General", checkedInAt: null, ticketNumber: 1 },
      { ticketCode: "8LRN-3JYE", ticketTypeName: "General", checkedInAt: null, ticketNumber: 2, offerTo: "Sam" },
    ]);
    expect(passesOf(orderView({ ...customer, status: "refunded", refundReason: "refunded" }))).toEqual([]);
  });

  it("a received ticket has its pass only while valid", () => {
    const ticket: ReceivedTicket = {
      transferId: received.transferId,
      reference: "#1A2B3C4D",
      fromName: "Sam",
      holderName: "Alex",
      acceptedAt: "2026-11-01T00:00:00Z",
      status: "valid",
      eventTitle: "Neon Static",
      eventListed: true,
      ticket: { ticketCode: "7KQM-2HXD", ticketTypeName: "General", checkedInAt: null },
    };
    expect(passesOf(receivedView(ticket))).toHaveLength(1);
    expect(passesOf(receivedView({ ...ticket, status: "void" }))).toEqual([]);
  });
});
