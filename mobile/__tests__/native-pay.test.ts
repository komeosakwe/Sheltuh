import {
  bankIsChecking,
  cardFieldStyle,
  CARD_PLACEHOLDERS,
  confirmCard,
  confirmWallet,
  isPublishableKey,
  isTestKey,
  offersApplePay,
  payLabel,
  setUpStripe,
  stripeInitParams,
  walletAmount,
  walletName,
  walletParams,
  walletSupported,
  type StripeSetup,
  type WalletModes,
} from "~/fan/checkout/native-pay";
import type { StripeModule } from "~/fan/checkout/stripe-module";
import { brand, dark } from "~/theme/tokens";

/** Key-like values are put together at run time, so none sits in the source as a literal. */
const TEST_KEY = ["pk", "test", "Abc123"].join("_");
const LIVE_KEY = ["pk", "live", "Abc123"].join("_");
const SECRET = ["pi", "3Abc", "secret", "Xyz"].join("_");

const MODES = { PlatformPay: { PaymentType: { Immediate: "Immediate" } } } as unknown as WalletModes;

const SETUP: StripeSetup = { publishableKey: TEST_KEY, merchantId: "merchant.au.com.sheltuh", expoGo: false, returnURL: "au.com.sheltuh.app://stripe-redirect" };

type Fn = jest.Mock<Promise<unknown>, unknown[]>;
function fakeStripe(overrides: Partial<Record<"initStripe" | "isPlatformPaySupported" | "confirmPayment" | "confirmPlatformPayPayment" | "retrievePaymentIntent", Fn>> = {}) {
  return {
    ...MODES,
    PaymentIntent: { Status: { RequiresAction: "RequiresAction" } },
    initStripe: jest.fn(async () => undefined),
    isPlatformPaySupported: jest.fn(async () => true),
    confirmPayment: jest.fn(async () => ({})),
    confirmPlatformPayPayment: jest.fn(async () => ({})),
    retrievePaymentIntent: jest.fn(async () => ({ paymentIntent: { status: "RequiresPaymentMethod" } })),
    ...overrides,
  } as unknown as StripeModule & Record<"initStripe" | "isPlatformPaySupported" | "confirmPayment" | "confirmPlatformPayPayment" | "retrievePaymentIntent", Fn>;
}

describe("setting Stripe up", () => {
  it("passes the key, the return URL's scheme, and Apple Pay's merchant only when offered (never in Expo Go)", () => {
    expect(stripeInitParams(SETUP)).toEqual({ publishableKey: TEST_KEY, merchantIdentifier: "merchant.au.com.sheltuh", urlScheme: "au.com.sheltuh.app" });
    expect(stripeInitParams({ ...SETUP, merchantId: null })).toEqual({ publishableKey: TEST_KEY, urlScheme: "au.com.sheltuh.app" });
    expect(stripeInitParams({ ...SETUP, expoGo: true })).not.toHaveProperty("merchantIdentifier");
    expect(offersApplePay(SETUP)).toBe(true);
    expect(offersApplePay({ merchantId: null, expoGo: false })).toBe(false);
    expect(offersApplePay({ merchantId: SETUP.merchantId, expoGo: true })).toBe(false);
  });

  it("says whether the SDK took the key", async () => {
    const stripe = fakeStripe();
    expect(await setUpStripe(stripe, SETUP)).toBe(true);
    expect(stripe.initStripe).toHaveBeenCalledWith(stripeInitParams(SETUP));
    expect(await setUpStripe(fakeStripe({ initStripe: jest.fn(async () => Promise.reject(new Error("bad key"))) }), SETUP)).toBe(false);
  });

  it("takes only publishable keys, and knows a test one", () => {
    expect(isPublishableKey(TEST_KEY)).toBe(true);
    expect(isPublishableKey(LIVE_KEY)).toBe(true);
    for (const bad of [["sk", "live", "Abc"].join("_"), "pk_test_", "pk_test_a b", "", null, 42]) expect(isPublishableKey(bad)).toBe(false);
    expect(isTestKey(TEST_KEY)).toBe(true);
    expect(isTestKey(LIVE_KEY)).toBe(false);
  });
});

