/**
 * The app checkout's own wording where the web's shared words don't fit the app (docs/design/app-fan-b4.md §6.2):
 * the app calls organisers "hosts".
 */

/**
 * The web's DETAILS_NOTICE (lib/buyer-details.ts) with "organiser" as "host", shown beside the name at checkout.
 * __tests__/checkout-words.test.ts pins it to the web's words with that one word swapped, so the two can't drift.
 */
export const HOST_DETAILS_NOTICE = "Your name and email are shared with the host of this event.";
