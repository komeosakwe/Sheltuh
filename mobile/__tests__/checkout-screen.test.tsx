import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as WebBrowser from "expo-web-browser";
import type { ReactNode } from "react";
import { AccessibilityInfo, Alert, BackHandler } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { cancelCheckout, getCheckoutPayment, getOrder, startCheckout } from "~/api/checkout";
import { ApiError, type ApiClient } from "~/api/client";
import { AuthContext, type AuthState } from "~/auth/AuthProvider";
import { checkoutDraft, openNativeCheckout } from "~/fan/checkout/checkout-draft";
import { CheckoutScreen, SEAT_RELEASE_WAIT_MS } from "~/fan/checkout/CheckoutScreen";
import { checkoutSelections } from "~/fan/checkout/checkout-store";
import { loadStripeModule, type StripeModule } from "~/fan/checkout/stripe-module";
import { seatCheckout } from "~/fan/seats/handoff";
import type { TicketsCache } from "~/fan/tickets/tickets-cache";
import { chosenTicket, clearTicketsStore } from "~/fan/tickets/tickets-store";
import { adaptPublicEvent, type CustomerOrder, type OrderPaymentLookup, type SheltuhEvent } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { siteUrl } from "~/ui/legal";
import { fakeAuth } from "./fake-auth";
import { publicEvent, ticket } from "./fan-fixtures";

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, Stack: { Screen: () => null } }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));
// Jest has no app manifest for expo-linking's scheme: as a store build's would answer.
jest.mock("expo-linking", () => ({ ...jest.requireActual("expo-linking"), createURL: jest.fn((path: string) => `au.com.sheltuh.app://${path}`) }));

const mockApi: ApiClient = { origin: "https://sheltuh.example", request: jest.fn(), assetUrl: (path) => (path ? `https://sheltuh.example${path}` : undefined) };
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));
jest.mock("~/api/checkout", () => ({
  ...jest.requireActual("~/api/checkout"),
  startCheckout: jest.fn(),
  getCheckoutPayment: jest.fn(),
  cancelCheckout: jest.fn(async () => ({ status: "released", eventTitle: "Neon Static" })),
  getOrder: jest.fn(),
}));
jest.mock("~/fan/checkout/stripe-module", () => ({ loadStripeModule: jest.fn() }));
const mockMember = { askToConfirmEmail: jest.fn() };
jest.mock("~/fan/member/MemberProvider", () => ({ FAN_SIGN_IN: "/account/sign-in", useMember: () => mockMember }));
const mockCache = { epoch: jest.fn(() => 3), writeView: jest.fn(async () => undefined) } as unknown as TicketsCache & { writeView: jest.Mock };
jest.mock("~/fan/tickets/device", () => ({ deviceTicketsCache: () => mockCache }));

const start = jest.mocked(startCheckout);
const payment = jest.mocked(getCheckoutPayment);
const order = jest.mocked(getOrder);
const cancel = jest.mocked(cancelCheckout);
const loadStripe = jest.mocked(loadStripeModule);
const openBrowser = jest.mocked(WebBrowser.openBrowserAsync);

const ORDER_ID = `ord_${"c".repeat(32)}`;
const FREE_ORDER_ID = `ord_${"f".repeat(32)}`;
/** Key-like values are put together at run time, so none sits in the source as a literal. */
const PK = ["pk", "test", "Abc123"].join("_");
const SECRET = ["pi", "3Abc", "secret", "Xyz"].join("_");
const SIGNED_IN: AuthState = { status: "signed-in", userId: "acct-1", email: "fan@example.com", isAdmin: false, emailConfirmed: true };

/** A$23 buyer-pays: A$24.88 each all-inclusive (6% + A$0.50), two of them A$49.76. */
const EVENT: SheltuhEvent = adaptPublicEvent(publicEvent(1, { title: "Neon Static", ticketTypes: [ticket({ id: "t1", name: "Early", priceCents: 2300 })] }));
const FREE_EVENT: SheltuhEvent = adaptPublicEvent(
  publicEvent(2, { title: "Open Studio", ticketTypes: [ticket({ id: "f1", name: "Free entry", priceCents: 0, feePolicy: "buyer-pays" })] }),
);

