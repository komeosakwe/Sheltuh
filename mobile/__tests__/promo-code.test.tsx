import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { checkoutBody } from "~/api/checkout";
import { ApiError, type ApiClient } from "~/api/client";
import { lookUpPromoCode } from "~/api/promo-codes";
import { BuyBar, OPEN_FAILED_MESSAGE } from "~/fan/BuyBar";
import { checkoutPromos, checkoutReleases, checkoutSelections, RELEASE_WAIT_MS } from "~/fan/checkout/checkout-store";
import { classifyFailure } from "~/fan/checkout/checkout-machine";
import { draftFigures, draftPromoCode, type CheckoutDraft } from "~/fan/checkout/checkout-draft";
import { OrderSummary, orderRows } from "~/fan/checkout/OrderSummary";
import type { CheckoutSelection } from "~/fan/checkout/selection";
import { ticketTarget } from "~/fan/checkout-link";
import { ticketPanel } from "~/fan/ticket-panel";
import { adaptPublicEvent, PROMO_TEXT, type PromoCodeLookup, type SheltuhEvent } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { fakeApi, publicEvent, ticket } from "./fan-fixtures";
import { metrics } from "./member-harness";

const NOW = new Date("2026-11-11T01:00:00.000Z");
/** A$23 (A$24.88 with the fee) and a A$30 door ticket (A$32.30). */
const EVENT: SheltuhEvent = adaptPublicEvent(publicEvent(1, { ticketTypes: [ticket({ id: "a", name: "Early" }), ticket({ id: "b", name: "Door", priceCents: 3000 })] }));
/** 20% off Early only: A$18.40, A$20 with the fee (6% + A$0.50, as the server prices it). */
const EARLY20: PromoCodeLookup = { code: "EARLY20", prices: [{ ticketTypeId: "a", priceCents: 1840 }] };
const FREEBIE: PromoCodeLookup = { code: "FREEBIE", prices: [{ ticketTypeId: "a", priceCents: 0 }] };

const invalid = () => new ApiError(409, "This code isn't valid. It may have ended or been used up.", { promoCode: "x" }, { code: "promo_code_invalid" });

async function open(answer: () => unknown, event: SheltuhEvent = EVENT) {
  const api = fakeApi(() => answer());
  const onCheckout = jest.fn(async (selection: CheckoutSelection) => void selection);
  const target = ticketTarget(event, "https://sheltuh.example", null, NOW);
  const panel = target && ticketPanel(event, target);
  if (!target || !panel) throw new Error("expected tickets");
  await render(
    <SafeAreaProvider initialMetrics={metrics()}>
      <PaletteScope palette={dark}>
        <BuyBar event={event} target={target} panel={panel} onOpen={async () => undefined} onCheckout={onCheckout} promoApi={api} />
      </PaletteScope>
    </SafeAreaProvider>,
  );
  return { api, onCheckout, panel: within(screen.getByTestId("buy-panel")) };
}

const press = async (name: string | RegExp) => {
  await fireEvent.press(screen.getByRole("button", { name }));
};
const typeCode = async (code: string) => {
  await fireEvent.changeText(screen.getByTestId("promo-code-input"), code);
};
const useCode = async (code = "early20") => {
  await typeCode(code);
  await press("Apply promo code");
};

beforeEach(() => checkoutSelections.clearAll());

