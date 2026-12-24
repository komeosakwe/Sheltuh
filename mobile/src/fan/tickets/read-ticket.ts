import { getOrder, getReceivedTicket } from "~/api/checkout";
import type { ApiClient } from "~/api/client";
import type { CustomerOrder, MyTicketItem } from "~/shared";
import { orderView, receivedView, type TicketView } from "./ticket-view";

export interface TicketRead {
  view: TicketView;
  /** The order as the server answered it; null for a received ticket. */
  order: CustomerOrder | null;
}

/** One list item's ticket from the server: its order, or the received ticket. "pending": the order isn't fulfilled yet. */
export async function readTicket(api: ApiClient, item: MyTicketItem, signal?: AbortSignal): Promise<TicketRead | "pending"> {
  if (item.kind === "received") return { view: receivedView(await getReceivedTicket(api, item.transferId, signal)), order: null };
  const order = await getOrder(api, item.orderId, signal);
  return order.status === "pending" ? "pending" : { view: orderView(order), order };
}

/** Whether the phone keeps its copy: gone once it's no longer a ticket (refunded, void). */
export function keepsCache(view: TicketView): boolean {
  if (view.kind === "received") return view.status === "valid";
  return view.status === "paid" && view.refundReason === undefined;
}
