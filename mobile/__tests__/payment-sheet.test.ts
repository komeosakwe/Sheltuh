import {
  isPublishableKey,
  isTestKey,
  paymentSheetParams,
  payLabel,
  prepareSheet,
  presentSheet,
  sheetAppearance,
  stripeInitParams,
  type SheetInput,
  type SheetModes,
} from "~/fan/checkout/payment-sheet";
import type { StripeModule } from "~/fan/checkout/stripe-module";
import { brand, dark, radius, strokeControl } from "~/theme/tokens";

/** The SDK's enums, as the loaded module has them. */
const MODES = {
  CollectionMode: { AUTOMATIC: "automatic", NEVER: "never", ALWAYS: "always" },
  AddressCollectionMode: { AUTOMATIC: "automatic", NEVER: "never", FULL: "full" },
} as unknown as SheetModes;

/** Key-like values are put together at run time, so none sits in the source as a literal. */
const TEST_KEY = ["pk", "test", "Abc123"].join("_");
const LIVE_KEY = ["pk", "live", "Abc123"].join("_");
const SECRET = ["pi", "3Abc", "secret", "Xyz"].join("_");

const INPUT: SheetInput = {
  clientSecret: SECRET,
  publishableKey: TEST_KEY,
  totalCents: 5188,
  buyerName: "Alex Example",
  email: "fan@example.com",
  merchantId: "merchant.au.com.sheltuh",
  expoGo: false,
  returnURL: "au.com.sheltuh.app://stripe-redirect",
};

describe("the PaymentSheet's params", () => {
  it("pays the server's payment intent as Sheltüh, its button saying the server's total exactly", () => {
    const params = paymentSheetParams(MODES, INPUT);
    expect(params).toMatchObject({
      paymentIntentClientSecret: SECRET,
      merchantDisplayName: "Sheltüh",
      primaryButtonLabel: "Pay A$51.88",
      allowsDelayedPaymentMethods: false,
      returnURL: "au.com.sheltuh.app://stripe-redirect",
      style: "alwaysDark",
    });
    expect(payLabel(2500)).toBe("Pay A$25.00");
    expect(paymentSheetParams(MODES, { ...INPUT, totalCents: 100 }).primaryButtonLabel).toBe("Pay A$1.00");
  });

  it("gives Stripe the name and email, and asks for nothing more than a card network needs", () => {
    expect(paymentSheetParams(MODES, INPUT)).toMatchObject({
      defaultBillingDetails: { name: "Alex Example", email: "fan@example.com" },
      billingDetailsCollectionConfiguration: { name: "never", email: "never", phone: "never", address: "automatic" },
    });
    expect(paymentSheetParams(MODES, { ...INPUT, email: undefined }).defaultBillingDetails).toEqual({ name: "Alex Example" });
  });

  it("offers Apple Pay (AU) only with a merchant ID and outside Expo Go", () => {
    expect(paymentSheetParams(MODES, INPUT).applePay).toEqual({ merchantCountryCode: "AU" });
    expect(paymentSheetParams(MODES, { ...INPUT, merchantId: null })).not.toHaveProperty("applePay");
    expect(paymentSheetParams(MODES, { ...INPUT, expoGo: true })).not.toHaveProperty("applePay");
    expect(stripeInitParams(INPUT)).toEqual({ publishableKey: TEST_KEY, merchantIdentifier: "merchant.au.com.sheltuh", urlScheme: "au.com.sheltuh.app" });
    expect(stripeInitParams({ ...INPUT, merchantId: null })).toEqual({ publishableKey: TEST_KEY, urlScheme: "au.com.sheltuh.app" });
    expect(stripeInitParams({ ...INPUT, expoGo: true })).not.toHaveProperty("merchantIdentifier");
  });

  it("always offers Google Pay in AUD, in Google's test environment exactly when the key is a test key", () => {
    expect(paymentSheetParams(MODES, INPUT).googlePay).toEqual({ merchantCountryCode: "AU", currencyCode: "AUD", testEnv: true });
    expect(paymentSheetParams(MODES, { ...INPUT, publishableKey: LIVE_KEY }).googlePay).toEqual({ merchantCountryCode: "AU", currencyCode: "AUD", testEnv: false });
    expect(isTestKey(TEST_KEY)).toBe(true);
    expect(isTestKey(LIVE_KEY)).toBe(false);
  });

  it("takes only publishable keys from the server", () => {
    expect(isPublishableKey(TEST_KEY)).toBe(true);
    expect(isPublishableKey(LIVE_KEY)).toBe(true);
    for (const bad of [["sk", "live", "Abc"].join("_"), ["rk", "test", "Abc"].join("_"), "", "pk_test_", undefined, 42]) {
      expect(isPublishableKey(bad)).toBe(false);
    }
  });

  it("is dark from the tokens in light and dark mode alike, with the one orange button", () => {
    const appearance = sheetAppearance();
    expect(appearance.colors).toEqual({ light: expect.objectContaining({ background: dark.card }), dark: expect.objectContaining({ background: dark.card }) });
    const colors = (appearance.colors as { light: Record<string, string> }).light;
    expect(colors).toMatchObject({
      primary: brand.signal,
      componentBackground: dark.background,
      componentBorder: dark.foreground,
      primaryText: dark.foreground,
      secondaryText: dark.muted,
      error: dark.danger,
    });
    expect(appearance.shapes).toEqual({ borderRadius: radius.control, borderWidth: strokeControl, shadow: { opacity: 0 } });
    expect(appearance.primaryButton?.colors).toEqual({
      light: { background: brand.signal, text: brand.signalForeground, border: brand.signal },
      dark: { background: brand.signal, text: brand.signalForeground, border: brand.signal },
    });
  });
});

