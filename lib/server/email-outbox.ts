import { createHash, randomBytes } from "node:crypto";
import { HOST_REPLY_DAYS } from "@/lib/account-deletion";
import type { EmailOutboxKind, PaymentExceptionKind } from "@/lib/api/types";
import { TICKET_TRANSFER_RULES } from "@/lib/ticket-transfer-rules";
import { formatAudExact } from "@/lib/format";
import type { StateCode } from "@/lib/time-zones";
import { EVENT_CATEGORIES } from "@/lib/types";
import { describeTicketHost } from "@/lib/ticketing";
import {
  buildAccountDeletionRequestEmail,
  buildEventPublishedEmail,
  buildEventReviewEmail,
  buildOrganiserJoinedEmail,
  buildOrganiserReviewEmail,
} from "./admin-review-email";
import { PG_UNDEFINED_FUNCTION, pgErrorCode } from "./db";
import type { Deps } from "./deps";
import { messageNeverSent, type EmailMessage } from "./email";
import { isPlainEmailAddress, maskEmail, redactForLog } from "./email-address";
import { buildEventReminderEmail, reminderDaysAway } from "./event-reminder-email";
import { buildFollowerNewEventsEmail, FOLLOWER_EMAIL_MAX_ALSO_FOLLOWING, FOLLOWER_EMAIL_MAX_EVENTS, followerUnsubscribeLink } from "./follower-email";
import { findEventById } from "./handlers/event-queries";
import { buildHolderMessageEmail } from "./holder-message-email";
import { CHECKOUT_LIMITS } from "./checkout-attempts";
import { buildAccountDeletedEmail } from "./account-deleted-email";
import { buildMemberWelcomeEmail, buildOrganiserNextStepsEmail, buildOrganiserWelcomeEmail } from "./onboarding-email";
import { buildCheckoutSurgeAlertEmail, buildOpsAlertEmail } from "./ops-alert-email";
import { buildHostSaleEmail } from "./host-sale-email";
import {
  HOST_SALE_EMAILS_DAILY,
  HOST_SALE_LIMITS,
  mergeSaleLines,
  queueOrderSale,
  returnSaleAllowance,
  type SaleAllowance,
  takeSaleAllowance,
} from "./host-sales";
import { changeLogMissing } from "./order-email-view";
import { orderReference } from "./order-reference";
import { buildOrderNotReservedEmail } from "./order-refund-email";
import { EVENT_SELECT, ORDER_SELECT, paymentExceptionDetails, paymentExceptionUrgent, toEvent, toOrder } from "./records";
import { raiseOpsNotice } from "./ops-notice";
import { buildTicketEmail } from "./ticket-email";
import {
  buildTransferAcceptedEmail,
  buildTransferBackEmail,
  buildTransferOfferEmail,
  buildTransferTicketEmail,
} from "./ticket-transfer-email";
import { hashTransferToken, newTransferToken } from "./transfer-token";
import type { OrderLineItem, OrderRecord, TicketSeat } from "./types";
import { buildWaitlistAvailableEmail, waitlistEventLink, waitlistLeaveLink } from "./waitlist-email";

/**
 * The transactional email outbox (supabase/migrations/20261014000000_email_outbox.sql,
 * 20261024000000_waitlist.sql, 20261024000200_organiser_follows.sql,
 * 20261107000000_admin_review_emails.sql, 20261109000200_payment_reconciliation.sql,
 * 20261109000400_checkout_attempts.sql, 20261111000000_event_publish_now.sql,
 * 20261111000500_organiser_invite_links.sql, 20261111000700_onboarding_emails.sql,
 * 20261118000000_event_reminders.sql, 20261118000100_ticket_holder_messages.sql,
 * 20261203000000_ticket_transfers.sql, 20261227000000_host_sale_emails.sql,
 * 20261227000100_host_sales.sql).
 * The kinds of job:
 * - `ticket_email`: private.fulfil_order queues one when an order becomes paid.
 *   For a paid order that couldn't be fulfilled, queueNotReservedEmail queues
 *   it instead, and it says so (./order-refund-email.ts).
 * - `waitlist_available`: private.notify_waitlist queues one per person told
 *   that tickets are available again (docs/architecture.md, "Waitlist").
 * - `organiser_new_events`: private.notify_followers queues one per follower
 *   (with notifications on) when an organiser they follow publishes a new
 *   event, at most one a day each (docs/architecture.md, "Following organisers").
 * - `event_review` / `organiser_review`: queued (by database triggers) when an
 *   event is submitted for review or an organiser application is made or
 *   resubmitted; one email to each admin (docs/architecture.md, "Admin review emails").
 * - `event_published`: private.publish_event queues one when an approved
 *   organiser's event goes live without review; one email to each admin, the
 *   same way. Only leased when asked for by kind (a previous release, which
 *   can't send it, never takes one).
 * - `organiser_joined`: private.join_with_organiser_invite_link queues one
 *   when an organiser link makes (or approves) an organiser; one email to
 *   each admin, the same way, and likewise only leased by kind
 *   (docs/architecture.md, "Organiser links").
 * - `onboarding`: a welcome to a new member, a welcome to a new organiser and
 *   an organiser's "next steps" after approval (queued by the cron route's
 *   private.queue_member_welcomes and by triggers on public.organisers); one
 *   email, to the account's own address, at most once per account and kind.
 *   Only leased when asked for by kind, and drained after the other
 *   original kinds (docs/architecture.md, "Onboarding emails").
 * - `event_reminder`: the cron route's private.queue_event_reminders queues
 *   one per ticket holder per event, once the event is today or tomorrow in
 *   its own time zone; one email to the buyer's address, never twice for an
 *   event. Only leased when asked for by kind, and drained last, within a
 *   sub-budget shared with holder messages (BULK_SHARE_OF_DRAIN;
 *   docs/architecture.md, "Event reminders").
 * - `holder_message`: private.send_holder_message queues one per address
 *   when an organiser messages their event's ticket holders; one email each,
 *   sent by Sheltüh with no Reply-To. Leased by kind only, like the reminder
 *   (docs/architecture.md, "Messages to ticket holders").
 * - `account_deletion_request`: private.request_account_deletion queues one
 *   when a host asks for their account to be deleted (not within 24 hours of
 *   that account cancelling one, and at most 20 a day in all); one email to
 *   each admin, the same way, and only leased by kind (docs/architecture.md,
 *   "Account deletion", "Host requests").
 * - `account_deleted`: private.delete_account queues one, in the deletion's
 *   own transaction, for an account with a confirmed address; one short note
 *   to that address, which the job itself carries (the account is gone) and
 *   which is cleared once the note is sent. Leased by kind only
 *   (docs/architecture.md, "Account deletion").
 * - `host_sale`: private.queue_host_sale_emails queues one per event whose
 *   sales the host hasn't been told about; one email to the host, covering
 *   every sale by then, sent after the buyers' emails. Leased by kind
 *   only (docs/architecture.md, "Sale emails").
 * - `ops_alert`: private.raise_payment_exception queues one when a payment
 *   exception is opened or reopened (at most 20 a day), and
 *   private.queue_checkout_surge_alert one when an event's paid checkouts
 *   cross the alert-only circuit breaker (at most one per event per window,
 *   10 a day), sent to OPS_ALERT_EMAIL (docs/architecture.md, "Refunds made
 *   in Stripe", "Checkout idempotency").
 * This module delivers them: once straight after the response (Deps.defer)
 * and then from the cron route until it's sent or has failed 6 times. The
 * cron route is called by Vercel Cron (daily on Hobby, every 5 minutes on
 * Pro) and, on Hobby, by Supabase Cron every 5 minutes once the owner has
 * scheduled it (docs/supabase-setup.md §3).
 * Delivery is at-least-once: a worker that dies between SMTP accepting the
 * message and recording it leaves a lease that expires, and the job is sent
 * again. A mail failure never touches the order or the waitlist entry.
 */

export type EmailJobKind = EmailOutboxKind;

/**
 * Delays after the 1st … 5th failed attempt: 1 min, 5 min, 30 min, 2 h, 6 h.
 * A delay is the earliest the next attempt can run: the job is then sent by
 * the next run of the cron route. With a runner every 5 minutes (Supabase
 * Cron, or Vercel Cron on Pro), the 2nd attempt runs within about 6 minutes
 * of the first failure, the 3rd within about 17, and the 6th and last 7 to 11
 * hours after it. With only the daily Vercel Cron (Hobby), each retry waits
 * for the next daily run.
 */
export const EMAIL_RETRY_DELAYS_SECONDS = [60, 300, 1800, 7200, 21600] as const;
/** The 6th failure is final: the job is `failed` and waits for an admin resend. */
export const MAX_EMAIL_ATTEMPTS = 6;
/** How long a worker holds a job. Comfortably more than one SMTP send (lib/server/email.ts timeouts). */
export const EMAIL_LEASE = "2 minutes";
/** EMAIL_LEASE in milliseconds. */
export const EMAIL_LEASE_MS = 2 * 60_000;
/**
 * A review job sends to its admins one at a time, all on one lease. Before
 * each send it stops (a non-permanent failure: retried later, skipping the
 * admins who already have it) once less than this is left of the lease, so a
 * slow SMTP server can't outlive the lease and have another worker send the
 * same email again. More than one send's worst case (lib/server/email.ts:
 * 10 s connection + 10 s greeting + 30 s socket timeouts).
 */
export const REVIEW_SEND_LEASE_MARGIN_MS = 60_000;
/**
 * Jobs leased at a time. One: a job is leased just before it's sent, so even
 * a send that runs into every SMTP timeout ends well inside its lease, and a
 * second worker never takes over a job that's still being sent.
 */
const CLAIM_BATCH = 1;
/**
 * A drain stops claiming jobs after this long. The cron route's maxDuration
 * is 60 s, and a job claimed just before the deadline still has to be sent:
 * usually a second or two, and at worst SMTP's connection (10 s) and greeting
 * (10 s) timeouts. An invocation cut off anyway leaves its lease to expire and
 * the job is sent again (at-least-once).
 */
export const DRAIN_BUDGET_MS = 30_000;

/**
 * Seconds to wait before the next attempt, after `attempts` attempts have
 * failed; null when that was the last one. ±20% jitter so a burst of failures
 * (an SMTP outage) doesn't come back in lockstep.
 */
export function retryDelaySeconds(attempts: number, random: () => number = Math.random): number | null {
  if (attempts < 1 || attempts >= MAX_EMAIL_ATTEMPTS) return null;
  const base = EMAIL_RETRY_DELAYS_SECONDS[Math.min(attempts, EMAIL_RETRY_DELAYS_SECONDS.length) - 1];
  return Math.round(base * (0.8 + random() * 0.4));
}

interface ClaimedJob {
  job_id: string | number;
  job_kind: EmailJobKind;
  job_order_id: string | null;
  job_waitlist_entry_id: string | null;
  job_follow_id: string | null;
  job_event_id: string | null;
  job_organiser_id: string | null;
  job_lease_token: string;
  job_attempts: number;
}

export interface DrainSummary {
  claimed: number;
  sent: number;
  retrying: number;
  failed: number;
}

/**
 * `skipped`: nothing went wrong, there was just nothing to send any more
 * (e.g. the person left the waitlist). Recorded as failed, never retried.
 */
type Outcome =
  | { sent: true }
  | {
      sent: false;
      error: string;
      permanent: boolean;
      skipped?: boolean;
      /** Put the job back this many seconds without using one of its attempts (a platform cap, not a failure). */
      deferSeconds?: number;
    };

/**
 * Whether `job` is still this worker's to send (its lease held and in date)
 * and its order still paid with `to` as its address: read straight before the
 * mail provider is called. An email change (private.change_order_email) takes
 * the job's lease and changes the address in one transaction, so a worker
 * that read the old address before that committed finds out here and sends
 * nothing; the job, pending again, then goes to the new address. What's left
 * is the moment between this read and the provider accepting the message: a
 * change committed then can't stop it (the in-flight case, as for a message
 * the provider already has). One primary-key read of each. `statuses`: the
 * order's, for the message that isn't its tickets (deliverNotReservedEmail).
 */
async function stillToSend(deps: Deps, job: ClaimedJob, to: string, statuses: readonly string[] = ["paid"]): Promise<boolean> {
  const [row] = await deps.db.query<{ ok: boolean }>(
    `select exists (
       select 1 from private.email_outbox j join public.orders o on o.id = j.order_id
        where j.id = $1::bigint and j.status = 'sending' and j.lease_token = $2::uuid
          and j.lease_expires_at > clock_timestamp() and o.status::text = any($4::text[]) and o.buyer_email = $3) as ok`,
    [String(job.job_id), job.job_lease_token, to, statuses],
  );
  return row?.ok === true;
}

