import { randomUUID } from "expo-crypto";
import {
  createCheckoutAttempts,
  type CancelOrderResult,
  type CheckoutErrorCode,
  type CheckoutPaymentUi,
  type CheckoutResult,
  type CheckoutSeatsInput,
  type CustomerOrderLookup,
  type MyTicketsPage,
  type OrderPaymentLookup,
  type ReceivedTicket,
} from "~/shared";
import { ApiError, type ApiClient } from "./client";
import { isUuid } from "./ids";

/**
 * A signed-in fan's ticket calls (the web's lib/api/orders.ts, lib/api/seating.ts, lib/api/me.ts and
 * lib/api/ticket-transfers.ts, for the app): a checkout paid in the app (`paymentUi: "payment_sheet"`: a payment
 * intent the app confirms with Stripe's card field, Apple Pay or Google Pay), its payment view and cancel, the order once it's made, and Me → Tickets. Failures are the
 * client's ApiError as the API answered them (status, `body.code`, `fieldErrors`, Retry-After), or the caller's own
 * cancel (RequestAbortedError); an id that isn't one never goes into a path (a 404 with no request, as the API would
 * answer). Order ids and client secrets are credentials: never log them or put them in a route's params.
 */

/**
 * How the app's paid checkouts are paid: the server's in-app mode, "payment_sheet". A free basket (`free`) leaves it out:
 * a server with paying in the app switched off refuses any checkout that asks for it (503 `fieldErrors.paymentUi`),
 * free ones too, and there's nothing to pay.
 */
export const APP_PAYMENT_UI: CheckoutPaymentUi = "payment_sheet";
/** A checkout's POST can wait on Stripe (a 15-second call and its retry), so it gets longer than the default 30 s. */
export const CHECKOUT_REQUEST_TIMEOUT_MS = 60_000;
/** The API's own words for an unknown order and an unknown received ticket (lib/server/handlers). */
export const ORDER_NOT_FOUND = "Order not found.";
export const TICKET_NOT_FOUND = "Ticket not found.";
const EVENT_NOT_FOUND = "This event isn't available for booking.";

/** An order id as the API issues them: `ord_` and 32 lower-case hex (lib/server/order-reference.ts ORDER_ID_PATTERN). */
const ORDER_ID = /^ord_[0-9a-f]{32}$/;

export function isOrderId(value: unknown): value is string {
  return typeof value === "string" && ORDER_ID.test(value);
}

/**
 * The app's checkout attempts (lib/checkout-attempt-runner.ts, shared with the web): one Idempotency-Key per event and
 * basket for the app's life, expo-crypto's uuid (Hermes has no crypto.randomUUID), retries of a lost answer or an
 * in-progress 409 with the same key.
 */
export const checkoutAttempts = createCheckoutAttempts({
  randomUUID: () => randomUUID(),
  apiFailureOf: (err) => (err instanceof ApiError ? { status: err.status, body: err.body } : null),
});

/** A checkout error's `code` (CheckoutErrorCode, or a seat code), if it has one. */
export function checkoutErrorCode(err: unknown): CheckoutErrorCode | string | undefined {
  return checkoutAttempts.errorCode(err);
}

/** One general admission line: a ticket type and how many (prices are the server's, never sent). */
export interface CheckoutLine {
  ticketTypeId: string;
  quantity: number;
}

/**
 * What the app sends to start a checkout. The name and email are required with "payment_sheet" (400
 * `fieldErrors.buyerName` / `buyerEmail` without them); the email is the account's own, so a free order is issued
 * straight away. `seats` for a reserved-seating event (with any general admission `lineItems` alongside).
 */
export interface CheckoutInput {
  lineItems?: readonly CheckoutLine[];
  seats?: CheckoutSeatsInput;
  buyerEmail: string;
  buyerName: string;
  /** The event's tracking-link code the fan arrived with (attribution only; lib/tracking-ref.ts). */
  trackingCode?: string;
  /** The promo code in use, only when it makes this basket cheaper (CheckoutPromoInput). */
  promoCode?: string;
  /** Nothing to pay, as the app prices it (the server prices it again, and answers a paid order if it isn't). */
  free?: boolean;
}

/** The checkout's body, exactly as sent (and as the attempt's basket: a change is a new attempt). */
export function checkoutBody(input: CheckoutInput) {
  const lineItems = input.lineItems ?? [];
  return {
    ...(input.seats ? { seats: input.seats } : {}),
    // General admission always sends its lines (the API's 400 says what's wrong with none); seated only when there are some.
    ...(!input.seats || lineItems.length > 0 ? { lineItems } : {}),
    buyerEmail: input.buyerEmail,
    buyerName: input.buyerName,
    ...(input.trackingCode ? { trackingCode: input.trackingCode } : {}),
    ...(input.promoCode ? { promoCode: input.promoCode } : {}),
    ...(input.free ? {} : { paymentUi: APP_PAYMENT_UI }),
  };
}

