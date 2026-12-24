import { CHECKOUT_PAY_MINUTES } from "@/lib/checkout-window";
import { isPaymentIntentId, stripeErrorLabel } from "../checkout-attempts";
import { requireCronSecret } from "../cron-auth";
import { CRON_MONITORS, withCronMonitor } from "../monitoring";
import type { Deps } from "../deps";
import { okPrivate } from "../http";
import type { Handler } from "../route";
import { orBeforeTicketHolds } from "../ticket-holds";
import { closeStripeSession, isStripeNotFound, type StripeSessionClose } from "./orders";
import { runPaymentRecovery } from "./payment-recovery";

/**
 * The checkout pay deadline's sweeper (docs/architecture.md, "Checkout pay
 * deadline"; supabase/migrations/20261123000000_checkout_pay_deadline.sql).
 * A card checkout can be paid for CHECKOUT_PAY_MINUTES from when it started.
 * The payment page closes one the moment it's read past that; this closes
 * the rest (a tab closed or left in the background, or an app checkout
 * abandoned) within a run or two: each overdue pending order's Stripe session
 * is expired (or, for the native app's payment sheet, its payment intent
 * cancelled: closeStripeSession), then the order is failed and a seated
 * order's seats released (private.finish_checkout_expiry, through
 * private.release_checkout_order). A payment intent has no expiry of its own,
 * so for the app this sweep is what bounds how long an abandoned one can be
 * paid.
 *
 * - Only `pending` card checkouts (never a guest's free booking) are claimed,
 *   and Stripe is asked first: a session Stripe reports complete (it has the
 *   payment) is left to the webhook and never looked at again; one Stripe
 *   can't be asked about, or won't expire, is retried later (backing off
 *   from 2 minutes to an hour) and nothing is released meanwhile. One Stripe
 *   says doesn't exist (404 resource_missing: say, the wrong Stripe account
 *   or mode on this deploy) is never released for it either, and is given
 *   up after CHECKOUT_EXPIRY_MAX_MISSING tries, with a warning.
 * - A payment intent (the app's) Stripe reports `processing` (complete, not
 *   yet paid) is rechecked instead (recorded as an `error`, so with the same
 *   back-off): its payment can still fail, and Stripe then makes it payable
 *   again (`requires_payment_method`) with no event we act on, so a later run
 *   cancels it and releases the order. A Checkout Session's delayed payment
 *   is settled by its own checkout.session.async_payment_* events instead.
 * - Each run also warns (counts only) about sessions Stripe reported
 *   complete whose order is still pending an hour after it was made: their
 *   webhook may have been lost (see Stripe's dashboard, Webhooks).
 * - Safe to run concurrently: each order is leased to one run
 *   (claim_overdue_checkouts, `skip locked`), and releasing is idempotent.
 * - Bounded: at most `maxOrders` per run, `concurrency` at once, no new one
 *   started after `budgetMs`, each Stripe call capped (STRIPE_REQUEST), so a
 *   run ends within 45 seconds (the route's maxDuration is 120, for the
 *   payment checks after it). Whatever is left is the next run's (every 2
 *   minutes, vercel.json).
 * - Logs counts only: never an order id, a session id or a secret.
 */

/** One run's bounds. The last order started at budgetMs makes two Stripe calls of 10 s at most: 45 s in all. */
export const CHECKOUT_EXPIRY_RUN = { maxOrders: 50, concurrency: 4, budgetMs: 25_000 } as const;
/** How long a run holds an order: well over its two capped Stripe calls, and the sweep's own 45 s. */
export const CHECKOUT_EXPIRY_LEASE = "90 seconds";
/** Each Stripe call: capped, and no automatic retry (the next run is the retry). */
export const CHECKOUT_EXPIRY_STRIPE_REQUEST = { timeout: 10_000, maxNetworkRetries: 0 } as const;
/** A session Stripe says doesn't exist is tried this many times (about 20 hours with the back-off), then left. */
export const CHECKOUT_EXPIRY_MAX_MISSING = 24;
/** A session Stripe reported complete whose order is still pending this long after it was made: warned about. */
export const CHECKOUT_EXPIRY_STALE_COMPLETE = "60 minutes";

