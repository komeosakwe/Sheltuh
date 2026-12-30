import { requireAdmin, requireCaller } from "../auth";
import { PARTIAL_REFUNDS_COPY } from "@/lib/payouts-copy";
import type { Deps } from "../deps";
import { requireCronSecret } from "../cron-auth";
import { CRON_MONITORS, withCronMonitor } from "../monitoring";
import { csvResponse, type CsvCell } from "../csv";
import { HttpError, okPrivate, readJson, tooManyRequests, windowSeconds } from "../http";
import { decodeCursor, parseLimit, toPage } from "../pagination";
import { sendOpsAlertsSoon } from "../email-outbox";
import { lookupOrderTransfer, runOrderTransfers, TRANSFER_DELAY, TRANSFER_DELAY_HOURS } from "../order-transfers";
import { orderReference } from "../order-reference";
import { watchRetentionJobs } from "../retention-jobs";
import { stripeErrorLabel } from "../checkout-attempts";
import { ADMIN_TRANSFER_SELECT, toAdminTransfer } from "../records";
import type { Handler } from "../route";
import { fail } from "../validation";
import { findOrganiserByOwner } from "./organiser-guard";
import {
  TRANSFER_ACTIONS,
  TRANSFER_STATUSES,
  type AdminTransfersPage,
  type OrganiserPayouts,
  type TransferAction,
  type TransferStatus,
} from "@/lib/api/types";

/**
 * Delayed payouts' routes (docs/architecture.md, "Delayed payouts"): the cron
 * that sends the organisers' shares, the organiser's own payouts report, and
 * the admins' transfer queue. The transfers themselves are made by
 * lib/server/order-transfers.ts; every state change is a private.* function.
 */

const TRANSFER_NOT_FOUND = "Transfer not found.";
const TRANSFER_ID = /^[1-9][0-9]{0,17}$/;

/**
 * GET /api/cron/payouts — Vercel Cron, hourly at half past (vercel.json),
 * inside a Sentry Crons check-in (CRON_MONITORS.payouts). Sends every
 * organiser share that is due (runOrderTransfers) and records the run for
 * GET /api/admin/transfers; then checks the database's data retention jobs
 * (watchRetentionJobs: an ops notice when one is missing or overdue, nothing
 * without pg_cron). Returns counts only. Safe to call more often and
 * from two schedulers at once: rows are leased with `skip locked`, and an
 * order has one transfer row, ever.
 */
export const runPayoutsCron: Handler = async (req, _params, deps) => {
  requireCronSecret(req, deps.cronSecret());
  return withCronMonitor(CRON_MONITORS.payouts, deps, async () => {
    const summary = await runOrderTransfers(deps);
    await deps.db.query(
      `insert into private.cron_runs (name, finished_at, claimed, sent, retrying, failed)
       values ('payouts', now(), $1, $2, $3, $4)
       on conflict (name) do update set finished_at = excluded.finished_at, claimed = excluded.claimed,
         sent = excluded.sent, retrying = excluded.retrying, failed = excluded.failed`,
      [summary.claimed, summary.sent, summary.retrying, summary.failed],
    );
    // The run's own work is done and recorded. Last, and never able to fail or hold up the run: a look at the
    // database's data retention jobs (../retention-jobs.ts), which nothing else watches.
    await watchRetentionJobs(deps);
    return okPrivate(summary);
  });
};

/** The organiser's share of an order: what a destination charge would have paid them (total less support and the booking fee). */
const SHARE = "(o.total_cents - o.support_cents - o.application_fee_cents)";
/** A transfer order whose share the organiser hasn't been sent: no row yet, or one not sent or cancelled. */
const PENDING = "o.payout_method = 'transfer' and (t.id is null or t.status not in ('sent', 'cancelled'))";
/**
 * An order that was paid by card: paid now, or refunded in full after it was
 * paid (it has tickets: an order refunded before fulfilment, or our own
 * refund of an oversold order, never issued any). tickets_order_idx.
 */
const EVER_PAID = `o.total_cents > 0 and (o.status = 'paid'
  or (o.status = 'refunded' and exists (select 1 from public.tickets k where k.order_id = o.id)))`;
