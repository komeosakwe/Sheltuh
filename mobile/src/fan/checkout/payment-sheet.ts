import { formatAudExact } from "~/shared";
import { brand, dark, radius, strokeControl } from "~/theme/tokens";
import type { InitStripeParams, PaymentSheet, StripeModule } from "./stripe-module";
import { urlScheme } from "./stripe-redirect";

/**
 * Stripe's PaymentSheet for the app checkout (docs/design/app-fan-b4.md §2.4; the server's side is
 * lib/server/handlers/orders.ts, `paymentUi: "payment_sheet"`): a payment intent the server made (a destination charge,
 * cards only, which includes Apple Pay and Google Pay), paid in Stripe's own sheet. The app never sees a card, never
 * prices anything (the button's amount is the server's total), and never decides the outcome: the webhook fulfils the
 * order, and the checkout reads it back.
 *
 * The params are built here, pure (__tests__/payment-sheet.test.ts); the SDK calls go through the module that
 * stripe-module.ts loaded.
 */

/** The business name in the sheet (and on Apple Pay's sheet). */
export const MERCHANT_DISPLAY_NAME = "Sheltüh";
/** Sheltüh sells in Australia, in Australian dollars. */
export const MERCHANT_COUNTRY = "AU";
export const CURRENCY = "AUD";

/** What the sheet is set up with: all of it from the server's `…/payment` answer, the account and the build. */
export interface SheetInput {
  /** The payment intent's client secret (a credential: never logged, stored or put in a route). */
  clientSecret: string;
  /** The server's publishable key (`pk_test_…` / `pk_live_…`), the payment intent's mode. */
  publishableKey: string;
  /** The server's all-inclusive total, in cents: the sheet's button says it. */
  totalCents: number;
  buyerName: string;
  /** The signed-in account's email (the order's). */
  email: string | undefined;
  /** Apple Pay's merchant ID (src/config/env.ts applePayMerchantId), or null for no Apple Pay. */
  merchantId: string | null;
  /** Running in Expo Go, whose Apple Pay entitlement is Expo's own merchant, not ours. */
  expoGo: boolean;
  /** Where Stripe comes back to after a bank's page (stripe-redirect.ts stripeReturnUrl). */
  returnURL: string;
}

/** A test-mode key: Google Pay then uses its test environment, so no real card is charged. */
export function isTestKey(publishableKey: string): boolean {
  return publishableKey.startsWith("pk_test_");
}

/** A key shaped like a Stripe publishable key (anything else is never handed to the SDK). */
export function isPublishableKey(value: unknown): value is string {
  return typeof value === "string" && /^pk_(test|live)_[A-Za-z0-9]+$/.test(value);
}

/** Apple Pay is offered: a merchant ID is set, and this isn't Expo Go. */
export function offersApplePay(input: Pick<SheetInput, "merchantId" | "expoGo">): boolean {
  return input.merchantId !== null && !input.expoGo;
}

/** initStripe's params: the server's key, Apple Pay's merchant when offered, and the return URL's scheme. */
export function stripeInitParams(input: SheetInput): InitStripeParams {
  const scheme = urlScheme(input.returnURL);
  return {
    publishableKey: input.publishableKey,
    ...(offersApplePay(input) && input.merchantId ? { merchantIdentifier: input.merchantId } : {}),
    ...(scheme ? { urlScheme: scheme } : {}),
  };
}

/**
 * The sheet's look (§2.4, P3 dark): from the tokens, the same colour set whatever the phone's mode (Stripe follows
 * the system's light or dark otherwise), black inputs with the 1.5 white stroke, the one orange Pay button with black
 * text (6.18:1), radius 8 for what you tap, no shadows. Fonts stay the system's: Stripe needs the font's PostScript
 * name on iOS and a res/font file on Android, neither of which the app's runtime-loaded fonts are (unverified).
 */