/** Said (and logged) when stillToSend says no: no address, no order id. */
export const TICKET_EMAIL_TAKEN_BACK = "the job was taken back or the order's email changed before sending; not sent";
/**
 * How long a ticket email that stillToSend held back waits before it's tried
 * again. Nothing reached the mail provider, so it doesn't use up an attempt
 * (deferSeconds): even on its last attempt (a lease that ran out before the
 * check), it stays pending for a later drain rather than failing for good.
 * After an email change the job is pending again already (the worker's
 * finish is lease_lost), and this isn't used.
 */
export const TICKET_EMAIL_TAKEN_BACK_RETRY_SECONDS = 60;

/**
 * The buyer's name for the ticket email of an order with several tickets
 * (it names them on their own ticket: the name they gave at checkout, if
 * any). The ticket page's rule (withBuyerName, ./handlers/orders.ts): never
 * once support has changed the order's email, since the new address may not
 * be the buyer's. A deploy ahead of the change log's migration: no name.
 */
async function ticketEmailBuyerName(deps: Deps, orderId: string): Promise<string | null> {
  try {
    const [row] = await deps.db.query<{ buyer_name: string | null; by_support: boolean }>(
      `select o.buyer_name,
              exists (select 1 from private.order_email_changes c where c.order_id = o.id and c.changed_by = 'admin') as by_support
         from public.orders o where o.id = $1`,
      [orderId],
    );
    return row && !row.by_support ? row.buyer_name : null;
  } catch (err) {
    if (await changeLogMissing(deps.db, err)) return null;
    throw err;
  }
}

/**
 * The order's one email when it was paid for but nothing could be issued
 * (buildOrderNotReservedEmail). Not for a paid order refunded since: it had
 * its tickets (their rows are kept).
 */
async function deliverNotReservedEmail(deps: Deps, job: ClaimedJob, order: OrderRecord): Promise<Outcome> {
  const [issued] = await deps.db.query(`select 1 from public.tickets where order_id = $1 limit 1`, [order.orderId]);
  if (issued) return { sent: false, error: "the order isn't paid", permanent: true };
  if (!order.buyerEmail) return { sent: false, error: "the order has no email address", permanent: true };
  const event = await findEventById(deps.db, order.eventId, { log: false });
  const message = buildOrderNotReservedEmail(order.buyerEmail, order, event, deps.siteUrl());
  if (!(await stillToSend(deps, job, message.to, ["oversold_refund_required", "refunded"]))) {
    return { sent: false, error: TICKET_EMAIL_TAKEN_BACK, permanent: false, deferSeconds: TICKET_EMAIL_TAKEN_BACK_RETRY_SECONDS };
  }
  await deps.sendEmail(message);
  return { sent: true };
}

/**
 * Queues the buyer's "couldn't reserve your tickets" email for an order that
 * was charged but not fulfilled, and sends it after the response: once,
 * however often its event is redelivered (one ticket_email per order). The
 * refund goes ahead whether or not this works.
 */
export async function queueNotReservedEmail(deps: Deps, orderId: string): Promise<void> {
  try {
    const queued = await deps.db.query(
      `insert into private.email_outbox (kind, order_id)
       select 'ticket_email', o.id from public.orders o
        where o.id = $1 and o.status = 'oversold_refund_required' and o.buyer_email is not null
       on conflict (order_id, kind) do nothing
       returning id`,
      [orderId],
    );
    if (queued.length > 0) sendTicketEmailSoon(deps, orderId);
  } catch (err) {
    const why = err instanceof Error ? redactForLog(err.message) : "unknown error";
    console.error(`Order ${orderReference(orderId)}: the email about its refund couldn't be queued: ${why}`);
  }
}

/** Builds and sends one order's ticket email (`job`'s), only while stillToSend. Never throws. */
async function deliverTicketEmail(deps: Deps, job: ClaimedJob, orderId: string): Promise<Outcome> {
  try {
    const [row] = await deps.db.query(`${ORDER_SELECT} where o.id = $1`, [orderId]);
    const order = row ? toOrder(row) : undefined;
    if (order?.status === "oversold_refund_required" || order?.status === "refunded") return await deliverNotReservedEmail(deps, job, order);
    // Not something to retry: nothing will change by itself.
    if (!order || order.status !== "paid") return { sent: false, error: "the order isn't paid", permanent: true };
    if (!order.buyerEmail) return { sent: false, error: "the order has no email address", permanent: true };
    const event = await findEventById(deps.db, order.eventId, { log: false });
    if (!event) return { sent: false, error: "the event no longer exists", permanent: true };
    // Which wallets' passes are on, for the per-ticket "Add to … Wallet" links (neither call throws: off is undefined).
    const wallet = { google: !!deps.googleWallet(), apple: !!(await deps.appleWallet()) };
    const buyerName = order.tickets.length > 1 ? await ticketEmailBuyerName(deps, orderId) : null;
    const message = buildTicketEmail(order, event, deps.siteUrl(), new Date(), wallet, { buyerName });
    // Retried later if it's still due: the job is pending again after a change, and goes to the new address then.
    if (!(await stillToSend(deps, job, message.to))) {
      return { sent: false, error: TICKET_EMAIL_TAKEN_BACK, permanent: false, deferSeconds: TICKET_EMAIL_TAKEN_BACK_RETRY_SECONDS };
    }
    await deps.sendEmail(message);
    return { sent: true };
  } catch (err) {
    return { sent: false, error: redactForLog(err instanceof Error ? err.message : "unknown error"), permanent: false };
  }
}

const skip = (error: string): Outcome => ({ sent: false, error, permanent: true, skipped: true });

/** The transfer kinds (private.email_outbox's transfer_* jobs: docs/architecture.md, "Ticket transfers"). */
export const TICKET_TRANSFER_EMAIL_KINDS = [
  "transfer_offer",
  "transfer_accepted",
  "transfer_declined",
  "transfer_expired",
  "transfer_ticket",
] as const satisfies readonly EmailJobKind[];
type TransferKind = (typeof TICKET_TRANSFER_EMAIL_KINDS)[number];

function isTransferKind(kind: EmailJobKind): kind is TransferKind {
  return (TICKET_TRANSFER_EMAIL_KINDS as readonly string[]).includes(kind);
}

/** Transfer jobs sent straight after a send, accept or decline, per kind (the cron sends anything left). */
export const TICKET_TRANSFER_DRAIN_MAX_JOBS = 5;

/**
 * Queues a run over due transfer emails for straight after the response:
 * each kind in turn, all five sharing one DRAIN_BUDGET_MS (as
 * sendPublishEmailsSoon), so the routes' maxDuration (60 s) covers the whole
 * run and a send can't be cut off midway and sent again by the cron. Cheap
 * when there are none.
 */
export function sendTicketTransferEmailsSoon(deps: Deps): void {
  deps.defer(async () => {
    const deadline = Date.now() + DRAIN_BUDGET_MS;
    for (const kind of TICKET_TRANSFER_EMAIL_KINDS) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      await drainEmailOutbox(deps, { kind, maxJobs: TICKET_TRANSFER_DRAIN_MAX_JOBS, budgetMs: left });
    }
  });
}

/**
 * The state each kind is sent in, as SQL over `x` (the transfer), `o` (its
 * order), `e` (its event) and `f` (the holding a holder's re-send came from),
 * with $3 the address it goes to and $4 the cut-off: checked when the job is
 * read and again straight before the mail provider is called
 * (stillToSendTransfer), so an offer cancelled, declined, accepted or expired
 * meanwhile, a refund, an email change, or (declined and expired) the
 * ticket no longer being the sender's or sent again since holds it back.
 */
/**
 * The sender still holds the ticket the transfer was about, as SQL over the
 * same aliases: the order is paid and nobody else holds the ticket now (no
 * current holding but the sender's own, which for a holder's re-send must
 * still be current). A declined or expired notice says "Your QR code still
 * works" and offers to send it again, so it goes out only while that's true:
 * a delayed or retried one isn't sent once the ticket was sent again and
 * accepted, or the order refunded. Neither ever turns back, so the job is
 * skipped. The lookup uses ticket_transfers_one_holding.
 */
const SENDER_STILL_HOLDS = `o.status = 'paid' and (x.from_transfer_id is null or f.superseded_at is null)
  and not exists (select 1 from private.ticket_transfers h
                   where h.ticket_code = x.ticket_code and h.status = 'accepted' and h.superseded_at is null
                     and h.id is distinct from x.from_transfer_id)`;

/**
 * No later offer of the same ticket: once the sender has sent it again (a
 * send that expired this overdue offer in the same transaction included), a
 * declined or expired notice's "send it to someone else" is out of date and
 * the sender already knows it came back, so it isn't sent. The lookup uses
 * ticket_transfers_ticket_idx (ticket_code, created_at).
 */
const NOT_SENT_SINCE = `not exists (select 1 from private.ticket_transfers l
                   where l.ticket_code = x.ticket_code and l.created_at > x.created_at)`;

const TRANSFER_SEND_STATE: Record<TransferKind, string> = {
  transfer_offer: `x.status = 'pending' and x.expires_at > clock_timestamp() and o.status = 'paid' and e.status = 'published'
                   and clock_timestamp() < e.starts_at - $4::interval and x.recipient_email = $3`,
  transfer_accepted: `x.status = 'accepted' and $3 = (case when x.sender_kind = 'buyer' then o.buyer_email else f.accepted_email end)`,
  transfer_declined: `x.status = 'declined' and $3 = (case when x.sender_kind = 'buyer' then o.buyer_email else f.accepted_email end)
                      and ${SENDER_STILL_HOLDS} and ${NOT_SENT_SINCE}`,
  transfer_expired: `x.status = 'expired' and $3 = (case when x.sender_kind = 'buyer' then o.buyer_email else f.accepted_email end)
                     and ${SENDER_STILL_HOLDS} and ${NOT_SENT_SINCE}`,
  transfer_ticket: `x.status = 'accepted' and x.superseded_at is null and o.status = 'paid' and x.accepted_email = $3`,
};

/** Whether `job` is still this worker's (its lease held and in date) and its transfer still in its kind's state for `to`. */
async function stillToSendTransfer(deps: Deps, job: ClaimedJob, kind: TransferKind, to: string): Promise<boolean> {
  const [row] = await deps.db.query<{ ok: boolean }>(
    `select exists (
       select 1 from private.email_outbox j
         join private.ticket_transfers x on x.id = j.ticket_transfer_id
         join public.orders o on o.id = x.order_id
         join public.events e on e.id = x.event_id
         left join private.ticket_transfers f on f.id = x.from_transfer_id
        where j.id = $1::bigint and j.status = 'sending' and j.lease_token = $2::uuid
          and j.lease_expires_at > clock_timestamp() and ${TRANSFER_SEND_STATE[kind]}) as ok`,
    // The cut-off ($4) only where the offer's state uses it: an unused parameter has no type.
    [String(job.job_id), job.job_lease_token, to, ...(kind === "transfer_offer" ? [TICKET_TRANSFER_RULES.cutoffBeforeStart] : [])],
  );
  return row?.ok === true;
}

type TransferJobRow = {
  transfer_id: string;
  status: string;
  sender_kind: "buyer" | "holder";
  from_transfer_id: string | null;
  sender_name: string;
  recipient_name: string;
  recipient_email: string;
  holder_name: string | null;
  accepted_email: string | null;
  issued_code: string | null;
  current: boolean;
  unexpired: boolean;
  offer_hours: number;
  closed: boolean;
  sender_holds: boolean;
  not_sent_since: boolean;
  checked_in: boolean;
  order_id: string;
  event_id: string;
  order_status: string;
  buyer_email: string | null;
  from_accepted_email: string | null;
  ticket_type_name: string;
  group_size: number | null;
  type_index: number;
  ticket_number: number;
  ticket_count: number;
  seat_section: string | null;
  seat_row: string | null;
  seat_label: string | null;
  seat_kind: TicketSeat["kind"] | null;
};

/**
 * Builds and sends one ticket transfer email (`job`'s), read by the job's id.
 * Skipped (permanently: nothing will change by itself) when the transfer is
 * no longer in its kind's state (TRANSFER_SEND_STATE), a declined or expired
 * notice's ticket is no longer the sender's or was sent again since
 * (SENDER_STILL_HOLDS, NOT_SENT_SINCE), or the address isn't a plain one. The
 * offer's link token is minted per attempt (its hash stored first, so the
 * link works the moment the email lands; earlier copies' links stay valid),
 * and only by an insert that itself checks the offer still open. Never
 * logs an address, a name, a token or a code. Never throws.
 */
