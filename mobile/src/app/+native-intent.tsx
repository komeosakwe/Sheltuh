import { GOOGLE_IOS_SCHEME_PREFIX } from "~/config/env";
import { isStripeRedirect } from "~/fan/checkout/stripe-redirect";
import { resolveDeepLink } from "~/fan/deep-link";
import { notePendingLink } from "~/fan/sign-in-first";
import { openSiteLinkSoon } from "~/fan/site-link";

/**
 * Google's iOS sign-in returns to the reversed iOS client ID's scheme (`com.googleusercontent.apps.…`, app.config.ts
 * adds it with Google's plugin). Google's SDK takes that URL itself, through the system sign-in sheet, so it shouldn't
 * reach the router; if it ever does while the app runs, the app stays where it is rather than leaving a sign-in
 * screen mid-sign-in. Defence in depth.
 */
function isGoogleSignInReturn(path: string): boolean {
  return path.toLowerCase().startsWith(GOOGLE_IOS_SCHEME_PREFIX);
}

/**
 * Every URL the system opens the app with (universal and App Links, the app's own scheme), at launch (`initial`) or
 * while it runs, goes through the allowlist in src/fan/deep-link.ts: an event page or an organiser's page, otherwise
 * Scene. A sheltuh.com.au page the app doesn't show opens in the in-app browser. Never throws (a throw here can crash
 * the app): anything unexpected lands on Scene. The one exception: Google's sign-in return while the app runs gives
 * null, which expo-router reads as "don't navigate" (at launch it's Scene, as any other unknown link).
 */
export function redirectSystemPath(event: { path: string; initial: boolean }): string | null {
  try {
    if (!event.initial && typeof event.path === "string" && isGoogleSignInReturn(event.path)) return null;
    // Stripe's return from a bank's page (`stripe-redirect`, iOS's `safepay`) is Stripe's: the root layout hands it on
    // (stripe-redirect.ts useStripeRedirects). At launch, Scene.
    if (isStripeRedirect(event.path)) return event.initial ? "/" : null;
    // The same rules at launch and while running: `initial` changes only when a browser page can open (site-link.ts).
    const target = resolveDeepLink(event.path);
    if (target.openInBrowser) openSiteLinkSoon(target.openInBrowser);
    // Signed out, the page waits for the sign-in (src/fan/sign-in-first.ts).
    notePendingLink(target.path);
    return target.path;
  } catch {
    return "/";
  }
}