export function sheetAppearance(): PaymentSheet.AppearanceParams {
  const colors = {
    primary: brand.signal,
    background: dark.card,
    componentBackground: dark.background,
    componentBorder: dark.foreground,
    componentDivider: dark.surfaceBorder,
    primaryText: dark.foreground,
    secondaryText: dark.muted,
    componentText: dark.foreground,
    placeholderText: dark.muted,
    icon: dark.foreground,
    error: dark.danger,
  };
  const button = { background: brand.signal, text: brand.signalForeground, border: brand.signal };
  return {
    shapes: { borderRadius: radius.control, borderWidth: strokeControl, shadow: { opacity: 0 } },
    colors: { light: colors, dark: colors },
    primaryButton: {
      colors: { light: button, dark: button },
      shapes: { borderRadius: radius.control, borderWidth: 0 },
    },
  };
}

/** The Pay button's words: the server's total, exactly as the footer says it ("Pay A$51.88"; Stripe's own is locale-formatted). */
export function payLabel(totalCents: number): string {
  return `Pay ${formatAudExact(totalCents)}`;
}

/**
 * initPaymentSheet's params. Only what Stripe needs is collected (Privacy Act, APP 3): the name and email are given,
 * never asked again; the billing address only when a card network needs it. No delayed methods (the server's payment
 * intent is cards only anyway). Apple Pay when offered; Google Pay always (in its test environment with a test key).
 */
export function paymentSheetParams(modes: SheetModes, input: SheetInput): PaymentSheet.SetupParams {
  return {
    paymentIntentClientSecret: input.clientSecret,
    merchantDisplayName: MERCHANT_DISPLAY_NAME,
    primaryButtonLabel: payLabel(input.totalCents),
    style: "alwaysDark",
    appearance: sheetAppearance(),
    returnURL: input.returnURL,
    allowsDelayedPaymentMethods: false,
    defaultBillingDetails: { name: input.buyerName, ...(input.email ? { email: input.email } : {}) },
    billingDetailsCollectionConfiguration: {
      name: modes.CollectionMode.NEVER,
      email: modes.CollectionMode.NEVER,
      phone: modes.CollectionMode.NEVER,
      address: modes.AddressCollectionMode.AUTOMATIC,
    },
    ...(offersApplePay(input) ? { applePay: { merchantCountryCode: MERCHANT_COUNTRY } } : {}),
    googlePay: { merchantCountryCode: MERCHANT_COUNTRY, currencyCode: CURRENCY, testEnv: isTestKey(input.publishableKey) },
  };
}

/** The SDK's enums the params name (they're values, so they come from the loaded module). */
export type SheetModes = Pick<StripeModule, "CollectionMode" | "AddressCollectionMode">;

/** What a presented sheet came to. */
export type SheetResult =
  | { kind: "completed" }
  | { kind: "canceled" }
  /** Declined, 3-D Secure failed, or any other Stripe error: Stripe's own words when it gave some. */
  | { kind: "failed"; message: string | null };

/** Stripe's message for the buyer: its localised one, else its plain one; null when there's none. */
function stripeMessage(error: { localizedMessage?: string; message?: string } | undefined): string | null {
  const text = (error?.localizedMessage || error?.message || "").trim();
  return text === "" ? null : text;
}

/**
 * initStripe then initPaymentSheet with the server's answer. A failure is the sheet's own (no card was taken): it's
 * reported as a failed payment, with Stripe's words.
 */
export async function prepareSheet(stripe: StripeModule, input: SheetInput): Promise<SheetResult | null> {
  try {
    await stripe.initStripe(stripeInitParams(input));
    const { error } = await stripe.initPaymentSheet(paymentSheetParams(stripe, input));
    return error ? { kind: "failed", message: stripeMessage(error) } : null;
  } catch {
    return { kind: "failed", message: null };
  }
}

/** Presents the sheet and waits for the buyer: paid, closed, or failed. */
export async function presentSheet(stripe: StripeModule): Promise<SheetResult> {
  try {
    const { error } = await stripe.presentPaymentSheet();
    if (!error) return { kind: "completed" };
    if (error.code === stripe.PaymentSheetError.Canceled) return { kind: "canceled" };
    return { kind: "failed", message: stripeMessage(error) };
  } catch {
    return { kind: "failed", message: null };
  }
}