async function deliverTicketTransferEmail(deps: Deps, job: ClaimedJob, kind: TransferKind): Promise<Outcome> {
  try {
    const cutoff = TICKET_TRANSFER_RULES.cutoffBeforeStart;
    const [row] = await deps.db.query<TransferJobRow>(
      `select x.id::text as transfer_id, x.status, x.sender_kind, x.from_transfer_id::text as from_transfer_id,
              x.sender_name, x.recipient_name, x.recipient_email, x.holder_name, x.accepted_email, x.issued_code,
              x.superseded_at is null as current, x.expires_at > now() as unexpired,
              floor(extract(epoch from (x.expires_at - x.created_at)) / 3600)::int as offer_hours,
              now() >= e.starts_at - $2::interval as closed,
              ${SENDER_STILL_HOLDS} as sender_holds, ${NOT_SENT_SINCE} as not_sent_since,
              t.checked_in_at is not null as checked_in,
              x.order_id, x.event_id::text as event_id, o.status::text as order_status, o.buyer_email,
              f.accepted_email as from_accepted_email,
              t.ticket_type_name, t.group_size,
              (select count(*)::int from public.tickets t2
                where t2.order_id = t.order_id and t2.ticket_type_id = t.ticket_type_id and t2.code < t.code) as type_index,
              (select count(*)::int from public.tickets t2
                where t2.order_id = t.order_id and (t2.ticket_type_id, t2.code) <= (t.ticket_type_id, t.code)) as ticket_number,
              (select count(*)::int from public.tickets t2 where t2.order_id = t.order_id) as ticket_count,
              s.section_label as seat_section, s.row_label as seat_row, s.seat_label, s.kind as seat_kind
         from private.email_outbox j
         join private.ticket_transfers x on x.id = j.ticket_transfer_id
         join public.tickets t on t.code = x.ticket_code
         join public.orders o on o.id = x.order_id
         join public.events e on e.id = x.event_id
         left join public.event_seats s on s.event_id = t.event_id and s.id = t.seat_id
         left join private.ticket_transfers f on f.id = x.from_transfer_id
        where j.id = $1::bigint`,
      [String(job.job_id), cutoff],
    );
    if (!row) return skip("the ticket transfer no longer exists");
    const event = await findEventById(deps.db, row.event_id, { log: false });
    if (!event) return skip("the event no longer exists");
    const siteUrl = deps.siteUrl();
    const ticket = {
      typeName: row.ticket_type_name,
      ...(typeof row.group_size === "number" && row.group_size >= 2
        ? { group: { position: (row.type_index % row.group_size) + 1, size: row.group_size } }
        : {}),
      ...(row.seat_section !== null && row.seat_label !== null
        ? { seat: { section: row.seat_section, row: row.seat_row ?? "", seat: row.seat_label, kind: row.seat_kind ?? ("standard" as const) } }
        : {}),
    };
    const senderAddress = row.sender_kind === "buyer" ? row.buyer_email : row.from_accepted_email;
    let to: string | null;
    switch (kind) {
      case "transfer_offer":
        if (row.status !== "pending" || !row.unexpired || row.closed) return skip("the offer isn't open any more");
        if (row.order_status !== "paid" || event.status !== "published") return skip("the ticket can't be sent any more");
        to = row.recipient_email;
        break;
      case "transfer_ticket":
        if (row.status !== "accepted" || !row.current || row.order_status !== "paid") return skip("the ticket isn't theirs any more");
        to = row.accepted_email;
        break;
      default:
        if (row.status !== (kind === "transfer_accepted" ? "accepted" : kind === "transfer_declined" ? "declined" : "expired")) {
          return skip("the transfer isn't in that state");
        }
        if (kind !== "transfer_accepted" && !row.sender_holds) return skip("the ticket isn't the sender's any more");
        if (kind !== "transfer_accepted" && !row.not_sent_since) return skip("the ticket was sent again since");
        to = senderAddress;
    }
    if (!to || !isPlainEmailAddress(to)) return skip("no usable email address");
    if (!(await stillToSendTransfer(deps, job, kind, to))) {
      return { sent: false, error: TICKET_EMAIL_TAKEN_BACK, permanent: false, deferSeconds: TICKET_EMAIL_TAKEN_BACK_RETRY_SECONDS };
    }

    let message: EmailMessage;
    switch (kind) {
      case "transfer_offer": {
        const token = newTransferToken();
        // Only while the offer is still open (the offer's own send state, read in the insert): no token for a closed one.
        const minted = await deps.db.query<{ ok: number }>(
          `insert into private.ticket_transfer_tokens (token_hash, transfer_id)
           select $1, x.id
             from private.ticket_transfers x
             join public.orders o on o.id = x.order_id
             join public.events e on e.id = x.event_id
            where x.id = $2::uuid and ${TRANSFER_SEND_STATE.transfer_offer}
           returning 1 as ok`,
          [hashTransferToken(token), row.transfer_id, to, cutoff],
        );
        if (minted.length === 0) return skip("the offer isn't open any more");
        message = buildTransferOfferEmail({ to, siteUrl, token, senderName: row.sender_name, recipientName: row.recipient_name, event, ticket });
        break;
      }
      case "transfer_ticket":
        message = buildTransferTicketEmail({
          to,
          siteUrl,
          transferId: row.transfer_id,
          senderName: row.sender_name,
          code: row.issued_code ?? "",
          ...(row.holder_name ? { holderName: row.holder_name } : {}),
          event,
          ticket,
        });
        break;
      case "transfer_accepted":
        message = buildTransferAcceptedEmail({
          to,
          siteUrl,
          orderId: row.order_id,
          senderKind: row.sender_kind,
          fromTransferId: row.from_transfer_id,
          holderName: row.holder_name ?? "",
          recipientEmail: row.recipient_email,
          acceptedEmail: row.accepted_email ?? "",
          maskedAcceptedEmail: maskEmail(row.accepted_email ?? ""),
          ticketNumber: row.ticket_number,
          ticketCount: row.ticket_count,
          event,
        });
        break;
      default:
        message = buildTransferBackEmail(kind, {
          to,
          siteUrl,
          orderId: row.order_id,
          senderKind: row.sender_kind,
          fromTransferId: row.from_transfer_id,
          recipientName: row.recipient_name,
          ticketNumber: row.ticket_number,
          ticketCount: row.ticket_count,
          offerHours: Number(row.offer_hours),
          event,
          closed: row.closed,
          checkedIn: row.checked_in,
        });
    }
    // Checked again straight before the provider: the offer may have been cancelled or taken while it was built.
    if (!(await stillToSendTransfer(deps, job, kind, to))) {
      return { sent: false, error: TICKET_EMAIL_TAKEN_BACK, permanent: false, deferSeconds: TICKET_EMAIL_TAKEN_BACK_RETRY_SECONDS };
    }
    await deps.sendEmail(message);
    return { sent: true };
  } catch (err) {
    return { sent: false, error: redactForLog(err instanceof Error ? err.message : "unknown error"), permanent: false };
  }
}

/** Organiser onboarding emails (welcome, next steps) sent a day, platform-wide: private.take_platform_rate_limit's bucket and cap. */
export const ONBOARDING_ORGANISER_DAILY = { bucket: "onboarding_organiser_emails_daily", limit: 200 } as const;
/** How long a job over that cap waits before it tries again. */
export const ONBOARDING_CAP_DEFER_SECONDS = 3600;

/** Event reminders sent a day, platform-wide: private.take_platform_rate_limit's bucket and cap. */
export const EVENT_REMINDERS_DAILY = { bucket: "event_reminders_daily", limit: 800 } as const;
/** Organiser messages to ticket holders sent a day, platform-wide: the bucket and cap. */
export const HOLDER_MESSAGES_DAILY = { bucket: "holder_messages_daily", limit: 600 } as const;
/** How long a reminder or message over its cap waits before it tries again. */
export const SEND_CAP_DEFER_SECONDS = 3600;
/** A reminder whose event was moved to after tomorrow waits this long before it is looked at again. */
export const REMINDER_NOT_YET_DEFER_SECONDS = 6 * 3600;
/** A reminder is skipped, not sent, if its event is further off than this (it was moved later since the job was queued). */
const REMINDER_MAX_LEAD = "50 hours";

/**
 * Builds and sends one "tickets are available again" email, with a fresh
 * leave link (its token's hash stored first, so the link works as soon as the
 * email lands; one per attempt, each valid until the entry is deleted).
 * Skipped, not retried, if the person has left the list, or the event is no
 * longer open or has sold out again since the job was queued. Never throws.
 */
async function deliverWaitlistEmail(deps: Deps, entryId: string): Promise<Outcome> {
  try {
    const [entry] = await deps.db.query<{ event_id: string; email: string; on_list: boolean }>(
      `select w.event_id, w.email, w.confirmed_at is not null and w.unsubscribed_at is null as on_list
         from private.event_waitlist w where w.id = $1`,
      [entryId],
    );
    if (!entry) return skip("the waitlist entry no longer exists");
    if (!entry.on_list) return skip("they left the waitlist");
    const [state] = await deps.db.query<{ open: boolean; available: boolean }>(
      `select e.status = 'published' and e.ticketing_mode = 'sheltuh' and e.ends_at > now() as open,
              exists (select 1 from public.ticket_types t
                       where t.event_id = e.id and t.quantity_sold < t.quantity_available) as available
         from public.events e where e.id = $1`,
      [entry.event_id],
    );
    if (!state?.open) return skip("the event isn't open any more");
    if (!state.available) return skip("the tickets sold out again");
    const event = await findEventById(deps.db, entry.event_id, { log: false });
    if (!event) return skip("the event no longer exists");

    const token = randomBytes(32).toString("base64url");
    await deps.db.query(
      `insert into private.event_waitlist_tokens (token_hash, entry_id, purpose) values ($1, $2, 'leave')`,
      [createHash("sha256").update(token, "utf8").digest("hex"), entryId],
    );
    const siteUrl = deps.siteUrl();
    await deps.sendEmail(
      buildWaitlistAvailableEmail(
        entry.email,
        event,
        waitlistEventLink(siteUrl, event.slug),
        waitlistLeaveLink(siteUrl, token),
      ),
    );
    return { sent: true };
  } catch (err) {
    return { sent: false, error: redactForLog(err instanceof Error ? err.message : "unknown error"), permanent: false };
  }
}

/**
 * Builds and sends one follower's "new from {organiser}" email: every event
 * the organiser announced since this follower's last email (or since they
 * followed) that's still published and upcoming. A fresh unsubscribe link
 * per email (its token's hash stored first). After a send, the follower's
 * `notified_through` moves to the newest announcement considered, so the
 * next email starts after it. Skipped, not retried, if they unfollowed or
 * turned notifications off, the organiser isn't approved any more, there's
 * no confirmed address, or none of the events is still on. Never throws.
 */
async function deliverFollowerEmail(deps: Deps, followId: string): Promise<Outcome> {
  try {
    const [follow] = await deps.db.query<{
      organiser_id: string;
      notify: boolean;
      since: string;
      email: string | null;
      email_confirmed: boolean;
      organiser_name: string;
      approved: boolean;
      user_id: string;
    }>(
      // Times as text, to the microsecond, so a boundary never moves: a JS Date
      // keeps milliseconds, and postgres.js sends a parameter the server types
      // as timestamptz through new Date(), hence `$n::text::timestamptz` below.
      `select f.organiser_id, f.user_id, f.notify_new_events as notify, coalesce(f.notified_through, f.created_at)::text as since,
              u.email, u.email_confirmed_at is not null as email_confirmed,
              o.display_name as organiser_name, o.status = 'approved' as approved
         from public.organiser_follows f
         join auth.users u on u.id = f.user_id
         join public.organisers o on o.id = f.organiser_id
        where f.id = $1`,
      [followId],
    );
    if (!follow) return skip("the follow no longer exists");
    if (!follow.notify) return skip("they turned these emails off");
    if (!follow.approved) return skip("the organiser isn't approved any more");
    if (!follow.email) return skip("the account has no email address");
    // Only to an address Supabase Auth has confirmed (private.notify_followers queues no others).
    if (!follow.email_confirmed) return skip("the account's email address isn't confirmed");

    const [window] = await deps.db.query<{ through: string | null }>(
      `select max(a.announced_at)::text as through from private.organiser_event_announcements a
        where a.organiser_id = $1 and a.announced_at > $2::text::timestamptz`,
      [follow.organiser_id, follow.since],
    );
    const rows = window.through
      ? await deps.db.query(
          `${EVENT_SELECT}
            where e.id in (select a.event_id from private.organiser_event_announcements a
                            where a.organiser_id = $1 and a.announced_at > $2::text::timestamptz
                              and a.announced_at <= $3::text::timestamptz)
              and e.status = 'published' and e.ends_at > now()
            order by e.starts_at, e.id`,
          [follow.organiser_id, follow.since, window.through],
        )
      : [];
    if (rows.length === 0) {
      if (window.through) {
        await deps.db.query(`update public.organiser_follows set notified_through = $2::text::timestamptz where id = $1`, [
          followId,
          window.through,
        ]);
      }
      return skip("none of the new events is still on");
    }
    const events = rows.map(toEvent);

    const token = randomBytes(32).toString("base64url");
    await deps.db.query(`insert into private.organiser_follow_tokens (token_hash, follow_id) values ($1, $2)`, [
      createHash("sha256").update(token, "utf8").digest("hex"),
      followId,
    ]);
    // "More from people you follow": up to three other approved organisers this member follows (names and ids only).
    const alsoFollowing = await deps.db.query<{ id: string; name: string }>(
      `select o.id, o.display_name as name from public.organiser_follows f
         join public.organisers o on o.id = f.organiser_id
        where f.user_id = $1 and f.organiser_id <> $2 and o.status = 'approved'
        order by f.created_at desc, o.id limit ${FOLLOWER_EMAIL_MAX_ALSO_FOLLOWING}`,
      [follow.user_id, follow.organiser_id],
    );
    const siteUrl = deps.siteUrl();
    await deps.sendEmail(
      buildFollowerNewEventsEmail({
        to: follow.email,
        organiserName: follow.organiser_name,
        organiserId: follow.organiser_id,
        events: events.slice(0, FOLLOWER_EMAIL_MAX_EVENTS),
        total: events.length,
        siteUrl,
        unsubscribeLink: followerUnsubscribeLink(siteUrl, token),
        alsoFollowing,
      }),
    );
    // Only after the send: a failed attempt retries with the same events (and any newer).
    await deps.db.query(
      `update public.organiser_follows set notified_through = greatest(coalesce(notified_through, created_at), $2::text::timestamptz)
        where id = $1`,
      [followId, window.through],
    );
    return { sent: true };
  } catch (err) {
    return { sent: false, error: redactForLog(err instanceof Error ? err.message : "unknown error"), permanent: false };
  }
}

