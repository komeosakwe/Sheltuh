/**
 * The app checkout's owner-pending choices (docs/design/app-fan-b4.md §0): each ships at its recommended default
 * until the owner answers. Later increments add P2 to P4 here.
 */

/**
 * P1: start the stepper at 1 when exactly one ticket type is on sale, so Checkout is live straight away ("Checkout ·
 * A$24.88"), as Latte's B1 draws it. `false`: always start at 0, as the web's selector does.
 */
export const PRESELECT_SINGLE = true;

/**
 * Where Checkout goes for now (not an owner choice: a build stage). `opensWeb: true` until the app's own checkout
 * screen plugs into BuyBar's onCheckout: Checkout opens the web's checkout in a browser, where the buyer chooses
 * again, so the button says plain "Checkout" (no total it can't carry over) with "You’ll choose tickets again on
 * sheltuh.com.au." under it. `false`: the total is the button ("Checkout · A$51.88", §5.3). An object, so tests
 * can switch it.
 */
export const checkoutLook = { opensWeb: true };