function openLookup(overrides: Partial<Extract<OrderPaymentLookup, { status: "open" }>> = {}): OrderPaymentLookup {
  const now = Date.now();
  return {
    status: "open",
    clientSecret: SECRET,
    expiresAt: new Date(now + 15 * 60_000).toISOString(),
    serverTime: new Date(now).toISOString(),
    paymentSheet: { publishableKey: PK },
    eventTitle: "Neon Static",
    seated: false,
    lines: [{ ticketTypeName: "Early", quantity: 2, unitTotalCents: 2488, lineTotalCents: 4976, buyerPaysFee: true }],
    subtotalCents: 4600,
    buyerFeeCents: 376,
    totalCents: 4976,
    ...overrides,
  };
}

const PAID: CustomerOrder = {
  status: "paid",
  reference: "#7C1F2E0A",
  eventTitle: "Neon Static",
  eventListed: true,
  eventSlug: "event-1",
  buyerName: "Alex Example",
  subtotalCents: 4600,
  buyerFeeCents: 376,
  totalCents: 4976,
  tickets: [
    { ticketCode: "7KQM-2HXD", ticketTypeName: "Early", ticketNumber: 1 },
    { ticketCode: "8LRN-3JYE", ticketTypeName: "Early", ticketNumber: 2 },
  ],
};

type Fn = jest.Mock<Promise<unknown>, unknown[]>;
interface FakeStripe {
  initStripe: Fn;
  initPaymentSheet: Fn;
  presentPaymentSheet: Fn;
  handleURLCallback: Fn;
}

function fakeStripe(): StripeModule & FakeStripe {
  return {
    CollectionMode: { AUTOMATIC: "automatic", NEVER: "never", ALWAYS: "always" },
    AddressCollectionMode: { AUTOMATIC: "automatic", NEVER: "never", FULL: "full" },
    PaymentSheetError: { Canceled: "Canceled", Failed: "Failed", Timeout: "Timeout" },
    initStripe: jest.fn(async () => undefined),
    initPaymentSheet: jest.fn(async () => ({})),
    presentPaymentSheet: jest.fn(async () => ({})),
    handleURLCallback: jest.fn(async () => true),
  } as unknown as StripeModule & FakeStripe;
}

let stripe: ReturnType<typeof fakeStripe>;

async function openWith(event: SheltuhEvent, quantities: Record<string, number>, extra: { seats?: Parameters<typeof openNativeCheckout>[2]["seats"]; ref?: string } = {}) {
  await openNativeCheckout({ push: jest.fn() }, event, { eventId: event.id, quantities, ...(extra.seats ? { seats: extra.seats } : {}) }, extra.ref);
}

async function show(auth: AuthState = SIGNED_IN) {
  const value = fakeAuth(auth);
  const tree = (children: ReactNode) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <AuthContext.Provider value={value}>
        <PaletteScope palette={dark}>{children}</PaletteScope>
      </AuthContext.Provider>
    </SafeAreaProvider>
  );
  await render(tree(<CheckoutScreen />));
}

async function typeName(name = "Alex Example") {
  await fireEvent.changeText(screen.getByTestId("buyer-name"), name);
}

async function press(label: string | RegExp) {
  await fireEvent.press(screen.getByRole("button", { name: label }));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockRouter.canGoBack.mockReturnValue(true);
  checkoutDraft.clear();
  checkoutSelections.clearAll();
  clearTicketsStore();
  stripe = fakeStripe();
  loadStripe.mockResolvedValue(stripe);
  start.mockResolvedValue({ url: `/checkout/pay?order=${ORDER_ID}`, orderId: ORDER_ID });
  payment.mockResolvedValue(openLookup());
  order.mockResolvedValue(PAID);
  cancel.mockResolvedValue({ status: "released", eventTitle: "Neon Static" });
});

