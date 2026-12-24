import { PG_UNDEFINED_COLUMN, PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "./db";
import type { HostSaleLine } from "./host-sale-email";
import type { OrderLineItem } from "./types";

/**
 * Sale emails for hosts: the limits, and what the database steps are called
 * with (docs/architecture.md, "Sale emails";
 * supabase/migrations/20261227000000_host_sale_emails.sql and
 * 20261227000100_host_sales.sql). The email itself is ./host-sale-email.ts;
 * it's sent by the outbox (./email-outbox.ts).
 */
export const HOST_SALE_LIMITS = {
  /** An event's next sale email goes out no sooner than this after its last; the sales in between share it. */
  window: "30 minutes",
  /** The same, for an event whose tickets are all free. */
  freeWindow: "3 hours",
  /** Sale emails per event in any 24 hours. Past it, sales wait for one email when the oldest is a day old. */
  dailyPerEvent: 10,
  /** Sale emails per host in 24 hours, across their events; also how many can be queued for one host at once. */
  dailyPerHost: 30,
  /** How many of those may be about free bookings only, so a host's free events leave room for their paid sales. */
  dailyPerHostFree: 20,
  /** A sale older than this is never emailed: it would be old news (the Orders tab has it). */
  maxAge: "48 hours",
} as const;

/** Sale emails sent a day, platform-wide; `free`: how many of them may be about free bookings only. */
export const HOST_SALE_EMAILS_DAILY = { all: 200, free: 100 } as const;

/** Events a cron run queues a sale email for; the next run takes the rest. */
export const HOST_SALE_EVENTS_PER_RUN = 200;

/** What private.queue_host_sale_emails is called with, for `hostJobs` queued per host at most. Each throws if it fails. */
const queueArgs = (limit: string, hostJobs: string, orderId: string) =>
  `private.queue_host_sale_emails(${limit}, ${hostJobs}, $1::interval, $2::interval, $3, $4::interval, ${orderId})`;
const { window, freeWindow, dailyPerEvent, dailyPerHost, dailyPerHostFree, maxAge } = HOST_SALE_LIMITS;
const LIMITS = [window, freeWindow, dailyPerEvent, maxAge];
/** The sale was for money (Support Sheltüh isn't the host's). */
const PAID_SALE = `o.total_cents > o.support_cents`;

/** Queues the event of one order: a paid sale may use the places a host's free events are kept out of. */
export const queueOrderSale = (orderId: string) => ({
  call: `select ${queueArgs("1", `case when exists (select 1 from public.orders o where o.id = $5 and ${PAID_SALE}) then $6::int else $7::int end`, "$5")}`,
  params: [...LIMITS, orderId, dailyPerHost, dailyPerHostFree],
});

/**
 * Queues what's waiting, for a cron run: first the events with a paid sale,
 * hosts taking turns, then the rest, which stop at `dailyPerHostFree` queued
 * for their host. Two statements, to run in this order.
 */
export const QUEUE_WAITING_SALES = [
  {
    call: `select ${queueArgs("1", "$5", "w.order_id")}
             from (select x.order_id
                     from (select distinct on (s.event_id) s.order_id, s.event_id, s.sold_at, e.organiser_id
                             from private.host_sales s
                             join public.orders o on o.id = s.order_id and o.status = 'paid' and ${PAID_SALE}
                             join public.events e on e.id = s.event_id
                            where s.job_id is null and not s.refused and s.sold_at > now() - $4::interval
                              and not exists (select 1 from private.email_outbox j
                                               where j.host_sale_event_id = s.event_id and j.status in ('pending', 'sending'))
                            order by s.event_id, s.sold_at) x
                    order by row_number() over (partition by x.organiser_id order by x.sold_at, x.event_id), x.sold_at, x.event_id
                    limit $6) w`,
    params: [...LIMITS, dailyPerHost, HOST_SALE_EVENTS_PER_RUN],
  },
  {
    call: `select ${queueArgs("$6", "$5", "null")}`,
    params: [...LIMITS, dailyPerHostFree, HOST_SALE_EVENTS_PER_RUN],
  },
];

/** One sale email's place in every allowance it counts towards, as takeSaleAllowance took it. */
export interface SaleAllowance {
  userId: string;
  free: boolean;
  /** The database's time then, as text: which 24-hour window the hits are in. */
  at: string;
}

/**
 * Takes one email from the host's allowance (and, for free bookings only,
 * from the host's smaller one), then from the platform's. When one is used
 * up, nothing is taken from the others.
 */
export async function takeSaleAllowance(
  db: Db,
  userId: string,
  free: boolean,
): Promise<{ taken: SaleAllowance } | { taken: null; short: "host" | "platform" | "free" }> {
  const [row] = await db.query<{ allowance: "ok" | "host" | "free" | "platform" | "host_free"; at: string }>(
    `select case when $3::boolean and not private.take_rate_limit($1::uuid, 'host_sale_free_emails', $6, interval '24 hours') then 'host_free'
                 else private.take_host_sale_allowance($1::uuid, $2, $3, $4, $5) end as allowance, now()::text as at`,
    [userId, dailyPerHost, free, HOST_SALE_EMAILS_DAILY.free, HOST_SALE_EMAILS_DAILY.all, dailyPerHostFree],
  );
  if (row.allowance === "ok") return { taken: { userId, free, at: row.at } };
  if (row.allowance === "host_free") return { taken: null, short: "host" };
  // The database gave back its own three; the host's free one was taken before them.
  if (free) await giveBack(db, "host_sale_free_emails", dailyPerHostFree, row.at, userId);
  return { taken: null, short: row.allowance };
}

/**
 * Takes one hit off a counter, if it's still in the window that was open at
 * `at`. A counter stops at one past its limit once something has been turned
 * away, so it's brought back to the limit first: otherwise the hit given back
 * would make no room. The last hit takes the row with it: a counter is never 0
 * (the tables' own check), and no row means none used.
 * `at` goes as text: the driver rounds a timestamptz parameter down to the
 * millisecond, which would put it before a window opened at `at` itself.
 */
async function giveBack(db: Db, bucket: string, limit: number, at: string, userId?: string): Promise<void> {
  const table = userId ? "private.rate_limits" : "private.platform_rate_limits";
  const open = `bucket = $1 and window_started_at <= $3::text::timestamptz${userId ? " and user_id = $4::uuid" : ""}`;
  await db.query(
    `with emptied as (delete from ${table} where ${open} and least(hits, $2::integer) <= 1)
     update ${table} set hits = least(hits, $2::integer) - 1 where ${open} and least(hits, $2::integer) > 1`,
    [bucket, limit, at, ...(userId ? [userId] : [])],
  );
}

/**
 * Gives an email's place back, in every allowance it was taken from: only for
 * one known not to have been delivered. One row at a time, so it can't
 * deadlock with another email taking them. Never throws: at worst the day's
 * allowance is one short.
 */
export async function returnSaleAllowance(db: Db, { userId, free, at }: SaleAllowance): Promise<void> {
  try {
    await giveBack(db, "host_sale_emails", dailyPerHost, at, userId);
    if (free) await giveBack(db, "host_sale_free_emails", dailyPerHostFree, at, userId);
    if (free) await giveBack(db, "host_sale_free_emails_daily", HOST_SALE_EMAILS_DAILY.free, at);
    await giveBack(db, "host_sale_emails_daily", HOST_SALE_EMAILS_DAILY.all, at);
  } catch (err) {
    console.error(`Host sale emails: an unused place in the day's allowance wasn't given back (SQLSTATE ${pgErrorCode(err) ?? "unknown"}).`);
  }
}

/**
 * True when `err` is an undefined table / function / column error AND the
 * catalogue confirms the migrations aren't applied (this code deployed first,
 * or only the first of the two run):
 * then there are no sale emails and no setting, and nothing else changes.
 */
export async function hostSalesSchemaMissing(db: Db, err: unknown): Promise<boolean> {
  const code = pgErrorCode(err);
  if (code !== PG_UNDEFINED_TABLE && code !== PG_UNDEFINED_FUNCTION && code !== PG_UNDEFINED_COLUMN) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(
      `select (to_regclass('private.host_sale_email_opt_outs') is null
               or to_regprocedure('private.set_host_sale_emails(uuid,uuid,boolean,integer,interval)') is null) as missing`,
    );
    return row?.missing === true;
  } catch {
    return false;
  }
}

/**
 * The orders' lines added up by ticket type, in the order first sold. A type
 * whose name, price or group size changed between two orders keeps a line
 * for each, so every line's price is the one that was paid.
 */
export function mergeSaleLines(orders: readonly (readonly OrderLineItem[])[]): HostSaleLine[] {
  const lines = new Map<string, HostSaleLine>();
  for (const item of orders.flat()) {
    const admits = item.admits ?? 1;
    const key = JSON.stringify([item.ticketTypeId, item.ticketTypeName, item.unitPriceCents, admits]);
    const line = lines.get(key);
    if (line) {
      line.quantity += item.quantity;
      line.amountCents += item.unitPriceCents * item.quantity;
    } else {
      lines.set(key, {
        ticketTypeName: item.ticketTypeName,
        quantity: item.quantity,
        admits,
        amountCents: item.unitPriceCents * item.quantity,
      });
    }
  }
  return [...lines.values()];
}
