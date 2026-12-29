import { clientIp, clientKey } from "./client-key";
import type { Db } from "./db";
import type { Deps } from "./deps";
import { HttpError, retryAfterHeader, type RateWindow } from "./http";
import { reportOpsNotice } from "./monitoring";

/**
 * Fixed-window limits on private.take_client_rate_limit, keyed on a client
 * (its keyed IP address, ./client-key.ts) or on an order (orderKey): the
 * checkout's (CHECKOUT_RATE_LIMITS, ./handlers/orders.ts), the wallet
 * passes' (./handlers/wallet.ts), the email change's
 * (./handlers/order-email.ts) and the buyer email checks' DNS lookups
 * (./email-domain.ts).
 */
export type KeyedLimit = { readonly bucket: string; readonly hits: number; readonly window: RateWindow };

/** One hit on a keyed fixed-window counter: whether it's within the limit. */
export async function takeKeyedLimit(db: Db, key: string, limit: KeyedLimit): Promise<boolean> {
  const [row] = await db.query<{ allowed: boolean }>(
    `select private.take_client_rate_limit($1, $2, $3, $4::interval) as allowed`,
    [key, limit.bucket, limit.hits, limit.window],
  );
  return row.allowed;
}

/** Forgets the window's hits on a counter: for a turn (a limit of 1) taken for work that then wasn't done. */
export async function giveBackKeyedLimit(db: Db, key: string, limit: KeyedLimit): Promise<void> {
  await db.query(`delete from private.client_rate_limits where client_key = $1 and bucket = $2`, [key, limit.bucket]);
}

/**
 * Gives back one hit, leaving the client's others: for a hit taken before it's
 * known whether the try should count (a promo code that was right, a checkout
 * refused for tickets in other people's checkouts). A counter
 * never goes below 1 (client_rate_limits_hits_check), so a window's first hit
 * stays.
 */
export async function giveBackOneHit(db: Db, key: string, limit: Pick<KeyedLimit, "bucket">): Promise<void> {
  await db.query(
    `update private.client_rate_limits set hits = hits - 1 where client_key = $1 and bucket = $2 and hits > 1`,
    [key, limit.bucket],
  );
}

/** How a log line names the missing secret (it is followed by the limits skipped). */
export const RATE_LIMIT_SECRET_MISSING = "RATE_LIMIT_SECRET isn't set (nor STRIPE_WEBHOOK_SECRET)";

/** The title error tracking is told when no secret is configured (fixed: never anything about a request). */
export const RATE_LIMIT_SECRET_NOTICE =
  "RATE_LIMIT_SECRET isn't set: paid checkout, the payment page, ticket transfers and guest waitlist joins are refused";

/** Whether this process has already told error tracking that no secret is configured. */
let missingSecretReported = false;

/** For tests: lets the next missing secret be reported again. */
export function forgetRateLimitSecretReport(): void {
  missingSecretReported = false;
}

/**
 * The secret every client and order key is salted with (./client-key.ts):
 * RATE_LIMIT_SECRET when it's set, else STRIPE_WEBHOOK_SECRET (what the keys
 * were salted with before RATE_LIMIT_SECRET existed, so a deployment that
 * hasn't set the new variable keeps its counters). Undefined when neither is
 * set: the caller then fails open, so the site keeps answering, or, for a
 * route that needs its limits, refuses (refuseWithoutClientKey); either way
 * error tracking is told once per process (reportOpsNotice, a fixed title only).
 * Silent otherwise: rateLimitSecret logs.
 *
 * Not the order access token's secret (./order-access.ts), which stays on
 * STRIPE_WEBHOOK_SECRET: links already emailed carry tokens made with it.
 */
export function rateLimitSecretOf(deps: Pick<Deps, "rateLimitSecret" | "stripeWebhookSecret" | "defer">): string | undefined {
  const own = deps.rateLimitSecret();
  if (own) return own;
  try {
    const shared = deps.stripeWebhookSecret();
    if (shared) return shared;
  } catch {
    // Not set: reported below.
  }
  if (!missingSecretReported) {
    missingSecretReported = true;
    void reportOpsNotice("rate-limit-secret-missing", RATE_LIMIT_SECRET_NOTICE, deps.defer);
  }
  return undefined;
}

/**
 * rateLimitSecretOf, logged when there's none (naming only the limits
 * skipped): the caller fails open.
 */
export function rateLimitSecret(deps: Deps, skipped: string): string | undefined {
  const secret = rateLimitSecretOf(deps);
  if (!secret) console.error(`${RATE_LIMIT_SECRET_MISSING}: ${skipped}.`);
  return secret;
}

/**
 * One hit on the request's client's counter for `limit`: false when it's
 * over. True (fails open) without `secret`, or without a usable client IP,
 * logged without any request detail as `what` (unless `what` is null:
 * silent, for a limit whose caller already says so).
 */