describe("prepareSheet and presentSheet", () => {
  function fakeStripe(overrides: Partial<Record<"initStripe" | "initPaymentSheet" | "presentPaymentSheet", jest.Mock>> = {}) {
    return {
      ...MODES,
      PaymentSheetError: { Canceled: "Canceled", Failed: "Failed", Timeout: "Timeout" },
      initStripe: jest.fn(async () => undefined),
      initPaymentSheet: jest.fn(async () => ({})),
      presentPaymentSheet: jest.fn(async () => ({})),
      ...overrides,
    } as unknown as StripeModule & Record<"initStripe" | "initPaymentSheet" | "presentPaymentSheet", jest.Mock>;
  }

  it("initialises Stripe with the server's key, then the sheet", async () => {
    const stripe = fakeStripe();
    await expect(prepareSheet(stripe, INPUT)).resolves.toBeNull();
    expect(stripe.initStripe).toHaveBeenCalledWith(stripeInitParams(INPUT));
    expect(stripe.initPaymentSheet).toHaveBeenCalledWith(paymentSheetParams(MODES, INPUT));
  });

  it("reports a sheet that couldn't be set up as a failed payment, with Stripe's words", async () => {
    const refused = fakeStripe({ initPaymentSheet: jest.fn(async () => ({ error: { code: "Failed", message: "Bad", localizedMessage: "Something's wrong." } })) });
    await expect(prepareSheet(refused, INPUT)).resolves.toEqual({ kind: "failed", message: "Something's wrong." });
    const thrown = fakeStripe({ initStripe: jest.fn(async () => Promise.reject(new Error("no native"))) });
    await expect(prepareSheet(thrown, INPUT)).resolves.toEqual({ kind: "failed", message: null });
  });

  it("tells paid, cancelled and declined apart", async () => {
    await expect(presentSheet(fakeStripe())).resolves.toEqual({ kind: "completed" });
    await expect(presentSheet(fakeStripe({ presentPaymentSheet: jest.fn(async () => ({ error: { code: "Canceled", message: "Canceled" } })) }))).resolves.toEqual({
      kind: "canceled",
    });
    await expect(
      presentSheet(fakeStripe({ presentPaymentSheet: jest.fn(async () => ({ error: { code: "Failed", message: "declined", localizedMessage: "Your card was declined." } })) })),
    ).resolves.toEqual({ kind: "failed", message: "Your card was declined." });
    await expect(presentSheet(fakeStripe({ presentPaymentSheet: jest.fn(async () => ({ error: { code: "Failed", message: " " } })) }))).resolves.toEqual({
      kind: "failed",
      message: null,
    });
  });
});
