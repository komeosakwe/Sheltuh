/**
 * Where the seat picker's Continue goes (a build stage, like src/fan/checkout/options.ts checkoutLook.opensWeb).
 *
 * `false` (as shipped): Continue hands the chosen seats to the native checkout (the route's `onContinue`, through
 * handoff.ts seatDraftSelection), and the total is the button ("Continue · A$130.60"). `true`: Continue opens the web's
 * seat page in the in-app browser, where the buyer chooses again, so the button promises no total and says so; kept as
 * the switch back if native payments ever have to be turned off in a build. An object, so tests can switch it.
 */
export const seatPickerLook = { continueOpensWeb: false };

/** Shown under Continue while it opens the web (seatPickerLook.continueOpensWeb). */
export const CHOOSE_SEATS_AGAIN_ON_WEB = "You’ll choose seats again on sheltuh.com.au.";