/**
 * The ops signal for general admission tickets hoarded from many addresses
 * (docs/architecture.md, "General admission holds", "Anti-hoarding";
 * private.watch_ticket_holds): an event with a ticket type more than `share`
 * of whose unsold tickets are in live holds, at every sweep for `for`, gets
 * one "OPS: ticket holds high" warning per `alertEvery`. An admin can then
 * release them (POST /admin/events/{id}/release-holds).
 */
export const TICKET_HOLDS_WATCH = { share: 0.5, for: "10 minutes", alertEvery: "1 hour" } as const;

/** What one run did, counts only. */
export interface CheckoutExpirySummary {
  /** Overdue orders this run leased. */
  claimed: number;
  /** Closed now: the session expired (or had already, or there was none) and the order failed, its seats freed. */
  released: number;
  /** Stripe already has the payment (session complete): left to the webhook. */
  complete: number;
  /** Settled meanwhile (paid, refunded, or failed by something else): nothing changed. */
  settled: number;
  /** Stripe couldn't be asked, the session wouldn't expire, or the app's payment intent is processing: retried by a later run. */
  failed: number;
  /** Another run had taken the order's lease by the time the outcome was recorded. */
  leaseLost: number;
  /** Of `failed`: Stripe says the session doesn't exist, and this was its last try (never released). */
  gaveUp: number;
  /** Sessions Stripe reported complete whose order is still pending after CHECKOUT_EXPIRY_STALE_COMPLETE (all runs). */
  staleComplete: number;
  /** Events this run warned about: ticket holds high for TICKET_HOLDS_WATCH.for (at most one warning per event per alertEvery). */
  holdsHigh: number;
}

interface ClaimedCheckout {
  claimed_order_id: string;
  claimed_session_id: string | null;
  claimed_lease_token: string;
}

type Outcome = "expired" | "complete" | "error" | "missing";

async function finish(deps: Deps, job: ClaimedCheckout, outcome: Outcome): Promise<string> {
  const [row] = await deps.db.query<{ result: string }>(
    `select private.finish_checkout_expiry($1, $2::uuid, $3, $4) as result`,
    [job.claimed_order_id, job.claimed_lease_token, outcome, CHECKOUT_EXPIRY_MAX_MISSING],
  );
  return row.result;
}

/** What happened to one claimed order: the summary count it adds to (`gaveUp` also counts as failed). */
type Counted = "released" | "complete" | "settled" | "failed" | "leaseLost" | "gaveUp";

async function closeOne(deps: Deps, job: ClaimedCheckout): Promise<Counted> {
  let closed: StripeSessionClose = { state: "expired" };
  if (job.claimed_session_id) {
    try {
      closed = await closeStripeSession(deps, job.claimed_session_id, CHECKOUT_EXPIRY_STRIPE_REQUEST);
    } catch (err) {
      // Not found isn't proof nobody paid: never released for it, and given up after CHECKOUT_EXPIRY_MAX_MISSING tries.
      const missing = isStripeNotFound(err);
      console.warn(`Checkout expiry: Stripe couldn't close an overdue session or payment intent (${stripeErrorLabel(err)}); retried later.`);
      const result = await finish(deps, job, missing ? "missing" : "error");
      return result === "lost" ? "leaseLost" : result === "gave_up" ? "gaveUp" : "failed";
    }
  }
  if (closed.state === "complete") {
    // The app's payment intent still processing: not settled either way, so looked at again (backing off as for an
    // error) until it succeeds (complete, left to the webhook) or fails (cancelled then, and released).
    if (!closed.paid && job.claimed_session_id && isPaymentIntentId(job.claimed_session_id)) {
      return (await finish(deps, job, "error")) === "lost" ? "leaseLost" : "failed";
    }
    return (await finish(deps, job, "complete")) === "lost" ? "leaseLost" : "complete";
  }
  // Stripe has closed the session (or there was none): release it, whoever holds the lease now.
  return (await finish(deps, job, "expired")) === "released" ? "released" : "settled";
}

