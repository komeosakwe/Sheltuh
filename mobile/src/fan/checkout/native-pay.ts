import { formatAudExact } from "~/shared";
import { STRIPE_PUBLISHABLE_KEY_PATTERN } from "~/config/env";
import { brand, dark, radius, type } from "~/theme/tokens";
import type { CardFieldInput, InitStripeParams, PlatformPay, StripeError, StripeModule } from "./stripe-module";
import { noteStripeReady, urlScheme } from "./stripe-redirect";

/**
 * Paying in the app checkout (App v8 E4; the server's side is lib/server/handlers/orders.ts, `paymentUi:
 * "payment_sheet"`): a payment intent the server made (a destination charge, cards only, which includes Apple Pay and
 * Google Pay), confirmed here with Stripe's own card fields (CardField: the card number never reaches the app's
 * JavaScript) or the phone's wallet (Stripe's PlatformPay). The app never prices anything (Apple Pay's sheet says the
 * server's total), and never decides the outcome: the webhook fulfils the order, and the checkout reads it back.
 *
 * The params are built here, pure (__tests__/native-pay.test.ts); the SDK calls go through the module that
 * stripe-module.ts loaded.
 */

/** The business name on Apple Pay's and Google Pay's sheets. */
export const MERCHANT_DISPLAY_NAME = "Sheltüh";
/** Sheltüh sells in Australia, in Australian dollars. */
export const MERCHANT_COUNTRY = "AU";
export const CURRENCY = "AUD";

/** How the buyer pays: the phone's wallet (Apple Pay on iOS, Google Pay on Android), or a card typed in. */
export type PayMethod = "wallet" | "card";

/** The wallet's name on this platform: the option's label, and AP3's title. */
export function walletName(os: string): string {
  return os === "ios" ? "Apple Pay" : "Google Pay";
}

/** A test-mode key: Google Pay then uses its test environment, so no real card is charged. */
export function isTestKey(publishableKey: string): boolean {
  return publishableKey.startsWith("pk_test_");
}

/** A key shaped like a Stripe publishable key (anything else is never handed to the SDK). */
export function isPublishableKey(value: unknown): value is string {
  return typeof value === "string" && STRIPE_PUBLISHABLE_KEY_PATTERN.test(value);
}

/** Where Stripe is set up from: a publishable key, Apple Pay's merchant, Expo Go, and the return URL. */
export interface StripeSetup {
  publishableKey: string;
  /** Apple Pay's merchant ID (src/config/env.ts applePayMerchantId), or null for no Apple Pay. */
  merchantId: string | null;
  /** Running in Expo Go, whose Apple Pay entitlement is Expo's own merchant, not ours. */
  expoGo: boolean;
  /** Where Stripe comes back to after a bank's own page (stripe-redirect.ts stripeReturnUrl). */
  returnURL: string;
}

/** Apple Pay can be offered: a merchant ID is set, and this isn't Expo Go. */
export function offersApplePay(input: Pick<StripeSetup, "merchantId" | "expoGo">): boolean {
  return input.merchantId !== null && !input.expoGo;
}

/** initStripe's params: the key, Apple Pay's merchant when offered, and the return URL's scheme. */
export function stripeInitParams(input: StripeSetup): InitStripeParams {
  const scheme = urlScheme(input.returnURL);
  return {
    publishableKey: input.publishableKey,
    ...(offersApplePay(input) && input.merchantId ? { merchantIdentifier: input.merchantId } : {}),
    ...(scheme ? { urlScheme: scheme } : {}),
  };
}

/**
 * Sets Stripe up with `input`'s key. False when the SDK refused (no card fields or wallets then). Once set up, the root
 * layout hands Stripe its returns from a bank's page (stripe-redirect.ts useStripeRedirects).
 */