/** Logged once per process when a review email finds nobody to send to (never any address). */
let warnedNoAdminRecipients = false;

/**
 * Who gets the admins' review emails: ADMIN_NOTIFY_EMAILS when it has any
 * valid address, otherwise every admin account (app_metadata role `admin`)
 * with a confirmed, plain email address that isn't banned or deleted in
 * Supabase Auth. Repeats (ignoring case) once.
 */
export async function adminReviewRecipients(deps: Deps): Promise<string[]> {
  const configured = deps.adminNotifyEmails();
  if (configured.length > 0) return configured;
  const rows = await deps.db.query<{ email: string }>(
    `select u.email from auth.users u
      where u.raw_app_meta_data ->> 'role' = 'admin' and u.email is not null and u.email_confirmed_at is not null
        and (u.banned_until is null or u.banned_until <= now()) and u.deleted_at is null
      order by u.email`,
  );
  const seen = new Set<string>();
  const emails: string[] = [];
  for (const { email } of rows) {
    const key = email.toLowerCase();
    if (!isPlainEmailAddress(email) || seen.has(key)) continue;
    seen.add(key);
    emails.push(email);
  }
  return emails;
}

/** A recipient's key in private.email_job_recipients: the lower-cased address's SHA-256, never the address. */
function recipientHash(email: string): string {
  return createHash("sha256").update(email.toLowerCase(), "utf8").digest("hex");
}

/** The organiser's followers who get new-event emails (an event row's `e.organiser_id`). */
const FOLLOWERS_SQL = `(select count(*) from public.organiser_follows f
                          where f.organiser_id = e.organiser_id and f.notify_new_events)`;

/** "120 · from A$19.50 · buyer pays fee" for the event review email; "Sold on {host}" for an external link. */
function reviewTicketsLine(row: {
  external_url: string | null;
  tickets_total: number | string | null;
  min_price_cents: number | string | null;
  fee_policies: string[] | null;
}): string | undefined {
  if (row.external_url) {
    const host = describeTicketHost(row.external_url)?.host;
    return host ? `Sold on ${host}` : undefined;
  }
  if (row.tickets_total === null || row.min_price_cents === null) return undefined;
  const min = Number(row.min_price_cents);
  const parts = [String(Number(row.tickets_total)), min === 0 ? "from free" : `from ${formatAudExact(min)}`];
  const policies = row.fee_policies ?? [];
  if (min > 0 || policies.length > 0) {
    if (policies.length === 1) parts.push(policies[0] === "buyer-pays" ? "buyer pays fee" : "organiser pays fee");
    else if (policies.length > 1) parts.push("fee split by ticket");
  }
  return parts.join(" · ");
}

/** An organiser's categories as their labels ("Art · Workshop"). */
function categoryLabels(value: string[] | string): string {
  // node-postgres parses text[]; PGlite may hand back the array literal.
  const ids = Array.isArray(value) ? value : value.replace(/^\{|\}$/g, "").split(",").filter(Boolean);
  return ids.map((id) => EVENT_CATEGORIES.find((c) => c.value === id)?.label ?? id).join(" · ");
}

/** The email about one admin job (a review, or an organiser's publish), for `to`; or why there's nothing to send. */
async function reviewEmailBuilder(
  deps: Deps,
  job: ClaimedJob,
): Promise<{ build: (to: string) => EmailMessage } | { skip: string }> {
  const siteUrl = deps.siteUrl();
  if (job.job_kind === "event_published" && job.job_event_id) {
    const [row] = await deps.db.query<{
      title: string;
      slug: string;
      starts_at: Date | string;
      ends_at: Date | string;
      state: StateCode;
      time_zone: string;
      live: boolean;
      organiser_name: string;
      external_url: string | null;
      published_at: Date | string | null;
      followers: number | string;
    }>(
      `select e.title, e.slug, e.starts_at, e.ends_at, e.state, e.time_zone, e.status = 'published' as live,
              o.display_name as organiser_name,
              case when e.ticketing_mode = 'external' then e.external_ticket_url end as external_url,
              (select max(l.created_at) from public.event_moderation_log l
                where l.event_id = e.id and l.action = 'approved') as published_at,
              ${FOLLOWERS_SQL} as followers
         from public.events e join public.organisers o on o.id = e.organiser_id
        where e.id = $1`,
      [job.job_event_id],
    );
    if (!row) return { skip: "the event no longer exists" };
    if (!row.live) return { skip: "the event isn't published any more" };
    const startsAt = new Date(row.starts_at).toISOString();
    const ticketHost = row.external_url ? (describeTicketHost(row.external_url)?.host ?? undefined) : undefined;
    return {
      build: (to) =>
        buildEventPublishedEmail({
          to,
          title: row.title,
          organiserName: row.organiser_name,
          startsAt,
          endsAt: new Date(row.ends_at).toISOString(),
          timeZone: row.time_zone,
          state: row.state,
          ticketHost,
          siteUrl,
          ...(row.published_at ? { publishedAt: new Date(row.published_at).toISOString() } : {}),
          followers: Number(row.followers),
          eventUrl: `${siteUrl}/events/${encodeURIComponent(row.slug)}`,
        }),
    };
  }
  if (job.job_kind === "event_review" && job.job_event_id) {
    const [row] = await deps.db.query<{
      title: string;
      starts_at: Date | string;
      ends_at: Date | string;
      state: StateCode;
      time_zone: string;
      waiting: boolean;
      organiser_name: string;
      organiser_approved_at: Date | string | null;
      resubmitted: boolean;
      venue_name: string;
      suburb: string;
      external_url: string | null;
      tickets_total: number | string | null;
      min_price_cents: number | string | null;
      fee_policies: string[] | null;
      followers: number | string;
      submitted_at: Date | string | null;
      submissions: number | string;
      asked_for: string | null;
    }>(
      `select e.title, e.starts_at, e.ends_at, e.state, e.time_zone, e.status = 'pending_review' as waiting,
              o.display_name as organiser_name, case when o.status = 'approved' then o.reviewed_at end as organiser_approved_at,
              -- Back for review after an admin rejected or unpublished it.
              exists (select 1 from public.event_moderation_log l
                       where l.event_id = e.id and l.action in ('rejected', 'unpublished')) as resubmitted,
              e.venue_name, e.suburb,
              case when e.ticketing_mode = 'external' then e.external_ticket_url end as external_url,
              (select sum(t.quantity_available) from public.ticket_types t where t.event_id = e.id) as tickets_total,
              (select min(t.price_cents) from public.ticket_types t where t.event_id = e.id) as min_price_cents,
              (select array_agg(distinct t.fee_policy::text) from public.ticket_types t where t.event_id = e.id) as fee_policies,
              ${FOLLOWERS_SQL} as followers,
              (select max(l.created_at) from public.event_moderation_log l
                where l.event_id = e.id and l.action = 'submitted') as submitted_at,
              (select count(*) from public.event_moderation_log l
                where l.event_id = e.id and l.action = 'submitted') as submissions,
              -- The reason given with the last rejection or unpublish (what the admin asked for).
              (select l.reason from public.event_moderation_log l
                where l.event_id = e.id and l.action in ('rejected', 'unpublished')
                order by l.created_at desc, l.id desc limit 1) as asked_for
         from public.events e join public.organisers o on o.id = e.organiser_id
        where e.id = $1`,
      [job.job_event_id],
    );
    if (!row) return { skip: "the event no longer exists" };
    if (!row.waiting) return { skip: "the event isn't waiting for review any more" };
    const startsAt = new Date(row.starts_at).toISOString();
    const tickets = reviewTicketsLine(row);
    return {
      build: (to) =>
        buildEventReviewEmail({
          to,
          title: row.title,
          organiserName: row.organiser_name,
          startsAt,
          endsAt: new Date(row.ends_at).toISOString(),
          timeZone: row.time_zone,
          state: row.state,
          resubmitted: row.resubmitted,
          siteUrl,
          venue: row.suburb ? `${row.venue_name}, ${row.suburb}` : row.venue_name,
          ...(tickets ? { tickets } : {}),
          ...(row.organiser_approved_at ? { organiserApprovedAt: new Date(row.organiser_approved_at).toISOString() } : {}),
          followers: Number(row.followers),
          ...(row.submitted_at ? { submittedAt: new Date(row.submitted_at).toISOString() } : {}),
          resubmission: Number(row.submissions),
          ...(row.asked_for ? { askedFor: row.asked_for } : {}),
        }),
    };
  }
  if (job.job_kind === "organiser_review" && job.job_organiser_id) {
    const [row] = await deps.db.query<{
      display_name: string;
      waiting: boolean;
      categories: string[] | string;
      created_at: Date | string;
    }>(
      `select o.display_name, o.status = 'pending' as waiting, o.categories::text[] as categories, o.created_at
         from public.organisers o where o.id = $1`,
      [job.job_organiser_id],
    );
    if (!row) return { skip: "the application no longer exists" };
    if (!row.waiting) return { skip: "the application isn't waiting for review any more" };
    const application = {
      categories: categoryLabels(row.categories),
      appliedAt: new Date(row.created_at).toISOString(),
    };
    return { build: (to) => buildOrganiserReviewEmail({ to, organiserName: row.display_name, siteUrl, application }) };
  }
  if (job.job_kind === "organiser_joined" && job.job_organiser_id) {
    const [row] = await deps.db.query<{
      display_name: string;
      approved: boolean;
      link_made_at: Date | string | null;
      joined_at: Date | string | null;
      events: number | string;
    }>(
      `select o.display_name, o.status = 'approved' as approved, l.created_at as link_made_at,
              l.used_at as joined_at,
              (select count(*) from public.events e where e.organiser_id = o.id) as events
         from public.organisers o
         left join lateral (
           select il.created_at, il.used_at
             from private.organiser_invite_links il
            where il.organiser_id = o.id and il.status = 'used'
            order by il.used_at desc
            limit 1
         ) l on true
        where o.id = $1`,
      [job.job_organiser_id],
    );
    if (!row) return { skip: "the organiser no longer exists" };
    if (!row.approved) return { skip: "the organiser isn't approved any more" };
    return {
      build: (to) =>
        buildOrganiserJoinedEmail({
          to,
          organiserName: row.display_name,
          siteUrl,
          ...(row.link_made_at ? { linkMadeAt: new Date(row.link_made_at).toISOString() } : {}),
          ...(row.joined_at ? { joinedAt: new Date(row.joined_at).toISOString() } : {}),
          events: Number(row.events),
        }),
    };
  }
  if (job.job_kind === "account_deletion_request") {
    // Keyed on account_deletion_request_id, which the lease doesn't return: read through the job.
    const [row] = await deps.db.query<{ id: string; open: boolean; requested_at: Date | string; organiser_name: string | null }>(
      `select r.id::text as id, r.status = 'open' as open, r.requested_at, o.display_name as organiser_name
         from private.email_outbox j
         join private.account_deletion_requests r on r.id = j.account_deletion_request_id
         left join public.organisers o on o.owner_user_id = r.user_id
        where j.id = $1::bigint`,
      [String(job.job_id)],
    );
    if (!row) return { skip: "the request no longer exists" };
    if (!row.open) return { skip: "the request was cancelled or carried out first" };
    const requestedAt = new Date(row.requested_at);
    const replyBy = new Date(requestedAt.getTime() + HOST_REPLY_DAYS * 86_400_000).toISOString();
    return {
      build: (to) =>
        buildAccountDeletionRequestEmail({
          to,
          requestId: row.id,
          organiserName: row.organiser_name,
          requestedAt: requestedAt.toISOString(),
          replyBy,
          siteUrl,
        }),
    };
  }
  return { skip: "unknown job" };
}