/** One of those refunded in full. */
const REFUNDED = "o.status = 'refunded'";
/** The year an event belongs to in the payouts report and statements: the calendar year of its end, in its own zone. */
export const EVENT_YEAR = "extract(year from e.ends_at at time zone e.time_zone)::int";

/**
 * Each event's money, as sums over `o` (public.orders, ever paid: EVER_PAID)
 * left-joined to `t` (private.order_transfers):
 * - before_refunds: the share of every order ever paid;
 * - refunded: the share of the orders refunded in full since;
 * - paid_out / pending / sent: the share of the orders still paid, by how it
 *   reaches the organiser (with the payment; waiting for its transfer;
 *   transferred), so before_refunds - refunded = paid_out + pending + sent,
 *   except for a transfer an admin cancelled to pay the organiser by hand
 *   (no Stripe transfer), which is in none of the three;
 * - absorbed_fees: the booking fee the organiser absorbed on paid orders
 *   (application fee less what the buyer paid of it: lib/server/handlers/orders.ts orderTotals);
 * - paid_at: the last transfer sent.
 * A partial refund leaves an order paid: it isn't subtracted anywhere.
 */
export const PAYOUT_SUMS = `coalesce(sum(${SHARE}), 0)::text as before_refunds,
                coalesce(sum(${SHARE}) filter (where ${REFUNDED}), 0)::text as refunded,
                coalesce(sum(${SHARE}) filter (where o.status = 'paid' and o.payout_method = 'destination'), 0)::text as paid_out,
                coalesce(sum(${SHARE}) filter (where o.status = 'paid' and ${PENDING}), 0)::text as pending,
                coalesce(sum(${SHARE}) filter (where o.status = 'paid' and o.payout_method = 'transfer'
                                                 and t.stripe_transfer_id is not null), 0)::text as sent,
                coalesce(sum(o.application_fee_cents - o.buyer_fee_cents) filter (where o.status = 'paid'), 0)::text as absorbed_fees,
                max(t.sent_at) filter (where t.stripe_transfer_id is not null) as paid_at`;

/** The join every payouts read sums over: the organiser's events ($1) and their orders ever paid. */
export const PAYOUT_FROM = `
       from public.events e
       join public.orders o on o.event_id = e.id and ${EVER_PAID}
       left join private.order_transfers t on t.order_id = o.id
      where e.organiser_id = $1`;

/** A row of PAYOUT_SUMS. */
export interface PayoutSumsRow {
  before_refunds: string;
  refunded: string;
  paid_out: string;
  pending: string;
  sent: string;
  absorbed_fees: string;
  paid_at: string | Date | null;
}

/** Per organiser account (take_rate_limit), as the dashboard summaries. */
export const PAYOUTS_LIMIT = { bucket: "organiser_payouts", hits: 60, window: "1 minute" } as const;

/** The calendar year now in the platform's zone (Melbourne): the payouts report's "this year". */
export async function currentYear(deps: Deps): Promise<number> {
  const [row] = await deps.db.query<{ year: number }>(`select extract(year from now() at time zone 'Australia/Melbourne')::int as year`);
  return row.year;
}

/**
 * GET /api/organisers/me/payouts?limit&cursor — the caller's own money, per
 * event with orders ever paid by card, newest end first, and totals over all
 * of them. `paidOutCents`: orders paid out with their payment (destination
 * charges); `pendingCents`: orders waiting for their transfer (due 48 hours
 * after the event ends); `sentCents`: transferred (a transfer that reached
 * Stripe after an admin cancelled the row counts: the organiser has it);
 * `beforeRefundsCents`, `refundedCents`, `absorbedFeesCents`, `paidAt`
 * (PAYOUT_SUMS). `year`: this calendar year's events (by their end, in their
 * own zone: EVENT_YEAR), paid out (with the payment or transferred), fees
 * absorbed and refunded; `statementYears`: every year with such an event,
 * newest first (GET …/payouts/statement.csv?year). 404 without an organiser
 * application (a pending or rejected one has no orders: empty). 429 past 60
 * requests a minute. Amounts are the organiser's share only. `private, no-store`.
 */