export async function setUpStripe(stripe: StripeModule, input: StripeSetup): Promise<boolean> {
  try {
    await stripe.initStripe(stripeInitParams(input));
    noteStripeReady(stripe);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the wallet is offered (only after setUpStripe: Stripe's Android SDK needs its key to ask Google Pay). Never in
 * Expo Go; on iOS only with a merchant ID and a phone that can pay with Apple Pay; on Android when Google Pay says it's
 * ready (its test environment with a test key).
 */
export async function walletSupported(stripe: StripeModule, input: { os: string; merchantId: string | null; expoGo: boolean; publishableKey: string }): Promise<boolean> {
  if (input.expoGo) return false;
  if (input.os === "ios" && !offersApplePay(input)) return false;
  if (input.os !== "ios" && input.os !== "android") return false;
  try {
    return await stripe.isPlatformPaySupported(input.os === "android" ? { googlePay: { testEnv: isTestKey(input.publishableKey) } } : undefined);
  } catch {
    return false;
  }
}

/** The Pay button's words for a card: the server's total, exactly as the summary says it ("Pay A$51.88"). */
export function payLabel(totalCents: number): string {
  return `Pay ${formatAudExact(totalCents)}`;
}

/** Cents as Apple Pay's and Google Pay's amounts take them: "51.88". */
export function walletAmount(totalCents: number): string {
  return (totalCents / 100).toFixed(2);
}

/**
 * confirmPlatformPayPayment's params: Apple Pay's sheet shows one line, "Sheltüh" and the server's total (App v8 AP1:
 * "PAY SHELTÜH A$51.88"); Google Pay the same, in its test environment with a test key. No shipping, contact or billing
 * fields are asked for (Privacy Act, APP 3: the order has the name and email already). Google Pay's amount is the payment
 * intent's own.
 */
export function walletParams(modes: WalletModes, input: { totalCents: number; publishableKey: string }): PlatformPay.ConfirmParams {
  return {
    applePay: {
      cartItems: [{ paymentType: modes.PlatformPay.PaymentType.Immediate, label: MERCHANT_DISPLAY_NAME, amount: walletAmount(input.totalCents) }],
      merchantCountryCode: MERCHANT_COUNTRY,
      currencyCode: CURRENCY,
    },
    googlePay: {
      testEnv: isTestKey(input.publishableKey),
      merchantName: MERCHANT_DISPLAY_NAME,
      merchantCountryCode: MERCHANT_COUNTRY,
      currencyCode: CURRENCY,
    },
  };
}

/** The SDK's enums the params and the checks name (they're values, so they come from the loaded module). */
export type WalletModes = Pick<StripeModule, "PlatformPay">;

/** What a payment came to. */
export type PayResult =
  | { kind: "completed" }
  /** The buyer closed the wallet's sheet or the bank's page: nothing was taken. */
  | { kind: "canceled" }
  /** Declined, or 3-D Secure failed: Stripe's own words when it gave some. Nothing was taken. */
  | { kind: "failed"; message: string | null }
  /**
   * The SDK threw, or answered with an error it couldn't classify (`Unknown`): the payment may or may not have gone
   * through. Never "you haven't been charged": the next press reads the payment again first.
   */
  | { kind: "unknown" };

/** Stripe's message for the buyer: its localised one, else its plain one; null when there's none. */
function stripeMessage(error: Pick<StripeError<string>, "localizedMessage" | "message"> | undefined): string | null {
  const text = (error?.localizedMessage || error?.message || "").trim();
  return text === "" ? null : text;
}

function resultOf(error: StripeError<string> | undefined): PayResult {
  if (!error) return { kind: "completed" };
  if (error.code === "Canceled") return { kind: "canceled" };
  if (error.code === "Unknown") return { kind: "unknown" };
  return { kind: "failed", message: stripeMessage(error) };
}

/**
 * Confirms the payment intent with the card in Stripe's CardField (which must be on screen), the buyer's name and the
 * account's email as its billing details. Stripe shows the bank's own check (3-D Secure) itself when the bank wants one.
 */
export async function confirmCard(stripe: StripeModule, input: { clientSecret: string; buyerName: string; email: string | undefined }): Promise<PayResult> {
  try {
    const { error } = await stripe.confirmPayment(input.clientSecret, {
      paymentMethodType: "Card",
      paymentMethodData: { billingDetails: { name: input.buyerName, ...(input.email ? { email: input.email } : {}) } },
    });
    return resultOf(error);
  } catch {
    return { kind: "unknown" };
  }
}

/** Shows Apple Pay's or Google Pay's sheet for the payment intent, and waits for the buyer. */
export async function confirmWallet(stripe: StripeModule, input: { clientSecret: string; totalCents: number; publishableKey: string }): Promise<PayResult> {
  try {
    const { error } = await stripe.confirmPlatformPayPayment(input.clientSecret, walletParams(stripe, input));
    return resultOf(error);
  } catch {
    return { kind: "unknown" };
  }
}

/**
 * Whether the bank is checking the payment now (3-D Secure: the payment intent `requires_action` while Stripe shows the
 * bank's page), read from Stripe with the publishable key. False when it can't tell.
 */
export async function bankIsChecking(stripe: StripeModule, clientSecret: string): Promise<boolean> {
  try {
    const { paymentIntent } = await stripe.retrievePaymentIntent(clientSecret);
    return paymentIntent?.status === stripe.PaymentIntent.Status.RequiresAction;
  } catch {
    return false;
  }
}

/** How often the bank's check is looked for while a card payment is being confirmed. */
export const BANK_CHECK_POLL_MS = 1_500;

/**
 * The CardField's look (App v8 `App / Input`): the app draws the box, its stroke and its label, so the field itself is
 * transparent, in Body/M, white on black, the muted placeholders and orange caret, the danger colour for a bad number.
 * The font is the system's on Android unless registered natively (Stripe needs a font resource; unverified on device).
 */
export function cardFieldStyle(): CardFieldInput.Styles {
  return {
    backgroundColor: "transparent",
    borderWidth: 0,
    borderRadius: 0,
    textColor: dark.foreground,
    placeholderColor: dark.muted,
    cursorColor: brand.signal,
    textErrorColor: dark.danger,
    fontSize: type.fBodyM.fontSize,
    fontFamily: type.fBodyM.fontFamily,
  };
}

/** The CardField's placeholders, as App v8's card fields say them. */
export const CARD_PLACEHOLDERS: CardFieldInput.Placeholders = { number: "1234 1234 1234 1234", expiration: "MM / YY", cvc: "123" };

/** The wallet button's radius (App v8: 8, as every button). */
export const WALLET_BUTTON_RADIUS = radius.control;