/** The kinds sent to the admins (deliverReviewEmail). */
function isAdminJob(kind: EmailJobKind): boolean {
  return (
    kind === "event_review" ||
    kind === "organiser_review" ||
    kind === "event_published" ||
    kind === "organiser_joined" ||
    kind === "account_deletion_request"
  );
}

/**
 * Sends one review (or organiser-published) job's email to each admin recipient who doesn't have it
 * yet (private.email_job_recipients, recorded after each send), so a retry
 * after a partial failure reaches only the ones it missed. Stops, to be
 * retried, once less than REVIEW_SEND_LEASE_MARGIN_MS is left before
 * `leaseEndsAt` (ms since the epoch). Skipped, not retried, if the event or
 * application has been reviewed (or deleted) since, or there's nobody to send
 * to (logged once per process, without addresses). Never throws.
 */
async function deliverReviewEmail(deps: Deps, job: ClaimedJob, leaseEndsAt: number): Promise<Outcome> {
  try {
    const email = await reviewEmailBuilder(deps, job);
    if ("skip" in email) return skip(email.skip);

    const recipients = await adminReviewRecipients(deps);
    if (recipients.length === 0) {
      if (!warnedNoAdminRecipients) {
        warnedNoAdminRecipients = true;
        console.warn(
          "Admin review emails aren't being sent: no ADMIN_NOTIFY_EMAILS and no admin account with a confirmed email.",
        );
      }
      return skip("no admin address to send to");
    }

    const done = new Set(
      (
        await deps.db.query<{ recipient_hash: string }>(
          `select recipient_hash from private.email_job_recipients where job_id = $1::bigint`,
          [String(job.job_id)],
        )
      ).map((r) => r.recipient_hash),
    );
    let lastError: string | undefined;
    for (const to of recipients) {
      const hash = recipientHash(to);
      if (done.has(hash)) continue;
      if (leaseEndsAt - Date.now() < REVIEW_SEND_LEASE_MARGIN_MS) {
        return { sent: false, error: "the lease ran short; the rest are sent on the next attempt", permanent: false };
      }
      try {
        await deps.sendEmail(email.build(to));
      } catch (err) {
        lastError = redactForLog(err instanceof Error ? err.message : "unknown error");
        continue;
      }
      await deps.db.query(
        `insert into private.email_job_recipients (job_id, recipient_hash) values ($1::bigint, $2) on conflict do nothing`,
        [String(job.job_id), hash],
      );
      done.add(hash);
    }
    if (lastError !== undefined) return { sent: false, error: lastError, permanent: false };
    return { sent: true };
  } catch (err) {
    return { sent: false, error: redactForLog(err instanceof Error ? err.message : "unknown error"), permanent: false };
  }
}

/**
 * Sends one ops alert about a checkout surge (an event's paid checkouts over
 * the alert-only circuit breaker): the event's title and id only.
 */
async function deliverCheckoutSurgeAlert(deps: Deps, to: string, jobId: string): Promise<Outcome> {
  const [row] = await deps.db.query<{ event_id: string; title: string; slug: string | null; created_at: string | Date }>(
    `select e.id as event_id, e.title, e.slug, j.created_at
       from private.email_outbox j
       join public.events e on e.id = j.ops_event_id
      where j.id = $1::bigint`,
    [jobId],
  );
  if (!row) return skip("the event no longer exists");
  await deps.sendEmail(
    buildCheckoutSurgeAlertEmail(
      to,
      {
        eventId: row.event_id,
        eventTitle: row.title,
        eventSlug: row.slug ?? undefined,
        threshold: CHECKOUT_LIMITS.perEventAlert,
        window: CHECKOUT_LIMITS.window,
        queuedAt: new Date(row.created_at),
      },
      deps.siteUrl(),
    ),
  );
  return { sent: true };
}

/**
 * Sends one ops alert to OPS_ALERT_EMAIL: about a payment exception (the
 * order's short reference, amounts, statuses and Stripe's event id only), or
 * about a checkout surge (deliverCheckoutSurgeAlert). Skipped (never
 * retried) when OPS_ALERT_EMAIL isn't set, logged loudly: a payment
 * exception is still listed for admins. Skipped too if the exception was
 * resolved (or deleted) before the alert went out. Never throws.
 */
async function deliverOpsAlert(deps: Deps, jobId: string): Promise<Outcome> {
  try {
    const to = deps.opsAlertEmail();
    if (!to) {
      console.error(
        `Ops alert job ${jobId} not emailed: OPS_ALERT_EMAIL isn't set. A payment exception or checkout surge may ` +
          "need a person: see GET /api/admin/payment-exceptions.",
      );
      return skip("OPS_ALERT_EMAIL isn't set");
    }
    const [job] = await deps.db.query<{ about_event: boolean }>(
      `select j.ops_event_id is not null as about_event from private.email_outbox j where j.id = $1::bigint`,
      [jobId],
    );
    if (job?.about_event) return await deliverCheckoutSurgeAlert(deps, to, jobId);
    const [row] = await deps.db.query<{
      kind: PaymentExceptionKind;
      status: string;
      order_id: string | null;
      order_status: string | null;
      details: unknown;
      stripe_event_id: string | null;
      opened_at: string | Date;
    }>(
      `select e.kind, e.status, e.order_id, o.status::text as order_status, e.details, e.stripe_event_id, e.opened_at
         from private.email_outbox j
         join private.payment_exceptions e on e.id = j.payment_exception_id
         left join public.orders o on o.id = e.order_id
        where j.id = $1::bigint`,
      [jobId],
    );
    if (!row) return skip("the payment exception no longer exists");
    if (row.status !== "open") return skip("the payment exception was resolved first");
    const details = paymentExceptionDetails(row.details);
    const orderStatus = row.order_status ?? details.orderStatus;
    await deps.sendEmail(
      buildOpsAlertEmail(
        to,
        {
          kind: row.kind,
          reference: row.order_id ? orderReference(row.order_id) : undefined,
          orderStatus: orderStatus ?? undefined,
          urgent: paymentExceptionUrgent(row.kind, orderStatus),
          details,
          stripeEventId: row.stripe_event_id ?? undefined,
          openedAt: new Date(row.opened_at),
        },
        deps.siteUrl(),
      ),
    );
    return { sent: true };
  } catch (err) {
    return { sent: false, error: redactForLog(err instanceof Error ? err.message : "unknown error"), permanent: false };
  }
}

/**
 * Sends one onboarding email (a member's welcome, an organiser's welcome or
 * "next steps"), to the account's own address from Supabase Auth: never the
 * organiser's public contact email. Everything is read now, not when the job
 * was queued: skipped, not retried, if the account is gone, unconfirmed,
 * banned or deleted, or has no plain address; an organiser's welcome also if
 * the organiser was rejected since (its pending or approved wording follows
 * the status now), and the next steps ("Before you publish") if it isn't
 * approved or has already published an event. Never throws,
 * and never puts an address or a name in an error.
 */
async function deliverOnboardingEmail(deps: Deps, jobId: string): Promise<Outcome> {
  try {
    const [row] = await deps.db.query<{
      kind: "member_welcome" | "organiser_welcome" | "organiser_next_steps";
      user_id: string;
      email: string | null;
      confirmed: boolean;
      unavailable: boolean;
      display_name: string | null;
    }>(
      `select e.kind, e.user_id, u.email, u.email_confirmed_at is not null as confirmed,
              (select p.display_name from public.profiles p where p.user_id = e.user_id) as display_name,
              (u.deleted_at is not null or coalesce(u.banned_until > now(), false)) as unavailable
         from private.email_outbox j
         join private.onboarding_emails e on e.id = j.onboarding_id
         join auth.users u on u.id = e.user_id
        where j.id = $1::bigint`,
      [jobId],
    );
    if (!row) return skip("the account no longer exists");
    if (row.unavailable) return skip("the account is banned or deleted");
    if (!row.email || !isPlainEmailAddress(row.email)) return skip("the account has no usable email address");
    if (!row.confirmed) return skip("the account's email address isn't confirmed");
    const siteUrl = deps.siteUrl();
    if (row.kind === "member_welcome") {
      // "Welcome to Sheltüh, Sam.": the first word of their profile's name, when they have one.
      const firstName = row.display_name?.trim().split(/\s+/)[0] ?? null;
      await deps.sendEmail(buildMemberWelcomeEmail({ to: row.email, firstName, siteUrl }));
      return { sent: true };
    }
    const [organiser] = await deps.db.query<{ status: "pending" | "approved" | "rejected"; has_published: boolean }>(
      `select o.status::text as status,
              exists (select 1 from public.events e where e.organiser_id = o.id and e.status = 'published') as has_published
         from public.organisers o where o.owner_user_id = $1`,
      [row.user_id],
    );
    if (!organiser) return skip("the account has no organiser");
    if (row.kind === "organiser_welcome" && organiser.status === "rejected") return skip("the application was rejected");
    if (row.kind === "organiser_next_steps" && organiser.status !== "approved") {
      return skip("the organiser isn't approved any more");
    }
    if (row.kind === "organiser_next_steps" && organiser.has_published) {
      return skip("the organiser has already published an event");
    }
    // Last, so a skipped job never uses the allowance. Over it, the job waits (it isn't dropped, nor does it use an attempt).
    const [{ allowed }] = await deps.db.query<{ allowed: boolean }>(
      `select private.take_platform_rate_limit($1, $2, interval '1 day') as allowed`,
      [ONBOARDING_ORGANISER_DAILY.bucket, ONBOARDING_ORGANISER_DAILY.limit],
    );
    if (!allowed) {
      return { sent: false, error: "over the daily allowance for organiser emails", permanent: false, deferSeconds: ONBOARDING_CAP_DEFER_SECONDS };
    }
    await deps.sendEmail(
      row.kind === "organiser_welcome"
        ? buildOrganiserWelcomeEmail({ to: row.email, status: organiser.status === "approved" ? "approved" : "pending", siteUrl })
        : buildOrganiserNextStepsEmail({ to: row.email, siteUrl }),
    );
    return { sent: true };
  } catch (err) {
    return { sent: false, error: redactForLog(err instanceof Error ? err.message : "unknown error"), permanent: false };
  }
}

/**
 * The inbox's oldest paid order for the event, when the order a reminder or
 * message was queued for has stopped being paid (refunded since): a holder
 * with another paid order still holds a ticket and is still sent to. Matched
 * on the recipient hash the job was queued with, so it is the same inbox.
 */
async function otherPaidOrder(
  deps: Deps,
  eventId: string,
  recipientHash: string,
): Promise<{ id: string; buyer_email: string } | undefined> {
  const [order] = await deps.db.query<{ id: string; buyer_email: string }>(
    `select o.id, o.buyer_email from public.orders o
      where o.event_id = $1 and o.status = 'paid' and o.buyer_email is not null
        and private.email_recipient_hash(o.buyer_email) = $2
      order by o.created_at, o.id limit 1`,
    [eventId, recipientHash],
  );
  return order;
}

/**
 * Sends one event reminder to the buyer of the order it was queued for.
 * Everything is read now, not when the job was queued: skipped, not retried,
 * if the holder has no paid order for the event any more (the order it was
 * queued for was refunded in full and they have no other), the event was
 * unpublished, has started or was moved further off than a day or so, the
 * organiser isn't approved, or the address isn't a plain one. Over the
 * platform's daily allowance the job waits an hour, without using an attempt.
 * Never throws, and never puts an address in an error.
 */