describe("whether the wallet is offered", () => {
  it("iOS: Apple Pay with a merchant ID, outside Expo Go, on a phone that can pay with it", async () => {
    const stripe = fakeStripe();
    expect(await walletSupported(stripe, { os: "ios", merchantId: SETUP.merchantId, expoGo: false, publishableKey: TEST_KEY })).toBe(true);
    expect(stripe.isPlatformPaySupported).toHaveBeenCalledWith(undefined);
    expect(await walletSupported(stripe, { os: "ios", merchantId: null, expoGo: false, publishableKey: TEST_KEY })).toBe(false);
    expect(await walletSupported(stripe, { os: "ios", merchantId: SETUP.merchantId, expoGo: true, publishableKey: TEST_KEY })).toBe(false);
    expect(stripe.isPlatformPaySupported).toHaveBeenCalledTimes(1);
    const cannot = fakeStripe({ isPlatformPaySupported: jest.fn(async () => false) });
    expect(await walletSupported(cannot, { os: "ios", merchantId: SETUP.merchantId, expoGo: false, publishableKey: TEST_KEY })).toBe(false);
  });

  it("Android: Google Pay when it says it's ready, in its test environment with a test key; never in Expo Go", async () => {
    const stripe = fakeStripe();
    expect(await walletSupported(stripe, { os: "android", merchantId: null, expoGo: false, publishableKey: TEST_KEY })).toBe(true);
    expect(stripe.isPlatformPaySupported).toHaveBeenLastCalledWith({ googlePay: { testEnv: true } });
    await walletSupported(stripe, { os: "android", merchantId: null, expoGo: false, publishableKey: LIVE_KEY });
    expect(stripe.isPlatformPaySupported).toHaveBeenLastCalledWith({ googlePay: { testEnv: false } });
    expect(await walletSupported(stripe, { os: "android", merchantId: null, expoGo: true, publishableKey: TEST_KEY })).toBe(false);
  });

  it("nowhere else, and not when the SDK throws", async () => {
    expect(await walletSupported(fakeStripe(), { os: "web", merchantId: SETUP.merchantId, expoGo: false, publishableKey: TEST_KEY })).toBe(false);
    const throws = fakeStripe({ isPlatformPaySupported: jest.fn(async () => Promise.reject(new Error("no"))) });
    expect(await walletSupported(throws, { os: "android", merchantId: null, expoGo: false, publishableKey: TEST_KEY })).toBe(false);
  });

  it("names the wallet for the platform", () => {
    expect(walletName("ios")).toBe("Apple Pay");
    expect(walletName("android")).toBe("Google Pay");
  });
});

describe("the wallet's params", () => {
  it("one line, Sheltüh and the server's total, in AUD from Australia; Google Pay's test environment with a test key", () => {
    expect(walletParams(MODES, { totalCents: 5188, publishableKey: TEST_KEY })).toEqual({
      applePay: { cartItems: [{ paymentType: "Immediate", label: "Sheltüh", amount: "51.88" }], merchantCountryCode: "AU", currencyCode: "AUD" },
      googlePay: { testEnv: true, merchantName: "Sheltüh", merchantCountryCode: "AU", currencyCode: "AUD" },
    });
    expect(walletParams(MODES, { totalCents: 100, publishableKey: LIVE_KEY }).googlePay?.testEnv).toBe(false);
  });

  it("asks for no shipping, contact or billing details (the order has the name and email)", () => {
    const params = walletParams(MODES, { totalCents: 5188, publishableKey: TEST_KEY });
    expect(params.applePay).not.toHaveProperty("requiredShippingAddressFields");
    expect(params.applePay).not.toHaveProperty("requiredBillingContactFields");
    expect(params.googlePay).not.toHaveProperty("billingAddressConfig");
  });

  it("writes cents as the wallets take them", () => {
    expect(walletAmount(5188)).toBe("51.88");
    expect(walletAmount(100)).toBe("1.00");
    expect(walletAmount(5)).toBe("0.05");
  });
});