describe("the promo code in the Tickets sheet (App v8 E3)", () => {
  it("prices the tickets with the server's prices for the code, and hands the code to Checkout", async () => {
    const { api, onCheckout, panel } = await open(() => EARLY20);
    await press("Add one Early");
    await press("Add one Early");
    expect(panel.getByRole("button", { name: "Checkout · A$49.76" })).toBeTruthy();
    await useCode("  early20 ");
    await waitFor(() => expect(panel.getByLabelText("EARLY20 applied")).toBeTruthy());
    expect(api.calls).toEqual([{ path: `/events/${EVENT.id}/promo-code`, options: expect.objectContaining({ method: "POST", body: { code: "early20" }, auth: false }) }]);
    expect(panel.getByLabelText("Early, A$20")).toBeTruthy();
    expect(panel.getByLabelText("Door, A$32.30")).toBeTruthy();
    await press("Checkout · A$40.00");
    expect(onCheckout).toHaveBeenCalledWith({ eventId: EVENT.id, quantities: { a: 2 }, promo: EARLY20 });
  });

  it("says when the code does nothing for the tickets chosen, and goes on without it", async () => {
    const { onCheckout, panel } = await open(() => EARLY20);
    await press("Add one Door");
    await useCode();
    await waitFor(() => expect(panel.getByText("EARLY20 doesn’t cover the tickets you’ve chosen.")).toBeTruthy());
    await press("Checkout · A$32.30");
    expect(onCheckout).toHaveBeenCalledWith({ eventId: EVENT.id, quantities: { b: 1 } });
  });

  it("holds free tickets to the most one order can have", async () => {
    const { panel } = await open(() => FREEBIE);
    for (let i = 0; i < 6; i += 1) await press("Add one Early");
    await useCode("FREEBIE");
    await waitFor(() => expect(panel.getByRole("button", { name: "Checkout · Free" })).toBeTruthy());
    expect(checkoutSelections.get(EVENT.id)).toEqual({ a: 4 });
  });

  it.each([
    ["a code that can't be used", invalid, PROMO_TEXT.invalid],
    ["too many tries", () => new ApiError(429, "Slow down."), PROMO_TEXT.tooMany],
    ["no connection", () => new ApiError(0, "offline"), PROMO_TEXT.failed],
    ["an event that has ended", () => new ApiError(409, "This event has ended."), "This event has ended."],
  ])("%s: said under the field, with the prices as they were", async (_, error, words) => {
    const { panel } = await open(() => {
      throw error();
    });
    await press("Add one Early");
    await useCode();
    await waitFor(() => expect(panel.getByText(words, { includeHiddenElements: true })).toBeTruthy());
    expect(screen.getByTestId("promo-code-input")).toHaveProp("accessibilityLabel", `Promo code. ${words}`);
    expect(panel.getByRole("button", { name: "Checkout · A$24.88" })).toBeTruthy();
    // Typing again clears it.
    await typeCode("OTHER");
    expect(panel.queryByText(words, { includeHiddenElements: true })).toBeNull();
  });

  it("a code typed but not applied stops Checkout, and says so", async () => {
    const { onCheckout, panel } = await open(() => EARLY20);
    await press("Add one Early");
    await typeCode("EARLY20");
    await press(/^Checkout/);
    expect(onCheckout).not.toHaveBeenCalled();
    expect(panel.getByText(PROMO_TEXT.notApplied, { includeHiddenElements: true })).toBeTruthy();
    expect(panel.queryByText(OPEN_FAILED_MESSAGE)).toBeNull();
  });

  it("Remove goes back to the full price; the code in use survives closing the sheet", async () => {
    await open(() => EARLY20);
    await press("Add one Early");
    await useCode();
    await waitFor(() => expect(screen.getByRole("button", { name: "Checkout · A$20.00" })).toBeTruthy());
    expect(checkoutPromos.get(EVENT.id)).toEqual(EARLY20);
    await press("Remove promo code EARLY20");
    expect(screen.getByRole("button", { name: "Checkout · A$24.88" })).toBeTruthy();
    expect(checkoutPromos.get(EVENT.id)).toBeNull();
    expect(screen.getByTestId("promo-code-input")).toBeTruthy();
  });

  it("isn't offered where every ticket is free", async () => {
    await open(() => EARLY20, adaptPublicEvent(publicEvent(2, { ticketTypes: [ticket({ id: "f", name: "Entry", priceCents: 0 })] })));
    expect(screen.queryByTestId("promo-code")).toBeNull();
  });

  it("waits for the buyer's own checkout to let go of the code before checking it", async () => {
    let released: () => void = () => undefined;
    checkoutReleases.add(EVENT.id, new Promise<void>((resolve) => (released = resolve)));
    const { api, panel } = await open(() => EARLY20);
    await useCode();
    expect(api.calls).toEqual([]);
    await act(async () => released());
    await waitFor(() => expect(panel.getByLabelText("EARLY20 applied")).toBeTruthy());
  });
});