export async function takeClientLimit(
  req: Request,
  deps: Deps,
  secret: string | undefined,
  limit: KeyedLimit,
  what: string | null,
): Promise<boolean> {
  if (!secret) return true;
  const ip = clientIp(req);
  if (!ip) {
    if (what !== null) console.warn(`${what} without a client IP header: the per-client limit was skipped.`);
    return true;
  }
  return takeKeyedLimit(deps.db, clientKey(ip, secret), limit);
}

/** The message of the 503 a route that needs its per-client limits sends when they can't be applied. */
export const CLIENT_LIMITS_UNAVAILABLE = "This isn't available right now. Please try again in a few minutes.";

/** Why a request has no client key: no usable client IP header, or no secret to salt it with. */
export type ClientKeyMissing = "ip" | "secret";

/**
 * Refuses a request to a route that needs its per-client limits (paid
 * checkout, the payment page, ticket transfers, guest waitlist joins) when
 * they can't be applied: 503 `client_limits_unavailable`, never anything
 * about the request. Logged as `what` without any request detail. The
 * hosting always sets a client IP, so in practice only a missing secret
 * (error tracking is told once, rateLimitSecretOf) refuses.
 */
export function refuseWithoutClientKey(missing: ClientKeyMissing, what: string): never {
  if (missing === "secret") {
    console.error(`${RATE_LIMIT_SECRET_MISSING}: ${what.charAt(0).toLowerCase()}${what.slice(1)} was refused.`);
  } else {
    console.warn(`${what} without a client IP header: refused, as its per-client limit can't be applied.`);
  }
  throw new HttpError(
    503,
    CLIENT_LIMITS_UNAVAILABLE,
    undefined,
    { code: "client_limits_unavailable" },
    retryAfterHeader(60),
  );
}

/**
 * The request's client key for a route that needs its per-client limits:
 * refuseWithoutClientKey (503) without `secret` or a usable client IP.
 */
export function requiredClientKey(req: Request, secret: string | undefined, what: string): string {
  if (!secret) refuseWithoutClientKey("secret", what);
  const ip = clientIp(req);
  if (!ip) refuseWithoutClientKey("ip", what);
  return clientKey(ip, secret);
}

/**
 * takeClientLimit for a route that needs its per-client limits: false when
 * it's over, and a 503 (requiredClientKey) instead of failing open.
 */
export async function takeRequiredClientLimit(
  req: Request,
  deps: Deps,
  secret: string | undefined,
  limit: KeyedLimit,
  what: string,
): Promise<boolean> {
  return takeKeyedLimit(deps.db, requiredClientKey(req, secret, what), limit);
}

/**
 * overClientLimits for a route that needs its per-client limits: a 503
 * (requiredClientKey) instead of failing open.
 */
export async function overRequiredClientLimits(
  req: Request,
  deps: Deps,
  limits: readonly KeyedLimit[],
  what: string,
): Promise<KeyedLimit | null> {
  const key = requiredClientKey(req, rateLimitSecretOf(deps), what);
  for (const limit of limits) {
    if (!(await takeKeyedLimit(deps.db, key, limit))) return limit;
  }
  return null;
}

/**
 * The first of the client's `limits` that's used up, or null, without a hit:
 * for a limit that counts only what was accepted (overClientLimits, after).
 * Requests at once can each pass before any is counted, so it may be
 * overshot by as many: what mustn't be is bounded where it's written (the
 * platform's own caps). Fails open as takeClientLimit does.
 */
export async function reachedClientLimit(
  req: Request,
  deps: Deps,
  limits: readonly KeyedLimit[],
  what: string,
): Promise<KeyedLimit | null> {
  const secret = rateLimitSecret(deps, `${what}: the per-client limits were skipped`);
  const ip = clientIp(req);
  if (!secret || !ip) return null;
  for (const limit of limits) {
    const [used] = await deps.db.query(
      `select 1 from private.client_rate_limits
        where client_key = $1 and bucket = $2 and hits >= $3 and window_started_at > now() - $4::interval`,
      [clientKey(ip, secret), limit.bucket, limit.hits, limit.window],
    );
    if (used) return limit;
  }
  return null;
}

/**
 * One hit on each of the client's `limits` in turn: the first it's over, or
 * null when it's within them all. For the anonymous forms that send an email
 * to whoever is typed in (guest free bookings, the waitlist): the site's own
 * caps are for everyone together, these stop one visitor using them up.
 * Fails open as takeClientLimit does.
 */
export async function overClientLimits(
  req: Request,
  deps: Deps,
  limits: readonly KeyedLimit[],
  what: string,
): Promise<KeyedLimit | null> {
  const secret = rateLimitSecret(deps, `${what}: the per-client limits were skipped`);
  for (const limit of limits) {
    if (!(await takeClientLimit(req, deps, secret, limit, what))) return limit;
  }
  return null;
}
