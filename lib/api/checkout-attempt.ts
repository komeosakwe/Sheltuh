/**
 * Checkout attempts in the browser (docs/architecture.md, "Checkout
 * idempotency"): the web's one set of lib/checkout-attempt-runner.ts's
 * attempts, with the browser's `crypto.randomUUID` and the web's ApiError.
 * The rules (one Idempotency-Key per event and basket, shared in-flight
 * requests, retries, when a key is dropped) are documented there; the app
 * keeps its own set (mobile/src/api/checkout.ts).
 *
 * Browser memory only: a reload starts a new attempt, as before keys existed.
 */
import { createCheckoutAttempts } from "@/lib/checkout-attempt-runner";
import { ApiError } from "./client";
import type { CheckoutErrorCode } from "./types";

export { CHECKOUT_KEY_TTL_MS, IN_PROGRESS_RETRY } from "@/lib/checkout-attempt-runner";

const attempts = createCheckoutAttempts({
  randomUUID: () => crypto.randomUUID(),
  apiFailureOf: (err) => (err instanceof ApiError ? { status: err.status, body: err.body } : null),
});

/** The error's checkout code (CheckoutErrorCode, or a seat code), if it has one. */
export function checkoutErrorCode(err: unknown): CheckoutErrorCode | string | undefined {
  return attempts.errorCode(err);
}

/**
 * Runs `send` for this scope's (an event id's) current attempt at `basket`,
 * with its Idempotency-Key (lib/checkout-attempt-runner.ts). Resolves or
 * rejects as `send` does (after any retries).
 */
export function runCheckoutAttempt<T>(scope: string, basket: unknown, send: (key: string) => Promise<T>): Promise<T> {
  return attempts.run(scope, basket, send);
}

/** The key the next request for this scope would send, if an attempt is open (for tests and diagnostics). */
export function currentCheckoutKey(scope: string): string | undefined {
  return attempts.currentKey(scope);
}

/** Forgets the attempt for `scope` (or every attempt): the next request starts afresh. */
export function resetCheckoutAttempt(scope?: string) {
  attempts.reset(scope);
}