async function deliverEventReminder(deps: Deps, jobId: string): Promise<Outcome> {
  try {
    const [row] = await deps.db.query<{
      order_id: string;
      order_status: string;
      buyer_email: string | null;
      recipient_hash: string;
      event_id: string;
      event_status: string;
      upcoming: boolean;
      soon: boolean;
      organiser_status: string;
    }>(
      `select r.order_id, o.status::text as order_status, o.buyer_email, r.recipient_hash, e.id as event_id, e.status::text as event_status,
              e.starts_at > now() as upcoming, e.starts_at < now() + $2::interval as soon,
              g.status::text as organiser_status
         from private.email_outbox j
         join private.event_reminders r on r.id = j.reminder_id
         join public.orders o on o.id = r.order_id
         join public.events e on e.id = r.event_id
         join public.organisers g on g.id = e.organiser_id
        where j.id = $1::bigint`,
      [jobId, REMINDER_MAX_LEAD],
    );
    if (!row) return skip("the order or event no longer exists");
    // The order it was queued for may have been refunded since; another paid order of the inbox's will do.
    let orderId = row.order_id;
    let buyerEmail = row.buyer_email;
    if (row.order_status !== "paid") {
      const other = await otherPaidOrder(deps, row.event_id, row.recipient_hash);
      if (!other) return skip("the order isn't paid any more");
      orderId = other.id;
      buyerEmail = other.buyer_email;
    }
    if (row.event_status !== "published") return skip("the event isn't published any more");
    if (row.organiser_status !== "approved") return skip("the organiser isn't approved any more");
    if (!row.upcoming) return skip("the event has started");
    if (!row.soon) return skip("the event is further off now");
    if (!buyerEmail || !isPlainEmailAddress(buyerEmail)) return skip("the order has no usable email address");
    const event = await findEventById(deps.db, row.event_id, { log: false });
    if (!event) return skip("the event no longer exists");
    // Moved since it was queued (e.g. postponed by a day): it says "Today" or "Tomorrow", so it waits until that's
    // true in the event's own zone, without using an attempt. Further off than the lead window, it's skipped above.
    if (reminderDaysAway(event.startsAt, new Date(), event.timeZone) > 1) {
      return { sent: false, error: "the event isn't tomorrow yet", permanent: false, deferSeconds: REMINDER_NOT_YET_DEFER_SECONDS };
    }
    // Last, so a skipped job never uses the allowance. Over it, the job waits (it isn't dropped, nor does it use an attempt).
    const [{ allowed }] = await deps.db.query<{ allowed: boolean }>(
      `select private.take_platform_rate_limit($1, $2, interval '1 day') as allowed`,
      [EVENT_REMINDERS_DAILY.bucket, EVENT_REMINDERS_DAILY.limit],
    );
    if (!allowed) {
      return { sent: false, error: "over the daily allowance for reminders", permanent: false, deferSeconds: SEND_CAP_DEFER_SECONDS };
    }
    await deps.sendEmail(
      buildEventReminderEmail({
        to: buyerEmail,
        orderId,
        event,
        siteUrl: deps.siteUrl(),
        now: new Date(),
      }),
    );
    return { sent: true };
  } catch (err) {
    return { sent: false, error: redactForLog(err instanceof Error ? err.message : "unknown error"), permanent: false };
  }
}

/** Records, best effort, that a message's recipient will never be sent to (a fixed phrase, never an address). */
async function recordHolderMessageSkip(deps: Deps, recipientId: string, reason: string): Promise<void> {
  try {
    await deps.db.query(
      `update private.holder_message_recipients set skip_reason = $2 where id = $1::uuid and sent_at is null`,
      [recipientId, reason],
    );
  } catch {
    // The job is still skipped; only the organiser's and admin's count misses it.
  }
}

/** A holder message's skip reason once its order's email changed after it was queued (and the old address holds no other paid order). */
export const RECIPIENT_CHANGED = "the order's email changed after the message was queued";

/**
 * Sends one organiser message to one ticket holder. Everything is read now:
 * skipped (and recorded on the recipient), not retried, if an admin stopped
 * the message, the holder asked the organiser to stop messaging them, they
 * have no paid order for the event any more, the event was unpublished, the
 * organiser isn't approved, the address isn't a plain one, or the order's
 * email was changed since it was queued (RECIPIENT_CHANGED: sent to neither
 * address, unless the old one holds another paid order for the event). Already sent
 * (a worker that died before recording it) is a success, not a second email.
 * Over the platform's daily allowance the job waits an hour, without using an
 * attempt. Never throws, and never puts an address or the text in an error.
 */
async function deliverHolderMessage(deps: Deps, jobId: string): Promise<Outcome> {
  try {
    const [row] = await deps.db.query<{
      recipient_id: string;
      message_id: string;
      sent: boolean;
      subject: string;
      body: string;
      cancelled: boolean;
      event_title: string;
      event_status: string;
      organiser_id: string;
      organiser_name: string;
      organiser_status: string;
      order_status: string;
      buyer_email: string | null;
      order_id: string;
      created_at: string | Date;
      event_id: string;
      recipient_hash: string;
      /** Whether the order's address is still the one the message was queued for (false once its email was changed). */
      same_recipient: boolean;
      suppressed: boolean;
    }>(
      `select r.id as recipient_id, m.id as message_id, r.sent_at is not null as sent, m.subject, m.body,
              m.cancelled_at is not null as cancelled, e.title as event_title, e.status::text as event_status,
              e.id as event_id, r.recipient_hash, o.id as order_id, m.created_at,
              coalesce(private.email_recipient_hash(o.buyer_email) = r.recipient_hash, false) as same_recipient,
              exists (select 1 from private.holder_message_suppressions s
                       where s.organiser_id = m.organiser_id and s.recipient_hash = r.recipient_hash) as suppressed,
              g.id as organiser_id, g.display_name as organiser_name, g.status::text as organiser_status,
              o.status::text as order_status, o.buyer_email
         from private.email_outbox j
         join private.holder_message_recipients r on r.id = j.message_recipient_id
         join private.holder_messages m on m.id = r.message_id
         join public.orders o on o.id = r.order_id
         join public.events e on e.id = m.event_id
         join public.organisers g on g.id = m.organiser_id
        where j.id = $1::bigint`,
      [jobId],
    );
    if (!row) return skip("the message or order no longer exists");
    if (row.sent) return { sent: true };
    const refuse = async (reason: string): Promise<Outcome> => {
      await recordHolderMessageSkip(deps, row.recipient_id, reason);
      return skip(reason);
    };
    if (row.cancelled) return refuse("an admin stopped the message");
    // They asked this organiser (any message of theirs) to stop: checked now, so it also holds for messages already queued.
    if (row.suppressed) return refuse("they asked to stop messages from this organiser");
    // The order it was queued for may have been refunded since; another paid order of the inbox's will do.
    let buyerEmail = row.buyer_email;
    let orderId = row.order_id;
    if (row.order_status !== "paid") {
      const other = await otherPaidOrder(deps, row.event_id, row.recipient_hash);
      if (!other) return refuse("the order isn't paid any more");
      buyerEmail = other.buyer_email;
      orderId = other.id;
    }
    if (row.event_status !== "published") return refuse("the event isn't published any more");
    if (row.organiser_status !== "approved") return refuse("the organiser isn't approved any more");
    if (!buyerEmail || !isPlainEmailAddress(buyerEmail)) return refuse("the order has no usable email address");
    // The order's email was changed since the message was queued (docs/architecture.md, "Buyer email checks"):
    // the message was for the address it had then, so never the new one; the old one only if it still holds
    // another paid order for the event.
    if (row.order_status === "paid" && !row.same_recipient) {
      const other = await otherPaidOrder(deps, row.event_id, row.recipient_hash);
      if (!other || !isPlainEmailAddress(other.buyer_email)) return refuse(RECIPIENT_CHANGED);
      buyerEmail = other.buyer_email;
      orderId = other.id;
    }
    // The event's card and detail rows.
    const event = await findEventById(deps.db, row.event_id, { log: false });
    const [{ allowed }] = await deps.db.query<{ allowed: boolean }>(
      `select private.take_platform_rate_limit($1, $2, interval '1 day') as allowed`,
      [HOLDER_MESSAGES_DAILY.bucket, HOLDER_MESSAGES_DAILY.limit],
    );
    if (!allowed) {
      return { sent: false, error: "over the daily allowance for messages", permanent: false, deferSeconds: SEND_CAP_DEFER_SECONDS };
    }
    // A fresh stop link per attempt (its hash stored first, so it works the moment the email lands); earlier copies' links stay valid.
    const stopToken = randomBytes(32).toString("base64url");
    await deps.db.query(`insert into private.holder_message_stop_tokens (token_hash, recipient_id) values ($1, $2::uuid)`, [
      createHash("sha256").update(stopToken, "utf8").digest("hex"),
      row.recipient_id,
    ]);
    await deps.sendEmail(
      buildHolderMessageEmail({
        to: buyerEmail,
        stopToken,
        messageId: row.message_id,
        eventTitle: row.event_title,
        organiserName: row.organiser_name,
        organiserId: row.organiser_id,
        subject: row.subject,
        body: row.body,
        siteUrl: deps.siteUrl(),
        ...(event ? { event } : {}),
        orderId,
        sentAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      }),
    );
  } catch (err) {
    return { sent: false, error: redactForLog(err instanceof Error ? err.message : "unknown error"), permanent: false };
  }
  // Sent. Recording it can't turn a delivered email into a retry (a second copy).
  try {
    await deps.db.query(`update private.holder_message_recipients r set sent_at = now()
                          from private.email_outbox j where j.id = $1::bigint and r.id = j.message_recipient_id and r.sent_at is null`, [jobId]);
  } catch {
    // The count under-reports this one; the job is still marked sent.
  }
  return { sent: true };
}

/** Said (and logged) when an earlier attempt at a sale email called the provider and never recorded the answer. */
export const HOST_SALE_UNCERTAIN = "an earlier attempt may have been delivered; not sent again";
/** How long a sale email waits when an order was refunded, or the setting changed, while it was built. */
const HOST_SALE_CHANGED_RETRY_SECONDS = 60;

/**
 * Whether a failed send may still have been delivered: the connection to the
 * mail server died part-way (a timeout or a drop with no answer) and it isn't
 * known that the message was never handed over (messageNeverSent, ./email.ts).
 * An answer from the server (a response code) is a plain refusal.
 */
export function mayHaveBeenDelivered(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const { code, responseCode, syscall } = err as Error & { code?: unknown; responseCode?: unknown; syscall?: unknown };
  if (code !== "ETIMEDOUT" && code !== "ECONNECTION" && code !== "ESOCKET") return false;
  if (typeof responseCode === "number" || syscall === "connect" || messageNeverSent(err)) return false;
  return !/^(Connection timeout|Greeting never received)/.test(err.message);
}

/** The platform's daily allowance for sale emails has run out: told to the admins once a day. The job waits either way. */
async function raiseSaleEmailAllowance(deps: Deps): Promise<void> {
  await raiseOpsNotice(deps, "host-sale-emails-daily", "1 day", {
    title: "Hosts' sale emails are on hold",
    lead: `The site has sent its ${HOST_SALE_EMAILS_DAILY.all} sale emails for the day. The rest wait, and sales made meanwhile are grouped into them.`,
    facts: ["Affects: the emails telling hosts their tickets sold", "Not affected: orders, tickets and every email to buyers"],
    todo: [
      "It clears by itself within 24 hours. Hosts can see every sale on their event's Orders tab.",
      "If busy days keep reaching it, the limit can be raised (HOST_SALE_EMAILS_DAILY in the code), within what the email provider allows a day.",
    ],
    raisedAt: new Date(),
  });
}

/**
 * Builds and sends one event's sale email to its host: every sale waiting
 * now, at the organiser's own account address from Supabase Auth (as
 * deliverOnboardingEmail, never the public contact email). Orders no longer
 * paid are left out, and with none left it's skipped; skipped too if the
 * organiser isn't approved any more or turned these emails off, or the
 * account is gone, unconfirmed, banned or has no plain address. A skipped
 * job keeps its sales, so they're never reported later.
 *
 * A sale is reported at most once: private.start_host_sale_email marks the
 * job's sales straight before the provider is called, and only a send known
 * to have delivered nothing clears the mark. An attempt that died in between
 * isn't repeated (the Orders tab has the sale either way). When the last
 * attempt delivered nothing, its sales go in the event's next email. Over the
 * host's daily allowance, or the platform's, the job waits an hour without
 * using an attempt; an email that wasn't delivered gives its place back. No
 * buyer data is read.
 * Never throws, and never puts an address or a title in an error.
 */
