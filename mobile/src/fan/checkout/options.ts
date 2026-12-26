/**
 * The app checkout's owner-pending choices (docs/design/app-fan-b4.md §0): each ships at its recommended default
 * until the owner answers. Later increments add P2 to P4 here.
 */

/**
 * P1: start the stepper at 1 when exactly one ticket type is on sale, so Checkout is live straight away ("Checkout ·
 * A$24.88"), as Latte's B1 draws it. `false`: always start at 0, as the web's selector does.
 */
export const PRESELECT_SINGLE = true;