export const getMyPayouts: Handler = async (req, _params, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const organiser = await findOrganiserByOwner(deps.db, caller.userId);
  if (!organiser) throw new HttpError(404, "No organiser application found.");
  const [{ allowed }] = await deps.db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, $2, $3, $4::interval) as allowed`,
    [caller.userId, PAYOUTS_LIMIT.bucket, PAYOUTS_LIMIT.hits, PAYOUTS_LIMIT.window],
  );
  if (!allowed) {
    throw tooManyRequests("Too many requests. Wait a moment, then try again.", windowSeconds(PAYOUTS_LIMIT.window), undefined, {
      code: "rate_limited",
    });
  }
  const qs = new URL(req.url).searchParams;
  const limit = parseLimit(qs.get("limit"));
  const offset = decodeCursor(qs.get("cursor"));
  const year = await currentYear(deps);

  // One pass over the organiser's events: the totals, this year's and the years with a statement.
  const [totals] = await deps.db.query<
    PayoutSumsRow & { year_paid_out: string; year_absorbed_fees: string; year_refunded: string; years: number[] | null }
  >(
    `select ${PAYOUT_SUMS},
            coalesce(sum(${SHARE}) filter (where ${EVENT_YEAR} = $2 and o.status = 'paid'
              and (o.payout_method = 'destination' or t.stripe_transfer_id is not null)), 0)::text as year_paid_out,
            coalesce(sum(o.application_fee_cents - o.buyer_fee_cents)
              filter (where ${EVENT_YEAR} = $2 and o.status = 'paid'), 0)::text as year_absorbed_fees,
            coalesce(sum(${SHARE}) filter (where ${EVENT_YEAR} = $2 and ${REFUNDED}), 0)::text as year_refunded,
            array_agg(distinct ${EVENT_YEAR} order by ${EVENT_YEAR} desc) as years
     ${PAYOUT_FROM}`,
    [organiser.organiserId, year],
  );
  const rows = await deps.db.query<PayoutSumsRow & { id: string; title: string; ends_at: string | Date; due_at: string | Date }>(
    `select e.id, e.title, e.ends_at, ${PAYOUT_SUMS}, e.ends_at + $4::interval as due_at
     ${PAYOUT_FROM}
      group by e.id
      order by e.ends_at desc, e.id
      limit $2 offset $3`,
    [organiser.organiserId, limit + 1, offset, TRANSFER_DELAY],
  );
  const page = toPage(rows, offset, limit);
  const body: OrganiserPayouts = {
    delayedPayouts: deps.delayedPayouts(),
    payoutDelayHours: TRANSFER_DELAY_HOURS,
    totals: { paidOutCents: Number(totals.paid_out), pendingCents: Number(totals.pending), sentCents: Number(totals.sent) },
    year: {
      year,
      paidOutCents: Number(totals.year_paid_out),
      absorbedFeesCents: Number(totals.year_absorbed_fees),
      refundedCents: Number(totals.year_refunded),
    },
    statementYears: (totals.years ?? []).map(Number),
    items: page.items.map((row) => ({
      eventId: row.id,
      title: row.title,
      endsAt: new Date(row.ends_at).toISOString(),
      paidOutCents: Number(row.paid_out),
      pendingCents: Number(row.pending),
      sentCents: Number(row.sent),
      beforeRefundsCents: Number(row.before_refunds),
      refundedCents: Number(row.refunded),
      absorbedFeesCents: Number(row.absorbed_fees),
      ...(Number(row.pending) > 0 ? { dueAt: new Date(row.due_at).toISOString() } : {}),
      ...(row.paid_at ? { paidAt: new Date(row.paid_at).toISOString() } : {}),
    })),
    ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
  };
  return okPrivate(body);
};

/** Per organiser account (take_rate_limit): each statement reads every event of a year. */
export const STATEMENT_LIMIT = { bucket: "payout_statements", hits: 20, window: "1 hour" } as const;

/** The statement's columns, in order. */
export const STATEMENT_HEADER = ["Event", "Ended", "Status", "Gross", "Refunds", "Fees absorbed", "Amount", "Paid/Due date"];

/**
 * GET /api/organisers/me/payouts/statement.csv?year=YYYY — the caller's
 * statement for one calendar year (events by their end date in their own
 * zone, EVENT_YEAR), oldest end first, one row per event with orders ever
 * paid by card, then a Total row and a line saying partial refunds aren't
 * taken off: the event's title, the local date it ended,
 * Status (`Due` while a share is waiting for its transfer, with its due date;
 * `Refunded` when every order was refunded in full; otherwise `Paid`, dated by
 * the last transfer if there was one: shares paid with the payment, and ones
 * an admin paid by hand, have no date), Gross
 * (beforeRefundsCents), Refunds (refunded in full; partial refunds aren't
 * subtracted), Fees absorbed, Amount (paid out + sent + pending) and the date,
 * in dollars. Money and dates only, never buyer data. 400 fieldErrors.year
 * (not a year from 2000 to 2100); 401; 404 without an organiser application;
 * 429 past 20 an hour per account. `private, no-store`, as an attachment.
 */
export const getMyPayoutStatement: Handler = async (req, _params, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const organiser = await findOrganiserByOwner(deps.db, caller.userId);
  if (!organiser) throw new HttpError(404, "No organiser application found.");
  const raw = new URL(req.url).searchParams.get("year") ?? "";
  const year = /^\d{4}$/.test(raw) ? Number(raw) : NaN;
  if (!(year >= 2000 && year <= 2100)) fail({ year: "Choose a year, as four digits." });
  const [{ allowed }] = await deps.db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, $2, $3, $4::interval) as allowed`,
    [caller.userId, STATEMENT_LIMIT.bucket, STATEMENT_LIMIT.hits, STATEMENT_LIMIT.window],
  );
  if (!allowed) {
    throw tooManyRequests("Too many statements downloaded. Try again later.", windowSeconds(STATEMENT_LIMIT.window), undefined, {
      code: "rate_limited",
    });
  }

  const rows = await deps.db.query<PayoutSumsRow & { title: string; ended: string; due_on: string; paid_on: string | null }>(
    `select e.title, to_char(e.ends_at at time zone e.time_zone, 'YYYY-MM-DD') as ended,
            to_char((e.ends_at + $3::interval) at time zone e.time_zone, 'YYYY-MM-DD') as due_on,
            to_char(max(t.sent_at) filter (where t.stripe_transfer_id is not null) at time zone e.time_zone, 'YYYY-MM-DD') as paid_on,
            ${PAYOUT_SUMS}
     ${PAYOUT_FROM}
        and ${EVENT_YEAR} = $2
      group by e.id
      order by e.ends_at, e.id`,
    [organiser.organiserId, year, TRANSFER_DELAY],
  );
  const total = { gross: 0, refunded: 0, absorbed: 0, amount: 0 };
  const lines: CsvCell[][] = rows.map((row) => {
    const pending = Number(row.pending);
    const settled = Number(row.paid_out) + Number(row.sent);
    const amount = settled + pending;
    total.gross += Number(row.before_refunds);
    total.refunded += Number(row.refunded);
    total.absorbed += Number(row.absorbed_fees);
    total.amount += amount;
    const refundedInFull = Number(row.refunded) >= Number(row.before_refunds);
    const [status, date] = pending > 0 ? ["Due", row.due_on] : refundedInFull ? ["Refunded", null] : ["Paid", row.paid_on];
    return [
      row.title,
      row.ended,
      status,
      { cents: Number(row.before_refunds) },
      { cents: Number(row.refunded) },
      { cents: Number(row.absorbed_fees) },
      { cents: amount },
      date,
    ];
  });
  return csvResponse(`sheltuh-statement_${year}.csv`, [
    STATEMENT_HEADER,
    ...lines,
    ["Total", null, null, { cents: total.gross }, { cents: total.refunded }, { cents: total.absorbed }, { cents: total.amount }, null],
    [PARTIAL_REFUNDS_COPY],
  ]);
};