describe("a checkout still being cancelled", () => {
  it("is waited for at most RELEASE_WAIT_MS, and a failed cancel counts as over", async () => {
    jest.useFakeTimers();
    try {
      checkoutReleases.add("stuck", new Promise(() => undefined));
      const done = jest.fn();
      const wait = checkoutReleases.settled("stuck").then(done);
      await jest.advanceTimersByTimeAsync(RELEASE_WAIT_MS - 1);
      expect(done).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      await wait;
      expect(done).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
    checkoutReleases.add("failed", Promise.reject(new Error("offline")));
    await expect(checkoutReleases.settled("failed")).resolves.toBeUndefined();
    await expect(checkoutReleases.settled("none")).resolves.toBeUndefined();
  });
});

describe("the code in the checkout", () => {
  const draft = (quantities: Record<string, number>, promo?: PromoCodeLookup): CheckoutDraft => ({ event: EVENT, quantities, ...(promo ? { promo } : {}), webCheckoutUrl: "https://sheltuh.example" });

  it("is sent only when it makes the basket cheaper; free tickets leave out how they're paid", () => {
    expect(draftPromoCode(draft({ a: 1 }, EARLY20))).toBe("EARLY20");
    expect(draftPromoCode(draft({ b: 1 }, EARLY20))).toBeUndefined();
    expect(draftPromoCode(draft({ a: 1 }))).toBeUndefined();
    const buyer = { lineItems: [{ ticketTypeId: "a", quantity: 1 }], buyerEmail: "fan@example.com", buyerName: "Zoë Smith" };
    expect(checkoutBody({ ...buyer, promoCode: "EARLY20" })).toEqual({ ...buyer, promoCode: "EARLY20", paymentUi: "payment_sheet" });
    expect(checkoutBody({ ...buyer, promoCode: "FREEBIE", free: true })).toEqual({ ...buyer, promoCode: "FREEBIE" });
  });

  it("Your order: each line at full price, the code's own row, the fee on the lower price, then the total", async () => {
    const figures = draftFigures(draft({ a: 2, b: 1 }, EARLY20));
    // Early 2 × A$18.40 + A$3.20 of fees = A$40.00; Door A$30 + A$2.30.
    expect(figures).toMatchObject({ totalCents: 7230, buyerFeeCents: 550, promoCode: "EARLY20" });
    expect(orderRows(figures)).toMatchObject({ rows: [{ amountCents: 4600 }, { amountCents: 3000 }], feeCents: 550, promo: { code: "EARLY20", discountCents: 920 }, totalCents: 7230 });
    await render(
      <PaletteScope palette={dark}>
        <OrderSummary figures={figures} />
      </PaletteScope>,
    );
    expect(screen.getByLabelText("Promo code EARLY20, A$9.20 off")).toBeTruthy();
    expect(screen.getByText("−A$9.20")).toBeTruthy();
  });

  it("a refusal about a good code keeps it, with the way on without it", () => {
    const busy = new ApiError(409, "Busy.", { promoCode: "This code is being used in another checkout." }, { code: "promo_code_busy" });
    expect(classifyFailure(busy, { hasOrder: false })).toEqual({ kind: "stock", message: `This code is being used in another checkout. ${PROMO_TEXT.goWithout}` });
  });

  it("never puts an id that isn't one in the path", async () => {
    const api = { request: jest.fn() } as unknown as ApiClient;
    await expect(lookUpPromoCode(api, "../x", "EARLY20")).rejects.toMatchObject({ status: 404 });
    expect(api.request).not.toHaveBeenCalled();
  });
});
