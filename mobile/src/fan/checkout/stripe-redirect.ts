import * as Linking from "expo-linking";
import { useEffect } from "react";
import { APP_SCHEMES } from "~/fan/deep-link";

/**
 * Where Stripe comes back to after a bank's own page (3-D Secure in a browser, some wallets). Two forms reach the app:
 * - `stripe-redirect`, the return URL the app gives initStripe (`au.com.sheltuh.app://stripe-redirect`, Expo Go's
 *   `exp://…/--/stripe-redirect`);
 * - `safepay`, the one Stripe's iOS SDK itself builds from initStripe's `urlScheme` for confirmPayment
 *   (`au.com.sheltuh.app://safepay?payment_intent_client_secret=…`: Mappers.swift mapToReturnURL).
 * Both are Stripe's alone, never a screen: src/app/+native-intent.tsx keeps the router off them, and the root layout
 * (useStripeRedirects) hands them to Stripe's handleURLCallback once Stripe is set up (iOS needs it; Android's SDK takes
 * them itself). The URL carries the payment's client secret: it's never logged, stored or put in a route.
 */
export const STRIPE_REDIRECT_PATH = "stripe-redirect";
/** Stripe's iOS SDK's own return path (`<urlScheme>://safepay`). */
export const STRIPE_SAFEPAY_PATH = "safepay";

/** Stripe's return URL: this build's own scheme (Expo Go's in Expo Go); initStripe takes its scheme (native-pay.ts). */
export function stripeReturnUrl(): string {
  return Linking.createURL(STRIPE_REDIRECT_PATH);
}

/** The scheme part of a URL (`au.com.sheltuh.app` of `au.com.sheltuh.app://stripe-redirect`), or null. */
export function urlScheme(url: string): string | null {
  const match = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url);
  return match?.[1] ?? null;
}

/** `rest` is `path` and nothing but a query or fragment after it. */
function isOnly(path: string, rest: string): boolean {
  return new RegExp(`^/*${path}/?(?:[?#].*)?$`).test(rest);
}

/**
 * Whether `url` (as the system hands it to the app) is Stripe's return: one of the app's own schemes, then
 * `stripe-redirect` or `safepay` and nothing but a query or fragment after it; or Expo Go's `exp://…/--/stripe-redirect`.
 * Never a sheltuh.com.au page or a bare path, which are the router's.
 */
export function isStripeRedirect(url: unknown): boolean {
  if (typeof url !== "string" || url.length > 2048) return false;
  for (const scheme of APP_SCHEMES) {
    const prefix = `${scheme}://`;
    if (url.startsWith(prefix)) {
      const rest = url.slice(prefix.length);
      return isOnly(STRIPE_REDIRECT_PATH, rest) || isOnly(STRIPE_SAFEPAY_PATH, rest);
    }
  }
  const expoGo = /^exps?:\/\/[^/?#]+(?:\/[^?#]*?)?\/--\/(.*)$/.exec(url);
  return expoGo ? isOnly(STRIPE_REDIRECT_PATH, expoGo[1] ?? "") : false;
}

/** What the root layout needs of Stripe's SDK: its handleURLCallback. */
export interface StripeUrlHandler {
  handleURLCallback(url: string): Promise<boolean>;
}

/** Stripe's SDK once initStripe has worked this run (native-pay.ts setUpStripe), else null: nothing to hand a return to. */
let ready: StripeUrlHandler | null = null;

/** Called once Stripe is set up (null: it isn't any more). */
export function noteStripeReady(stripe: StripeUrlHandler | null): void {
  ready = stripe;
}

/**
 * Hands `url` to Stripe's handleURLCallback when it's Stripe's return and Stripe is set up. True when it was handed on.
 * Never throws, and never keeps or logs the URL.
 */
export function forwardStripeRedirect(url: unknown): boolean {
  if (!ready || typeof url !== "string" || !isStripeRedirect(url)) return false;
  try {
    ready.handleURLCallback(url).catch(() => undefined);
  } catch {
    // A broken SDK: the payment's outcome is read from the server anyway.
  }
  return true;
}

/**
 * The root layout's listener: every Stripe return while the app runs goes to Stripe, whatever screen is showing (the
 * checkout needn't be open when the bank's page hands back).
 */
export function useStripeRedirects(): void {
  useEffect(() => {
    const subscription = Linking.addEventListener("url", ({ url }) => {
      forwardStripeRedirect(url);
    });
    return () => subscription.remove();
  }, []);
}
