import { act, render, waitFor } from "@testing-library/react-native";
import { Alert, AppState, type AlertButton, type AppStateStatus } from "react-native";
import { cancelCheckout, getCheckoutPayment, getOrder } from "~/api/checkout";
import { ApiError } from "~/api/client";
import { joinWhosGoing } from "~/api/going";
import { AuthContext, type AuthState } from "~/auth/AuthProvider";
import type { EncryptedStorage } from "~/auth/encrypted-storage";
import { PENDING_READS } from "~/fan/checkout/check-pending";
import { checkoutDraft, type CheckoutDraft } from "~/fan/checkout/checkout-draft";
import { PendingPaymentCheck } from "~/fan/checkout/PendingPaymentCheck";
import { createPendingPayments, type PendingPayment } from "~/fan/checkout/pending-payments";
import type { CustomerOrder, OrderPaymentLookup } from "~/shared";
import { fakeAuth } from "./fake-auth";
import { fakeApi } from "./fan-fixtures";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }), Stack: { Screen: () => null } }));
const mockApi = fakeApi(() => undefined);
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));
jest.mock("~/api/checkout", () => ({ ...jest.requireActual("~/api/checkout"), getCheckoutPayment: jest.fn(), getOrder: jest.fn(), cancelCheckout: jest.fn() }));
jest.mock("~/api/going", () => ({ ...jest.requireActual("~/api/going"), joinWhosGoing: jest.fn() }));
const mockCache = { epoch: () => 3, writeView: jest.fn(async () => undefined) };
jest.mock("~/fan/tickets/device", () => ({ deviceTicketsCache: () => mockCache }));

const mockData = new Map<string, string>();
const storage: EncryptedStorage = {
  getItem: async (name) => mockData.get(name) ?? null,
  setItem: async (name, value) => void mockData.set(name, value),
  removeItem: async (name) => void mockData.delete(name),
  wipe: async () => mockData.clear(),
};
let mockPayments = createPendingPayments(storage);
jest.mock("~/fan/checkout/pending-device", () => ({ devicePendingPayments: () => mockPayments }));

const payment = jest.mocked(getCheckoutPayment);
const order = jest.mocked(getOrder);
const cancel = jest.mocked(cancelCheckout);
const join = jest.mocked(joinWhosGoing);
const ORDER_ID = `ord_${"c".repeat(32)}`;
const OTHER_ID = `ord_${"d".repeat(32)}`;
const record = (extra: Partial<PendingPayment> = {}): PendingPayment => ({ orderId: ORDER_ID, eventId: "event-1", eventTitle: "Neon Static", account: "acct-1", ...extra });
const SIGNED_IN: AuthState = { status: "signed-in", userId: "acct-1", email: "fan@example.com", isAdmin: false, emailConfirmed: true };
const OPEN = { status: "open" } as OrderPaymentLookup;
const PAID: CustomerOrder = { status: "paid", reference: "#7C1F2E0A", eventTitle: "Neon Static", subtotalCents: 4600, buyerFeeCents: 376, totalCents: 4976, tickets: [{ ticketCode: "7KQM-2HXD", ticketTypeName: "Early" }] };

describe("the orders kept until they're settled", () => {
  beforeEach(() => {
    mockData.clear();
    mockPayments = createPendingPayments(storage);
  });

  it("keeps one per order, for one account: another account's are dropped unread", async () => {
    const payments = mockPayments;
    await payments.save(record(), 0);
    await payments.save(record({ left: true }), 0);
    await payments.save(record({ orderId: OTHER_ID }), 0);
    expect(await payments.list("acct-1")).toEqual([record({ left: true }), record({ orderId: OTHER_ID })]);
    await payments.remove(ORDER_ID);
    expect(await payments.list("acct-1")).toEqual([record({ orderId: OTHER_ID })]);
    expect(await payments.list("acct-2")).toEqual([]);
    expect(mockData.size).toBe(0);
  });

  it("a wipe clears them, and a save from before it is dropped", async () => {
    const since = mockPayments.epoch();
    await mockPayments.save(record(), since);
    await mockPayments.wipe();
    await mockPayments.save(record(), since);
    expect(mockData.size).toBe(0);
  });

  it("a damaged value, or an id that isn't an order's, is the same as none", async () => {
    mockData.set("sheltuh.pending-payments.v1", "{oops");
    expect(await mockPayments.list("acct-1")).toEqual([]);
    mockData.set("sheltuh.pending-payments.v1", JSON.stringify([record({ orderId: "../me" })]));
    expect(await mockPayments.list("acct-1")).toEqual([]);
  });
});

