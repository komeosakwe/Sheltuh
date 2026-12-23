import { ApiError, RequestAbortedError } from "~/api/client";
import {
  cancelCheckout,
  CHECKOUT_REQUEST_TIMEOUT_MS,
  checkoutAttempts,
  checkoutBody,
  checkoutErrorCode,
  checkoutOrderId,
  getCheckoutPayment,
  getMyTickets,
  getOrder,
  getReceivedTicket,
  isOrderId,
  startCheckout,
} from "~/api/checkout";
import type {
  CancelOrderResult,
  CheckoutResult,
  CustomerOrderLookup,
  MyTicketsPage,
  OrderPaymentLookup,
  ReceivedTicket,
} from "~/shared";
import { eventId, fakeApi } from "./fan-fixtures";

// Hermes has no crypto.randomUUID: the app's keys come from expo-crypto (a fresh v4 uuid each time here).
let mockUuids = 0;
jest.mock("expo-crypto", () => ({
  randomUUID: () => `aaaaaaaa-aaaa-4aaa-8aaa-${String(++mockUuids).padStart(12, "0")}`,
}));

const EVENT = eventId(7);
const ORDER = `ord_${"0123456789abcdef".repeat(2)}`;
const TRANSFER = "22222222-2222-4222-8222-222222222222";
const LINES = [{ ticketTypeId: "ga", quantity: 2 }];
const BUYER = { buyerEmail: "fan@example.com", buyerName: "Alex Doe" };
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// The API's answers, typed from lib/api/types.ts (through ~/shared): a field the contract doesn't have fails tsc.
const PAID: CheckoutResult = { url: `/checkout/pay?order=${ORDER}`, orderId: ORDER, orderAccess: "a".repeat(64) };
const OPEN: OrderPaymentLookup = {
  status: "open",
  clientSecret: "pi_123_secret_456",
  expiresAt: "2026-12-12T10:15:00.000Z",
  serverTime: "2026-12-12T10:00:00.000Z",
  paymentSheet: { publishableKey: "pk_test_123" },
  eventTitle: "Event 7",
  eventSlug: "event-7",
  seated: false,
  refundPolicy: "no_change_of_mind",
  lines: [{ ticketTypeName: "General admission", quantity: 2, unitTotalCents: 2488, lineTotalCents: 4976, buyerPaysFee: true }],
  subtotalCents: 4600,
  buyerFeeCents: 376,
  totalCents: 4976,
};
const CANCELLED: CancelOrderResult = { status: "released", eventSlug: "event-7", eventTitle: "Event 7" };
const PENDING: CustomerOrderLookup = { status: "pending" };
const TICKETS: MyTicketsPage = { items: [], counts: { upcoming: 0, past: 0 } };
const RECEIVED: ReceivedTicket = {
  transferId: TRANSFER,
  reference: "#1A2B3C4D",
  fromName: "Sam",
  holderName: "Alex Doe",
  acceptedAt: "2026-12-01T00:00:00.000Z",
  status: "valid",
  eventTitle: "Event 7",
  eventListed: true,
  ticket: { ticketCode: "7KQM-2HXD", ticketTypeName: "General admission", checkedInAt: null },
};

const busy = () => new ApiError(409, "still being set up", undefined, { code: "checkout_in_progress", retryAfterSeconds: 2 });

afterEach(() => {
  checkoutAttempts.reset();
  jest.useRealTimers();
});