async function deliverHostSaleEmail(deps: Deps, job: ClaimedJob): Promise<Outcome> {
  const lease = [String(job.job_id), job.job_lease_token];
  let claimed = false;
  let started = false;
  let taken: SaleAllowance | null = null;
  try {
    const [{ claim }] = await deps.db.query<{ claim: "claimed" | "lease_lost" | "uncertain" }>(
      `select private.claim_host_sales($1::bigint, $2::uuid, $3::interval) as claim`,
      [...lease, HOST_SALE_LIMITS.maxAge],
    );
    if (claim === "uncertain") return skip(HOST_SALE_UNCERTAIN);
    if (claim !== "claimed") return { sent: false, error: "the lease ran out before sending", permanent: false };
    claimed = true;

    const [row] = await deps.db.query<{
      event_id: string;
      owner_user_id: string;
      approved: boolean;
      opted_out: boolean;
      email: string | null;
      confirmed: boolean;
      unavailable: boolean;
      sold: number;
      capacity: number;
      sent_today: number;
    }>(
      `select e.id::text as event_id, g.owner_user_id::text as owner_user_id, g.status = 'approved' as approved,
              exists (select 1 from private.host_sale_email_opt_outs x where x.organiser_id = g.id) as opted_out,
              u.email, u.email_confirmed_at is not null as confirmed,
              (u.id is null or u.deleted_at is not null or coalesce(u.banned_until > now(), false)) as unavailable,
              -- float8: a sum of these can be past an int, and a bigint arrives as text.
              (select coalesce(sum(t.quantity_sold), 0)::float8 from public.ticket_types t where t.event_id = e.id) as sold,
              (select coalesce(sum(t.quantity_available), 0)::float8 from public.ticket_types t where t.event_id = e.id) as capacity,
              (select count(*)::int from private.email_outbox s
                where s.host_sale_event_id = e.id and s.status = 'sent' and s.sent_at > now() - interval '24 hours') as sent_today
         from private.email_outbox j
         join public.events e on e.id = j.host_sale_event_id
         join public.organisers g on g.id = e.organiser_id
         left join auth.users u on u.id = g.owner_user_id
        where j.id = $1::bigint`,
      [String(job.job_id)],
    );
    if (!row) return skip("the event no longer exists");
    if (!row.approved) return skip("the organiser isn't approved any more");
    if (row.opted_out) return skip("the host turned these emails off");
    if (row.unavailable) return skip("the host's account is gone or banned");
    if (!row.email || !isPlainEmailAddress(row.email)) return skip("the host's account has no usable email address");
    if (!row.confirmed) return skip("the host's email address isn't confirmed");

    // Money and tickets only: never who bought them, nor an order's id (the buyer's credential).
    const orders = await deps.db.query<{ line_items: OrderLineItem[]; net_cents: number }>(
      `select o.line_items, o.total_cents - o.support_cents - o.application_fee_cents as net_cents
         from private.host_sales s join public.orders o on o.id = s.order_id
        where s.job_id = $1::bigint and o.status = 'paid'
        order by s.sold_at, s.order_id`,
      [String(job.job_id)],
    );
    if (orders.length === 0) return skip("no sale left to report: refunded, or too old");
    const event = await findEventById(deps.db, row.event_id, { log: false });
    if (!event) return skip("the event no longer exists");

    // Last, so a skipped job never uses an allowance. Over one, the job waits (it isn't dropped, nor does it use an attempt).
    const lines = mergeSaleLines(orders.map((o) => o.line_items));
    const allowance = await takeSaleAllowance(deps.db, row.owner_user_id, lines.every((l) => l.amountCents === 0));
    if (!allowance.taken) {
      if (allowance.short === "platform") await raiseSaleEmailAllowance(deps);
      const whose = allowance.short === "host" ? "the host's daily allowance" : "the daily allowance";
      return { sent: false, error: `over ${whose} for sale emails`, permanent: false, deferSeconds: SEND_CAP_DEFER_SECONDS };
    }
    taken = allowance.taken;
    const message = buildHostSaleEmail({
      to: row.email,
      event,
      siteUrl: deps.siteUrl(),
      orders: orders.length,
      lines,
      netCents: orders.reduce((sum, o) => sum + o.net_cents, 0),
      sold: row.sold,
      capacity: row.capacity,
      ...(row.sent_today + 1 >= HOST_SALE_LIMITS.dailyPerEvent ? { dailyLimitReached: HOST_SALE_LIMITS.dailyPerEvent } : {}),
    });
    const [{ ok }] = await deps.db.query<{ ok: boolean }>(
      `select private.start_host_sale_email($1::bigint, $2::uuid, $3) as ok`,
      [...lease, orders.length],
    );
    if (!ok) {
      await returnSaleAllowance(deps.db, taken);
      return { sent: false, error: "a sale or setting changed before sending", permanent: false, deferSeconds: HOST_SALE_CHANGED_RETRY_SECONDS };
    }
    started = true;
    await deps.sendEmail(message);
    return { sent: true };
  } catch (err) {
    if (started && mayHaveBeenDelivered(err)) return skip(HOST_SALE_UNCERTAIN);
    // This attempt delivered nothing: its place in the allowances is free again.
    if (taken) await returnSaleAllowance(deps.db, taken);
    // On the last attempt the event's next email takes over these sales, but only once claimed: until then an earlier
    // attempt's mark may be on them, and those may have been delivered.
    const final = job.job_attempts >= MAX_EMAIL_ATTEMPTS;
    if (started || (final && claimed)) {
      try {
        await deps.db.query(`select private.release_host_sale_email($1::bigint, $2::uuid, $3)`, [...lease, final]);
      } catch {
        // Still marked as started: the next attempt sends nothing, rather than the same sale twice.
      }
    }
    return { sent: false, error: redactForLog(err instanceof Error ? err.message : "unknown error"), permanent: false };
  }
}

/**
 * Sends the note that confirms an account's deletion to the address the job
 * carries, then clears the address from the job: after that the database
 * holds it nowhere. A job without one has been sent already (a lease that
 * ran out after the send) and is skipped, never sent twice. Never throws,
 * and never puts the address in an error.
 */
async function deliverAccountDeletedEmail(deps: Deps, jobId: string): Promise<Outcome> {
  try {
    const [row] = await deps.db.query<{ email: string | null }>(
      `select j.account_deleted_email as email from private.email_outbox j where j.id = $1::bigint`,
      [jobId],
    );
    if (!row?.email) return skip("already sent, or its address was cleared");
    if (!isPlainEmailAddress(row.email)) return skip("no usable email address");
    await deps.sendEmail(buildAccountDeletedEmail({ to: row.email, siteUrl: deps.siteUrl() }));
  } catch (err) {
    return { sent: false, error: redactForLog(err instanceof Error ? err.message : "unknown error"), permanent: false };
  }
  try {
    await deps.db.query(`update private.email_outbox set account_deleted_email = null where id = $1::bigint`, [jobId]);
  } catch {
    // Sent all the same: private.purge_account_deletions deletes the job, address and all, within 7 days.
  }
  return { sent: true };
}

function deliver(deps: Deps, job: ClaimedJob, leaseEndsAt: number): Promise<Outcome> {
  if (job.job_kind === "account_deleted") return deliverAccountDeletedEmail(deps, String(job.job_id));
  if (job.job_kind === "host_sale") return deliverHostSaleEmail(deps, job);
  if (job.job_kind === "ops_alert") return deliverOpsAlert(deps, String(job.job_id));
  if (job.job_kind === "onboarding") return deliverOnboardingEmail(deps, String(job.job_id));
  if (job.job_kind === "event_reminder") return deliverEventReminder(deps, String(job.job_id));
  if (job.job_kind === "holder_message") return deliverHolderMessage(deps, String(job.job_id));
  if (isTransferKind(job.job_kind)) return deliverTicketTransferEmail(deps, job, job.job_kind);
  if (isAdminJob(job.job_kind)) return deliverReviewEmail(deps, job, leaseEndsAt);
  if (job.job_kind === "waitlist_available" && job.job_waitlist_entry_id) {
    return deliverWaitlistEmail(deps, job.job_waitlist_entry_id);
  }
  if (job.job_kind === "organiser_new_events" && job.job_follow_id) {
    return deliverFollowerEmail(deps, job.job_follow_id);
  }
  if (job.job_kind === "ticket_email" && job.job_order_id) return deliverTicketEmail(deps, job, job.job_order_id);
  return Promise.resolve({ sent: false, error: "unknown job", permanent: true });
}

/** How a kind of job is named in the log. */
function jobLabel(kind: EmailJobKind): string {
  switch (kind) {
    case "waitlist_available":
      return "Waitlist";
    case "ops_alert":
      return "Ops alert";
    case "onboarding":
      return "Onboarding";
    case "event_reminder":
      return "Reminder";
    case "holder_message":
      return "Holder message";
    case "transfer_offer":
    case "transfer_accepted":
    case "transfer_declined":
    case "transfer_expired":
    case "transfer_ticket":
      return "Ticket transfer";
    case "host_sale":
      return "Host sale";
    case "account_deleted":
      return "Account deleted";
    case "ticket_email":
      return "Ticket";
    default:
      return "Follower";
  }
}

async function runJob(deps: Deps, job: ClaimedJob, leaseEndsAt: number, summary: DrainSummary, random: () => number) {
  const outcome = await deliver(deps, job, leaseEndsAt);
  const retryIn = outcome.sent
    ? null
    : outcome.deferSeconds !== undefined
      ? outcome.deferSeconds
      : outcome.permanent
        ? null
        : retryDelaySeconds(job.job_attempts, random);
  const [{ result }] = await deps.db.query<{ result: string }>(
    `select private.finish_email_job($1::bigint, $2::uuid, $3, $4, $5::interval) as result`,
    [
      String(job.job_id),
      job.job_lease_token,
      outcome.sent,
      outcome.sent ? null : outcome.error,
      retryIn === null ? null : `${retryIn} seconds`,
    ],
  );
  if (result === "retry" && !outcome.sent && outcome.deferSeconds !== undefined) {
    // Held back by a cap, not failed: the attempt taken when it was leased isn't used up.
    await deps.db.query(
      `update private.email_outbox set attempts = greatest(attempts - 1, 0) where id = $1::bigint and status = 'pending'`,
      [String(job.job_id)],
    );
    console.info(`${jobLabel(job.job_kind)} email job ${job.job_id} held back: ${outcome.error}.`);
    return;
  }
  if (result === "lease_lost" && !outcome.sent && outcome.deferSeconds !== undefined) {
    // Held back, and the job was already someone else's (an email change took it back): nothing was sent.
    console.info(`${jobLabel(job.job_kind)} email job ${job.job_id} held back: ${outcome.error}.`);
    return;
  }
  if (result === "sent") summary.sent += 1;
  else if (result === "retry") summary.retrying += 1;
  else if (result === "failed") summary.failed += 1;

  if (outcome.sent) return;
  if (isAdminJob(job.job_kind)) {
    // A skip is routine (an admin reviewed or unpublished it first) and isn't logged; the job id only, never an address.
    if (!outcome.skipped) {
      console.error(
        `Admin review email job ${job.job_id} attempt ${job.job_attempts} ` +
          `${result === "failed" ? "failed for good" : "failed, will retry"}: ${outcome.error}`,
      );
    }
    return;
  }
  if (
    job.job_kind === "waitlist_available" ||
    job.job_kind === "organiser_new_events" ||
    job.job_kind === "ops_alert" ||
    job.job_kind === "onboarding" ||
    job.job_kind === "event_reminder" ||
    job.job_kind === "holder_message" ||
    job.job_kind === "host_sale" ||
    job.job_kind === "account_deleted" ||
    isTransferKind(job.job_kind)
  ) {
    // The job id only: never the address, the entry, the follow, the account, the exception, the order or the message.
    const message = `${jobLabel(job.job_kind)} email job ${job.job_id} attempt ${job.job_attempts}`;
    if (outcome.skipped) console.info(`${message} not sent: ${outcome.error}.`);
    else console.error(`${message} ${result === "failed" ? "failed for good" : "failed, will retry"}: ${outcome.error}`);
    return;
  }
  // The job id and the order's short reference only: never the address or the order id.
  console.error(
    `Ticket email job ${job.job_id} (order ${job.job_order_id ? orderReference(job.job_order_id) : "unknown"}) attempt ${job.job_attempts} ` +
      `${result === "failed" ? "failed for good" : "failed, will retry"}: ${outcome.error}`,
  );
}

/** Logged once per process while the database lacks private.lease_outbox_jobs. */
let warnedOldClaimer = false;

/**
 * Leases up to `limit` due jobs with private.lease_outbox_jobs. In a deploy
 * window where this code runs before 20261107000000_admin_review_emails.sql
 * is applied, that function doesn't exist yet (undefined_function): then it
 * leases with the previous release's private.claim_email_outbox instead, so
 * ticket, waitlist and follower emails keep going out. That claimer never
 * takes review jobs; they wait until the migration is applied.
 */
async function leaseJobs(deps: Deps, limit: number, orderId: string | null, kind: EmailJobKind | null) {
  const params = [limit, EMAIL_LEASE, MAX_EMAIL_ATTEMPTS, orderId, kind];
  try {
    return await deps.db.query<ClaimedJob>(`select * from private.lease_outbox_jobs($1, $2::interval, $3, $4, $5)`, params);
  } catch (err) {
    if (pgErrorCode(err) !== PG_UNDEFINED_FUNCTION) throw err;
  }
  if (!warnedOldClaimer) {
    warnedOldClaimer = true;
    console.warn(
      "Email outbox: private.lease_outbox_jobs is missing (migration 20261107000000_admin_review_emails.sql " +
        "isn't applied); using private.claim_email_outbox. Admin review emails wait until it is.",
    );
  }
  const rows = await deps.db.query<Omit<ClaimedJob, "job_event_id" | "job_organiser_id">>(
    `select * from private.claim_email_outbox($1, $2::interval, $3, $4, $5)`,
    params,
  );
  return rows.map((row): ClaimedJob => ({ ...row, job_event_id: null, job_organiser_id: null }));
}