/** The default view of the admin list: what still needs sending or deciding. */
const OPEN_STATUSES: readonly TransferStatus[] = ["failed", "held", "retry", "sending"];

/**
 * GET /api/admin/transfers?status&limit&cursor — admin. Counts per status,
 * what the platform holds for organisers (`owedToOrganisersCents`), the last
 * run of the payouts cron, and a page of transfers: `status` is one of
 * TRANSFER_STATUSES or `open` (the default: failed, held, retry and sending,
 * oldest first); a single status lists newest first. 400 for another status.
 * `private, no-store`.
 */
export const adminListTransfers: Handler = async (req, _params, deps) => {
  await requireAdmin(req, deps.verifyAccessToken);
  const qs = new URL(req.url).searchParams;
  const requested = qs.get("status") ?? "open";
  if (requested !== "open" && !TRANSFER_STATUSES.includes(requested as TransferStatus)) {
    throw new HttpError(400, `status must be one of: open, ${TRANSFER_STATUSES.join(", ")}`);
  }
  const limit = parseLimit(qs.get("limit"));
  const offset = decodeCursor(qs.get("cursor"));

  const statuses = requested === "open" ? OPEN_STATUSES : [requested as TransferStatus];
  const rows = await deps.db.query(
    `${ADMIN_TRANSFER_SELECT}
      where t.status = any($1::text[])
      order by ${requested === "open" ? "t.created_at, t.id" : "t.created_at desc, t.id desc"}
      limit $2 offset $3`,
    [statuses, limit + 1, offset],
  );
  const countRows = await deps.db.query<{ status: TransferStatus; n: number }>(
    `select status, count(*)::int as n from private.order_transfers group by status`,
  );
  const [owed] = await deps.db.query<{ owed: string }>(
    `select coalesce(sum(${SHARE}), 0)::text as owed
       from public.orders o
       left join private.order_transfers t on t.order_id = o.id
      where o.payout_method = 'transfer' and o.status = 'paid' and (t.id is null or t.status not in ('sent', 'cancelled'))`,
  );
  const [run] = await deps.db.query<{ finished_at: string | Date; claimed: number; sent: number; retrying: number; failed: number }>(
    `select finished_at, claimed, sent, retrying, failed from private.cron_runs where name = 'payouts'`,
  );
  const page = toPage(rows.map(toAdminTransfer), offset, limit);
  const counts = Object.fromEntries(TRANSFER_STATUSES.map((s) => [s, countRows.find((r) => r.status === s)?.n ?? 0])) as Record<
    TransferStatus,
    number
  >;
  const body: AdminTransfersPage = {
    counts,
    owedToOrganisersCents: Number(owed.owed),
    ...(run
      ? { lastRun: { finishedAt: new Date(run.finished_at).toISOString(), claimed: run.claimed, sent: run.sent, retrying: run.retrying, failed: run.failed } }
      : {}),
    ...page,
  };
  return okPrivate(body);
};

