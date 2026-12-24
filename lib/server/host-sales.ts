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
  /** A sale older than this is never emailed: it would be old news (the Orders tab has it). */
  maxAge: "48 hours",
} as const;

/** Sale emails sent a day, platform-wide; `free`: how many of them may be about free bookings only. */
export const HOST_SALE_EMAILS_DAILY = { all: 200, free: 100 } as const;

/** Events a cron run queues a sale email for; the next run takes the rest. */
export const HOST_SALE_EVENTS_PER_RUN = 200;

/** private.queue_host_sale_emails, for up to `limit` events, or only the event of `orderId`. Throws if it fails. */
export const QUEUE_HOST_SALES_SQL = `select private.queue_host_sale_emails($1, $2, $3::interval, $4::interval, $5, $6::interval, $7) as queued`;
export function queueHostSalesParams(limit: number, orderId: string | null): unknown[] {
  const { dailyPerHost, window, freeWindow, dailyPerEvent, maxAge } = HOST_SALE_LIMITS;
  return [limit, dailyPerHost, window, freeWindow, dailyPerEvent, maxAge, orderId];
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