describe("starting a checkout", () => {
  it("POSTs the basket with the PaymentSheet, an Idempotency-Key, the account's token and a longer timeout", async () => {
    const api = fakeApi(() => PAID);
    await expect(startCheckout(api, EVENT, { lineItems: LINES, ...BUYER, trackingCode: "abcd2345" })).resolves.toEqual(PAID);
    const [call] = api.calls;
    expect(call?.path).toBe(`/events/${EVENT}/checkout`);
    expect(call?.options).toMatchObject({ method: "POST", timeoutMs: CHECKOUT_REQUEST_TIMEOUT_MS });
    // The Bearer token goes (auth isn't turned off).
    expect(call?.options.auth).toBeUndefined();
    expect(call?.options.headers?.["idempotency-key"]).toMatch(UUID_V4);
    // Ids and quantities only: never a price, a total or a status.
    expect(call?.options.body).toEqual({ lineItems: LINES, ...BUYER, trackingCode: "abcd2345", paymentUi: "payment_sheet" });
  });

  it("sends seats with any general admission lines, and no tracking code when there's none", () => {
    const seats = { mapVersion: 3, seatIds: ["A1", "A2"] };
    expect(checkoutBody({ seats, ...BUYER })).toEqual({ seats, ...BUYER, paymentUi: "payment_sheet" });
    expect(checkoutBody({ seats, lineItems: LINES, ...BUYER })).toEqual({ seats, lineItems: LINES, ...BUYER, paymentUi: "payment_sheet" });
    // General admission always sends its lines: the API says what's wrong with none.
    expect(checkoutBody({ ...BUYER })).toEqual({ lineItems: [], ...BUYER, paymentUi: "payment_sheet" });
  });

  it("leaves paymentUi out of a free basket: a server with paying in the app off refuses any checkout that asks for it", () => {
    expect(checkoutBody({ lineItems: LINES, ...BUYER, free: true })).toEqual({ lineItems: LINES, ...BUYER });
    expect(checkoutBody({ lineItems: LINES, ...BUYER, free: false })).toHaveProperty("paymentUi", "payment_sheet");
  });

  it("shares a double press, keeps the key after a server error, and starts afresh after a success or a new basket", async () => {
    let answer: () => unknown = () => {
      throw new ApiError(500, "Something went wrong.");
    };
    const api = fakeApi(() => answer());
    const key = (i: number) => api.calls[i]?.options.headers?.["idempotency-key"];

    await expect(startCheckout(api, EVENT, { lineItems: LINES, ...BUYER })).rejects.toMatchObject({ status: 500 });
    expect(checkoutAttempts.currentKey(EVENT)).toBe(key(0));

    answer = () => PAID;
    const [a, b] = await Promise.all([startCheckout(api, EVENT, { lineItems: LINES, ...BUYER }), startCheckout(api, EVENT, { lineItems: LINES, ...BUYER })]);
    expect(b).toBe(a);
    expect(api.calls).toHaveLength(2);
    expect(key(1)).toBe(key(0));
    expect(checkoutAttempts.currentKey(EVENT)).toBeUndefined();

    await startCheckout(api, EVENT, { lineItems: LINES, ...BUYER });
    await startCheckout(api, EVENT, { lineItems: LINES, ...BUYER, buyerName: "Alexa Doe" });
    expect(new Set([key(1), key(2), key(3)]).size).toBe(3);
  });

  it("retries an in-progress 409 after its Retry-After and a lost answer once, with the same key", async () => {
    jest.useFakeTimers();
    const answers: (() => unknown)[] = [
      () => {
        throw new ApiError(0, "offline");
      },
      () => {
        throw busy();
      },
      () => PAID,
    ];
    const api = fakeApi(() => (answers.shift() ?? (() => PAID))());
    const result = startCheckout(api, EVENT, { lineItems: LINES, ...BUYER });
    await jest.advanceTimersByTimeAsync(1000);
    expect(api.calls).toHaveLength(2);
    await jest.advanceTimersByTimeAsync(1999);
    expect(api.calls).toHaveLength(2);
    await jest.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toEqual(PAID);
    expect(new Set(api.calls.map((c) => c.options.headers?.["idempotency-key"])).size).toBe(1);
  });

  it("drops the key after a refusal, reading its code", async () => {
    const api = fakeApi(() => {
      throw new ApiError(409, "This checkout has ended. Start a new checkout.", undefined, { code: "checkout_expired" });
    });
    const err = await startCheckout(api, EVENT, { lineItems: LINES, ...BUYER }).catch((e: unknown) => e);
    expect(checkoutErrorCode(err)).toBe("checkout_expired");
    expect(checkoutAttempts.currentKey(EVENT)).toBeUndefined();
    expect(checkoutErrorCode(new Error("x"))).toBeUndefined();
  });

  it("never retries the caller's cancel, and keeps the key for the next press", async () => {
    const api = fakeApi(() => {
      throw new RequestAbortedError();
    });
    await expect(startCheckout(api, EVENT, { lineItems: LINES, ...BUYER })).rejects.toBeInstanceOf(RequestAbortedError);
    expect(api.calls).toHaveLength(1);
    expect(checkoutAttempts.currentKey(EVENT)).toBe(api.calls[0]?.options.headers?.["idempotency-key"]);
  });

  it("never puts an event id that isn't a uuid into a path", async () => {
    const api = fakeApi(() => PAID);
    for (const bad of ["../orders", "abc", ""]) {
      await expect(startCheckout(api, bad, { lineItems: LINES, ...BUYER })).rejects.toMatchObject({ name: "ApiError", status: 404 });
    }
    expect(api.calls).toHaveLength(0);
  });
});