describe("paying", () => {
  it("a card: confirmPayment with the card in Stripe's field, the buyer's name and email as billing details", async () => {
    const stripe = fakeStripe();
    expect(await confirmCard(stripe, { clientSecret: SECRET, buyerName: "Alex Example", email: "fan@example.com" })).toEqual({ kind: "completed" });
    expect(stripe.confirmPayment).toHaveBeenCalledWith(SECRET, {
      paymentMethodType: "Card",
      paymentMethodData: { billingDetails: { name: "Alex Example", email: "fan@example.com" } },
    });
    await confirmCard(stripe, { clientSecret: SECRET, buyerName: "Alex Example", email: undefined });
    expect(stripe.confirmPayment).toHaveBeenLastCalledWith(SECRET, { paymentMethodType: "Card", paymentMethodData: { billingDetails: { name: "Alex Example" } } });
  });

  it("tells paid, cancelled and declined apart, with Stripe's own words (localised first)", async () => {
    const run = (result: unknown) => confirmCard(fakeStripe({ confirmPayment: jest.fn(async () => result) }), { clientSecret: SECRET, buyerName: "A", email: undefined });
    expect(await run({ error: { code: "Canceled", message: "The payment was cancelled" } })).toEqual({ kind: "canceled" });
    expect(await run({ error: { code: "Failed", message: "declined", localizedMessage: "Your card was declined." } })).toEqual({ kind: "failed", message: "Your card was declined." });
    expect(await run({ error: { code: "Failed", message: "Your card has expired." } })).toEqual({ kind: "failed", message: "Your card has expired." });
    expect(await run({ error: { code: "Failed", message: " " } })).toEqual({ kind: "failed", message: null });
  });

  it("an SDK that throws, or can't say how it went (Unknown), is an unknown outcome, never a decline", async () => {
    const run = (result: unknown) => confirmCard(fakeStripe({ confirmPayment: jest.fn(async () => result) }), { clientSecret: SECRET, buyerName: "A", email: undefined });
    expect(await run({ error: { code: "Unknown", message: "Something went wrong" } })).toEqual({ kind: "unknown" });
    const throws = fakeStripe({ confirmPayment: jest.fn(async () => Promise.reject(new Error("native"))) });
    expect(await confirmCard(throws, { clientSecret: SECRET, buyerName: "A", email: undefined })).toEqual({ kind: "unknown" });
    const walletThrows = fakeStripe({ confirmPlatformPayPayment: jest.fn(async () => Promise.reject(new Error("native"))) });
    expect(await confirmWallet(walletThrows, { clientSecret: SECRET, totalCents: 5188, publishableKey: TEST_KEY })).toEqual({ kind: "unknown" });
  });

  it("the wallet: confirmPlatformPayPayment with the wallet's params", async () => {
    const stripe = fakeStripe();
    expect(await confirmWallet(stripe, { clientSecret: SECRET, totalCents: 5188, publishableKey: TEST_KEY })).toEqual({ kind: "completed" });
    expect(stripe.confirmPlatformPayPayment).toHaveBeenCalledWith(SECRET, walletParams(MODES, { totalCents: 5188, publishableKey: TEST_KEY }));
    const refused = fakeStripe({ confirmPlatformPayPayment: jest.fn(async () => ({ error: { code: "Failed", message: "Payment not completed" } })) });
    expect(await confirmWallet(refused, { clientSecret: SECRET, totalCents: 5188, publishableKey: TEST_KEY })).toEqual({ kind: "failed", message: "Payment not completed" });
  });

  it("knows the bank is checking only while the payment intent requires action", async () => {
    expect(await bankIsChecking(fakeStripe({ retrievePaymentIntent: jest.fn(async () => ({ paymentIntent: { status: "RequiresAction" } })) }), SECRET)).toBe(true);
    expect(await bankIsChecking(fakeStripe(), SECRET)).toBe(false);
    expect(await bankIsChecking(fakeStripe({ retrievePaymentIntent: jest.fn(async () => ({ error: { code: "Failed" } })) }), SECRET)).toBe(false);
    expect(await bankIsChecking(fakeStripe({ retrievePaymentIntent: jest.fn(async () => Promise.reject(new Error("x"))) }), SECRET)).toBe(false);
  });

  it("says the server's total on the card's Pay button", () => {
    expect(payLabel(5188)).toBe("Pay A$51.88");
    expect(payLabel(100)).toBe("Pay A$1.00");
  });
});

describe("the card field's look", () => {
  it("is transparent in the app's own box, white on black, orange caret, App v8's placeholders", () => {
    expect(cardFieldStyle()).toMatchObject({ backgroundColor: "transparent", borderWidth: 0, textColor: dark.foreground, placeholderColor: dark.muted, cursorColor: brand.signal, textErrorColor: dark.danger });
    expect(CARD_PLACEHOLDERS).toEqual({ number: "1234 1234 1234 1234", expiration: "MM / YY", cvc: "123" });
  });
});