/**
 * Before an admin cancels a transfer (so as to pay the organiser by hand), asks Stripe whether one already
 * exists for the order: a request that timed out, or a worker that died, may have been accepted by Stripe, and
 * cancelling then paying by hand would pay twice. A whole transfer for the organiser's share is recorded as sent
 * ("adopted": the same as the job does for an unknown outcome) and the cancel doesn't happen; the caller returns
 * it. Another transfer Stripe has for the order (another amount, reversed in part) is a 409 for a person to look
 * at; Stripe unreachable is a 503 and nothing is cancelled. Always asked, whatever the row's status or last
 * error: any row a worker has claimed may have reached Stripe. Returns true when the transfer was adopted.
 */
async function adoptTransferBeforeCancel(deps: Deps, transferId: string): Promise<boolean> {
  const [row] = await deps.db.query<{ order_id: string; destination_account_id: string; amount_cents: number; status: TransferStatus }>(
    `select order_id, destination_account_id, amount_cents, status from private.order_transfers where id = $1::bigint`,
    [transferId],
  );
  // Unknown, sent or cancelled: the database answers 404 or 409 below, with nothing to look up.
  if (!row || row.status === "sent" || row.status === "cancelled") return false;
  const reference = orderReference(row.order_id);
  let found;
  try {
    found = await lookupOrderTransfer(deps, {
      orderId: row.order_id,
      destination: row.destination_account_id,
      amountCents: row.amount_cents,
    });
  } catch (err) {
    console.error(`Cancelling the transfer for order ${reference}: Stripe couldn't be asked for an existing transfer (${stripeErrorLabel(err)}); nothing was cancelled.`);
    throw new HttpError(503, "Couldn't check Stripe for an existing transfer, so nothing was cancelled. Try again in a minute.", undefined, {
      code: "transfer_stripe_unavailable",
    });
  }
  if (found.kind === "none") return false;
  if (found.kind === "unclear") {
    throw new HttpError(
      409,
      "Stripe has a transfer for this order that doesn't match its share. Check it in Stripe before cancelling.",
      undefined,
      { code: "transfer_exists_in_stripe" },
    );
  }
  const [finished] = await deps.db.query<{ result: string; alert_queued: boolean }>(
    `select result, alert_queued from private.finish_order_transfer($1::bigint, null, 'sent', null, null, $2, false, false)`,
    [transferId, found.transferId],
  );
  if (finished?.alert_queued) sendOpsAlertsSoon(deps);
  if (finished?.result !== "sent") {
    // Another action got there first (a cancel by someone else, or a different transfer on record): nothing more is done here.
    throw new HttpError(409, "That action doesn't apply to the transfer's status.", undefined, { code: "transfer_state_conflict" });
  }
  console.warn(`Cancelling the transfer for order ${reference}: Stripe already has the transfer, so it was recorded as sent instead.`);
  return true;
}

