/**
 * Checkout attempts on a client (docs/architecture.md, "Checkout
 * idempotency"), for the web (lib/api/checkout-attempt.ts) and the native
 * app (mobile/src/api/checkout.ts): no imports that run but the pay window,
 * so both can take it. Each passes its own uuid generator (the browser's
 * `crypto.randomUUID`, the app's expo-crypto: Hermes has none) and its own
 * way of reading an API error (each has its own ApiError class).
 *
 * Every checkout request carries an `Idempotency-Key`: one random UUID per
 * attempt, kept while the basket stays the same, so a double click, a retry
 * after a lost response, or a press again after an error gets the same order
 * and Stripe session (or payment intent) back instead of a second one.
 *
 * - One attempt per event (the scope). A different basket (lines, seats,
 *   name, email, tracking code, how it's paid) is a new attempt with a new
 *   key; so is the same basket once the old key is older than the checkout's
 *   pay window (CHECKOUT_PAY_MINUTES, 15 minutes: its checkout has closed by
 *   then).
 * - A request already in flight for the attempt is shared: a double click
 *   gets the same promise, and only one request is sent.
 * - Retries with the same key: a network failure (status 0) or 503 once; a
 *   409 `checkout_in_progress` after its Retry-After (each wait at most 5
 *   seconds), up to 20 times and 35 seconds of waiting in all: longer than
 *   the server's worst case for the first request (a 15-second Stripe call
 *   and its one network retry, about 30 seconds), so a double click or a
 *   slow first try isn't reported as a failure while it's still being made.
 *   A caller can turn the network-failure and 503 retry off (`resendLost: false`):
 *   the app does for a free basket, which a server that ignores the key on
 *   free orders would book twice (mobile/src/fan/checkout/free-booking.ts).
 * - The key is dropped (the next press starts afresh) after a success, and
 *   after any 4xx except an in-progress 409 (the basket was refused, or the
 *   attempt ended). A 5xx or network failure keeps it, so the next press
 *   reuses the order the server may have kept. Anything that isn't an API
 *   error (a cancel) is never retried and keeps the key too.
 *
 * Memory only: a reload (or a restart of the app) starts a new attempt.
 */
import type { CheckoutErrorCode } from "@/lib/api/types";
import { CHECKOUT_PAY_MINUTES } from "@/lib/checkout-window";

/**
 * A key older than this isn't reused, even for the same basket: its checkout's pay window has passed, so the server
 * would only answer 409 checkout_expired.
 */
export const CHECKOUT_KEY_TTL_MS = CHECKOUT_PAY_MINUTES * 60_000;
/** In-progress retries: bounded in number and in total waiting (see the top of this file). */
export const IN_PROGRESS_RETRY = { maxRetries: 20, maxWaitMs: 5_000, budgetMs: 35_000 } as const;

/** What the attempts need of an API error: its HTTP status (0: no answer) and its JSON body, if any. */
export interface CheckoutApiFailure {
  status: number;
  body?: Record<string, unknown>;
}

export interface CheckoutAttemptDeps {
  /** A fresh random (version 4) UUID: the server refuses anything else (400 `invalid_idempotency_key`). */
  randomUUID: () => string;
  /** `err` as an API error (the client's own ApiError), or null for anything else (never retried). */
  apiFailureOf: (err: unknown) => CheckoutApiFailure | null;
}

export interface CheckoutRunOptions {
  /** Send once more, by itself, after a network failure or a 503. On unless it's false. */
  resendLost?: boolean;
}

export interface CheckoutAttempts {
  /**
   * Runs `send` for this scope's (an event id's) current attempt at `basket`,
   * with its Idempotency-Key; see the top of this file. Resolves or rejects as
   * `send` does (after any retries).
   */
  run<T>(scope: string, basket: unknown, send: (key: string) => Promise<T>, options?: CheckoutRunOptions): Promise<T>;
  /** The key the next request for this scope would send, if an attempt is open (for tests and diagnostics). */
  currentKey(scope: string): string | undefined;
  /** Forgets the attempt for `scope` (or every attempt): the next request starts afresh. */
  reset(scope?: string): void;
  /** The error's checkout code (CheckoutErrorCode, or a seat code), if it has one. */
  errorCode(err: unknown): CheckoutErrorCode | string | undefined;
}

interface Attempt {
  key: string;
  basket: string;
  startedAt: number;
  inflight?: Promise<unknown>;
}

/** JSON with object keys sorted, so the same basket always reads the same. */
export function canonicalBasket(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalBasket).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalBasket(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** One client's attempts (the web and the app each keep one for the page's or the app's life). */
export function createCheckoutAttempts({ randomUUID, apiFailureOf }: CheckoutAttemptDeps): CheckoutAttempts {
  const attempts = new Map<string, Attempt>();

  function errorCode(err: unknown): CheckoutErrorCode | string | undefined {
    const code = apiFailureOf(err)?.body?.code;
    return typeof code === "string" ? code : undefined;
  }

  async function sendWithRetries<T>(key: string, send: (key: string) => Promise<T>, resendLost: boolean): Promise<T> {
    let transientRetried = !resendLost;
    let inProgressRetries = 0;
    let waitedMs = 0;
    for (;;) {
      try {
        return await send(key);
      } catch (err) {
        const failure = apiFailureOf(err);
        if (!failure) throw err;
        if (
          failure.status === 409 &&
          errorCode(err) === "checkout_in_progress" &&
          inProgressRetries < IN_PROGRESS_RETRY.maxRetries &&
          waitedMs < IN_PROGRESS_RETRY.budgetMs
        ) {
          inProgressRetries += 1;
          const seconds = Number(failure.body?.retryAfterSeconds);
          const wait = Math.min(
            Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 1000,
            IN_PROGRESS_RETRY.maxWaitMs,
            IN_PROGRESS_RETRY.budgetMs - waitedMs,
          );
          waitedMs += wait;
          await sleep(wait);
          continue;
        }
        if ((failure.status === 0 || failure.status === 503) && !transientRetried) {
          transientRetried = true;
          await sleep(1000);
          continue;
        }
        throw err;
      }
    }
  }

  /** Whether a failed attempt's key is done with (see the top of this file). */
  function dropsKey(err: unknown): boolean {
    const failure = apiFailureOf(err);
    if (!failure) return false;
    if (failure.status === 409 && errorCode(err) === "checkout_in_progress") return false;
    return failure.status >= 400 && failure.status < 500;
  }

  function run<T>(scope: string, basket: unknown, send: (key: string) => Promise<T>, { resendLost = true }: CheckoutRunOptions = {}): Promise<T> {
    const signature = canonicalBasket(basket);
    let attempt = attempts.get(scope);
    if (!attempt || attempt.basket !== signature || (!attempt.inflight && Date.now() - attempt.startedAt > CHECKOUT_KEY_TTL_MS)) {
      attempt = { key: randomUUID(), basket: signature, startedAt: Date.now() };
      attempts.set(scope, attempt);
    }
    if (attempt.inflight) return attempt.inflight as Promise<T>;

    const current = attempt;
    const done = () => {
      if (attempts.get(scope) === current) attempts.delete(scope);
    };
    const promise = sendWithRetries(current.key, send, resendLost).then(
      (result) => {
        done();
        return result;
      },
      (err: unknown) => {
        current.inflight = undefined;
        if (dropsKey(err)) done();
        throw err;
      },
    );
    current.inflight = promise;
    return promise;
  }

  return {
    run,
    currentKey: (scope) => attempts.get(scope)?.key,
    reset(scope) {
      if (scope === undefined) attempts.clear();
      else attempts.delete(scope);
    },
    errorCode,
  };
}