/**
 * POST /api/events/{eventId}/checkout with the account's Bearer token, an Idempotency-Key and, unless it's
 * free, `paymentUi: "payment_sheet"` (CheckoutResult). A paid order answers 201 `{url, orderId, orderAccess?, holdExpiresAt?}`: read
 * its payment with getCheckoutPayment(orderId). A free order answers 201 `{url}`, its confirmation page
 * (checkoutOrderId reads the order id from it), or 202 `confirmation_sent` when the email isn't the account's own
 * verified one. Pressing again with the same basket shares the request in flight, or reuses the key after an error
 * (see lib/checkout-attempt-runner.ts); a free one is never sent again by itself after a lost answer, as the server may
 * have booked it and not know the key (src/fan/checkout/free-booking.ts looks first). ApiError as the web's createCheckoutSession documents, with checkoutErrorCode.
 */
export function startCheckout(api: ApiClient, eventId: string, input: CheckoutInput): Promise<CheckoutResult> {
  if (!isUuid(eventId)) return Promise.reject(new ApiError(404, EVENT_NOT_FOUND));
  const body = checkoutBody(input);
  return checkoutAttempts.run(
    eventId,
    body,
    (key) =>
      api.request<CheckoutResult>(`/events/${eventId}/checkout`, {
        method: "POST",
        body,
        headers: { "idempotency-key": key },
        timeoutMs: CHECKOUT_REQUEST_TIMEOUT_MS,
      }),
    { resendLost: !input.free },
  );
}

/**
 * The order a checkout made: a paid one's `orderId`, or a free one's from its confirmation page's `session_id`
 * (`/checkout/success?session_id=ord_…`), read strictly. Null for `confirmation_sent`, or anything that isn't an
 * order id.
 */
export function checkoutOrderId(result: CheckoutResult): string | null {
  if (!("url" in result)) return null;
  if (result.orderId !== undefined) return isOrderId(result.orderId) ? result.orderId : null;
  const match = /^(?:https?:\/\/[^/?#]+)?\/checkout\/success\?([^#]*)$/.exec(result.url);
  if (!match) return null;
  const values = (match[1] ?? "")
    .split("&")
    .filter((pair) => pair.startsWith("session_id="))
    .map((pair) => pair.slice("session_id=".length));
  const [only] = values;
  return values.length === 1 && isOrderId(only) ? only : null;
}

export function orderPath(orderId: string, suffix = ""): string {
  if (!isOrderId(orderId)) throw new ApiError(404, ORDER_NOT_FOUND);
  return `/orders/by-session/${orderId}${suffix}`;
}

/**
 * GET /api/orders/by-session/{orderId}/payment (OrderPaymentLookup): while `open`, the payment intent's client secret
 * and `paymentSheet.publishableKey`, the server-priced summary, and `expiresAt` / `serverTime` for the countdown;
 * otherwise `processing`, `done`, `closed` (with its reason) or `sold_out`. Public (the order id is the credential), so
 * no token is sent; `private, no-store`, and rate-limited (429). ApiError 404, 409 still being set up, 429, 503.
 */
export async function getCheckoutPayment(api: ApiClient, orderId: string, signal?: AbortSignal): Promise<OrderPaymentLookup> {
  return api.request<OrderPaymentLookup>(orderPath(orderId, "/payment"), { auth: false, signal });
}

/**
 * POST /api/orders/by-session/{orderId}/cancel (CancelOrderResult): the fan went Back from the checkout. Closes the
 * payment intent, then the order (`released`); `paid` or `processing` when Stripe already has the payment. Safe to
 * call again. Public, like the payment view. ApiError 404, 409 still being set up.
 */
export async function cancelCheckout(api: ApiClient, orderId: string): Promise<CancelOrderResult> {
  return api.request<CancelOrderResult>(orderPath(orderId, "/cancel"), { method: "POST", auth: false });
}

/**
 * GET /api/orders/by-session/{orderId} with the account's token (CustomerOrderLookup): `{status: "pending"}` until the
 * webhook has fulfilled it, then the order with its tickets (codes only while it's paid), and with the token the
 * buyer's name and what may be sent on. ApiError 404 unknown.
 */
export async function getOrder(api: ApiClient, orderId: string, signal?: AbortSignal): Promise<CustomerOrderLookup> {
  return api.request<CustomerOrderLookup>(orderPath(orderId), { signal });
}

/**
 * GET /api/me/tickets (MyTicketsPage): one page of the account's orders and received tickets, upcoming first, with
 * `counts`. Pass the previous page's `nextCursor` for the next. ApiError 400 a bad cursor, 401, 403 email not verified.
 */
export async function getMyTickets(api: ApiClient, options: { cursor?: string; signal?: AbortSignal } = {}): Promise<MyTicketsPage> {
  const suffix = options.cursor ? `?${new URLSearchParams({ cursor: options.cursor }).toString()}` : "";
  return api.request<MyTicketsPage>(`/me/tickets${suffix}`, { signal: options.signal });
}

/**
 * GET /api/me/received-tickets/{transferId} (ReceivedTicket): a ticket someone sent the account and it accepted; its
 * code only while it's `valid`. ApiError 401, 403, 404 (not this account's, or none).
 */
export async function getReceivedTicket(api: ApiClient, transferId: string, signal?: AbortSignal): Promise<ReceivedTicket> {
  if (!isUuid(transferId)) throw new ApiError(404, TICKET_NOT_FOUND);
  return api.request<ReceivedTicket>(`/me/received-tickets/${transferId}`, { signal });
}