/**
 * POST /api/admin/transfers/[transferId]/action {action} — admin: `retry` a
 * failed or waiting transfer, `release` a held one (both: due now, with a
 * fresh set of attempts, sent by the next run of GET /api/cron/payouts), or
 * `cancel` a held, waiting or failed one (never sent: pay the organiser by
 * hand, once Stripe has been asked and has no transfer for the order: if it has
 * one, that transfer is recorded as sent and returned instead of cancelling).
 * Returns the transfer. 400 `fieldErrors.action`; 404 unknown; 409
 * with a `code`: `transfer_in_progress` (a worker has it right now),
 * `transfer_state_conflict` (not in a status this action applies to, e.g.
 * already sent or cancelled), `transfer_not_payable` (the order was refunded
 * since: retry and release are refused; cancel it), `transfer_exists_in_stripe`
 * (cancel: Stripe has a transfer for the order that isn't its share). 503
 * `transfer_stripe_unavailable`: cancel couldn't ask Stripe, so nothing changed.
 */
export const adminTransferAction: Handler<{ transferId: string }> = async (req, { transferId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  if (!TRANSFER_ID.test(transferId)) throw new HttpError(404, TRANSFER_NOT_FOUND);
  const body = await readJson(req);
  if (typeof body.action !== "string" || !TRANSFER_ACTIONS.includes(body.action as TransferAction)) {
    fail({ action: `Action must be one of: ${TRANSFER_ACTIONS.join(", ")}.` });
  }
  if (body.action === "cancel" && (await adoptTransferBeforeCancel(deps, transferId))) {
    const [adopted] = await deps.db.query(`${ADMIN_TRANSFER_SELECT} where t.id = $1::bigint`, [transferId]);
    return okPrivate(toAdminTransfer(adopted));
  }
  const [row] = await deps.db.query<{ result: string }>(
    `select result from private.admin_transfer_action($1::bigint, $2, $3::uuid)`,
    [transferId, body.action, admin.userId],
  );
  switch (row.result) {
    case "ok":
      break;
    case "not_found":
      throw new HttpError(404, TRANSFER_NOT_FOUND);
    case "in_progress":
      throw new HttpError(409, "That transfer is being sent right now. Try again in a minute.", undefined, {
        code: "transfer_in_progress",
      });
    case "conflict":
      throw new HttpError(409, "That action doesn't apply to the transfer's status.", undefined, {
        code: "transfer_state_conflict",
      });
    case "not_payable":
      throw new HttpError(409, "The order was refunded, so its transfer can't be sent. Cancel it instead.", undefined, {
        code: "transfer_not_payable",
      });
    default:
      throw new Error(`Unexpected admin_transfer_action result: ${row.result}`);
  }
  const [updated] = await deps.db.query(`${ADMIN_TRANSFER_SELECT} where t.id = $1::bigint`, [transferId]);
  return okPrivate(toAdminTransfer(updated));
};
