import { act, configure, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { File } from "expo-file-system";
import * as WebBrowser from "expo-web-browser";
import { useImperativeHandle, type ReactNode, type Ref } from "react";
import { AccessibilityInfo, Alert, BackHandler, Pressable, Share, TextInput } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { cancelCheckout, getCheckoutPayment, getMyTickets, getOrder, startCheckout } from "~/api/checkout";
import { ApiError, SignInNotRenewedError, type ApiClient } from "~/api/client";
import { AuthContext, type AuthState } from "~/auth/AuthProvider";
import { applePayEnv, stripeEnv } from "~/config/env";
import { saleChanged } from "~/fan/sale-changed";
import { ownGoing } from "~/api/own-going";
import { checkoutDraft, openNativeCheckout } from "~/fan/checkout/checkout-draft";
import { CheckoutScreen, CONFIRM_POLL, SEAT_RELEASE_WAIT_MS } from "~/fan/checkout/CheckoutScreen";
import { checkoutPromos, checkoutReleases, checkoutSelections } from "~/fan/checkout/checkout-store";
import { FREE_CHECK } from "~/fan/checkout/free-booking";
import { createLostBookings } from "~/fan/checkout/lost-bookings";
import { loadStripeModule, type CardFieldInput, type StripeModule } from "~/fan/checkout/stripe-module";
import { SETTLE_MS, YOURE_IN_MS } from "~/fan/checkout/YoureGoing";
import { useStripeRedirects } from "~/fan/checkout/stripe-redirect";
import { seatCheckout } from "~/fan/seats/handoff";
import type { TicketsCache } from "~/fan/tickets/tickets-cache";
import { chosenTicket, clearTicketsStore } from "~/fan/tickets/tickets-store";
import { adaptPublicEvent, PROMO_TEXT, TICKETS_STILL_HELD, type CustomerOrder, type MyTicketOrderItem, type OrderPaymentLookup, type PromoCodeLookup, type SheltuhEvent } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { siteUrl } from "~/ui/legal";
import { fakeAuth } from "./fake-auth";
import { publicEvent, ticket } from "./fan-fixtures";

// These wait on real promises, one after another: a busy machine gets longer to run them, not a failure.
configure({ asyncUtilTimeout: 5_000 });
jest.setTimeout(20_000);

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, Stack: { Screen: () => null } }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));
// Jest has no app manifest for expo-linking's scheme: as a store build's would answer.
jest.mock("expo-linking", () => ({ ...jest.requireActual("expo-linking"), createURL: jest.fn((path: string) => `au.com.sheltuh.app://${path}`) }));
// E5's story card: downloaded into the cache (no file system in Jest).
jest.mock("expo-file-system", () => {
  class MockFile {
    uri: string;
    constructor(dir: string, name: string) {
      this.uri = `file:///${dir}/${name}`;
    }
    static downloadFileAsync = jest.fn(async (_url: string, destination: MockFile) => destination);
  }
  return { File: MockFile, Paths: { cache: "cache" } };
});

const mockApi: ApiClient = { origin: "https://sheltuh.example", request: jest.fn(), assetUrl: (path) => (path ? `https://sheltuh.example${path}` : undefined) };
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));
jest.mock("~/api/checkout", () => ({
  ...jest.requireActual("~/api/checkout"),
  startCheckout: jest.fn(),
  getCheckoutPayment: jest.fn(),
  cancelCheckout: jest.fn(async () => ({ status: "released", eventTitle: "Neon Static" })),
  getOrder: jest.fn(),
  getMyTickets: jest.fn(),
}));
jest.mock("~/fan/checkout/stripe-module", () => ({ loadStripeModule: jest.fn() }));
const mockMember = { askToConfirmEmail: jest.fn() };
jest.mock("~/fan/member/MemberProvider", () => ({ FAN_SIGN_IN: "/account/sign-in", useMember: () => mockMember }));
const mockCache = { epoch: jest.fn(() => 3), writeView: jest.fn(async () => undefined) } as unknown as TicketsCache & { writeView: jest.Mock };
jest.mock("~/fan/tickets/device", () => ({ deviceTicketsCache: () => mockCache }));

const mockPending = { epoch: jest.fn(() => 5), save: jest.fn(async () => undefined), remove: jest.fn(async () => undefined) };
let mockUuids = 0;
jest.mock("expo-crypto", () => ({ ...jest.requireActual("expo-crypto"), randomUUID: () => `key-${(mockUuids += 1)}` }));

/** The phone's disk; `restartApp` is a new run of the app over the same one. */
const disk = new Map<string, string>();
const lostOnDisk = () =>
  createLostBookings({
    getItem: async (name) => disk.get(name) ?? null,
    setItem: async (name, value) => void disk.set(name, value),
    removeItem: async (name) => void disk.delete(name),
    wipe: async () => disk.clear(),
  });
let mockLost = lostOnDisk();
jest.mock("~/fan/checkout/pending-device", () => ({ devicePendingPayments: () => mockPending, deviceLostBookings: () => mockLost }));

const start = jest.mocked(startCheckout);
const payment = jest.mocked(getCheckoutPayment);
const order = jest.mocked(getOrder);
const cancel = jest.mocked(cancelCheckout);
const myTickets = jest.mocked(getMyTickets);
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
    ticketsHeld: true,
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
  isPlatformPaySupported: Fn;
  confirmPayment: Fn;
  confirmPlatformPayPayment: Fn;
  retrievePaymentIntent: Fn;
  handleURLCallback: Fn;
}

/** What the fake card field takes as a card that's filled in (any other text: not complete). */
const A_CARD = "4242 complete";

type FakeCardFieldProps = {
  ref?: Ref<CardFieldInput.Methods>;
  testID?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  postalCodeEnabled?: boolean;
  onCardChange?: (card: { complete: boolean }) => void;
  onFocus?: () => void;
  onBlur?: () => void;
};

const cardFocus = jest.fn();
/** Stripe's CardField, as a text input (the real one is native; its card number never reaches JavaScript). */
function FakeCardField({ ref, testID, accessibilityLabel, disabled, postalCodeEnabled, onCardChange, onFocus, onBlur }: FakeCardFieldProps) {
  useImperativeHandle(ref, () => ({ focus: cardFocus, blur: jest.fn(), clear: jest.fn() }));
  return (
    <TextInput
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={postalCodeEnabled === false ? "no postcode" : "postcode"}
      editable={!disabled}
      onChangeText={(text) => onCardChange?.({ complete: text === A_CARD })}
      onFocus={onFocus}
      onBlur={onBlur}
    />
  );
}

/** Stripe's PlatformPayButton (Apple's own button, on iOS: Buy with Apple Pay). */
function FakeWalletButton({ testID, onPress, disabled, type, appearance }: { testID?: string; onPress: () => void; disabled?: boolean; type?: number; appearance?: number }) {
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel="Buy with Apple Pay" accessibilityHint={`${type}/${appearance}`} disabled={disabled} onPress={onPress} />;
}

function fakeStripe(): StripeModule & FakeStripe {
  return {
    PlatformPay: { PaymentType: { Immediate: "Immediate" }, ButtonType: { Buy: 1, Pay: 2 }, ButtonStyle: { White: 3 } },
    PaymentIntent: { Status: { RequiresAction: "RequiresAction", Succeeded: "Succeeded" } },
    CardField: FakeCardField,
    PlatformPayButton: FakeWalletButton,
    initStripe: jest.fn(async () => undefined),
    isPlatformPaySupported: jest.fn(async () => false),
    confirmPayment: jest.fn(async () => ({})),
    confirmPlatformPayPayment: jest.fn(async () => ({})),
    retrievePaymentIntent: jest.fn(async () => ({ paymentIntent: { status: "RequiresPaymentMethod" } })),
    handleURLCallback: jest.fn(async () => true),
  } as unknown as StripeModule & FakeStripe;
}

let stripe: ReturnType<typeof fakeStripe>;

async function openWith(event: SheltuhEvent, quantities: Record<string, number>, extra: { seats?: Parameters<typeof openNativeCheckout>[2]["seats"]; promo?: PromoCodeLookup; ref?: string } = {}) {
  await openNativeCheckout({ push: jest.fn() }, event, { eventId: event.id, quantities, ...(extra.seats ? { seats: extra.seats } : {}), ...(extra.promo ? { promo: extra.promo } : {}) }, extra.ref);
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

/** The name, and a card in Stripe's field (which is there once Stripe is set up with the app's key). */
async function fillIn(name = "Alex Example") {
  await typeName(name);
  await waitFor(() => expect(screen.getByTestId("card-field")).toBeTruthy());
  await fireEvent.changeText(screen.getByTestId("card-field"), A_CARD);
}

/** Back with an order open, then X1's Leave. */
async function leaveCheckout() {
  await press("Back");
  await press("Leave");
}

/**
 * A press whose work goes on after it (`press` waits for the handler's promise, so for all of it): the phone's own
 * click, told to the button.
 */
async function pressOnly(label: string) {
  const button = screen.getByRole("button", { name: label });
  await act(async () => {
    (button.props as { onClick: (event: object) => void }).onClick({ stopPropagation: () => undefined });
  });
}

/** From "You’re in." to E5, as a tap does; E5 takes no taps until it has settled. */
async function toSharing() {
  await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
  await press("Continue");
  await act(async () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS + 50)));
}

async function press(label: string | RegExp) {
  await fireEvent.press(screen.getByRole("button", { name: label }));
}

