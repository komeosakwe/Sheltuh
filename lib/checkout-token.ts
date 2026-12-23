import type { GetToken } from "./api/client";

/**
 * How long a checkout waits for a signed-in buyer's token (ms). It's normally
 * there at once; an expired one is refreshed over the network, which can
 * hang. A free order waits longer: its token is what issues the tickets
 * without an emailed link. A paid order's only ties the order to the account
 * ("Been to"), so it's never worth holding up a payment.
 */
export const CHECKOUT_TOKEN_WAIT_MS = { free: 5000, paid: 500 } as const;

/**
 * `getToken` for a checkout (createCheckoutSession, createSeatedCheckout):
 * rejects if the token isn't there in time, and those then send the order
 * without one, the guest way.
 */
export function checkoutToken(getToken: GetToken, freeOrder: boolean): GetToken {
  return () =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("The sign-in took too long.")),
        freeOrder ? CHECKOUT_TOKEN_WAIT_MS.free : CHECKOUT_TOKEN_WAIT_MS.paid,
      );
      getToken()
        .then(resolve, reject)
        .finally(() => clearTimeout(timer));
    });
}