describe("a payment the app was closed on, at the next launch", () => {
  let alert: jest.SpyInstance;
  let toFront: (state: AppStateStatus) => void;
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    jest.clearAllMocks();
    mockData.clear();
    mockPayments = createPendingPayments(storage);
    checkoutDraft.clear();
    order.mockResolvedValue(PAID);
    alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
      toFront = listener as (state: AppStateStatus) => void;
      return { remove: jest.fn() };
    });
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  async function launch(kept: PendingPayment[] = [record()], auth: AuthState = SIGNED_IN) {
    for (const one of kept) await mockPayments.save(one, 0);
    const tree = (state: AuthState) => (
      <AuthContext.Provider value={fakeAuth(state)}>
        <PendingPaymentCheck />
      </AuthContext.Provider>
    );
    const view = await render(tree(auth));
    return { become: (state: AuthState) => view.rerender(tree(state)) };
  }
  const settle = (ms = 0) => act(() => jest.advanceTimersByTimeAsync(ms));
  const kept = async () => (await mockPayments.list("acct-1")).map((one) => one.orderId);
  const press = async (text: string) => {
    const buttons = (alert.mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
    await act(async () => buttons.find((button) => button.text === text)?.onPress?.());
  };

  it("paid: says so with a way to the tickets, keeps their codes on the phone, and forgets it", async () => {
    payment.mockResolvedValue({ status: "done" });
    await launch();
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Your payment went through", "Your tickets for Neon Static are in Tickets.", expect.any(Array)));
    expect(mockCache.writeView).toHaveBeenCalledWith("acct-1", `order:${ORDER_ID}`, expect.objectContaining({ tickets: [expect.objectContaining({ ticketCode: "7KQM-2HXD" })] }), 3);
    await settle();
    expect(await kept()).toEqual([]);
    await press("View tickets");
    expect(mockPush).toHaveBeenCalledWith("/tickets");
  });

  it("paid with Show me as going on: joins Who's Going once, even refused; off, or not paid, never", async () => {
    payment.mockResolvedValue({ status: "done" });
    join.mockRejectedValue(new ApiError(409, "Create a profile first."));
    await launch([record({ showGoing: true }), record({ orderId: OTHER_ID, eventId: "event-2" })]);
    await waitFor(() => expect(join).toHaveBeenCalledWith(mockApi, "event-1"));
    await settle();
    expect(await kept()).toEqual([]);
    // Back in front, and the next launch: nothing left to join.
    await act(async () => toFront("active"));
    await launch([]);
    await settle();
    expect(join).toHaveBeenCalledTimes(1);

    payment.mockResolvedValue({ status: "closed", reason: "time_up", eventTitle: "Neon Static", seated: false });
    await launch([record({ showGoing: true })]);
    await settle();
    expect(await kept()).toEqual([]);
    expect(join).toHaveBeenCalledTimes(1);
  });

  it("waits for the sign-in: nothing is asked while offline", async () => {
    payment.mockResolvedValue({ status: "done" });
    const { become } = await launch([record()], { status: "offline", userId: "acct-1" });
    await settle(5_000);
    expect(payment).not.toHaveBeenCalled();
    await become(SIGNED_IN);
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  });

  it.each([
    [{ status: "closed", reason: "time_up", eventTitle: "Neon Static", seated: false }, "Time’s up", /^Neon Static: .*haven’t been charged/],
    [{ status: "sold_out", eventTitle: "Neon Static", seated: false }, "These tickets have just sold out", /^Neon Static: /],
  ] as [OrderPaymentLookup, string, RegExp][])("closed unpaid (%#): says what happened, once", async (lookup, title, body) => {
    payment.mockResolvedValue(lookup);
    await launch();
    await waitFor(() => expect(alert).toHaveBeenCalledWith(title, expect.stringMatching(body), expect.any(Array)));
    await settle();
    expect(await kept()).toEqual([]);
  });

  it("the buyer had chosen Leave: closed unpaid says nothing, but a payment that went through is told", async () => {
    payment.mockResolvedValueOnce({ status: "closed", reason: "ended", eventTitle: "Neon Static", seated: false }).mockResolvedValue({ status: "done" });
    await launch([record({ left: true }), record({ orderId: OTHER_ID, left: true })]);
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert.mock.calls[0]?.[0]).toBe("Your payment went through");
    await settle();
    expect(await kept()).toEqual([]);
  });

  it("still open: only believed after a few reads, never said to be uncharged, and cancelled only when asked", async () => {
    payment.mockResolvedValue(OPEN);
    cancel.mockResolvedValue({ status: "released", eventTitle: "Neon Static" });
    await launch();
    await settle();
    expect(alert).not.toHaveBeenCalled();
    await settle(PENDING_READS.everyMs * PENDING_READS.openTries);
    expect(alert).toHaveBeenCalledWith("Your payment didn’t finish", expect.stringContaining("We haven’t received a payment for Neon Static."), expect.any(Array));
    expect(String(alert.mock.calls[0]?.[1])).not.toMatch(/charged/);
    expect(cancel).not.toHaveBeenCalled();
    // Back to the front under the question: not asked twice.
    await act(async () => toFront("active"));
    await settle(PENDING_READS.everyMs * PENDING_READS.openTries);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(await kept()).toEqual([ORDER_ID]);
    await press("Cancel order");
    expect(alert).toHaveBeenLastCalledWith("Order cancelled", "You haven’t been charged.");
    await settle();
    expect(await kept()).toEqual([]);
  });

  it("approved at the bank meanwhile: Check again finds it paid", async () => {
    payment.mockResolvedValue(OPEN);
    await launch();
    await settle(PENDING_READS.everyMs * PENDING_READS.openTries);
    payment.mockResolvedValue({ status: "done" });
    await press("Check again");
    await waitFor(() => expect(alert).toHaveBeenLastCalledWith("Your payment went through", expect.any(String), expect.any(Array)));
  });

  it("a cancel that fails says so, and the order is kept", async () => {
    payment.mockResolvedValue(OPEN);
    cancel.mockRejectedValue(new ApiError(0, "offline"));
    await launch();
    await settle(PENDING_READS.everyMs * PENDING_READS.openTries);
    await press("Cancel order");
    expect(alert).toHaveBeenLastCalledWith("Couldn’t cancel the order", expect.any(String));
    expect(await kept()).toEqual([ORDER_ID]);
  });

  it("still processing: said once, kept, and told when it's paid as the app comes back", async () => {
    payment.mockResolvedValue({ status: "processing", delayed: true });
    await launch();
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Your payment is processing", expect.any(String), expect.any(Array)));
    await act(async () => toFront("active"));
    await settle();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(await kept()).toEqual([ORDER_ID]);
    payment.mockResolvedValue({ status: "done" });
    await act(async () => toFront("active"));
    await waitFor(() => expect(alert).toHaveBeenLastCalledWith("Your payment went through", expect.any(String), expect.any(Array)));
  });

  it("no answer says nothing and keeps it; an open checkout isn't talked over", async () => {
    payment.mockRejectedValueOnce(new ApiError(0, "offline")).mockResolvedValue({ status: "done" });
    await launch();
    await settle();
    expect(alert).not.toHaveBeenCalled();
    expect(await kept()).toEqual([ORDER_ID]);
    checkoutDraft.set({} as CheckoutDraft);
    await act(async () => toFront("active"));
    expect(payment).toHaveBeenCalledTimes(1);
    checkoutDraft.clear();
    await act(async () => toFront("active"));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  });
});