describe("a seated checkout (the seat picker's Continue) hands how it ended back to the picker", () => {
  /** Two Stalls seats at A$30 buyer-pays: A$32.30 each, A$64.60 in all. */
  const SEATED: SheltuhEvent = adaptPublicEvent(
    publicEvent(3, { title: "Quartet", seating: { version: 4 }, ticketTypes: [ticket({ id: "s1", name: "Stalls", priceCents: 3000, seated: true } as Parameters<typeof ticket>[0])] }),
  );
  const SEATS = { mapVersion: 4, seats: [{ seatId: "B1", ticketTypeId: "s1", label: "Stalls · Row B · Seat 1" }, { seatId: "B2", ticketTypeId: "s1", label: "Stalls · Row B · Seat 2" }] };
  const SEATED_PRICES = { seated: true, totalCents: 6460, buyerFeeCents: 460, subtotalCents: 6000, lines: [{ ticketTypeName: "Stalls", quantity: 2, unitTotalCents: 3230, lineTotalCents: 6460, buyerPaysFee: true }] };
  const seatedLookup = () => openLookup(SEATED_PRICES);

  async function payForSeats() {
    await openWith(SEATED, {}, { seats: SEATS });
    await show();
    await typeName();
    await fireEvent.press(screen.getByRole("button", { name: /^Pay A\$/ }));
  }

  beforeEach(() => {
    seatCheckout.clearAll();
    payment.mockResolvedValue(seatedLookup());
  });

  it.each([
    ["409 seats_unavailable", new ApiError(409, "Some seats were taken.", { seats: "x" }, { code: "seats_unavailable", seatIds: ["B2"] }), { kind: "seats_taken", seatIds: ["B2"] }],
    ["409 seat_map_changed", new ApiError(409, "The seat map has changed.", { seatMapVersion: "x" }, { code: "seat_map_changed" }), { kind: "map_changed" }],
    ["429 hold_cap", new ApiError(429, "Busy.", undefined, { code: "hold_cap", seatIds: ["B1", "B2"] }), { kind: "busy", code: "hold_cap" }],
    ["429 client_rate_limited", new ApiError(429, "Busy.", undefined, { code: "client_rate_limited" }), { kind: "busy", code: "client_rate_limited" }],
  ])("%s: straight back to the picker, which says it", async (_, error, expected) => {
    start.mockRejectedValueOnce(error);
    await payForSeats();
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    expect(seatCheckout.takeReturn(SEATED.id)).toEqual(expected);
    expect(checkoutDraft.get()).toBeNull();
    expect(payment).not.toHaveBeenCalled();
  });

  it("a refusal that isn't the picker's (a 409 without a seat code) stays on the checkout", async () => {
    start.mockRejectedValueOnce(new ApiError(409, "Only 1 of these tickets is left."));
    await payForSeats();
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(seatCheckout.takeReturn(SEATED.id)).toBeUndefined();
  });

  it("Close after the order: waits for the cancel, then the picker hears the seats were released", async () => {
    stripe.presentPaymentSheet.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    let answer: (value: { status: "released"; eventTitle: string }) => void = () => undefined;
    cancel.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await payForSeats();
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
    await press("Close checkout");
    expect(cancel).toHaveBeenCalledWith(mockApi, ORDER_ID);
    // Not back yet: the picker would read nothing as it came into view.
    expect(mockRouter.back).not.toHaveBeenCalled();
    // A second Close (or Android back) while it waits does nothing more.
    await press("Close checkout");
    expect(cancel).toHaveBeenCalledTimes(1);
    await act(async () => answer({ status: "released", eventTitle: "Quartet" }));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(seatCheckout.takeReturn(SEATED.id)).toEqual({ kind: "released" });
  });

  it("Close whose cancel fails: release_failed (the hold lapses by itself)", async () => {
    stripe.presentPaymentSheet.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    cancel.mockRejectedValueOnce(new ApiError(0, "offline"));
    await payForSeats();
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
    await press("Close checkout");
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    expect(seatCheckout.takeReturn(SEATED.id)).toEqual({ kind: "release_failed" });
  });

  it("Close whose cancel doesn't answer in time: back anyway, release_failed", async () => {
    stripe.presentPaymentSheet.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    cancel.mockImplementationOnce(() => new Promise(() => undefined));
    await payForSeats();
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
    jest.useFakeTimers();
    try {
      await press("Close checkout");
      expect(mockRouter.back).not.toHaveBeenCalled();
      await act(async () => jest.advanceTimersByTime(SEAT_RELEASE_WAIT_MS));
      expect(mockRouter.back).toHaveBeenCalledTimes(1);
      expect(seatCheckout.takeReturn(SEATED.id)).toEqual({ kind: "release_failed" });
    } finally {
      jest.useRealTimers();
    }
  });

  it("the time to pay runs out: expired", async () => {
    stripe.presentPaymentSheet.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    const now = Date.now();
    payment
      .mockResolvedValueOnce(openLookup({ ...SEATED_PRICES, expiresAt: new Date(now + 1200).toISOString(), serverTime: new Date(now).toISOString() }))
      .mockResolvedValueOnce({ status: "closed", reason: "time_up", eventTitle: "Quartet", seated: true });
    await payForSeats();
    await waitFor(() => expect(screen.getByRole("header", { name: "Time’s up" })).toBeTruthy(), { timeout: 6000 });
    expect(seatCheckout.takeReturn(SEATED.id)).toEqual({ kind: "expired" });
  });

  it("paid: done (the picker forgets the seats)", async () => {
    seatCheckout.keep(SEATED.id, { mapVersion: 4, selectedIds: ["B1", "B2"], gaQuantities: {} });
    order.mockResolvedValue({ ...PAID, eventTitle: "Quartet" });
    await payForSeats();
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re going" })).toBeTruthy());
    expect(seatCheckout.takeReturn(SEATED.id)).toEqual({ kind: "done" });
    expect(seatCheckout.kept(SEATED.id)).toBeUndefined();
  });

  it("a general admission checkout hands nothing back", async () => {
    stripe.presentPaymentSheet.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
    await press("Close checkout");
    // Not waited on: back at once, as before.
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(seatCheckout.takeReturn(EVENT.id)).toBeUndefined();
  });
});

