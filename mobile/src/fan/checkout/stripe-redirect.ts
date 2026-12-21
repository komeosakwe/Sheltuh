import * as Linking from "expo-linking";
import { APP_SCHEMES } from "~/fan/deep-link";

/**
 * Where Stripe comes back to after a bank's own page (3-D Secure in a browser, some wallets): the
 * app's scheme and `stripe-redirect` (`au.com.sheltuh.app://stripe-redirect`, Expo Go's `exp://…/--/stripe-redirect`).
 * It's Stripe's alone, never a screen: src/app/+native-intent.tsx keeps the router off it, and the checkout screen,
 * while it's open, hands it to Stripe's handleURLCallback (iOS; Android's SDK takes it itself).
 */
export const STRIPE_REDIRECT_PATH = "stripe-redirect";

/** Stripe's return URL: this build's own scheme (Expo Go's in Expo Go); initStripe takes its scheme (native-pay.ts). */
export function stripeReturnUrl(): string {
  return Linking.createURL(STRIPE_REDIRECT_PATH);
}

/** The scheme part of a URL (`au.com.sheltuh.app` of `au.com.sheltuh.app://stripe-redirect`), or null. */
export function urlScheme(url: string): string | null {
  const match = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url);
  return match?.[1] ?? null;
}

/**
 * Whether `url` (as the system hands it to the app) is Stripe's return: one of the app's own schemes, or Expo Go's
 * `exp://…/--/`, then `stripe-redirect` and nothing but a query or fragment after it. Never a sheltuh.com.au page or a
 * bare path, which are the router's.
 */
export function isStripeRedirect(url: unknown): boolean {
  if (typeof url !== "string" || url.length > 2048) return false;
  const after = (rest: string) => new RegExp(`^/*${STRIPE_REDIRECT_PATH}/?(?:[?#].*)?$`).test(rest);
  for (const scheme of APP_SCHEMES) {
    const prefix = `${scheme}://`;
    if (url.startsWith(prefix)) return after(url.slice(prefix.length));
  }
  const expoGo = /^exps?:\/\/[^/?#]+(?:\/[^?#]*?)?\/--\/(.*)$/.exec(url);
  return expoGo ? after(expoGo[1] ?? "") : false;
}
