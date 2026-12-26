import { clientIp, clientKey } from "./client-key";
import type { Db } from "./db";
import type { Deps } from "./deps";
import type { RateWindow } from "./http";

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

/**
 * Runs `work` with one hit on a counter that only finished work uses up:
 * taken first, so requests at once can't pass the limit together, and given
 * back when `work` throws (the window's first hit included). Over the limit:
 * `refused()` is thrown and `work` never runs.
 */
export async function countedIfDone<T>(db: Db, key: string, limit: KeyedLimit, refused: () => Error, work: () => Promise<T>): Promise<T> {
  if (!(await takeKeyedLimit(db, key, limit))) throw refused();
  try {
    return await work();
  } catch (err) {
    try {
      const [first] = await db.query(
        `delete from private.client_rate_limits where client_key = $1 and bucket = $2 and hits = 1 returning 1`,
        [key, limit.bucket],
      );
      if (!first) await giveBackOneHit(db, key, limit);
    } catch {
      // The work's own error matters more; the hit goes with its window.
      console.error(`Couldn't give back a hit on ${limit.bucket}.`);
    }
    throw err;
  }
}

/**
 * A read of a keyed fixed-window counter, taking no hit: the seconds left in
 * its window (at least 1) when the counter is over `limit` (its last
 * takeKeyedLimit was refused: `hits` stops at `limit.hits + 1`), else null
 * (within it, its window over, or never hit). A primary key lookup
 * (client_rate_limits_pkey). A window is live while it started less than
 * `limit.window` ago, as private.take_client_rate_limit counts it.
 */
export async function keyedLimitOver(db: Db, key: string, limit: KeyedLimit): Promise<number | null> {
  const [row] = await db.query<{ retry_after: number }>(
    `select greatest(1, ceil(extract(epoch from (r.window_started_at + $3::interval) - now())))::int as retry_after
       from private.client_rate_limits r
      where r.client_key = $1 and r.bucket = $2 and r.window_started_at > now() - $3::interval and r.hits > $4`,
    [key, limit.bucket, limit.window, limit.hits],
  );
  return row ? Number(row.retry_after) : null;
}

/**
 * The secret rate-limit keys are salted with, or undefined when it isn't
 * configured (logged, naming only the limits skipped): the caller fails open.
 */
export function rateLimitSecret(deps: Deps, skipped: string): string | undefined {
  try {
    return deps.stripeWebhookSecret();
  } catch {
    console.error(`STRIPE_WEBHOOK_SECRET isn't set: ${skipped}.`);
    return undefined;
  }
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