describe("the checkout screen", () => {
  it("closes at once with no draft (a restored route)", async () => {
    await show();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Checkout")).toBeNull();
  });

  it("shows the event, the order (the panel's figures), the account's email, the legal line and Pay", async () => {
    await openWith(EVENT, { t1: 2 });
    await show();
    expect(screen.getByRole("header", { name: "Checkout" })).toBeTruthy();
    expect(screen.getByText("Neon Static")).toBeTruthy();
    expect(screen.getByLabelText(/^Early, 2 × A\$24\.88/)).toBeTruthy();
    expect(screen.getByTestId("order-total")).toHaveTextContent("A$49.76");
    expect(screen.getByText("Includes A$3.76 in booking fees.")).toBeTruthy();
    expect(screen.getByLabelText("Email, fan@example.com")).toBeTruthy();
    expect(screen.getByText("Your name and email are shared with the host of this event.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Purchase Terms" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toBeTruthy();
    expect(screen.getByText("Card details go to Stripe, not Sheltüh.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay A$49.76" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close checkout" })).toBeTruthy();
    expect(screen.queryByTestId("checkout-countdown")).toBeNull();
  });

  it("asks for a name before anything is sent", async () => {
    await openWith(EVENT, { t1: 2 });
    await show();
    await press("Pay A$49.76");
    // The input says its own error (the visible line is hidden from screen readers so it isn't read twice).
    expect(screen.getByTestId("buyer-name").props.accessibilityLabel).toBe("Your name. Enter your name.");
    expect(screen.getByText("Enter your name.", { includeHiddenElements: true })).toBeTruthy();
    expect(start).not.toHaveBeenCalled();
    expect(loadStripe).not.toHaveBeenCalled();
  });

  it("pays: the order, the server's payment, Stripe's sheet, then You're going with the tickets, kept on the phone", async () => {
    order.mockResolvedValueOnce({ status: "pending" }).mockResolvedValue(PAID);
    await openWith(EVENT, { t1: 2 }, { ref: "k7m2qx" });
    checkoutSelections.set(EVENT.id, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");

    await waitFor(() => expect(screen.getByRole("header", { name: "You’re going" })).toBeTruthy(), { timeout: 5000 });
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith(mockApi, EVENT.id, {
      lineItems: [{ ticketTypeId: "t1", quantity: 2 }],
      buyerEmail: "fan@example.com",
      buyerName: "Alex Example",
      trackingCode: "k7m2qx",
    });
    expect(payment).toHaveBeenCalledWith(mockApi, ORDER_ID);
    expect(stripe.initStripe).toHaveBeenCalledWith(expect.objectContaining({ publishableKey: PK }));
    expect(stripe.initPaymentSheet).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentIntentClientSecret: SECRET,
        merchantDisplayName: "Sheltüh",
        primaryButtonLabel: "Pay A$49.76",
        allowsDelayedPaymentMethods: false,
        returnURL: "au.com.sheltuh.app://stripe-redirect",
        googlePay: { merchantCountryCode: "AU", currencyCode: "AUD", testEnv: true },
        defaultBillingDetails: { name: "Alex Example", email: "fan@example.com" },
      }),
    );
    // No merchant ID in this build's env: no Apple Pay.
    expect(stripe.initPaymentSheet.mock.calls[0]?.[0]).not.toHaveProperty("applePay");
    expect(stripe.presentPaymentSheet).toHaveBeenCalledTimes(1);
    expect(order).toHaveBeenCalledWith(mockApi, ORDER_ID);
    expect(screen.getByText("2 tickets for Neon Static. We’ve emailed them to fan@example.com too.")).toBeTruthy();
    expect(screen.getByText("Order #7C1F2E0A")).toBeTruthy();
    expect(screen.getByLabelText("Early, ticket 2 of 2")).toBeTruthy();
    // The selection starts again, and the tickets are written to the encrypted cache (with the epoch from the start).
    expect(checkoutSelections.get(EVENT.id)).toBeUndefined();
    expect(mockCache.writeView).toHaveBeenCalledWith("acct-1", `order:${ORDER_ID}`, expect.objectContaining({ kind: "order", reference: "#7C1F2E0A" }), 3);

    await press("View in Tickets");
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenNthCalledWith(1, "/tickets");
    expect(mockRouter.push).toHaveBeenNthCalledWith(2, "/tickets/view");
    expect(chosenTicket("acct-1")).toMatchObject({ kind: "order", orderId: ORDER_ID, heldCount: 2, ticketTypeName: "Early", eventTitle: "Neon Static" });
    expect(checkoutDraft.get()).toBeNull();
  });

  it("Done goes back to the event page", async () => {
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("button", { name: "Done" })).toBeTruthy());
    await press("Done");
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("a declined card says so; Pay again reads the payment again first and presents the same order", async () => {
    stripe.presentPaymentSheet
      .mockResolvedValueOnce({ error: { code: "Failed", message: "declined", localizedMessage: "Your card was declined." } })
      .mockResolvedValueOnce({});
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Your card was declined. You haven’t been charged."));
    expect(screen.getByTestId("checkout-notice").props.accessibilityRole).toBe("alert");
    // The order is open: its countdown, the name read-only, Close still there.
    expect(screen.getByTestId("checkout-countdown")).toBeTruthy();
    expect(screen.queryByTestId("buyer-name")).toBeNull();
    expect(screen.getByLabelText("Your name, Alex Example")).toBeTruthy();
    expect(payment).toHaveBeenCalledTimes(1);

    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re going" })).toBeTruthy());
    expect(start).toHaveBeenCalledTimes(1);
    expect(payment).toHaveBeenCalledTimes(2);
    expect(stripe.presentPaymentSheet).toHaveBeenCalledTimes(2);
  });

  it("a cancelled sheet says the buyer wasn't charged; Close then cancels the order and says so", async () => {
    stripe.presentPaymentSheet.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions");
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Payment not completed. You haven’t been charged."));
    expect(screen.getByTestId("checkout-notice").props.accessibilityRole).toBeUndefined();

    await press("Close checkout");
    expect(cancel).toHaveBeenCalledWith(mockApi, ORDER_ID);
    expect(announce).toHaveBeenCalledWith("Checkout closed. You haven’t been charged.", { queue: true });
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(checkoutDraft.get()).toBeNull();
  });

  it("closing finds the order paid meanwhile: says it went through, with a way to the tickets", async () => {
    stripe.presentPaymentSheet.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    cancel.mockResolvedValueOnce({ status: "paid", eventTitle: "Neon Static" });
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
    await press("Close checkout");
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Your payment went through", "Your tickets are in Tickets.", expect.any(Array)));
    const buttons = alert.mock.calls[0]?.[2] as { text: string; onPress?: () => void }[];
    buttons.find((button) => button.text === "View tickets")?.onPress?.();
    expect(mockRouter.push).toHaveBeenCalledWith("/tickets");
  });

  it("Close before an order just closes, cancelling nothing", async () => {
    await openWith(EVENT, { t1: 2 });
    await show();
    await press("Close checkout");
    expect(cancel).not.toHaveBeenCalled();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it("Android back closes, and is swallowed while the order is being made", async () => {
    type BackListener = Parameters<typeof BackHandler.addEventListener>[1];
    const handlers: BackListener[] = [];
    const listen = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_type, handler) => {
      handlers.push(handler);
      return { remove: () => handlers.splice(handlers.indexOf(handler), 1) };
    });
    const pressBack = () => handlers.at(-1)?.({ type: "hardwareBackPress", timeStamp: Date.now() });
    try {
      let finish: (value: { url: string; orderId: string }) => void = () => undefined;
      start.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      await openWith(EVENT, { t1: 2 });
      await show();
      await typeName();
      // Not awaited: the press's own promise waits on the order, which this test holds open.
      const pressing = fireEvent.press(screen.getByRole("button", { name: "Pay A$49.76" }));
      await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      expect(screen.getByRole("button", { name: "Starting checkout…" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Close checkout" })).toBeNull();
      let swallowed: boolean | null | undefined;
      await act(async () => {
        swallowed = pressBack();
      });
      expect(swallowed).toBe(true);
      expect(mockRouter.back).not.toHaveBeenCalled();
      await act(async () => {
        finish({ url: `/checkout/pay?order=${ORDER_ID}`, orderId: ORDER_ID });
        await pressing;
      });
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re going" })).toBeTruthy());
      await act(async () => {
        pressBack();
      });
      expect(mockRouter.back).toHaveBeenCalledTimes(1);
    } finally {
      listen.mockRestore();
    }
  });

  it("a 401 opens sign-in and keeps the name; signed out, Pay goes straight to sign-in", async () => {
    start.mockRejectedValueOnce(new ApiError(401, "You’ve been signed out. Sign in again."));
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith("/account/sign-in"));
    expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Sign in, then try again. You haven’t been charged.");
    expect(screen.getByTestId("buyer-name").props.value).toBe("Alex Example");
  });

  it("signed out, Pay opens sign-in without a call", async () => {
    await openWith(EVENT, { t1: 2 });
    await show({ status: "signed-out" });
    await typeName();
    await press("Pay A$49.76");
    expect(mockRouter.push).toHaveBeenCalledWith("/account/sign-in");
    expect(start).not.toHaveBeenCalled();
  });

  it("an unconfirmed email gets the confirm alert, not the call; the server's 403 too", async () => {
    await openWith(EVENT, { t1: 2 });
    await show({ ...SIGNED_IN, emailConfirmed: false });
    await typeName();
    await press("Pay A$49.76");
    expect(mockMember.askToConfirmEmail).toHaveBeenCalledWith("Confirm your email to get tickets");
    expect(start).not.toHaveBeenCalled();
  });

  it("the server's 403 (a stale session flag) gets the confirm alert too", async () => {
    start.mockRejectedValueOnce(new ApiError(403, "Verify your email address first."));
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(mockMember.askToConfirmEmail).toHaveBeenCalledWith("Confirm your email to get tickets"));
    expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Confirm your email, then try again. You haven’t been charged.");
  });

  it("paying in the app switched off (503 PAYMENT_SHEET_OFF): the web's checkout opens instead", async () => {
    const off = "Paying in the app isn't available yet.";
    start.mockRejectedValueOnce(new ApiError(503, off, { paymentUi: off }, { error: off, fieldErrors: { paymentUi: off } }));
    await openWith(EVENT, { t1: 2 }, { ref: "k7m2qx" });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(openBrowser).toHaveBeenCalledWith(`${siteUrl("")}/events/event-1?ref=k7m2qx#tickets`));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(stripe.presentPaymentSheet).not.toHaveBeenCalled();
  });

  it("card payments off (503 without the switch's field): says so, and goes back to the event", async () => {
    start.mockRejectedValueOnce(new ApiError(503, "Card payments aren't available."));
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "Card payments aren’t available right now" })).toBeTruthy());
    expect(openBrowser).not.toHaveBeenCalled();
    await press("Back to the event");
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it("a 429 says to wait; offline says to check the connection; both keep Pay", async () => {
    start.mockRejectedValueOnce(new ApiError(429, "You've started a lot of checkouts.", undefined, { code: "client_rate_limited" }));
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Too many tries. Wait a minute, then try again. You haven’t been charged."));
    start.mockRejectedValueOnce(new ApiError(0, "Couldn’t reach Sheltüh."));
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("You’re offline. Check your connection, then try again. You haven’t been charged."));
    expect(screen.getByRole("button", { name: "Pay A$49.76" })).toBeTruthy();
  });

  it("offline on the payment read, with the order made: says so, and Pay reads it again", async () => {
    payment.mockRejectedValueOnce(new ApiError(0, "Couldn’t reach Sheltüh."));
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent(/You’re offline/));
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re going" })).toBeTruthy());
    expect(start).toHaveBeenCalledTimes(1);
    expect(payment).toHaveBeenCalledTimes(2);
  });

  it("the deadline passes with the order open: the server's time's up, and Start again goes back", async () => {
    stripe.presentPaymentSheet.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    const now = Date.now();
    payment
      .mockResolvedValueOnce(openLookup({ expiresAt: new Date(now + 1200).toISOString(), serverTime: new Date(now).toISOString() }))
      .mockResolvedValueOnce({ status: "closed", reason: "time_up", eventTitle: "Neon Static", seated: false });
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "Time’s up" })).toBeTruthy(), { timeout: 6000 });
    expect(screen.getByText("Your order wasn’t placed and you haven’t been charged.")).toBeTruthy();
    expect(payment).toHaveBeenCalledTimes(2);
    expect(checkoutSelections.get(EVENT.id)).toBeUndefined();
    await press("Start again");
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it("a total the server prices differently is shown first; the next Pay presents", async () => {
    payment.mockResolvedValue(openLookup({ totalCents: 5240, lines: [{ ticketTypeName: "Early", quantity: 2, unitTotalCents: 2620, lineTotalCents: 5240, buyerPaysFee: true }] }));
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("The total is now A$52.40."));
    expect(stripe.presentPaymentSheet).not.toHaveBeenCalled();
    expect(screen.getByTestId("order-total")).toHaveTextContent("A$52.40");
    await press("Pay A$52.40");
    await waitFor(() => expect(stripe.presentPaymentSheet).toHaveBeenCalledTimes(1));
    expect(stripe.initPaymentSheet).toHaveBeenCalledWith(expect.objectContaining({ primaryButtonLabel: "Pay A$52.40" }));
  });

  it("a build without Stripe's module says card payments aren't available, and makes no order", async () => {
    loadStripe.mockResolvedValue(null);
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "Card payments aren’t available" })).toBeTruthy());
    expect(start).not.toHaveBeenCalled();
  });

  it("refused tickets say why, and Change tickets goes back to the panel", async () => {
    start.mockRejectedValueOnce(new ApiError(409, "Only 1 of these tickets is left."));
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Only 1 of these tickets is left. Change your tickets and try again."));
    await press("Change tickets");
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it("free tickets: Get free tickets, no sheet, straight to You're going", async () => {
    start.mockResolvedValueOnce({ url: `/checkout/success?session_id=${FREE_ORDER_ID}` });
    order.mockResolvedValueOnce({ ...PAID, totalCents: 0, subtotalCents: 0, buyerFeeCents: 0, eventTitle: "Open Studio", tickets: [{ ticketCode: "9MSP-4KZF", ticketTypeName: "Free entry" }] });
    await openWith(FREE_EVENT, { f1: 1 });
    await show();
    expect(screen.getByText("No booking fee.")).toBeTruthy();
    expect(screen.queryByText("Card details go to Stripe, not Sheltüh.")).toBeNull();
    await typeName();
    await press("Get free tickets");
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re going" })).toBeTruthy());
    expect(screen.getByText("1 ticket for Open Studio. We’ve emailed them to fan@example.com too.")).toBeTruthy();
    expect(order).toHaveBeenCalledWith(mockApi, FREE_ORDER_ID);
    expect(loadStripe).not.toHaveBeenCalled();
    expect(payment).not.toHaveBeenCalled();
  });

  it("a free order waiting on its emailed link says to check the inbox", async () => {
    start.mockResolvedValueOnce({ status: "confirmation_sent", expiresInHours: 24 });
    await openWith(FREE_EVENT, { f1: 1 });
    await show();
    await typeName();
    await press("Get free tickets");
    await waitFor(() => expect(screen.getByRole("header", { name: "Check your inbox" })).toBeTruthy());
    expect(screen.getByText(/We sent a link to fan@example.com\. Press Confirm in the email within 24 hours\./)).toBeTruthy();
  });

  it("hands chosen seats over as the seated checkout's `seats`, with their labels in the summary", async () => {
    const seated = adaptPublicEvent(
      publicEvent(3, { title: "Quartet", ticketTypes: [ticket({ id: "s1", name: "Stalls", priceCents: 3000, seated: true } as Parameters<typeof ticket>[0])] }),
    );
    await openWith(seated, {}, { seats: { mapVersion: 4, seats: [{ seatId: "seat-a", ticketTypeId: "s1", label: "Stalls · Row F · Seat 12" }, { seatId: "seat-b", ticketTypeId: "s1" }] } });
    await show();
    expect(screen.getByText("Stalls · Row F · Seat 12")).toBeTruthy();
    expect(screen.getByLabelText(/^Stalls, 2 × /)).toBeTruthy();
    await typeName();
    const pay = screen.getByRole("button", { name: /^Pay A\$/ });
    await fireEvent.press(pay);
    await waitFor(() => expect(start).toHaveBeenCalled());
    expect(start.mock.calls[0]?.[2]).toEqual({
      lineItems: [],
      seats: { mapVersion: 4, seatIds: ["seat-a", "seat-b"] },
      buyerEmail: "fan@example.com",
      buyerName: "Alex Example",
    });
  });

  it("confirming that stays pending, then processing, ends as Your payment is processing", async () => {
    jest.useFakeTimers();
    try {
      order.mockResolvedValue({ status: "pending" });
      payment.mockResolvedValueOnce(openLookup()).mockResolvedValueOnce({ status: "processing", delayed: false });
      await openWith(EVENT, { t1: 2 });
      await show();
      await typeName();
      await press("Pay A$49.76");
      await act(async () => undefined);
      expect(screen.getByRole("header", { name: "Confirming your payment…" })).toBeTruthy();
      for (let i = 0; i < 12; i += 1) {
        await act(async () => {
          jest.advanceTimersByTime(2000);
        });
      }
      await act(async () => undefined);
      expect(order).toHaveBeenCalledTimes(12);
      expect(screen.getByRole("header", { name: "Your payment is processing" })).toBeTruthy();
      // Never "you haven't been charged" here.
      expect(screen.queryByText(/haven’t been charged/)).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it("confirming offline says so after 3 unanswered reads, and Try again reads again", async () => {
    order
      .mockRejectedValueOnce(new ApiError(0, "x"))
      .mockRejectedValueOnce(new ApiError(0, "x"))
      .mockRejectedValueOnce(new ApiError(0, "x"))
      .mockResolvedValue(PAID);
    jest.useFakeTimers();
    try {
      await openWith(EVENT, { t1: 2 });
      await show();
      await typeName();
      await press("Pay A$49.76");
      for (let i = 0; i < 3; i += 1) {
        await act(async () => {
          jest.advanceTimersByTime(2000);
        });
      }
      expect(screen.getByText("You’re offline. We’ll keep checking when you’re back.")).toBeTruthy();
      await press("Try again");
      await act(async () => undefined);
      expect(screen.getByRole("header", { name: "You’re going" })).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it("an order the server doesn't know (404 while confirming) says to check Tickets", async () => {
    order.mockRejectedValueOnce(new ApiError(404, "Order not found."));
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "We couldn’t find that order" })).toBeTruthy());
    await press("View tickets");
    expect(mockRouter.push).toHaveBeenCalledWith("/tickets");
  });

  it("hands Stripe's return from a bank's page to Stripe while it's open", async () => {
    const { Linking } = jest.requireActual<typeof import("react-native")>("react-native");
    const listeners: ((event: { url: string }) => void)[] = [];
    const add = jest.spyOn(Linking, "addEventListener").mockImplementation((_type, listener) => {
      listeners.push(listener as (event: { url: string }) => void);
      return { remove: jest.fn() } as unknown as ReturnType<typeof Linking.addEventListener>;
    });
    try {
      stripe.presentPaymentSheet.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
      await openWith(EVENT, { t1: 2 });
      await show();
      await typeName();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
      await act(async () => listeners.forEach((listener) => listener({ url: "au.com.sheltuh.app://stripe-redirect?x=1" })));
      expect(stripe.handleURLCallback).toHaveBeenCalledWith("au.com.sheltuh.app://stripe-redirect?x=1");
      await act(async () => listeners.forEach((listener) => listener({ url: "https://sheltuh.com.au/events/x" })));
      expect(stripe.handleURLCallback).toHaveBeenCalledTimes(1);
    } finally {
      add.mockRestore();
    }
  });
});