beforeEach(() => {
  jest.clearAllMocks();
  // clearAllMocks keeps the answers queued with mock…Once: a test that stopped early would hand its own to the next one.
  for (const mock of [start, payment, order, cancel, myTickets, loadStripe]) mock.mockReset();
  disk.clear();
  mockLost = lostOnDisk();
  myTickets.mockResolvedValue({ items: [], counts: { upcoming: 0, past: 0 } });
  mockRouter.canGoBack.mockReturnValue(true);
  checkoutDraft.clear();
  // A test that joined Who's Going: the next one reads the count at its own address.
  ownGoing.clearAll();
  checkoutSelections.clearAll();
  saleChanged.clearAll();
  clearTicketsStore();
  stripe = fakeStripe();
  loadStripe.mockResolvedValue(stripe);
  // The build's own key (EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY), and no Apple Pay merchant unless a test sets one.
  stripeEnv.publishableKey = PK;
  applePayEnv.merchantId = undefined;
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
    await fillIn();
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

  it("Back, then Leave, after the order: waits for the cancel, then the picker hears the seats were released", async () => {
    stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    let answer: (value: { status: "released"; eventTitle: string }) => void = () => undefined;
    cancel.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await payForSeats();
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
    await leaveCheckout();
    expect(cancel).toHaveBeenCalledWith(mockApi, ORDER_ID);
    // Not back yet: the picker would read nothing as it came into view.
    expect(mockRouter.back).not.toHaveBeenCalled();
    // A second Back (or Android back) while it waits does nothing more.
    await press("Back");
    expect(screen.queryByText("Leave checkout?")).toBeNull();
    expect(cancel).toHaveBeenCalledTimes(1);
    await act(async () => answer({ status: "released", eventTitle: "Quartet" }));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(seatCheckout.takeReturn(SEATED.id)).toEqual({ kind: "released" });
  });

  it("Leave whose cancel fails: release_failed (the hold lapses by itself)", async () => {
    stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    cancel.mockRejectedValueOnce(new ApiError(0, "offline"));
    await payForSeats();
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
    await leaveCheckout();
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    expect(seatCheckout.takeReturn(SEATED.id)).toEqual({ kind: "release_failed" });
  });

  it("Leave whose cancel doesn't answer in time: back anyway, release_failed", async () => {
    stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    cancel.mockImplementationOnce(() => new Promise(() => undefined));
    await payForSeats();
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
    await press("Back");
    jest.useFakeTimers();
    try {
      await press("Leave");
      expect(mockRouter.back).not.toHaveBeenCalled();
      await act(async () => jest.advanceTimersByTime(SEAT_RELEASE_WAIT_MS));
      expect(mockRouter.back).toHaveBeenCalledTimes(1);
      expect(seatCheckout.takeReturn(SEATED.id)).toEqual({ kind: "release_failed" });
    } finally {
      jest.useRealTimers();
    }
  });

  it("the time to pay runs out: expired", async () => {
    stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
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
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
    expect(seatCheckout.takeReturn(SEATED.id)).toEqual({ kind: "done" });
    expect(seatCheckout.kept(SEATED.id)).toBeUndefined();
  });

  describe("free seats", () => {
    const FREE_SEATED: SheltuhEvent = adaptPublicEvent(
      publicEvent(4, { title: "Open Rehearsal", seating: { version: 4 }, ticketTypes: [ticket({ id: "s1", name: "Stalls", priceCents: 0, seated: true } as Parameters<typeof ticket>[0])] }),
    );
    async function openSeats(seats = SEATS) {
      await openWith(FREE_SEATED, {}, { seats });
      await show();
      await typeName();
    }

    describe("whose answer is lost, then other seats are chosen", () => {
      const seat = (id: string) => ({ mapVersion: 4, seats: [{ seatId: id, ticketTypeId: "s1", label: `Stalls · ${id}` }] });
      const booked = (n: number): MyTicketOrderItem => ({
        kind: "order",
        section: "upcoming",
        orderId: `ord_${String(n).repeat(32)}`,
        status: "paid",
        totalCents: 0,
        ticketCount: 1,
        heldCount: 1,
        pendingCount: 0,
        checkedInCount: 0,
        ticketTypeName: "Stalls",
        eventTitle: "Open Rehearsal",
        eventListed: true,
        eventSlug: FREE_SEATED.slug,
        eventStartsAt: FREE_SEATED.startsAt,
      });
      const page = (...items: MyTicketOrderItem[]) => ({ items, counts: { upcoming: items.length, past: 0 } });
      async function book() {
        await pressOnly("Get free tickets");
        for (let look = 0; look < FREE_CHECK.tries; look += 1) await act(async () => jest.advanceTimersByTime(FREE_CHECK.everyMs));
      }
      beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
        start.mockRejectedValue(new ApiError(0, "Couldn’t reach Sheltüh."));
      });
      afterEach(() => {
        jest.useRealTimers();
      });

      it("the first seat's booking lands late: it isn't the second's", async () => {
        await openSeats(seat("B1"));
        await book();
        await screen.unmount();
        myTickets.mockResolvedValue(page(booked(1)));
        await openSeats(seat("B2"));
        await book();
        expect(screen.getByTestId("checkout-notice")).toHaveTextContent("You already have 1 ticket for this event. To book 1 more, press Get free tickets again.");
        expect(start).toHaveBeenCalledTimes(1);
        expect(order).not.toHaveBeenCalled();
        await book();
        expect(start).toHaveBeenCalledTimes(2);
        expect(start.mock.lastCall?.[2]).toMatchObject({ seats: { mapVersion: 4, seatIds: ["B2"] } });
      });

      it("both answers lost, and one booking lands: it could be either seat's, so it's never taken for the second's", async () => {
        await openSeats(seat("B1"));
        await book();
        await screen.unmount();
        await openSeats(seat("B2"));
        myTickets.mockResolvedValueOnce(page()).mockResolvedValue(page(booked(1)));
        await book();
        expect(start).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId("checkout-notice")).toHaveTextContent(/^We couldn’t tell if your booking went through/);
        await book();
        expect(screen.getByTestId("checkout-notice")).toHaveTextContent(/^You already have 1 ticket/);
        expect(start).toHaveBeenCalledTimes(2);
        expect(order).not.toHaveBeenCalled();
      });
    });

    it("booked, Back while they're being fetched: the picker hears it's done", async () => {
      start.mockResolvedValueOnce({ url: `/checkout/success?session_id=${FREE_ORDER_ID}` });
      order.mockResolvedValue({ status: "pending" });
      seatCheckout.keep(FREE_SEATED.id, { mapVersion: 4, selectedIds: ["B1", "B2"], gaQuantities: {} });
      await openSeats();
      await press("Get free tickets");
      await waitFor(() => expect(screen.getByRole("header", { name: "Getting your tickets…" })).toBeTruthy());
      await press("Back");
      expect(seatCheckout.takeReturn(FREE_SEATED.id)).toEqual({ kind: "done" });
      expect(seatCheckout.kept(FREE_SEATED.id)).toBeUndefined();
    });

    it.each([
      ["released", () => Promise.resolve({ status: "released", eventTitle: "Open Rehearsal" } as const), "released"],
      ["not released (the cancel failed)", () => Promise.reject(new ApiError(0, "offline")), "release_failed"],
    ])("priced since they were chosen: waits for the cancel, then the picker hears they were %s", async (_, answer, kind) => {
      let settle: () => void = () => undefined;
      cancel.mockImplementationOnce(() => new Promise<void>((resolve) => (settle = resolve)).then(answer));
      await openSeats();
      await pressOnly("Get free tickets");
      await waitFor(() => expect(cancel).toHaveBeenCalledWith(mockApi, ORDER_ID));
      // Nothing to go back with yet.
      expect(screen.queryByTestId("checkout-notice")).toBeNull();
      expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
      await act(async () => settle());
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent(/^These tickets aren’t free any more/));
      await press("Change tickets");
      expect(seatCheckout.takeReturn(FREE_SEATED.id)).toEqual({ kind });
    });
  });

  it("a general admission checkout hands nothing back", async () => {
    stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
    await leaveCheckout();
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

  it("shows E4: Back, the event, the order (the panel's figures, the fee on its own row), the details, Show me as going, Card, the terms and Pay", async () => {
    await openWith(EVENT, { t1: 2 });
    await show();
    expect(screen.getByRole("header", { name: "Checkout" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    expect(screen.getByText("Neon Static")).toBeTruthy();
    expect(screen.getByRole("header", { name: "Your order" })).toBeTruthy();
    expect(screen.getByLabelText("2 × Early, A$46.00")).toBeTruthy();
    expect(screen.getByTestId("order-fee")).toHaveTextContent("A$3.76");
    expect(screen.getByTestId("order-total")).toHaveTextContent("A$49.76");
    expect(screen.getByRole("header", { name: "Your details" })).toBeTruthy();
    expect(screen.getByTestId("buyer-name").props.accessibilityLabel).toBe("Name");
    // The account's email, shown and never changed (Me → Tickets finds the tickets by it).
    expect(screen.getByTestId("buyer-email").props.value).toBe("fan@example.com");
    expect(screen.getByTestId("buyer-email").props.editable).toBe(false);
    expect(screen.getByText("Tickets and the receipt go to this email.")).toBeTruthy();
    expect(screen.getByText(/Your name and email are shared with the host of this event\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toBeTruthy();
    // On by default, and says plainly what it does.
    expect(screen.getByRole("switch", { name: "Show me as going" }).props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByRole("switch", { name: "Show me as going" }).props.accessibilityHint).toBe(
      "Sheltüh members can see your name and photo. Others who are going can send you a message request.",
    );
    expect(screen.getByRole("header", { name: "Payment" })).toBeTruthy();
    // No Apple Pay merchant in this build: Card only, chosen, with Stripe's field (no postcode: Australia).
    expect(screen.queryByRole("radio", { name: "Apple Pay" })).toBeNull();
    expect(screen.getByRole("radio", { name: "Card" }).props.accessibilityState).toMatchObject({ checked: true });
    await waitFor(() => expect(screen.getByTestId("card-field")).toBeTruthy());
    expect(screen.getByTestId("card-field").props.accessibilityHint).toBe("no postcode");
    expect(stripe.initStripe).toHaveBeenCalledWith(expect.objectContaining({ publishableKey: PK, urlScheme: "au.com.sheltuh.app" }));
    expect(stripe.initStripe.mock.calls[0]?.[0]).not.toHaveProperty("merchantIdentifier");
    expect(screen.getByRole("link", { name: "Terms of use" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Purchase terms" })).toBeTruthy();
    expect(screen.getByLabelText("2 tickets, incl. booking fee")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay A$49.76" })).toBeTruthy();
    // No tickets held yet: no hold bar.
    expect(screen.queryByTestId("checkout-countdown")).toBeNull();
  });

  it("Pay with the card not filled in says so, and nothing is held or charged", async () => {
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    await waitFor(() => expect(screen.getByTestId("card-field")).toBeTruthy());
    await press("Pay A$49.76");
    expect(screen.getByTestId("card-error")).toHaveTextContent("Enter your card number, expiry and CVC.");
    expect(cardFocus).toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("card-field"), A_CARD);
    expect(screen.queryByTestId("card-error")).toBeNull();
  });

  it("asks for a name before anything is sent", async () => {
    await openWith(EVENT, { t1: 2 });
    await show();
    await press("Pay A$49.76");
    // The input says its own error (the visible line is hidden from screen readers so it isn't read twice).
    expect(screen.getByTestId("buyer-name").props.accessibilityLabel).toBe("Name. Enter your name.");
    expect(screen.getByText("Enter your name.", { includeHiddenElements: true })).toBeTruthy();
    expect(start).not.toHaveBeenCalled();
    expect(stripe.confirmPayment).not.toHaveBeenCalled();
  });

  it("pays by card: the order, the server's payment, Stripe's confirmPayment, then You're going., kept on the phone, and Who's Going", async () => {
    order.mockResolvedValueOnce({ status: "pending" }).mockResolvedValue(PAID);
    await openWith(EVENT, { t1: 2 }, { ref: "k7m2qx" });
    checkoutSelections.set(EVENT.id, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");

    await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy(), { timeout: 5000 });
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith(mockApi, EVENT.id, {
      lineItems: [{ ticketTypeId: "t1", quantity: 2 }],
      buyerEmail: "fan@example.com",
      buyerName: "Alex Example",
      trackingCode: "k7m2qx",
    });
    expect(payment).toHaveBeenCalledWith(mockApi, ORDER_ID);
    // Set up once (the build's key is the order's): no second initStripe.
    expect(stripe.initStripe).toHaveBeenCalledTimes(1);
    expect(stripe.confirmPayment).toHaveBeenCalledTimes(1);
    expect(stripe.confirmPayment).toHaveBeenCalledWith(SECRET, {
      paymentMethodType: "Card",
      paymentMethodData: { billingDetails: { name: "Alex Example", email: "fan@example.com" } },
    });
    expect(stripe.confirmPlatformPayPayment).not.toHaveBeenCalled();
    expect(order).toHaveBeenCalledWith(mockApi, ORDER_ID);
    await toSharing();
    expect(screen.getByText("2 tickets are in Tickets. Tell people — that’s how they find the night.")).toBeTruthy();
    // The selection starts again, and the tickets are written to the encrypted cache (with the epoch from the start).
    expect(checkoutSelections.get(EVENT.id)).toBeUndefined();
    expect(mockCache.writeView).toHaveBeenCalledWith("acct-1", `order:${ORDER_ID}`, expect.objectContaining({ kind: "order", reference: "#7C1F2E0A" }), 3);
    // "Show me as going" turned on: the buyer joins Who's Going (PUT …/going/me).
    expect(mockApi.request).toHaveBeenCalledWith(`/events/${EVENT.id}/going/me`, { method: "PUT" });
    // A ticketless "I'm going" is never withdrawn with it: the two public counts would move in step and name the tap.
    expect(mockApi.request).not.toHaveBeenCalledWith(`/events/${EVENT.id}/interested/me`, expect.anything());

    await press("View tickets");
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenNthCalledWith(1, "/tickets");
    expect(mockRouter.push).toHaveBeenNthCalledWith(2, "/tickets/view");
    expect(chosenTicket("acct-1")).toMatchObject({ kind: "order", orderId: ORDER_ID, heldCount: 2, ticketTypeName: "Early", eventTitle: "Neon Static" });
    expect(checkoutDraft.get()).toBeNull();
  });

  it("Show me as going is on by default; unticked by the buyer, Done doesn't join Who's Going", async () => {
    await openWith(EVENT, { t1: 2 });
    await show();
    await act(async () => undefined);
    expect(screen.getByRole("switch", { name: "Show me as going" }).props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByRole("switch", { name: "Show me as going" }));
    expect(screen.getByRole("switch", { name: "Show me as going" }).props.accessibilityState).toMatchObject({ checked: false });
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
    // Only the reads of whether it could work (before Pay); never the join.
    expect(mockApi.request).not.toHaveBeenCalledWith(expect.stringContaining("/going/me"), expect.objectContaining({ method: "PUT" }));
  });

  describe("Show me as going never fails silently", () => {
    const requests = jest.mocked(mockApi.request);
    const joined = () => requests.mock.calls.some(([path, options]) => path === `/events/${EVENT.id}/going/me` && (options as { method?: string } | undefined)?.method === "PUT");
    /** The account's Who's Going (GET …/going/me), the public summary (GET …/going), and the join's answer. */
    function answers({ hasProfile = true, closed = false, hidden = false, join }: { hasProfile?: boolean; hidden?: boolean; closed?: boolean; join?: () => unknown } = {}) {
      requests.mockImplementation(async (path: string, options?: { method?: string }) => {
        if (path === "/profiles/me" && options?.method === "PUT") return { displayName: "Alex Example" };
        if (path === `/events/${EVENT.id}/interested/me`) return { interested: false, open: true };
        if (path === `/events/${EVENT.id}/going`) return { count: 0, closed, countHidden: !closed };
        if (path === `/events/${EVENT.id}/going/me` && options?.method === "PUT") return join ? join() : { going: true, eligible: true, hasProfile };
        if (path === `/events/${EVENT.id}/going/me`) return { going: false, eligible: false, hasProfile, ...(hidden ? { goingHidden: true } : {}) };
        throw new Error(`unexpected ${path}`);
      });
    }

    it("no Who's going profile: off, can't be turned on, says why; then Add yourself, with the name on the order and 18+ never ticked", async () => {
      answers({ hasProfile: false });
      await openWith(EVENT, { t1: 2 });
      await show();
      await waitFor(() => expect(screen.getByTestId("show-going-reason")).toHaveTextContent("You’re not on Who’s going yet. Add yourself once you’ve got your tickets."));
      const toggle = screen.getByRole("switch", { name: "Show me as going" });
      expect(toggle.props.accessibilityState).toMatchObject({ checked: false, disabled: true });
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
      await toSharing();
      expect(joined()).toBe(false);
      await fireEvent.press(screen.getByRole("button", { name: "Add yourself to who’s going" }));
      const form = within(await screen.findByTestId("add-yourself"));
      expect(form.getByLabelText("Display name").props.value).toBe("Alex Example");
      expect(form.getByRole("checkbox", { name: "I’m 18 or older" }).props.accessibilityState).toMatchObject({ checked: false });
      await fireEvent.press(form.getByRole("button", { name: "Show me as going" }));
      expect(form.getByText("Confirm you’re 18 or older to be shown.")).toBeTruthy();
      expect(joined()).toBe(false);
      await fireEvent.press(form.getByRole("checkbox", { name: "I’m 18 or older" }));
      await fireEvent.press(form.getByRole("button", { name: "Show me as going" }));
      // Made and joined here: nobody's sent to another screen for it.
      await waitFor(() => expect(screen.getByTestId("going-added")).toHaveTextContent("You’re on the list."));
      expect(requests).toHaveBeenCalledWith("/profiles/me", { method: "PUT", body: { displayName: "Alex Example", adultConfirmed: true } });
      expect(joined()).toBe(true);
      expect(mockRouter.push).not.toHaveBeenCalled();
      expect(screen.queryByTestId("add-yourself")).toBeNull();
    });

    it("the account's own Show me as going is off (Privacy): starts off, says where to turn it on, and joins nothing", async () => {
      answers({ hidden: true });
      await openWith(EVENT, { t1: 2 });
      await show();
      await waitFor(() => expect(screen.getByTestId("show-going-reason")).toHaveTextContent("You’ve turned this off for every event. Turn it on in Me, under Privacy."));
      expect(screen.getByRole("switch", { name: "Show me as going" }).props.accessibilityState).toMatchObject({ checked: false, disabled: true });
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
      expect(joined()).toBe(false);
      await toSharing();
      expect(screen.queryByTestId("going-not-shown")).toBeNull();
    });

    it("Who's going off for the event: off, says so, and E5 has nothing to add", async () => {
      answers({ closed: true });
      await openWith(EVENT, { t1: 2 });
      await show();
      await waitFor(() => expect(screen.getByTestId("show-going-reason")).toHaveTextContent("Who’s going is off for this event."));
      expect(screen.getByRole("switch", { name: "Show me as going" }).props.accessibilityState).toMatchObject({ checked: false, disabled: true });
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
      expect(joined()).toBe(false);
      await toSharing();
      expect(screen.queryByTestId("going-add-yourself")).toBeNull();
      expect(screen.queryByTestId("going-not-shown")).toBeNull();
    });

    it("with a profile it's on by default, joins, and E5 says nothing more", async () => {
      answers();
      await openWith(EVENT, { t1: 2 });
      await show();
      await act(async () => undefined);
      expect(screen.getByRole("switch", { name: "Show me as going" }).props.accessibilityState).toMatchObject({ checked: true, disabled: false });
      expect(screen.queryByTestId("show-going-reason")).toBeNull();
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
      await waitFor(() => expect(joined()).toBe(true));
      await toSharing();
      expect(screen.queryByTestId("going-add-yourself")).toBeNull();
      expect(screen.queryByTestId("going-not-shown")).toBeNull();
    });

    it("the join's 409 (no profile after all): E5 offers Add yourself", async () => {
      answers({
        join: () => {
          throw new ApiError(409, "Create a profile before you show that you're going.");
        },
      });
      await openWith(EVENT, { t1: 2 });
      await show();
      await act(async () => undefined);
      await fillIn();
      await press("Pay A$49.76");
      await toSharing();
      await waitFor(() => expect(screen.getByTestId("going-add-yourself")).toBeTruthy());
    });

    it("any other refusal of the join (a suspended profile's 403): E5 says it didn't work", async () => {
      answers({
        join: () => {
          throw new ApiError(403, "Your profile can't be shown on events right now.");
        },
      });
      await openWith(EVENT, { t1: 2 });
      await show();
      await act(async () => undefined);
      await fillIn();
      await press("Pay A$49.76");
      await toSharing();
      await waitFor(() => expect(screen.getByTestId("going-not-shown")).toHaveTextContent("Couldn’t add you to Who’s going. Try again from the event page."));
      expect(screen.queryByTestId("going-add-yourself")).toBeNull();
    });
  });

  describe("general admission holds and a busy payment provider", () => {
    it.each([
      ["tickets_held", "Only 1 of \"Early\" left right now (others are in people's baskets). Choose fewer, or try again in a few minutes."],
      ["ticket_locked", "\"Early\" opens after \"First\" sells out."],
    ])("%s: the server's words, the event is read again past the shared copy, and Change tickets or Pay again", async (code, message) => {
      start.mockRejectedValueOnce(new ApiError(409, message, undefined, { code }));
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent(message));
      expect(saleChanged.recently(EVENT.slug)).toBe(true);
      expect(screen.getByRole("button", { name: "Pay A$49.76" })).toBeEnabled();
      await press("Change tickets");
      expect(mockRouter.back).toHaveBeenCalledTimes(1);
    });

    it("tickets_held while the buyer's own last checkout couldn't be released: theirs, not other people's", async () => {
      checkoutReleases.add(EVENT.id, Promise.reject(new Error("offline")));
      start.mockRejectedValueOnce(new ApiError(409, "The rest are in other people's baskets.", undefined, { code: "tickets_held" }));
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent(TICKETS_STILL_HELD));
      checkoutReleases.add(EVENT.id, Promise.resolve());
      await checkoutReleases.settled(EVENT.id);
      expect(checkoutReleases.stillHeld(EVENT.id)).toBe(false);
    });

    it("leaving an order that held tickets has the event read again, once they're let go", async () => {
      stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
      let release: (value: unknown) => void = () => undefined;
      cancel.mockReturnValueOnce(new Promise((resolve) => (release = resolve)) as never);
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByTestId("checkout-countdown")).toBeTruthy());
      await press("Back");
      expect(saleChanged.recently(EVENT.slug)).toBe(false);
      await press("Leave");
      expect(saleChanged.recently(EVENT.slug)).toBe(true);
      const read = jest.fn();
      const waiting = saleChanged.settled(EVENT.slug).then(read);
      await act(async () => undefined);
      expect(read).not.toHaveBeenCalled();
      await act(async () => {
        release({ status: "released", eventTitle: "Neon Static" });
        await waiting;
      });
      expect(read).toHaveBeenCalledTimes(1);
    });

    it("Stripe busy on the payment read: says so, keeps Pay, and tries again by itself after Retry-After", async () => {
      payment.mockRejectedValueOnce(new ApiError(503, "We couldn't reach our payment provider.", undefined, { code: "payment_provider_unavailable" }, 1_000));
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Our payment provider’s busy. Trying again in a moment. You haven’t been charged."));
      expect(screen.getByRole("button", { name: "Pay A$49.76" })).toBeEnabled();
      expect(stripe.confirmPayment).not.toHaveBeenCalled();
      // No second press: the screen reads the payment again after the server's 1 s, then pays.
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy(), { timeout: 4000 });
      expect(start).toHaveBeenCalledTimes(1);
      expect(payment).toHaveBeenCalledTimes(2);
      expect(stripe.confirmPayment).toHaveBeenCalledTimes(1);
    });

    it("Stripe still busy after the screen's own tries: says to try later, and Pay stays", async () => {
      const busy = () => new ApiError(503, "We couldn't reach our payment provider.", undefined, { code: "payment_provider_unavailable" }, 1_000);
      payment.mockRejectedValue(busy());
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(
        () => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Our payment provider’s still busy. Try again in a few minutes. You haven’t been charged."),
        { timeout: 6000 },
      );
      // The buyer's press, then three of the screen's own: no more.
      expect(payment).toHaveBeenCalledTimes(4);
      await act(async () => new Promise((resolve) => setTimeout(resolve, 1_500)));
      expect(payment).toHaveBeenCalledTimes(4);
      expect(screen.getByRole("button", { name: "Pay A$49.76" })).toBeEnabled();
      expect(stripe.confirmPayment).not.toHaveBeenCalled();
    }, 12_000);

    it("Stripe busy on the cancel: Leave asks again after Retry-After", async () => {
      stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
      cancel.mockRejectedValueOnce(new ApiError(503, "We couldn't reach our payment provider.", undefined, { code: "payment_provider_unavailable" }, 1_000));
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent(/Payment not completed/));
      await leaveCheckout();
      expect(mockRouter.back).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(cancel).toHaveBeenCalledTimes(2), { timeout: 4000 });
      expect(cancel).toHaveBeenLastCalledWith(mockApi, ORDER_ID);
    });

    const providerBusy = () => new ApiError(503, "We couldn't reach our payment provider.", undefined, { code: "payment_provider_unavailable" }, 1_000);
    const pause = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

    it("Stripe busy, then Back: nothing is pressed by itself under Leave checkout?; Keep buying waits again, then pays", async () => {
      payment.mockRejectedValueOnce(providerBusy());
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent(/payment provider’s busy/));
      await press("Back");
      expect(screen.getByText("Leave checkout?")).toBeTruthy();
      await pause(1_500);
      expect(payment).toHaveBeenCalledTimes(1);
      expect(stripe.confirmPayment).not.toHaveBeenCalled();
      await press("Keep buying");
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy(), { timeout: 4000 });
      expect(payment).toHaveBeenCalledTimes(2);
      expect(stripe.confirmPayment).toHaveBeenCalledTimes(1);
    });

    it("Stripe busy, then Leave: the checkout's gone, and Pay is never pressed by itself after", async () => {
      payment.mockRejectedValueOnce(providerBusy());
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent(/payment provider’s busy/));
      await leaveCheckout();
      expect(mockRouter.back).toHaveBeenCalledTimes(1);
      await pause(1_500);
      expect(payment).toHaveBeenCalledTimes(1);
      expect(start).toHaveBeenCalledTimes(1);
      expect(stripe.confirmPayment).not.toHaveBeenCalled();
    });

    it("Stripe busy with Apple Pay chosen: only the payment is read again; Apple Pay's sheet waits for the buyer's press", async () => {
      applePayEnv.merchantId = "merchant.au.com.sheltuh";
      stripe.isPlatformPaySupported.mockResolvedValue(true);
      payment.mockRejectedValueOnce(providerBusy());
      await openWith(EVENT, { t1: 2 });
      await show();
      await waitFor(() => expect(screen.getByTestId("wallet-button")).toBeTruthy());
      await typeName();
      await fireEvent.press(screen.getByTestId("wallet-button"));
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent(/payment provider’s busy/));
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Our payment provider’s back. Press Apple Pay to pay. You haven’t been charged."), {
        timeout: 4000,
      });
      expect(payment).toHaveBeenCalledTimes(2);
      expect(stripe.confirmPlatformPayPayment).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId("wallet-button"));
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
      expect(stripe.confirmPlatformPayPayment).toHaveBeenCalledTimes(1);
      expect(start).toHaveBeenCalledTimes(1);
    });
  });

  it("Stripe's SDK throws: never says the buyer wasn't charged, and the next press reads the payment first", async () => {
    stripe.confirmPayment.mockRejectedValueOnce(new Error("native"));
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("We couldn’t confirm your payment. Check Tickets before trying again."));
    expect(screen.getByTestId("checkout-notice")).not.toHaveTextContent(/haven’t been charged/);
    expect(payment).toHaveBeenCalledTimes(1);
    // Paid after all: the read says so, and nothing is confirmed again.
    payment.mockResolvedValueOnce({ status: "done" });
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
    expect(payment).toHaveBeenCalledTimes(2);
    expect(stripe.confirmPayment).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
  });

  describe("You’re in., then sharing (the web's two moments)", () => {
    const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
    async function paid() {
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
    }

    it("says what's booked and where the tickets went, then moves on by itself to the card in a story frame", async () => {
      await paid();
      expect(screen.getByText(EVENT.title)).toBeTruthy();
      expect(screen.getByText("Tickets sent to fan@example.com.")).toBeTruthy();
      expect(screen.queryByTestId("story-frame")).toBeNull();
      await wait(YOURE_IN_MS + 100);
      expect(screen.getByRole("header", { name: "Share that you’re going." })).toBeTruthy();
      expect(screen.queryByTestId("youre-in")).toBeNull();
      const card = within(screen.getByRole("image", { name: `I’m going to ${EVENT.title}: the story card` }));
      expect(card.getByTestId("story-card").props.source).toEqual([{ uri: `${siteUrl("")}/events/event-1/story-card?format=story` }]);
      expect(card.getByText("Your story")).toBeTruthy();
      expect(card.getByText("AE")).toBeTruthy();
    });

    it("takes no taps as it changes, so a double tap presses nothing", async () => {
      await paid();
      await press("Continue");
      expect(screen.getByTestId("youre-going").props.pointerEvents).toBe("none");
      await wait(SETTLE_MS + 50);
      expect(screen.getByTestId("youre-going").props.pointerEvents).toBe("auto");
    });

    it("waits for Continue with a screen reader on", async () => {
      const reader = jest.mocked(AccessibilityInfo.isScreenReaderEnabled).mockResolvedValue(true);
      try {
        await paid();
        await wait(YOURE_IN_MS + 200);
        expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy();
        await toSharing();
        expect(screen.getByRole("header", { name: "Share that you’re going." })).toBeTruthy();
      } finally {
        // React Native’s own mock: put back, not restored to nothing.
        reader.mockResolvedValue(false);
      }
    });

    it("copies the event's own link", async () => {
      const copy = jest.spyOn(Clipboard, "setStringAsync").mockResolvedValue(true);
      try {
        await paid();
        await toSharing();
        await press("Copy event link");
        expect(copy).toHaveBeenCalledWith(`${siteUrl("")}/events/event-1`);
        await waitFor(() => expect(screen.getByText("Link copied.")).toBeTruthy());
      } finally {
        copy.mockRestore();
      }
    });

    it("an event whose page isn't public has nothing to share: its photo and the tickets", async () => {
      order.mockResolvedValue({ ...PAID, eventListed: false });
      await paid();
      await toSharing();
      expect(screen.getByRole("header", { name: "You’re going." })).toBeTruthy();
      expect(screen.getByRole("button", { name: "View tickets" })).toBeTruthy();
      for (const name of ["Share event", "Share to story", "Copy event link", "Add to calendar"]) expect(screen.queryByRole("button", { name })).toBeNull();
      expect(screen.queryByTestId("story-frame")).toBeNull();
    });
  });

  it("You're going.: Share event, Share to story (the story card, as an image), Add to calendar", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    try {
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
      await toSharing();
      await press("Share event");
      expect(share).toHaveBeenLastCalledWith(expect.objectContaining({ url: `${siteUrl("")}/events/event-1` }));
      await press("Share to story");
      await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
      expect(File.downloadFileAsync).toHaveBeenCalledWith(`${siteUrl("")}/events/event-1/story-card?format=story`, expect.anything(), { idempotent: true });
      expect(share).toHaveBeenLastCalledWith({ url: "file:///cache/story-card-event-1.jpg" });
      await press("Add to calendar");
      expect(openBrowser).toHaveBeenCalledWith(`${siteUrl("")}/events/event-1/calendar.ics`);
      // Sharing that won't open says so.
      share.mockRejectedValueOnce(new Error("no sheet"));
      await press("Share event");
      await waitFor(() => expect(screen.getByText("Couldn’t open sharing. Try again.")).toBeTruthy());
    } finally {
      share.mockRestore();
    }
  });

  it("You're going.'s Close goes back to the event page", async () => {
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await toSharing();
    await press("Close");
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("a declined card says so; Pay again reads the payment again first and presents the same order", async () => {
    stripe.confirmPayment
      .mockResolvedValueOnce({ error: { code: "Failed", message: "declined", localizedMessage: "Your card was declined." } })
      .mockResolvedValueOnce({});
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Your card was declined. You haven’t been charged."));
    expect(screen.getByTestId("checkout-notice").props.accessibilityRole).toBe("alert");
    // The order is open: the hold bar, the name kept but no longer editable, Back still there.
    expect(screen.getByTestId("checkout-countdown")).toHaveTextContent(/Tickets held for you\s*1[45]:\d\d/);
    expect(screen.getByTestId("buyer-name").props.value).toBe("Alex Example");
    expect(screen.getByTestId("buyer-name").props.editable).toBe(false);
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    expect(payment).toHaveBeenCalledTimes(1);

    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
    expect(start).toHaveBeenCalledTimes(1);
    expect(payment).toHaveBeenCalledTimes(2);
    expect(stripe.confirmPayment).toHaveBeenCalledTimes(2);
  });

  it("tickets the server doesn't hold are never called held: the bar, the line under it, and Leave checkout?", async () => {
    stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    payment.mockResolvedValue(openLookup({ ticketsHeld: false }));
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-countdown")).toHaveTextContent(/^Time left to pay\s*1[45]:\d\d$/));
    expect(screen.getByTestId("not-held")).toHaveTextContent("These tickets aren’t held for you: they go to whoever pays first.");
    await press("Back");
    expect(screen.getByText(/^Your tickets aren’t held, and you have 1[45]:\d\d left to pay\. If you leave, this order is cancelled\.$/)).toBeTruthy();
    expect(screen.queryByText(/We’re holding|Tickets held for you|go back on sale/)).toBeNull();
    expect(screen.getByRole("button", { name: "Leave" }).props.accessibilityHint).toBe("Cancels the order.");
  });

  it("closed after a declined card: says the card was declined, not that the time ran out, and Start again goes back", async () => {
    stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Failed", message: "declined", localizedMessage: "Your card was declined." } });
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent(/declined/));
    payment.mockResolvedValue({ status: "closed", reason: "ended", eventTitle: EVENT.title, seated: false });
    await press("Pay A$49.76");
    expect(await screen.findByRole("header", { name: "Your card was declined" })).toBeTruthy();
    expect(screen.getByText("This checkout has closed after a declined card. You haven’t been charged. Try another card, or ask your bank why.")).toBeTruthy();
    expect(screen.queryByText(/ran out/)).toBeNull();
    await press("Start again");
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it("a cancelled payment says the buyer wasn't charged; Back asks first (X1), Keep buying stays, Leave cancels the order and says so", async () => {
    stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions");
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Payment not completed. You haven’t been charged."));
    expect(screen.getByTestId("checkout-notice").props.accessibilityRole).toBeUndefined();

    await press("Back");
    expect(screen.getByRole("header", { name: "Leave checkout?" })).toBeTruthy();
    expect(screen.getByText(/^We’re holding your 2 tickets for 1[45]:\d\d more\. If you leave, they go back on sale\.$/)).toBeTruthy();
    await press("Keep buying");
    expect(screen.queryByText("Leave checkout?")).toBeNull();
    expect(cancel).not.toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();

    await leaveCheckout();
    expect(cancel).toHaveBeenCalledWith(mockApi, ORDER_ID);
    expect(announce).toHaveBeenCalledWith("Checkout closed. You haven’t been charged.", { queue: true });
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(checkoutDraft.get()).toBeNull();
  });

  it("closing finds the order paid meanwhile: says it went through, with a way to the tickets", async () => {
    stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    cancel.mockResolvedValueOnce({ status: "paid", eventTitle: "Neon Static" });
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
    await leaveCheckout();
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Your payment went through", "Your tickets are in Tickets.", expect.any(Array)));
    const buttons = alert.mock.calls[0]?.[2] as { text: string; onPress?: () => void }[];
    buttons.find((button) => button.text === "View tickets")?.onPress?.();
    expect(mockRouter.push).toHaveBeenCalledWith("/tickets");
  });

  it("Back before an order just goes back, asking nothing and cancelling nothing", async () => {
    await openWith(EVENT, { t1: 2 });
    await show();
    await press("Back");
    expect(screen.queryByText("Leave checkout?")).toBeNull();
    expect(cancel).not.toHaveBeenCalled();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it("Android back goes back, is swallowed while the order is being made, and asks first (X1) with tickets held", async () => {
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
      await fillIn();
      await pressOnly("Pay A$49.76");
      await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      expect(screen.getByRole("button", { name: "Paying…" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
      let swallowed: boolean | null | undefined;
      await act(async () => {
        swallowed = pressBack();
      });
      expect(swallowed).toBe(true);
      expect(mockRouter.back).not.toHaveBeenCalled();
      await act(async () => finish({ url: `/checkout/pay?order=${ORDER_ID}`, orderId: ORDER_ID }));
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
      await act(async () => {
        pressBack();
      });
      expect(mockRouter.back).toHaveBeenCalledTimes(1);
    } finally {
      listen.mockRestore();
    }
  });

  it("Android back with tickets held: X1 first; back again puts it away; Leave cancels", async () => {
    type BackListener = Parameters<typeof BackHandler.addEventListener>[1];
    const handlers: BackListener[] = [];
    const listen = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_type, handler) => {
      handlers.push(handler);
      return { remove: () => handlers.splice(handlers.indexOf(handler), 1) };
    });
    const pressBack = () => act(async () => void handlers.at(-1)?.({ type: "hardwareBackPress", timeStamp: Date.now() }));
    try {
      stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
      await pressBack();
      expect(screen.getByRole("header", { name: "Leave checkout?" })).toBeTruthy();
      await pressBack();
      expect(screen.queryByText("Leave checkout?")).toBeNull();
      expect(cancel).not.toHaveBeenCalled();
      await pressBack();
      await press("Leave");
      expect(cancel).toHaveBeenCalledWith(mockApi, ORDER_ID);
      expect(mockRouter.back).toHaveBeenCalledTimes(1);
    } finally {
      listen.mockRestore();
    }
  });

  it("a 401 opens sign-in and keeps the name; signed out, Pay goes straight to sign-in", async () => {
    start.mockRejectedValueOnce(new ApiError(401, "You’ve been signed out. Sign in again."));
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith("/account/sign-in"));
    expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Sign in, then try again. You haven’t been charged.");
    expect(screen.getByTestId("buyer-name").props.value).toBe("Alex Example");
  });

  it("signed out, Pay opens sign-in without a call", async () => {
    await openWith(EVENT, { t1: 2 });
    await show({ status: "signed-out" });
    await fillIn();
    await press("Pay A$49.76");
    expect(mockRouter.push).toHaveBeenCalledWith("/account/sign-in");
    expect(start).not.toHaveBeenCalled();
  });

  it("an unconfirmed email gets the confirm alert, not the call; the server's 403 too", async () => {
    await openWith(EVENT, { t1: 2 });
    await show({ ...SIGNED_IN, emailConfirmed: false });
    await fillIn();
    await press("Pay A$49.76");
    expect(mockMember.askToConfirmEmail).toHaveBeenCalledWith("Confirm your email to get tickets");
    expect(start).not.toHaveBeenCalled();
  });

  it("the server's 403 (a stale session flag) gets the confirm alert too", async () => {
    start.mockRejectedValueOnce(new ApiError(403, "Verify your email address first."));
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(mockMember.askToConfirmEmail).toHaveBeenCalledWith("Confirm your email to get tickets"));
    expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Confirm your email, then try again. You haven’t been charged.");
  });

  it("paying in the app switched off (503 PAYMENT_SHEET_OFF): says so, and the website opens only when the buyer asks", async () => {
    const off = "Paying in the app isn't available yet.";
    start.mockRejectedValueOnce(new ApiError(503, off, { paymentUi: off }, { error: off, fieldErrors: { paymentUi: off } }));
    await openWith(EVENT, { t1: 2 }, { ref: "k7m2qx" });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "You can’t pay in the app yet" })).toBeTruthy());
    expect(screen.getByText(/You haven’t been charged\.$/)).toBeTruthy();
    expect(openBrowser).not.toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(stripe.confirmPayment).not.toHaveBeenCalled();
    await press("Buy on the website");
    expect(openBrowser.mock.calls).toEqual([[`${siteUrl("")}/events/event-1?ref=k7m2qx#tickets`]]);
    await press("Back to the event");
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it("card payments off (503 without the switch's field): says so, and goes back to the event", async () => {
    start.mockRejectedValueOnce(new ApiError(503, "Card payments aren't available."));
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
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
    await fillIn();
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
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent(/You’re offline/));
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
    expect(start).toHaveBeenCalledTimes(1);
    expect(payment).toHaveBeenCalledTimes(2);
  });

  it("the deadline passes with the order open: the server's time's up, and Start again goes back", async () => {
    stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
    const now = Date.now();
    payment
      .mockResolvedValueOnce(openLookup({ expiresAt: new Date(now + 1200).toISOString(), serverTime: new Date(now).toISOString() }))
      .mockResolvedValueOnce({ status: "closed", reason: "time_up", eventTitle: "Neon Static", seated: false });
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "Time’s up" })).toBeTruthy(), { timeout: 6000 });
    expect(screen.getByText("Your order wasn’t placed and you haven’t been charged.")).toBeTruthy();
    expect(payment).toHaveBeenCalledTimes(2);
    expect(checkoutSelections.get(EVENT.id)).toBeUndefined();
    await press("Start again");
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  /** Pays, with the deadline passing while Stripe has the payment, then `result` from Stripe. */
  async function payPastDeadline(result: { error: { code: string; message: string; localizedMessage?: string } }) {
    let answer: (value: unknown) => void = () => undefined;
    stripe.confirmPayment.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const now = Date.now();
    payment.mockResolvedValueOnce(openLookup({ expiresAt: new Date(now + 1200).toISOString(), serverTime: new Date(now).toISOString() }));
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await pressOnly("Pay A$49.76");
    await waitFor(() => expect(stripe.confirmPayment).toHaveBeenCalledTimes(1));
    // Past 0:00 and the second's grace, still paying: nothing is cut short.
    await new Promise((resolve) => setTimeout(resolve, 2600));
    expect(payment).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("header", { name: "Time’s up" })).toBeNull();
    payment.mockResolvedValue({ status: "closed", reason: "time_up", eventTitle: "Neon Static", seated: false });
    await act(async () => answer(result));
  }

  it.each([
    ["cancelled", { error: { code: "Canceled", message: "Canceled" } }],
    ["declined", { error: { code: "Failed", message: "declined", localizedMessage: "Your card was declined." } }],
  ])("the deadline passes while paying, and the payment is then %s: time's up, never left open at 0:00", async (_, result) => {
    await payPastDeadline(result);
    expect(await screen.findByRole("header", { name: "Time’s up" }, { timeout: 3000 })).toBeTruthy();
    expect(payment).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("checkout-countdown")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Pay/ })).toBeNull();
  }, 15_000);

  describe("the order is kept on the phone until it's settled (for a launch after the app was closed on it)", () => {
    const RECORD = { orderId: ORDER_ID, eventId: EVENT.id, eventTitle: "Neon Static", account: "acct-1", showGoing: true };
    const pay = async () => {
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await press("Pay A$49.76");
    };

    it("saved before Stripe is asked for anything, and forgotten once it's paid", async () => {
      let answer: (value: unknown) => void = () => undefined;
      stripe.confirmPayment.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      // Not awaited: the press's own promise waits on Stripe.
      const pressing = fireEvent.press(screen.getByRole("button", { name: "Pay A$49.76" }));
      await waitFor(() => expect(stripe.confirmPayment).toHaveBeenCalled());
      expect(mockPending.save).toHaveBeenCalledWith(RECORD, 5);
      expect(mockPending.save.mock.invocationCallOrder[0]).toBeLessThan(stripe.confirmPayment.mock.invocationCallOrder[0] ?? 0);
      expect(mockPending.remove).not.toHaveBeenCalled();
      answer({});
      await pressing;
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
      expect(mockPending.remove).toHaveBeenCalledWith(ORDER_ID);
    });

    it("keeps Show me as going as the buyer left it: off, nothing joins Who's Going at the next launch", async () => {
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await fireEvent.press(screen.getByRole("switch", { name: "Show me as going" }));
      await press("Pay A$49.76");
      await waitFor(() => expect(mockPending.save).toHaveBeenCalled());
      const { showGoing: _on, ...off } = RECORD;
      expect(mockPending.save).toHaveBeenLastCalledWith(off, 5);
    });

    it("kept while the payment is processing", async () => {
      payment.mockResolvedValueOnce(openLookup()).mockResolvedValue({ status: "processing", delayed: true });
      stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
      await pay();
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
      await press("Pay A$49.76");
      expect(await screen.findByRole("header", { name: "Your payment is processing" })).toBeTruthy();
      expect(mockPending.remove).not.toHaveBeenCalled();
    });

    it("Leave marks it as left, and forgets it once the order is cancelled; a cancel with no answer keeps it", async () => {
      stripe.confirmPayment.mockResolvedValue({ error: { code: "Canceled", message: "Canceled" } });
      cancel.mockRejectedValueOnce(new ApiError(0, "offline"));
      await pay();
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
      await leaveCheckout();
      expect(mockPending.save).toHaveBeenLastCalledWith({ ...RECORD, left: true }, 5);
      expect(mockPending.remove).not.toHaveBeenCalled();
      await screen.unmount();
      await pay();
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
      await leaveCheckout();
      await waitFor(() => expect(mockPending.remove).toHaveBeenCalledWith(ORDER_ID));
    });

    it("a phone that can't keep it still takes the payment; a free order isn't kept", async () => {
      mockPending.save.mockRejectedValueOnce(new Error("keychain unavailable"));
      await pay();
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
      await screen.unmount();
      mockPending.save.mockClear();
      start.mockResolvedValue({ url: `/checkout/success?session_id=${FREE_ORDER_ID}` });
      await openWith(FREE_EVENT, { f1: 1 });
      await show();
      await typeName();
      await press("Get free tickets");
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
      expect(mockPending.save).not.toHaveBeenCalled();
    });
  });

  it("a total the server prices differently is shown first; the next Pay presents", async () => {
    payment.mockResolvedValue(openLookup({ totalCents: 5240, lines: [{ ticketTypeName: "Early", quantity: 2, unitTotalCents: 2620, lineTotalCents: 5240, buyerPaysFee: true }] }));
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("The total is now A$52.40."));
    expect(stripe.confirmPayment).not.toHaveBeenCalled();
    expect(screen.getByTestId("order-total")).toHaveTextContent("A$52.40");
    // The server's line isn't the draft's: as the order's only line, it's the total less the order's own booking fee.
    expect(screen.getByLabelText("2 × Early, A$48.64")).toBeTruthy();
    expect(screen.getByTestId("order-fee")).toHaveTextContent("A$3.76");
    await press("Pay A$52.40");
    await waitFor(() => expect(stripe.confirmPayment).toHaveBeenCalledTimes(1));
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
    await fillIn();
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
    expect(screen.getByLabelText("1 ticket, no booking fee")).toBeTruthy();
    // Nothing to pay: no Payment section, no card field, Stripe never loaded.
    expect(screen.queryByRole("header", { name: "Payment" })).toBeNull();
    expect(screen.queryByTestId("card-field")).toBeNull();
    expect(screen.getByRole("link", { name: "Terms of use" })).toBeTruthy();
    await typeName();
    await press("Get free tickets");
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
    await toSharing();
    expect(screen.getByText("1 ticket is in Tickets. Tell people — that’s how they find the night.")).toBeTruthy();
    expect(order).toHaveBeenCalledWith(mockApi, FREE_ORDER_ID);
    expect(loadStripe).not.toHaveBeenCalled();
    expect(payment).not.toHaveBeenCalled();
  });

  it("books free tickets all the way through on a server with paying in the app switched off (sheltuh.com.au today)", async () => {
    const actual = jest.requireActual<typeof import("~/api/checkout")>("~/api/checkout");
    start.mockImplementation(actual.startCheckout);
    order.mockImplementation(actual.getOrder);
    const off = "Paying in the app isn't available yet.";
    const bodies: unknown[] = [];
    const request = jest.mocked(mockApi.request).mockImplementation(async (path, options = {}) => {
      if (path === `/events/${FREE_EVENT.id}/checkout`) {
        bodies.push(options.body);
        // The server's order: paymentUi is refused before the free branch is reached.
        if (options.body && Object.hasOwn(options.body, "paymentUi")) throw new ApiError(503, off, { paymentUi: off }, { error: off, fieldErrors: { paymentUi: off } });
        return { url: `https://sheltuh.example/checkout/success?session_id=${FREE_ORDER_ID}` } as never;
      }
      if (path === `/orders/by-session/${FREE_ORDER_ID}`) {
        return { ...PAID, totalCents: 0, subtotalCents: 0, buyerFeeCents: 0, eventTitle: "Open Studio", tickets: [{ ticketCode: "9MSP-4KZF", ticketTypeName: "Free entry" }] } as never;
      }
      throw new ApiError(404, "Not found.");
    });
    try {
      await openWith(FREE_EVENT, { f1: 1 });
      await show();
      await typeName();
      await press("Get free tickets");
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
      await toSharing();
      expect(openBrowser).not.toHaveBeenCalled();
      expect(bodies).toEqual([{ lineItems: [{ ticketTypeId: "f1", quantity: 1 }], buyerEmail: "fan@example.com", buyerName: "Alex Example" }]);
      await press(/tickets/i);
      expect(mockRouter.push).toHaveBeenLastCalledWith("/tickets/view");
      expect(chosenTicket("acct-1")).toMatchObject({ orderId: FREE_ORDER_ID });
    } finally {
      request.mockReset();
      start.mockReset();
      order.mockReset();
    }
  });

  it("free tickets booked but not read back (the signal went): keeps reading, never says they weren't booked", async () => {
    start.mockResolvedValueOnce({ url: `/checkout/success?session_id=${FREE_ORDER_ID}` });
    order.mockRejectedValueOnce(new ApiError(0, "offline"));
    await openWith(FREE_EVENT, { f1: 1 });
    await show();
    await typeName();
    await press("Get free tickets");
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
    expect(start).toHaveBeenCalledTimes(1);
    expect(order).toHaveBeenCalledTimes(2);
    expect(payment).not.toHaveBeenCalled();
  });

  describe("free tickets whose answer is lost (the server books again for every request it gets)", () => {
    const FREE_PAID: CustomerOrder = { ...PAID, totalCents: 0, subtotalCents: 0, buyerFeeCents: 0, eventTitle: "Open Studio", tickets: [{ ticketCode: "9MSP-4KZF", ticketTypeName: "Free entry" }] };
    const LOST = new ApiError(0, "Couldn’t reach Sheltüh.");
    const booking = (n: number, overrides: Partial<MyTicketOrderItem> = {}): MyTicketOrderItem => ({
      kind: "order",
      section: "upcoming",
      orderId: `ord_${String(n).repeat(32)}`,
      status: "paid",
      totalCents: 0,
      ticketCount: 1,
      heldCount: 1,
      pendingCount: 0,
      checkedInCount: 0,
      ticketTypeName: "Free entry",
      eventTitle: "Open Studio",
      eventListed: true,
      eventSlug: FREE_EVENT.slug,
      eventStartsAt: FREE_EVENT.startsAt,
      ...overrides,
    });
    const page = (...items: MyTicketOrderItem[]) => ({ items, counts: { upcoming: items.length, past: 0 } });
    const UNKNOWN = "We couldn’t tell if your booking went through. Check Tickets before you try again.";

    beforeEach(() => {
      jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
      order.mockResolvedValue(FREE_PAID);
      // The real attempts (lib/checkout-attempt-runner.ts), so a resend by itself would be seen here too.
      const actual = jest.requireActual<typeof import("~/api/checkout")>("~/api/checkout");
      actual.checkoutAttempts.reset();
      start.mockImplementation(actual.startCheckout);
    });
    afterEach(() => {
      jest.useRealTimers();
      jest.mocked(mockApi.request).mockReset();
    });

    const postCalls = () => jest.mocked(mockApi.request).mock.calls.filter(([path]) => path === `/events/${FREE_EVENT.id}/checkout`);
    /** The checkout's POST answers these in turn (an ApiError is thrown); `posts()` counts them. */
    function answers(...queue: unknown[]) {
      const request = jest.mocked(mockApi.request).mockReset();
      request.mockImplementation(async (path) => {
        if (path !== `/events/${FREE_EVENT.id}/checkout`) return undefined as never;
        const answer = queue.shift();
        if (answer instanceof Error) throw answer;
        return answer as never;
      });
      return () => postCalls().length;
    }
    async function openFree(tickets = 1) {
      await openWith(FREE_EVENT, { f1: tickets });
      await show();
      await typeName();
    }
    /** Every look at Tickets runs out, longer than "You’re in." stays: a booking that went through ends on sharing. */
    async function book() {
      await pressOnly("Get free tickets");
      for (let look = 0; look < FREE_CHECK.tries; look += 1) await act(async () => jest.advanceTimersByTime(FREE_CHECK.everyMs));
    }

    it("booked: found in Tickets, so You're going., from one request", async () => {
      const posts = answers(LOST);
      // An earlier booking of the same tickets is there before and after: never taken for this one.
      myTickets.mockResolvedValueOnce(page(booking(1))).mockResolvedValueOnce(page(booking(1))).mockResolvedValue(page(booking(1), booking(2)));
      checkoutSelections.set(FREE_EVENT.id, { f1: 1 });
      await openFree();
      await book();
      expect(screen.getByRole("header", { name: "Share that you’re going." })).toBeTruthy();
      expect(order).toHaveBeenCalledWith(mockApi, booking(2).orderId);
      expect(posts()).toBe(1);
      expect(checkoutSelections.get(FREE_EVENT.id)).toBeUndefined();
    });

    it("not there, with an older booking for the event: says it couldn't tell; the next press looks again before it sends", async () => {
      const posts = answers(LOST, { url: `/checkout/success?session_id=${FREE_ORDER_ID}` });
      myTickets.mockResolvedValue(page(booking(1)));
      await openFree();
      await book();
      expect(screen.getByTestId("checkout-notice")).toHaveTextContent(UNKNOWN);
      expect(screen.queryByText(/haven’t been charged/)).toBeNull();
      expect(posts()).toBe(1);
      // Still nothing new: this time it's sent.
      await book();
      expect(posts()).toBe(2);
      expect(order).toHaveBeenCalledWith(mockApi, FREE_ORDER_ID);
      expect(screen.getByRole("header", { name: "Share that you’re going." })).toBeTruthy();
    });

    const already = (have: number, more: number) => `You already have ${have} ${have === 1 ? "ticket" : "tickets"} for this event. To book ${more} more, press Get free tickets again.`;
    const SENT = { url: `/checkout/success?session_id=${FREE_ORDER_ID}` };
    function restartApp() {
      mockLost = lostOnDisk();
      jest.requireActual<typeof import("~/api/checkout")>("~/api/checkout").checkoutAttempts.reset();
    }

    it("the booking lands late: pressing again on the same checkout finds it and sends nothing", async () => {
      const posts = answers(LOST);
      await openFree();
      await book();
      expect(screen.getByTestId("checkout-notice")).toHaveTextContent(UNKNOWN);
      expect(disk.size).toBe(1);
      myTickets.mockResolvedValue(page(booking(3)));
      await book();
      expect(screen.getByRole("header", { name: "Share that you’re going." })).toBeTruthy();
      expect(order).toHaveBeenCalledWith(mockApi, booking(3).orderId);
      expect(posts()).toBe(1);
      expect(disk.size).toBe(0);
    });

    it.each([
      ["the app still open", () => undefined],
      ["the app restarted", restartApp],
    ])("it lands late, then other tickets are chosen (%s): never taken for them; says what they have, and the next press books them", async (_, between) => {
      const posts = answers(LOST, SENT);
      await openFree(1);
      await book();
      await screen.unmount();
      between();
      myTickets.mockResolvedValue(page(booking(3)));
      checkoutSelections.set(FREE_EVENT.id, { f1: 2 });
      await openFree(2);
      await book();
      expect(screen.getByTestId("checkout-notice")).toHaveTextContent(already(1, 2));
      expect(order).not.toHaveBeenCalled();
      expect(checkoutSelections.get(FREE_EVENT.id)).toEqual({ f1: 2 });
      expect(posts()).toBe(1);
      await book();
      expect(posts()).toBe(2);
      expect(postCalls()[1]?.[1]?.body).toMatchObject({ lineItems: [{ ticketTypeId: "f1", quantity: 2 }] });
      expect(order).toHaveBeenCalledWith(mockApi, FREE_ORDER_ID);
      expect(screen.getByRole("header", { name: "Share that you’re going." })).toBeTruthy();
    });

    it.each([
      ["the app still open", () => undefined],
      ["the app restarted", restartApp],
    ])("the same again on a checkout opened since (%s): the first isn't passed off as another; says so, then books it", async (_, between) => {
      const posts = answers(LOST, SENT);
      await openFree();
      await book();
      await screen.unmount();
      between();
      myTickets.mockResolvedValue(page(booking(3)));
      await openFree();
      await book();
      expect(screen.getByTestId("checkout-notice")).toHaveTextContent(already(1, 1));
      expect(posts()).toBe(1);
      expect(order).not.toHaveBeenCalled();
      await book();
      expect(posts()).toBe(2);
      // A booking of its own, not a repeat of the first.
      const keys = postCalls().map(([, options]) => options?.headers?.["idempotency-key"]);
      expect(keys).toEqual([expect.any(String), expect.any(String)]);
      expect(new Set(keys).size).toBe(2);
      expect(order).toHaveBeenCalledWith(mockApi, FREE_ORDER_ID);
    });

    it.each([
      ["the server's trouble", new ApiError(500, "Boom.")],
      ["no connection", LOST],
    ])("Tickets can't be read on the next press (%s): says to try again soon, not to check them, and sends nothing", async (_, error) => {
      const posts = answers(LOST);
      await openFree();
      await book();
      myTickets.mockRejectedValue(error);
      await book();
      expect(screen.getByTestId("checkout-notice")).toHaveTextContent("We can’t check your tickets right now. Try again soon.");
      expect(posts()).toBe(1);
      // Readable again: it's found.
      myTickets.mockResolvedValue(page(booking(3)));
      await book();
      expect(screen.getByRole("header", { name: "Share that you’re going." })).toBeTruthy();
      expect(posts()).toBe(1);
    });

    it("another account on the phone isn't told of it", async () => {
      await mockLost.save({ account: "someone-else", eventId: FREE_EVENT.id, asked: "x", people: 1, before: [] }, 0);
      restartApp();
      const posts = answers(SENT);
      myTickets.mockResolvedValue(page(booking(3)));
      await openFree();
      await book();
      expect(posts()).toBe(1);
      expect(screen.getByRole("header", { name: "Share that you’re going." })).toBeTruthy();
    });

    it.each([
      ["of other tickets", booking(4, { ticketCount: 2 })],
      ["that was paid for", booking(4, { totalCents: 1500 })],
      ["of another type", booking(4, { ticketTypeName: "Volunteer" })],
    ])("a new order %s isn't this booking: couldn't tell", async (_, other) => {
      const posts = answers(LOST);
      myTickets.mockResolvedValueOnce(page()).mockResolvedValue(page(other));
      await openFree();
      await book();
      expect(screen.getByTestId("checkout-notice")).toHaveTextContent(UNKNOWN);
      expect(order).not.toHaveBeenCalled();
      expect(posts()).toBe(1);
    });

    it("a booking for another event is never taken for it", async () => {
      answers(LOST);
      myTickets.mockResolvedValueOnce(page()).mockResolvedValue(page(booking(5, { eventSlug: "another", eventTitle: "Another" })));
      await openFree();
      await book();
      expect(screen.getByTestId("checkout-notice")).toHaveTextContent(UNKNOWN);
      expect(order).not.toHaveBeenCalled();
    });

    it("what was there before couldn't be read: an order that's there after may be an older one, so couldn't tell", async () => {
      const posts = answers(LOST);
      myTickets.mockRejectedValueOnce(new ApiError(500, "Boom.")).mockResolvedValue(page(booking(1)));
      await openFree();
      await book();
      expect(screen.getByTestId("checkout-notice")).toHaveTextContent(UNKNOWN);
      // Pressed again: an order's there, not known to be older. Nothing's sent.
      await book();
      expect(screen.getByTestId("checkout-notice")).toHaveTextContent(already(1, 1));
      expect(posts()).toBe(1);
      expect(order).not.toHaveBeenCalled();
    });

    it("a gateway's error page (504) may have booked them too", async () => {
      const posts = answers(new ApiError(504, "x", undefined, undefined, null, true));
      myTickets.mockResolvedValueOnce(page()).mockResolvedValue(page(booking(2)));
      await openFree();
      await book();
      expect(screen.getByRole("header", { name: "Share that you’re going." })).toBeTruthy();
      expect(posts()).toBe(1);
    });

    it("offline from the start: says so, and nothing was sent", async () => {
      const posts = answers();
      myTickets.mockRejectedValue(LOST);
      await openFree();
      await book();
      expect(screen.getByTestId("checkout-notice")).toHaveTextContent("You’re offline. Check your connection, then try again. You haven’t been charged.");
      expect(posts()).toBe(0);
    });

    it.each([
      ["the API's own refusal", new ApiError(409, "Those tickets just ran out."), "Those tickets just ran out. Change your tickets and try again."],
      ["a sign-in that couldn't be renewed (never sent)", new SignInNotRenewedError(), "You’re offline. Check your connection, then try again. You haven’t been charged."],
    ])("%s is told as it is, with no more looking", async (_, error, words) => {
      answers(error);
      await openFree();
      await book();
      expect(screen.getByTestId("checkout-notice")).toHaveTextContent(words);
      expect(myTickets).toHaveBeenCalledTimes(1);
    });
  });

  it("free tickets booked, Back while they're being fetched: the basket's already gone", async () => {
    start.mockResolvedValueOnce({ url: `/checkout/success?session_id=${FREE_ORDER_ID}` });
    order.mockResolvedValue({ status: "pending" });
    checkoutSelections.set(FREE_EVENT.id, { f1: 1 });
    await openWith(FREE_EVENT, { f1: 1 });
    await show();
    await typeName();
    await press("Get free tickets");
    await waitFor(() => expect(screen.getByRole("header", { name: "Getting your tickets…" })).toBeTruthy());
    await press("Back");
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(checkoutSelections.get(FREE_EVENT.id)).toBeUndefined();
  });

  it("free tickets that still can't be shown: says they're booked, asks nothing of a payment, and says nothing of one", async () => {
    jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    try {
      start.mockResolvedValueOnce({ url: `/checkout/success?session_id=${FREE_ORDER_ID}` });
      order.mockRejectedValue(new ApiError(500, "Boom."));
      await openWith(FREE_EVENT, { f1: 1 });
      await show();
      await typeName();
      await press("Get free tickets");
      for (let read = 0; read < CONFIRM_POLL.tries; read += 1) await act(async () => jest.advanceTimersByTime(CONFIRM_POLL.everyMs));
      expect(screen.getByRole("header", { name: "Your tickets are booked" })).toBeTruthy();
      expect(screen.queryByText(/payment|charged/i)).toBeNull();
      expect(payment).not.toHaveBeenCalled();
      await press("View tickets");
      expect(mockRouter.push).toHaveBeenCalledWith("/tickets");
    } finally {
      jest.useRealTimers();
    }
  });

  it("a free order the server doesn't know says to check Tickets, and nothing of a charge", async () => {
    start.mockResolvedValueOnce({ url: `/checkout/success?session_id=${FREE_ORDER_ID}` });
    order.mockRejectedValue(new ApiError(404, "Order not found."));
    await openWith(FREE_EVENT, { f1: 1 });
    await show();
    await typeName();
    await press("Get free tickets");
    await waitFor(() => expect(screen.getByRole("header", { name: "We couldn’t find that booking" })).toBeTruthy());
    expect(screen.getByText("Check Tickets and your email before booking again.")).toBeTruthy();
    expect(screen.queryByText(/charged/)).toBeNull();
  });

  it("free tickets the server now charges for: the order's cancelled, nothing is paid, and the buyer chooses again", async () => {
    await openWith(FREE_EVENT, { f1: 1 });
    await show();
    await typeName();
    await press("Get free tickets");
    await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("These tickets aren’t free any more. You haven’t been charged. Change your tickets and try again."));
    expect(cancel).toHaveBeenCalledWith(mockApi, ORDER_ID);
    expect(payment).not.toHaveBeenCalled();
    expect(loadStripe).not.toHaveBeenCalled();
    await press("Change tickets");
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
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
    expect(screen.getByLabelText(/^2 × Stalls, Stalls · Row F · Seat 12, A\$/)).toBeTruthy();
    await fillIn();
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
      await fillIn();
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
      await fillIn();
      await press("Pay A$49.76");
      for (let i = 0; i < 3; i += 1) {
        await act(async () => {
          jest.advanceTimersByTime(2000);
        });
      }
      expect(screen.getByText("You’re offline. We’ll keep checking when you’re back.")).toBeTruthy();
      await press("Try again");
      await act(async () => undefined);
      expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it("an order the server doesn't know (404 while confirming) says to check Tickets", async () => {
    order.mockRejectedValueOnce(new ApiError(404, "Order not found."));
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "We couldn’t find that order" })).toBeTruthy());
    await press("View tickets");
    expect(mockRouter.push).toHaveBeenCalledWith("/tickets");
  });

  describe("Apple Pay (the wallet), with a merchant ID and a phone that can pay with it", () => {
    beforeEach(() => {
      applePayEnv.merchantId = "merchant.au.com.sheltuh";
      stripe.isPlatformPaySupported.mockResolvedValue(true);
    });

    it("is offered first and chosen; Apple's own button pays with the server's total; Card is still there", async () => {
      await openWith(EVENT, { t1: 2 });
      await show();
      await waitFor(() => expect(screen.getByRole("radio", { name: "Apple Pay" }).props.accessibilityState).toMatchObject({ checked: true }));
      expect(stripe.initStripe).toHaveBeenCalledWith(expect.objectContaining({ publishableKey: PK, merchantIdentifier: "merchant.au.com.sheltuh" }));
      // The wallet chosen: no card field, and the footer's button is Apple's (Buy, white), not a "Pay A$…" of ours.
      expect(screen.queryByTestId("card-field")).toBeNull();
      expect(screen.queryByRole("button", { name: "Pay A$49.76" })).toBeNull();
      expect(screen.getByTestId("wallet-button").props.accessibilityHint).toBe("1/3");
      await typeName();
      await fireEvent.press(screen.getByTestId("wallet-button"));
      await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
      expect(stripe.confirmPlatformPayPayment).toHaveBeenCalledWith(SECRET, {
        applePay: { cartItems: [{ paymentType: "Immediate", label: "Sheltüh", amount: "49.76" }], merchantCountryCode: "AU", currencyCode: "AUD" },
        googlePay: { testEnv: true, merchantName: "Sheltüh", merchantCountryCode: "AU", currencyCode: "AUD" },
      });
      expect(stripe.confirmPayment).not.toHaveBeenCalled();
    });

    it("choosing Card shows Stripe's card field and the orange Pay", async () => {
      await openWith(EVENT, { t1: 2 });
      await show();
      await waitFor(() => expect(screen.getByRole("radio", { name: "Apple Pay" })).toBeTruthy());
      await fireEvent.press(screen.getByRole("radio", { name: "Card" }));
      expect(screen.getByRole("radio", { name: "Card" }).props.accessibilityState).toMatchObject({ checked: true });
      expect(screen.getByTestId("card-field")).toBeTruthy();
      expect(screen.queryByTestId("wallet-button")).toBeNull();
      expect(screen.getByRole("button", { name: "Pay A$49.76" })).toBeTruthy();
    });

    it("refused (AP3): says so, Try again opens Apple Pay again, Pay by card switches to the card", async () => {
      stripe.confirmPlatformPayPayment
        .mockResolvedValueOnce({ error: { code: "Failed", message: "x", localizedMessage: "Apple Pay couldn’t take the payment." } })
        .mockResolvedValueOnce({ error: { code: "Failed", message: "x" } });
      await openWith(EVENT, { t1: 2 });
      await show();
      await waitFor(() => expect(screen.getByTestId("wallet-button")).toBeTruthy());
      await typeName();
      await fireEvent.press(screen.getByTestId("wallet-button"));
      await waitFor(() => expect(screen.getByRole("header", { name: "Apple Pay didn’t go through" })).toBeTruthy());
      expect(screen.getByText("Apple Pay couldn’t take the payment. You haven’t been charged. Try again, or pay by card.")).toBeTruthy();
      // The dialog, not the footer, says it.
      expect(screen.queryByTestId("checkout-notice")).toBeNull();
      await press("Try again");
      await waitFor(() => expect(stripe.confirmPlatformPayPayment).toHaveBeenCalledTimes(2));
      expect(start).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.getByRole("header", { name: "Apple Pay didn’t go through" })).toBeTruthy());
      await press("Pay by card");
      expect(screen.queryByText("Apple Pay didn’t go through")).toBeNull();
      expect(screen.getByRole("radio", { name: "Card" }).props.accessibilityState).toMatchObject({ checked: true });
      expect(screen.getByTestId("card-field")).toBeTruthy();
    });

    it("a closed Apple Pay sheet is no refusal: the polite notice, no dialog", async () => {
      stripe.confirmPlatformPayPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
      await openWith(EVENT, { t1: 2 });
      await show();
      await waitFor(() => expect(screen.getByTestId("wallet-button")).toBeTruthy());
      await typeName();
      await fireEvent.press(screen.getByTestId("wallet-button"));
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toHaveTextContent("Payment not completed. You haven’t been charged."));
      expect(screen.queryByText("Apple Pay didn’t go through")).toBeNull();
    });

    it("a phone that can't pay with Apple Pay gets Card only", async () => {
      stripe.isPlatformPaySupported.mockResolvedValue(false);
      await openWith(EVENT, { t1: 2 });
      await show();
      await waitFor(() => expect(screen.getByTestId("card-field")).toBeTruthy());
      expect(screen.queryByRole("radio", { name: "Apple Pay" })).toBeNull();
    });
  });

  it("the bank's check (3-D Secure): Check with your bank while Stripe has it up, gone once it answers", async () => {
    let answer: (value: object) => void = () => undefined;
    stripe.confirmPayment.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    stripe.retrievePaymentIntent.mockResolvedValue({ paymentIntent: { status: "RequiresAction" } });
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    // Not awaited: the press's own promise waits on the payment, which this test holds open.
    const pressing = fireEvent.press(screen.getByRole("button", { name: "Pay A$49.76" }));
    await waitFor(() => expect(screen.getByTestId("bank-check")).toBeTruthy(), { timeout: 4000 });
    expect(screen.getByRole("header", { name: "Check with your bank" })).toBeTruthy();
    expect(stripe.retrievePaymentIntent).toHaveBeenCalledWith(SECRET);
    // Paying (C2): the Pay button says so, and there's no Back.
    expect(screen.getByRole("button", { name: "Paying…" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    await act(async () => {
      answer({});
      await pressing;
    });
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
    expect(screen.queryByTestId("bank-check")).toBeNull();
  });

  it("with no publishable key in the build: the card field comes with the order's key, then Pay pays", async () => {
    stripeEnv.publishableKey = undefined;
    await openWith(EVENT, { t1: 2 });
    await show();
    await typeName();
    expect(screen.queryByTestId("card-field")).toBeNull();
    expect(stripe.initStripe).not.toHaveBeenCalled();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByTestId("card-error")).toHaveTextContent("Enter your card number, expiry and CVC."));
    expect(stripe.initStripe).toHaveBeenCalledWith(expect.objectContaining({ publishableKey: PK }));
    expect(stripe.confirmPayment).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("card-field"), A_CARD);
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
    expect(start).toHaveBeenCalledTimes(1);
    expect(stripe.confirmPayment).toHaveBeenCalledTimes(1);
  });

  it("the order's key differs from the build's: Stripe is set up again with the order's before paying", async () => {
    const other = ["pk", "test", "Other456"].join("_");
    payment.mockResolvedValue(openLookup({ paymentSheet: { publishableKey: other } }));
    await openWith(EVENT, { t1: 2 });
    await show();
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy());
    expect(stripe.initStripe).toHaveBeenNthCalledWith(1, expect.objectContaining({ publishableKey: PK }));
    expect(stripe.initStripe).toHaveBeenNthCalledWith(2, expect.objectContaining({ publishableKey: other }));
    expect(stripe.confirmPayment).toHaveBeenCalledTimes(1);
  });

  // Last: its spy on Linking isn't put back as it was (the listener after it would get no subscription).
  it("once Stripe is set up, its return from a bank's page (iOS's safepay) reaches Stripe through the root layout, even with the checkout gone", async () => {
    const { Linking } = jest.requireActual<typeof import("react-native")>("react-native");
    const listeners: ((event: { url: string }) => void)[] = [];
    const add = jest.spyOn(Linking, "addEventListener").mockImplementation((_type, listener) => {
      listeners.push(listener as (event: { url: string }) => void);
      return { remove: jest.fn() } as unknown as ReturnType<typeof Linking.addEventListener>;
    });
    const SAFEPAY = `au.com.sheltuh.app://safepay?payment_intent_client_secret=${SECRET}`;
    try {
      // The root layout's listener (src/app/_layout.tsx), mounted for the whole run of the app.
      await renderHook(() => useStripeRedirects());
      stripe.confirmPayment.mockResolvedValueOnce({ error: { code: "Canceled", message: "Canceled" } });
      await openWith(EVENT, { t1: 2 });
      await show();
      await fillIn();
      await press("Pay A$49.76");
      await waitFor(() => expect(screen.getByTestId("checkout-notice")).toBeTruthy());
      // The checkout screen adds no listener of its own.
      expect(listeners).toHaveLength(1);
      await act(async () => listeners.forEach((listener) => listener({ url: SAFEPAY })));
      expect(stripe.handleURLCallback).toHaveBeenCalledWith(SAFEPAY);
      await act(async () => listeners.forEach((listener) => listener({ url: "au.com.sheltuh.app://stripe-redirect?x=1" })));
      expect(stripe.handleURLCallback).toHaveBeenLastCalledWith("au.com.sheltuh.app://stripe-redirect?x=1");
      await act(async () => listeners.forEach((listener) => listener({ url: "https://sheltuh.com.au/events/x" })));
      expect(stripe.handleURLCallback).toHaveBeenCalledTimes(2);
      // The checkout gone: still handed on.
      await screen.unmount();
      await act(async () => listeners.forEach((listener) => listener({ url: SAFEPAY })));
      expect(stripe.handleURLCallback).toHaveBeenCalledTimes(3);
    } finally {
      add.mockRestore();
    }
  });
});

