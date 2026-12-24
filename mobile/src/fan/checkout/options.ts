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
 * Where Checkout goes (not an owner choice: a build stage). `opensWeb: false`: the app's own checkout screen
 * (src/app/(fan)/checkout.tsx) is plugged into BuyBar's onCheckout and keeps the selection, so the total is the button
 * ("Checkout · A$51.88", §5.3). `true` (an earlier stage, kept for its tests): Checkout opened the web's checkout in a
 * browser, where the buyer chose again, so the button said plain "Checkout" with "You’ll choose tickets again on
 * sheltuh.com.au." under it. An object, so tests can switch it.
 */
export const checkoutLook = { opensWeb: false };
