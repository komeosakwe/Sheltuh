import { getCheckoutPayment, getOrder } from "~/api/checkout";
import { ApiError, type ApiClient } from "~/api/client";
import { outcomeOfOrder, outcomeOfPayment, type Outcome } from "./checkout-machine";

/**
 * How an order left from an earlier run stands. `open`: still payable, and no payment has reached Stripe; `later`: the
 * server couldn't be asked, so nothing is known.
 */
export type PendingStanding = { kind: "open" } | { kind: "later" } | { kind: "outcome"; outcome: Outcome };

/**
 * The reads: `open` is believed only after `openTries` (a bank's approval can take a few seconds to reach Stripe),
 * and a payment going through is watched for `tries` before it's said to be processing.
 */
export const PENDING_READS = { everyMs: 2_000, openTries: 3, tries: 12 } as const;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Asks the server how the order's payment went. `stopped` ends the wait (the account signed out). */
export async function checkPending(api: ApiClient, orderId: string, stopped: () => boolean): Promise<PendingStanding> {
  let opens = 0;
  for (let tries = 1; ; tries += 1) {
    if (stopped()) return { kind: "later" };
    try {
      const payment = await getCheckoutPayment(api, orderId);
      if (payment.status === "open") {
        opens += 1;
        if (opens >= PENDING_READS.openTries) return { kind: "open" };
      } else {
        const known = outcomeOfPayment(payment);
        if (known) return { kind: "outcome", outcome: known };
        // Paid, or going through: the order says once it's been fulfilled.
        const order = await getOrder(api, orderId);
        if (order.status !== "pending") return { kind: "outcome", outcome: outcomeOfOrder(order) };
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return { kind: "outcome", outcome: { kind: "not_found" } };
      return { kind: "later" };
    }
    if (tries >= PENDING_READS.tries) return { kind: "outcome", outcome: { kind: "processing" } };
    await sleep(PENDING_READS.everyMs);
  }
}

/** An outcome nothing more will change (a processing or unconfirmed payment still can). */
export function isSettled(outcome: Outcome): boolean {
  return outcome.kind !== "processing" && outcome.kind !== "unconfirmed";
}