describe("a promo code", () => {
  /** 20% off: A$18.40 a ticket, A$20 with the fee. */
  const EARLY20: PromoCodeLookup = { code: "EARLY20", prices: [{ ticketTypeId: "t1", priceCents: 1840 }] };
  const FREEBIE: PromoCodeLookup = { code: "FREEBIE", prices: [{ ticketTypeId: "t1", priceCents: 0 }] };
  const gone = () => new ApiError(409, "This code isn't valid.", { promoCode: "This code isn't valid." }, { code: "promo_code_invalid" });

  it("goes with the order, and the server's lower total is the one paid", async () => {
    payment.mockResolvedValue(
      openLookup({ promoCode: "EARLY20", lines: [{ ticketTypeName: "Early", quantity: 2, unitTotalCents: 2000, lineTotalCents: 4000, buyerPaysFee: true }], subtotalCents: 3680, buyerFeeCents: 320, totalCents: 4000 }),
    );
    await openWith(EVENT, { t1: 2 }, { promo: EARLY20 });
    await show();
    expect(screen.getByLabelText("Promo code EARLY20, A$9.20 off")).toBeTruthy();
    await fillIn();
    await press("Pay A$40.00");
    await waitFor(() => expect(stripe.confirmPayment).toHaveBeenCalled());
    expect(start).toHaveBeenCalledWith(mockApi, EVENT.id, expect.objectContaining({ promoCode: "EARLY20" }));
    expect(start.mock.calls[0]?.[2]).not.toHaveProperty("free");
    await waitFor(() => expect(checkoutPromos.get(EVENT.id)).toBeNull());
  });

  it("that makes the tickets free books them with no payment", async () => {
    start.mockResolvedValue({ url: `/checkout/success?session_id=${FREE_ORDER_ID}` });
    order.mockResolvedValue({ ...PAID, totalCents: 0, subtotalCents: 0, buyerFeeCents: 0 });
    await openWith(EVENT, { t1: 1 }, { promo: FREEBIE });
    await show();
    await typeName();
    await press("Get free tickets");
    await waitFor(() => expect(start).toHaveBeenCalledWith(mockApi, EVENT.id, expect.objectContaining({ promoCode: "FREEBIE", free: true })));
    expect(payment).not.toHaveBeenCalled();
  });

  it("that can't be used any more is taken off: the full total is shown before anything is paid", async () => {
    checkoutPromos.set(EVENT.id, FREEBIE);
    start.mockRejectedValueOnce(gone());
    await openWith(EVENT, { t1: 2 }, { promo: FREEBIE });
    await show();
    await typeName();
    await press("Get free tickets");
    await waitFor(() => expect(screen.getByText(PROMO_TEXT.removed)).toBeTruthy());
    expect(checkoutPromos.get(EVENT.id)).toBeNull();
    expect(screen.queryByTestId("order-promo")).toBeNull();
    // Now a paid checkout, with Stripe's card field, at the full price.
    await fillIn();
    await press("Pay A$49.76");
    await waitFor(() => expect(stripe.confirmPayment).toHaveBeenCalled());
    const again = start.mock.calls[1]?.[2];
    expect(again).not.toHaveProperty("promoCode");
    expect(again).not.toHaveProperty("free");
  });
});
