/**
 * Where the seat picker's Continue goes (a build stage, like src/fan/checkout/options.ts checkoutLook.opensWeb).
 *
 * `continueOpensWeb: true` until the native checkout screen takes a SeatCheckoutRequest (src/fan/seats/handoff.ts):
 * Continue opens the web's seat page in the in-app browser, where the buyer chooses again, so the button promises no
 * total and says so. `false`: Continue hands the chosen seats to the native checkout (the route's `onContinue`), and
 * the total is the button ("Continue · A$130.60"). It's also the fallback if native payments are ever switched off.
 * An object, so tests can switch it.
 */
export const seatPickerLook = { continueOpensWeb: true };

/** Shown under Continue while it opens the web (seatPickerLook.continueOpensWeb). */
export const CHOOSE_SEATS_AGAIN_ON_WEB = "You’ll choose seats again on sheltuh.com.au.";
