import type { TicketTransferCancelled, TicketTransferCreated, TicketTransferInput } from "~/shared";
import { orderPath } from "./checkout";
import { ApiError, type ApiClient } from "./client";
import { isUuid } from "./ids";

/**
 * Sending a ticket to someone (docs/architecture.md, "Ticket transfers"; the web's lib/api/ticket-transfers.ts), with
 * the account's token: its verified email must be the order's. Refusals are ApiError with a TicketTransferErrorCode in
 * `body.code`. Accepting is on the website, from the emailed link.
 */

/** 201 with the new offer's id and the order as it is now. */
export function sendTicket(api: ApiClient, orderId: string, input: TicketTransferInput): Promise<TicketTransferCreated> {
  return api.request<TicketTransferCreated>(`${orderPath(orderId)}/ticket-transfers`, { method: "POST", body: input });
}

/** Takes back an offer nobody has accepted. 409 `transfer_not_pending` once it can't be. */
export async function cancelTransfer(api: ApiClient, orderId: string, transferId: string): Promise<TicketTransferCancelled> {
  if (!isUuid(transferId)) throw new ApiError(404, "Offer not found.");
  return api.request<TicketTransferCancelled>(`${orderPath(orderId)}/ticket-transfers/${transferId}/cancel`, { method: "POST", body: {} });
}