/** A drain's default `maxJobs`. */
export const DRAIN_DEFAULT_MAX_JOBS = 100;
/**
 * Of a drain's `maxJobs`, at most this share goes to event reminders and
 * organiser messages together (60 of the default 100). Both can queue
 * hundreds of jobs at once; they run after every other kind and only within
 * this sub-budget, so a day-before burst can't take the run's whole budget
 * from onboarding and admin emails, and tickets (leased first) never wait
 * behind them.
 */
export const BULK_SHARE_OF_DRAIN = 0.6;
/**
 * Hosts' sale emails sent per full drain (a run every 5 minutes). They run
 * last, after every email to a buyer, and only this many.
 */
export const HOST_SALE_DRAIN_MAX_JOBS = 20;

/**
 * Whether any job is waiting to be leased now: a pending job that is due, or
 * a lease that has run out (a worker that died mid-send). One statement, two
 * `exists` probes on the outbox's partial indexes (email_outbox_due_idx,
 * email_outbox_leased_idx), so the 5-minute cron run that finds nothing to
 * send costs one cheap query instead of a lease attempt per drain phase.
 */
export async function anyEmailJobDue(deps: Pick<Deps, "db">): Promise<boolean> {
  const [row] = await deps.db.query<{ due: boolean }>(
    `select exists (select 1 from private.email_outbox where status = 'pending' and next_attempt_at <= now())
         or exists (select 1 from private.email_outbox where status = 'sending' and lease_expires_at <= now()) as due`,
  );
  return row?.due === true;
}

/**
 * Leases due jobs and sends them, until none are due, `maxJobs` have been
 * taken or `budgetMs` has passed. With `orderId`, only that order's job (the
 * attempt straight after payment); with `kind`, only jobs of that kind.
 * With neither: ops alerts first, then the original kinds (tickets, waitlist,
 * followers, reviews), then the organiser-published and organiser-joined
 * emails, the admins' host deletion requests, the ticket transfer emails,
 * the onboarding emails, the bulk kinds, event reminders and
 * organiser messages to ticket holders, which share a sub-budget of
 * BULK_SHARE_OF_DRAIN of `maxJobs`, and last the hosts' sale emails (at most
 * HOST_SALE_DRAIN_MAX_JOBS). So tickets and everything that was
 * already there come first and can never be starved by a burst of reminders,
 * and reminders always get their share when the others have little to send
 * (private.lease_outbox_jobs without a kind leases only an allowlist of the
 * original kinds; every other kind only when asked for it by name, so a
 * release that can't send one never takes it).
 * Safe to run concurrently with itself.
 */
export async function drainEmailOutbox(
  deps: Deps,
  options: { orderId?: string; kind?: EmailJobKind; maxJobs?: number; budgetMs?: number; random?: () => number } = {},
): Promise<DrainSummary> {
  const { orderId, kind, maxJobs = DRAIN_DEFAULT_MAX_JOBS, budgetMs = DRAIN_BUDGET_MS, random = Math.random } = options;
  const deadline = Date.now() + budgetMs;
  const summary: DrainSummary = { claimed: 0, sent: 0, retrying: 0, failed: 0 };
  // The full drain (the cron's) checks first whether there's anything at all to lease (anyEmailJobDue).
  if (!kind && !orderId && !(await anyEmailJobDue(deps))) return summary;
  const order: (EmailJobKind | null)[] = kind
    ? [kind]
    : orderId
      ? [null]
      : [
          "ops_alert",
          null,
          "event_published",
          "organiser_joined",
          "account_deletion_request",
          ...TICKET_TRANSFER_EMAIL_KINDS,
          "onboarding",
          "account_deleted",
          "event_reminder",
          "holder_message",
          "host_sale",
        ];
  const phases = order.map((phase) => ({ phase, bulk: phase === "event_reminder" || phase === "holder_message" }));
  const bulkBudget = Math.floor(maxJobs * BULK_SHARE_OF_DRAIN);
  let bulkClaimed = 0;
  let salesClaimed = 0;
  for (const { phase, bulk } of phases) {
    // A drain for one kind (a message's own send) is the whole budget; in the full drain the bulk kinds get their share.
    const limited = bulk && !kind;
    const sales = phase === "host_sale" && !kind;
    while (summary.claimed < maxJobs && Date.now() < deadline) {
      const room = Math.min(
        maxJobs - summary.claimed,
        limited ? bulkBudget - bulkClaimed : sales ? HOST_SALE_DRAIN_MAX_JOBS - salesClaimed : Infinity,
      );
      if (room <= 0) break;
      // Taken before the lease starts, so the lease ends no sooner than this says.
      const leaseEndsAt = Date.now() + EMAIL_LEASE_MS;
      const jobs = await leaseJobs(deps, Math.min(CLAIM_BATCH, room), orderId ?? null, phase);
      if (jobs.length === 0) break;
      summary.claimed += jobs.length;
      if (limited) bulkClaimed += jobs.length;
      if (sales) salesClaimed += jobs.length;
      for (const job of jobs) await runJob(deps, job, leaseEndsAt, summary, random);
    }
  }
  return summary;
}

export function sendTicketEmailSoon(deps: Deps, orderId: string): void {
  deps.defer(async () => {
    await drainEmailOutbox(deps, { orderId, maxJobs: 1 });
  });
}

/**
 * After an order is paid or a free booking confirmed: the buyer's ticket
 * email, then, only once that has gone, that event's sale email to its host
 * if it's due (docs/architecture.md, "Sale emails"). All after the response,
 * sharing one DRAIN_BUDGET_MS. A failure on the host's side is logged with
 * its SQLSTATE only and left to the cron route; before the migrations are
 * applied there's nothing to do, silently (the cron route warns once).
 */
export function sendOrderEmailsSoon(deps: Deps, orderId: string): void {
  deps.defer(async () => {
    const deadline = Date.now() + DRAIN_BUDGET_MS;
    const ticket = await drainEmailOutbox(deps, { orderId, maxJobs: 1 });
    const left = deadline - Date.now();
    // The mail server is struggling, or time is up: the cron route sends the ticket first, then this.
    if (ticket.claimed > ticket.sent || left <= 0) return;
    try {
      const queue = queueOrderSale(orderId);
      await deps.db.query(queue.call, queue.params);
      const leaseEndsAt = Date.now() + EMAIL_LEASE_MS;
      const jobs = await deps.db.query<ClaimedJob>(`select * from private.lease_host_sale_job($1, $2::interval, $3)`, [
        orderId,
        EMAIL_LEASE,
        MAX_EMAIL_ATTEMPTS,
      ]);
      for (const job of jobs) await runJob(deps, job, leaseEndsAt, { claimed: 1, sent: 0, retrying: 0, failed: 0 }, Math.random);
    } catch (err) {
      const code = pgErrorCode(err);
      if (code !== PG_UNDEFINED_FUNCTION) console.error(`Host sale emails: sending after an order failed (SQLSTATE ${code ?? "unknown"}).`);
    }
  });
}

/** Ops alerts sent per run straight after a response (at most 20 are queued a day). */
export const OPS_ALERT_DRAIN_MAX_JOBS = 20;

/** Queues a run over due ops alerts for straight after the response. Cheap when there are none. */
export function sendOpsAlertsSoon(deps: Deps): void {
  deps.defer(async () => {
    await drainEmailOutbox(deps, { kind: "ops_alert", maxJobs: OPS_ALERT_DRAIN_MAX_JOBS });
  });
}

/**
 * Waitlist emails sent straight after a response that may have freed tickets
 * (a refund, an admin's edit, an approval). private.notify_waitlist queues
 * at most 100 per event in 12 hours; whatever this run doesn't send within
 * DRAIN_BUDGET_MS waits for the cron route.
 */
export const WAITLIST_DRAIN_MAX_JOBS = 100;

/** Queues a run over due waitlist emails (any event) for straight after the response. Cheap when there are none. */
export function sendWaitlistEmailsSoon(deps: Deps): void {
  deps.defer(async () => {
    await drainEmailOutbox(deps, { kind: "waitlist_available", maxJobs: WAITLIST_DRAIN_MAX_JOBS });
  });
}

/**
 * Follower emails queued by a publish (private.notify_followers), sent
 * straight after the response that published the event (an approval, an
 * admin's create or edit). Up to 500 a day are queued platform-wide; whatever
 * this run doesn't send within DRAIN_BUDGET_MS, and emails scheduled for later
 * (one a day per follower per organiser), wait for the cron route.
 */
export const FOLLOWER_DRAIN_MAX_JOBS = 100;

/** Queues a run over due follower emails (any organiser) for straight after the response. Cheap when there are none. */
export function sendFollowerEmailsSoon(deps: Deps): void {
  deps.defer(async () => {
    await drainEmailOutbox(deps, { kind: "organiser_new_events", maxJobs: FOLLOWER_DRAIN_MAX_JOBS });
  });
}

/**
 * After a publish (or an admin's edit that may publish or free tickets): the
 * waitlist's emails, then the followers', in one run sharing one
 * DRAIN_BUDGET_MS, so the route's maxDuration (60 s) still covers both.
 */
export function sendPublishEmailsSoon(deps: Deps): void {
  deps.defer(async () => {
    const deadline = Date.now() + DRAIN_BUDGET_MS;
    await drainEmailOutbox(deps, { kind: "waitlist_available", maxJobs: WAITLIST_DRAIN_MAX_JOBS });
    const left = deadline - Date.now();
    if (left > 0) {
      await drainEmailOutbox(deps, { kind: "organiser_new_events", maxJobs: FOLLOWER_DRAIN_MAX_JOBS, budgetMs: left });
    }
  });
}

/** Onboarding emails sent straight after a response that queued one (any due ones). */
export const ONBOARDING_DRAIN_MAX_JOBS = 10;

/**
 * Queues a run over due onboarding emails for straight after the response
 * that queued one (an application, an invite, an approval, an organiser link).
 * Cheap when there are none; one queued for later (the next steps, an hour
 * after approval) waits for the cron route.
 */
export function sendOnboardingEmailsSoon(deps: Deps): void {
  deps.defer(async () => {
    await drainEmailOutbox(deps, { kind: "onboarding", maxJobs: ONBOARDING_DRAIN_MAX_JOBS });
  });
}

/** Notes that confirm a deletion, sent straight after the response to it (any due ones). */
export const ACCOUNT_DELETED_DRAIN_MAX_JOBS = 5;

/**
 * Queues a run over due `account_deleted` notes for straight after the
 * response to a deletion. Whatever it doesn't send waits for the cron route.
 */
export function sendAccountDeletedEmailSoon(deps: Deps): void {
  deps.defer(async () => {
    await drainEmailOutbox(deps, { kind: "account_deleted", maxJobs: ACCOUNT_DELETED_DRAIN_MAX_JOBS });
  });
}

/** Messages to ticket holders sent straight after an organiser queues one (the rest wait for the cron route). */
export const HOLDER_MESSAGE_DRAIN_MAX_JOBS = 100;

/**
 * Queues a run over due messages to ticket holders for straight after the
 * response that queued them: up to HOLDER_MESSAGE_DRAIN_MAX_JOBS within
 * DRAIN_BUDGET_MS. Whatever it doesn't send waits for the cron route.
 */
export function sendHolderMessagesSoon(deps: Deps): void {
  deps.defer(async () => {
    await drainEmailOutbox(deps, { kind: "holder_message", maxJobs: HOLDER_MESSAGE_DRAIN_MAX_JOBS });
  });
}

/** Review emails sent straight after a submission or application (any due ones, of that kind). */
export const REVIEW_DRAIN_MAX_JOBS = 10;

/**
 * After an organiser's own publish (POST /api/events/{id}/publish): the
 * followers' emails (private.notify_followers), then the admins'
 * "published by an organiser" emails, in one run sharing one
 * DRAIN_BUDGET_MS, so the route's maxDuration (60 s) covers both. Whatever
 * doesn't fit waits for the cron route.
 */
export function sendSelfPublishEmailsSoon(deps: Deps): void {
  deps.defer(async () => {
    const deadline = Date.now() + DRAIN_BUDGET_MS;
    await drainEmailOutbox(deps, { kind: "organiser_new_events", maxJobs: FOLLOWER_DRAIN_MAX_JOBS });
    const left = deadline - Date.now();
    if (left > 0) {
      await drainEmailOutbox(deps, { kind: "event_published", maxJobs: REVIEW_DRAIN_MAX_JOBS, budgetMs: left });
    }
  });
}

/**
 * Queues a run over due admin review emails of `kind` for straight after the
 * response that queued one (a submission, an application, a join with an
 * organiser link, a host's deletion request). Cheap when there are none; one
 * queued for later (the hourly throttle) waits for the cron route.
 */
export function sendReviewEmailsSoon(
  deps: Deps,
  kind: "event_review" | "organiser_review" | "organiser_joined" | "account_deletion_request",
): void {
  deps.defer(async () => {
    await drainEmailOutbox(deps, { kind, maxJobs: REVIEW_DRAIN_MAX_JOBS });
  });
}
