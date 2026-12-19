import type { CustomerOrder, CustomerTicket, MyTicketItem, ReceivedTicket, TicketGroup, TicketSeat } from "~/shared";

/**
 * What the ticket screen draws, made from the API's order (GET /orders/by-session/{id}) or received ticket (GET
 * /me/received-tickets/{id}), and what the encrypted cache keeps of it (docs/design/app-fan-b4.md §5.10): only the
 * fields the screen shows. Never the order's email, its transfer ids, wallet links or Stripe anything.
 */

/** One pass: a ticket with its code. */
export interface PassTicket {
  ticketCode: string;
  ticketTypeName: string;
  /** Its seat, for a reserved-seating event. */
  seat?: TicketSeat;
  group?: TicketGroup;
  checkedInAt: string | null;
  ticketNumber?: number;
  /** On offer to someone (its QR works until they accept): their name, or "" when it isn't sent. Unset otherwise. */
  offerTo?: string;
}

/** The event, as the ticket shows it (its date and venue only while it's listed). */
export interface TicketEvent {
  eventTitle: string;
  eventListed: boolean;
  eventSlug?: string;
  eventStartsAt?: string;
  eventEndsAt?: string;
  eventTimeZone?: CustomerOrder["eventTimeZone"];
  eventState?: CustomerOrder["eventState"];
  venueName?: string;
  suburb?: string;
  eventLastEntryAt?: string;
  ticketNote?: string;
}

export interface OrderTicketView extends TicketEvent {
  kind: "order";
  status: CustomerOrder["status"];
  refundReason?: CustomerOrder["refundReason"];
  reference: string;
  buyerName?: string;
  totalCents: number;
  /** The tickets' price and the booking fee, for Order details (App v8 H2); unset in copies saved before them. */
  subtotalCents?: number;
  buyerFeeCents?: number;
  refundPolicy?: CustomerOrder["refundPolicy"];
  refundDays?: number;
  tickets: PassTicket[];
}

export interface ReceivedTicketView extends TicketEvent {
  kind: "received";
  status: ReceivedTicket["status"];
  reference: string;
  fromName: string;
  holderName: string;
  ticket?: PassTicket;
}

export type TicketView = OrderTicketView | ReceivedTicketView;

function eventOf(source: TicketEvent): TicketEvent {
  return {
    eventTitle: source.eventTitle,
    eventListed: source.eventListed,
    ...(source.eventSlug ? { eventSlug: source.eventSlug } : {}),
    ...(source.eventStartsAt ? { eventStartsAt: source.eventStartsAt } : {}),
    ...(source.eventEndsAt ? { eventEndsAt: source.eventEndsAt } : {}),
    ...(source.eventTimeZone ? { eventTimeZone: source.eventTimeZone } : {}),
    ...(source.eventState ? { eventState: source.eventState } : {}),
    ...(source.venueName ? { venueName: source.venueName } : {}),
    ...(source.suburb ? { suburb: source.suburb } : {}),
    ...(source.eventLastEntryAt ? { eventLastEntryAt: source.eventLastEntryAt } : {}),
    ...(source.ticketNote ? { ticketNote: source.ticketNote } : {}),
  };
}

function passOf(ticket: CustomerTicket, index: number): PassTicket {
  return {
    ticketCode: ticket.ticketCode,
    ticketTypeName: ticket.ticketTypeName,
    ...(ticket.seat ? { seat: ticket.seat } : {}),
    ...(ticket.group ? { group: ticket.group } : {}),
    checkedInAt: ticket.checkedInAt ?? null,
    ticketNumber: ticket.ticketNumber ?? index + 1,
    ...(ticket.transfer ? { offerTo: ticket.transfer.toName ?? "" } : {}),
  };
}

export function orderView(order: CustomerOrder): OrderTicketView {
  return {
    kind: "order",
    ...eventOf({ ...order, eventListed: order.eventListed !== false }),
    status: order.status,
    ...(order.refundReason ? { refundReason: order.refundReason } : {}),
    reference: order.reference,
    ...(order.buyerName ? { buyerName: order.buyerName } : {}),
    totalCents: order.totalCents,
    subtotalCents: order.subtotalCents,
    buyerFeeCents: order.buyerFeeCents,
    ...(order.refundPolicy ? { refundPolicy: order.refundPolicy } : {}),
    ...(order.refundDays !== undefined ? { refundDays: order.refundDays } : {}),
    tickets: order.status === "paid" ? order.tickets.map(passOf) : [],
  };
}

export function receivedView(received: ReceivedTicket): ReceivedTicketView {
  const ticket = received.status === "valid" ? received.ticket : undefined;
  return {
    kind: "received",
    ...eventOf(received),
    status: received.status,
    reference: received.reference,
    fromName: received.fromName,
    holderName: received.holderName,
    ...(ticket
      ? {
          ticket: {
            ticketCode: ticket.ticketCode,
            ticketTypeName: ticket.ticketTypeName,
            ...(ticket.seat ? { seat: ticket.seat } : {}),
            ...(ticket.group ? { group: ticket.group } : {}),
            checkedInAt: ticket.checkedInAt,
          },
        }
      : {}),
  };
}

/** The passes a view shows (none for a refunded, oversold or void one). */
export function passesOf(view: TicketView): PassTicket[] {
  if (view.kind === "received") return view.ticket ? [view.ticket] : [];
  return view.status === "paid" ? view.tickets : [];
}

/** The cache's (and the store's) key for a list item: `order:{orderId}` or `received:{transferId}`. */
export function itemKey(item: MyTicketItem): string {
  return item.kind === "order" ? `order:${item.orderId}` : `received:${item.transferId}`;
}
