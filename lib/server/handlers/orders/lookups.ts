import { type Db } from "../../db";
import type { Deps } from "../../deps";
import { HttpError, okPrivate } from "../../http";
import { changeLogMissing, withOrderEmail } from "../../order-email-view";
import { accountControl, type OrderControl, orderControl, orderFacts, type OrderFacts, withTicketTransfers } from "../../ticket-transfers";
import { ORDER_ID_PATTERN } from "../../order-reference";
import { CUSTOMER_ORDER_SELECT, toCustomerOrder } from "../../records";
import type { Handler } from "../../route";
import type { CustomerOrder, CustomerOrderLookup } from "../../types";

export const ORDER_NOT_FOUND = "Order not found.";

/**
 * The ticket page's lookup by the order id it holds (the capability): 404
 * for an id that isn't shaped like one (no query) or an unknown one; a
 * pending order is its status only; anything else is the CustomerOrder the
 * page shows (toCustomerOrder: ticket codes only while it's paid, event
 * details only while the event is published). Shared with the wallet pass
 * routes (./wallet.ts), so a pass is only ever what the page would show.
 */
export async function lookupCustomerOrder(db: Db, sessionId: string): Promise<CustomerOrderLookup> {
  // Anything that isn't shaped like an order id can't be one: no query needed.
  // A refunded order's tickets are void: CUSTOMER_ORDER_SELECT returns codes for paid orders only.
  if (!ORDER_ID_PATTERN.test(sessionId)) throw new HttpError(404, ORDER_NOT_FOUND);
  const [row] = await db.query(`${CUSTOMER_ORDER_SELECT} where o.id = $1`, [sessionId]);
  if (!row) throw new HttpError(404, ORDER_NOT_FOUND);
  return row.status === "pending" ? { status: "pending" } : toCustomerOrder(row);
}

/**
 * Whether an order's tickets can be added to a wallet: it's paid, its event
 * is still published, and it has tickets. The wallet pass routes serve
 * nothing else (./wallet.ts).
 */
export function walletEligible(lookup: CustomerOrderLookup): lookup is CustomerOrder {
  return lookup.status === "paid" && lookup.eventListed === true && lookup.tickets.length > 0;
}

/**
 * `order` with `wallet` (which wallets' passes are on, from the server's own
 * configuration: Deps.googleWallet / appleWallet) when its tickets can go in
 * a wallet (walletEligible); as it is otherwise. Every answer that's the
 * confirmation page's order (getOrderBySession, and an email change's,
 * ./order-email.ts) goes through it, so the page never loses its wallet
 * buttons, nor offers one the server would refuse.
 */
export async function withWallet(deps: Deps, order: CustomerOrder): Promise<CustomerOrder> {
  if (!walletEligible(order)) return order;
  return { ...order, wallet: { google: !!deps.googleWallet(), apple: !!(await deps.appleWallet()) } };
}

/**
 * GET /api/orders/by-session/[sessionId] — public. The unguessable order id
 * from the confirmation page's URL is the credential (guest checkout has no
 * account), so the response is only what that page shows (CustomerOrder),
 * never cached anywhere. A pending order reveals nothing but its status.
 * The paying browser (the order's token in `x-order-access`, from the
 * checkout's answer) also gets `emailChange`, and the full `email` until
 * the event ends; anyone
 * else gets the masked email only until the email is changed, and none after
 * (withOrderEmail, ../order-email-view.ts).
 * For an order whose tickets can go in a wallet, `wallet` says which
 * wallets' passes are on (withWallet). Ticket transfers: each ticket's
 * number, any offer in progress, the tickets sent on (no code), and what
 * this request may send or cancel (ticketPageOrder).
 */
export const getOrderBySession: Handler<{ sessionId: string }> = async (req, { sessionId }, deps) => {
  const lookup = await lookupCustomerOrder(deps.db, sessionId);
  if (lookup.status === "pending") return okPrivate(lookup);
  return okPrivate(await ticketPageOrder(req, deps, sessionId, lookup));
};

/**
 * `order` with `buyerName`, the name the buyer gave at checkout, for the
 * holder line on their own tickets: only for a paid order that has a name
 * and whose email support has never changed (any admin entry in
 * private.order_email_changes: the order may have gone to someone else, who
 * mustn't see the old buyer's name; a buyer's own change keeps it), and a
 * request that controls it (orderControl: the paying browser unless support
 * has changed the email, or a verified account with the order's email). The
 * paying browser loses it once the event has ended (as withOrderEmail,
 * ../order-email-view.ts, stops showing it the address: the token outlives
 * the event on a device that may not stay the buyer's); the account keeps
 * it, signed in on that browser too (accountControl). Never for the order's link alone, so it's never in what
 * lookupCustomerOrder returns (the wallet passes' source) or in
 * CUSTOMER_ORDER_SELECT. Left out when the order has no name (before names,
 * none given, or cleared by the withdrawal runbook). The order's facts are
 * read first, in one query (orderFacts), and handed to orderControl, so
 * control is worked out only for an order that may show a name, with no
 * second read; `control` is returned as worked out (undefined when it wasn't
 * needed), for withTicketTransfers. Before the change log's migration
 * (20261130000000_order_email_changes.sql) there's no name rather than a
 * failed page (changeLogMissing, as withOrderEmail).
 */
async function withBuyerName(
  req: Request,
  deps: Deps,
  orderId: string,
  order: CustomerOrder,
  control: OrderControl | null | undefined,
): Promise<{ order: CustomerOrder; control: OrderControl | null | undefined }> {
  if (order.status !== "paid") return { order, control };
  let facts: OrderFacts | null;
  try {
    facts = await orderFacts(deps, orderId);
  } catch (err) {
    // A deploy ahead of the change log's migration (as withOrderEmail): the page without the name, never a failed page.
    if (await changeLogMissing(deps.db, err)) return { order, control };
    throw err;
  }
  if (!facts || facts.status !== "paid" || !facts.buyerName || facts.changedBySupport) return { order, control };
  const controlled = control === undefined ? await orderControl(req, deps, orderId, facts) : control;
  if (!controlled) return { order, control: controlled };
  // After the event the paying browser's token alone no longer shows it; the buyer's account, signed in alongside, still does.
  const shown =
    controlled.kind === "account" || !facts.eventEnded || (await accountControl(req, deps, facts)) !== null;
  return { order: shown ? { ...order, buyerName: facts.buyerName } : order, control: controlled };
}

/**
 * A settled order as `req`'s ticket page shows it: the email as it may see it
 * (withOrderEmail), the buyer's name with control (withBuyerName), what it
 * may do with ticket transfers (withTicketTransfers, ../ticket-transfers.ts)
 * and the wallets (withWallet). Every answer that's the ticket page's order
 * goes through it (the GET, an email change's, a ticket send's and
 * cancel's), so they never differ. `control`: how the request controls the
 * order, when the caller has worked it out already (orderControl); otherwise
 * it's worked out at most once, when the name or ticket transfers need it, so
 * Supabase Auth isn't asked twice.
 */
export async function ticketPageOrder(
  req: Request,
  deps: Deps,
  orderId: string,
  lookup: CustomerOrder,
  control?: OrderControl | null,
): Promise<CustomerOrder> {
  const withEmail = await withOrderEmail(req, deps, orderId, lookup);
  const named = await withBuyerName(req, deps, orderId, withEmail, control);
  return withWallet(deps, await withTicketTransfers(req, deps, orderId, named.order, named.control));
}