/**
 * Sessions the sweeper found complete (Stripe has the payment) whose order is
 * still pending CHECKOUT_EXPIRY_STALE_COMPLETE after it was made. A count of
 * a table that only holds overdue pending orders' bookkeeping, joined to
 * orders by primary key.
 */
async function countStaleComplete(deps: Deps): Promise<number> {
  const [row] = await deps.db.query<{ n: number }>(
    `select count(*)::int as n
       from private.checkout_expiry_checks c
       join public.orders o on o.id = c.order_id
      where c.last_outcome = 'complete' and c.next_check_at is null and o.status = 'pending'
        and o.created_at <= now() - $1::interval`,
    [CHECKOUT_EXPIRY_STALE_COMPLETE],
  );
  return row.n;
}

/**
 * One sweep: workers lease one overdue checkout at a time (so a lease is
 * taken just before its Stripe calls) until nothing is overdue, the run has
 * handled `maxOrders`, or the time budget is spent. Never throws for one
 * order's failure: its lease lapses and a later run takes it.
 */
export async function runCheckoutExpiry(
  deps: Deps,
  options: { maxOrders?: number; concurrency?: number; budgetMs?: number } = {},
): Promise<CheckoutExpirySummary> {
  const {
    maxOrders = CHECKOUT_EXPIRY_RUN.maxOrders,
    concurrency = CHECKOUT_EXPIRY_RUN.concurrency,
    budgetMs = CHECKOUT_EXPIRY_RUN.budgetMs,
  } = options;
  const summary: CheckoutExpirySummary = {
    claimed: 0,
    released: 0,
    complete: 0,
    settled: 0,
    failed: 0,
    leaseLost: 0,
    gaveUp: 0,
    staleComplete: 0,
    holdsHigh: 0,
  };
  const deadline = Date.now() + budgetMs;
  let reserved = 0;
  let drained = false;

  async function worker(): Promise<void> {
    while (!drained && reserved < maxOrders && Date.now() < deadline) {
      reserved += 1;
      const [job] = await deps.db.query<ClaimedCheckout>(
        `select claimed_order_id, claimed_session_id, claimed_lease_token
           from private.claim_overdue_checkouts(make_interval(mins => $1::integer), 1, $2::interval)`,
        [CHECKOUT_PAY_MINUTES, CHECKOUT_EXPIRY_LEASE],
      );
      if (!job) {
        // Nothing claimable now: a claim that lost an order to another claim's commit picks again
        // (20261202000000_checkout_expiry_claim_retry.sql), so empty isn't one lost race. Locked orders are held by
        // another worker, a webhook, the payment page or a checkout attempt; the next run takes whatever is left.
        reserved -= 1;
        drained = true;
        return;
      }
      summary.claimed += 1;
      try {
        const counted = await closeOne(deps, job);
        summary[counted] += 1;
        if (counted === "gaveUp") summary.failed += 1;
      } catch (err) {
        // Not recorded (the database failed): the lease lapses and a later run takes it.
        summary.failed += 1;
        console.error(
          `Checkout expiry: an overdue checkout couldn't be closed (${err instanceof Error ? err.name : "unknown error"}); its lease will lapse.`,
        );
      }
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
  if (summary.gaveUp > 0) {
    console.warn(
      `Checkout expiry: gave_up=${summary.gaveUp} overdue checkout(s) whose Stripe session doesn't exist after ` +
        `${CHECKOUT_EXPIRY_MAX_MISSING} tries; not released (check STRIPE_SECRET_KEY's account and mode, and the orders in Stripe).`,
    );
  }
  summary.staleComplete = await countStaleComplete(deps);
  if (summary.staleComplete > 0) {
    console.warn(
      `Checkout expiry: stale_complete=${summary.staleComplete} session(s) Stripe reported complete are still pending ` +
        `${CHECKOUT_EXPIRY_STALE_COMPLETE} after their checkout started: a webhook may have been lost (Stripe dashboard, Webhooks).`,
    );
  }
  summary.holdsHigh = await warnTicketHoldsHigh(deps);
  if (summary.claimed > 0) {
    console.info(
      `Checkout expiry: ${summary.claimed} overdue, ${summary.released} released, ${summary.complete} complete, ` +
        `${summary.settled} settled, ${summary.failed} failed (${summary.gaveUp} given up), ${summary.leaseLost} lease lost.`,
    );
  }
  return summary;
}

/**
 * TICKET_HOLDS_WATCH's check: one statement (private.watch_ticket_holds, a
 * scan of the live holds, which stay few), then one warning per event it
 * returns, starting "OPS: ticket holds high" so it can be searched for and
 * alerted on in the logs. Counts and ids only: the event and ticket type,
 * never an order, email or client key. A failure is logged and doesn't stop
 * the sweep (it's an ops signal, not a release).
 */
async function warnTicketHoldsHigh(deps: Deps): Promise<number> {
  let rows: { event_id: string; ticket_type_id: string; held: number; unsold: number; clients: number; minutes: number }[];
  try {
    rows = await orBeforeTicketHolds(
      deps.db,
      () =>
        deps.db.query(
          `select w.event_id, w.ticket_type_id, w.held, w.unsold, w.clients,
                  floor(extract(epoch from now() - w.high_since) / 60)::integer as minutes
             from private.watch_ticket_holds($1, $2::interval, $3::interval) w`,
          [TICKET_HOLDS_WATCH.share, TICKET_HOLDS_WATCH.for, TICKET_HOLDS_WATCH.alertEvery],
        ),
      async () => [],
    );
  } catch (err) {
    console.error(`Checkout expiry: couldn't check ticket holds (${err instanceof Error ? err.name : "unknown error"}).`);
    return 0;
  }
  for (const r of rows) {
    console.warn(
      `OPS: ticket holds high: event ${r.event_id}, ticket type "${r.ticket_type_id}": ${r.held} of ${r.unsold} unsold ` +
        `held in checkouts by ${r.clients} client(s), over ${Math.round(TICKET_HOLDS_WATCH.share * 100)}% for ${r.minutes} minutes. ` +
        `If they look hoarded, an admin can release them (Admin, the event's Details, "Release ticket holds"; ` +
        `POST /api/admin/events/{id}/release-holds). At most one warning per event per ${TICKET_HOLDS_WATCH.alertEvery}.`,
    );
  }
  return rows.length;
}

/**
 * GET /api/cron/checkout-expiry — closes card checkouts whose pay deadline
 * (CHECKOUT_PAY_MINUTES) has passed (runCheckoutExpiry). Bearer CRON_SECRET
 * (lib/server/cron-auth.ts), like the other cron routes. Called by Vercel
 * Cron every 2 minutes (vercel.json; Vercel Pro), inside a Sentry Crons
 * check-in (CRON_MONITORS.checkoutExpiry). Then the payments nobody else
 * comes back to (./payment-recovery.ts). Returns the sweep's counts only,
 * `private, no-store`.
 */
export const runCheckoutExpiryCron: Handler = async (req, _params, deps) => {
  requireCronSecret(req, deps.cronSecret());
  return withCronMonitor(CRON_MONITORS.checkoutExpiry, deps, async () => {
    const summary = await runCheckoutExpiry(deps);
    await runPaymentRecovery(deps);
    return okPrivate(summary);
  });
};