describe("the order a checkout made", () => {
  it("is a paid checkout's orderId, or a free one's confirmation page's session_id, read strictly", () => {
    expect(checkoutOrderId(PAID)).toBe(ORDER);
    expect(checkoutOrderId({ url: `https://sheltuh.com.au/checkout/success?session_id=${ORDER}` })).toBe(ORDER);
    expect(checkoutOrderId({ url: `/checkout/success?session_id=${ORDER}` })).toBe(ORDER);
    expect(checkoutOrderId({ status: "confirmation_sent", expiresInHours: 24 })).toBeNull();
    for (const url of [
      `https://sheltuh.com.au/checkout/success?session_id=${ORDER.toUpperCase()}`,
      `https://sheltuh.com.au/checkout/success?session_id=${ORDER}x`,
      `https://sheltuh.com.au/checkout/success?session_id=${ORDER}&session_id=${ORDER}`,
      `https://sheltuh.com.au/checkout/pay?session_id=${ORDER}`,
      `https://sheltuh.com.au/checkout/success?session_id=${ORDER}#x`,
      `https://sheltuh.com.au/checkout/success?other=${ORDER}`,
      `/checkout/success?session_id=ord_123`,
    ]) {
      expect(checkoutOrderId({ url })).toBeNull();
    }
    expect(checkoutOrderId({ url: "/checkout/pay?order=x", orderId: "ord_bad" })).toBeNull();
    expect(isOrderId(ORDER)).toBe(true);
    expect(isOrderId(`${ORDER}0`)).toBe(false);
  });
});

describe("after the checkout starts", () => {
  it("reads the payment view and cancels without the token (the order id is the credential)", async () => {
    const api = fakeApi((path) => (path.endsWith("/cancel") ? CANCELLED : OPEN));
    const signal = new AbortController().signal;
    await expect(getCheckoutPayment(api, ORDER, signal)).resolves.toEqual(OPEN);
    await expect(cancelCheckout(api, ORDER)).resolves.toEqual(CANCELLED);
    expect(api.calls).toEqual([
      { path: `/orders/by-session/${ORDER}/payment`, options: { auth: false, signal } },
      { path: `/orders/by-session/${ORDER}/cancel`, options: { method: "POST", auth: false } },
    ]);
  });

  it("reads the order with the account's token", async () => {
    const api = fakeApi(() => PENDING);
    await expect(getOrder(api, ORDER)).resolves.toEqual(PENDING);
    expect(api.calls).toEqual([{ path: `/orders/by-session/${ORDER}`, options: { signal: undefined } }]);
  });

  it("never puts an id that isn't an order's into a path", async () => {
    const api = fakeApi(() => OPEN);
    for (const bad of ["../me", "ord_123", ORDER.toUpperCase(), `${ORDER}/payment`, ""]) {
      await expect(getCheckoutPayment(api, bad)).rejects.toMatchObject({ status: 404, message: "Order not found." });
      await expect(cancelCheckout(api, bad)).rejects.toMatchObject({ status: 404 });
      await expect(getOrder(api, bad)).rejects.toMatchObject({ status: 404 });
    }
    expect(api.calls).toHaveLength(0);
  });
});

describe("Me → Tickets", () => {
  it("reads pages of the account's tickets with their cursor", async () => {
    const api = fakeApi(() => TICKETS);
    await expect(getMyTickets(api)).resolves.toEqual(TICKETS);
    await getMyTickets(api, { cursor: "abc=+/" });
    expect(api.calls.map((c) => c.path)).toEqual(["/me/tickets", "/me/tickets?cursor=abc%3D%2B%2F"]);
    expect(api.calls.every((c) => c.options.auth === undefined)).toBe(true);
  });

  it("reads a received ticket by its uuid only", async () => {
    const api = fakeApi(() => RECEIVED);
    await expect(getReceivedTicket(api, TRANSFER)).resolves.toEqual(RECEIVED);
    expect(api.calls[0]?.path).toBe(`/me/received-tickets/${TRANSFER}`);
    await expect(getReceivedTicket(api, "../tickets")).rejects.toMatchObject({ status: 404, message: "Ticket not found." });
    expect(api.calls).toHaveLength(1);
  });
});
