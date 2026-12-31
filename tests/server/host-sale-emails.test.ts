import { readdirSync, readFileSync } from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createSmtpSender, type EmailMessage } from "@/lib/server/email";
import {
  drainEmailOutbox,
  HOST_SALE_DRAIN_MAX_JOBS,
  HOST_SALE_UNCERTAIN,
  mayHaveBeenDelivered,
} from "@/lib/server/email-outbox";
import { HOST_SALE_EMAILS_DAILY, HOST_SALE_LIMITS, QUEUE_WAITING_SALES, returnSaleAllowance, takeSaleAllowance } from "@/lib/server/host-sales";
import type { Db } from "@/lib/server/db";
import { adminSuspendOrganiser } from "@/lib/server/handlers/admin";
import { runEmailOutboxCron } from "@/lib/server/handlers/email-outbox";
import { confirmFreeOrder } from "@/lib/server/handlers/free-orders";
import { createCheckout, stripeWebhook } from "@/lib/server/handlers/orders";
import { getSaleEmails, setSaleEmails, SALE_EMAILS_LIMIT } from "@/lib/server/handlers/sale-emails";
import type { EventRecord } from "@/lib/server/types";
import { CRON_SECRET, embeddedSession, sessionAmount, SITE_URL, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { seatedEvent } from "./helpers/seating";
import { createTestDb, setupSql } from "./helpers/test-db";

// Sale emails for hosts: docs/architecture.md, "Sale emails";
// supabase/migrations/20261227000000_host_sale_emails.sql and 20261227000100_host_sales.sql; lib/server/host-sales.ts;
// lib/server/host-sale-email.ts; lib/server/email-outbox.ts (deliverHostSaleEmail, sendOrderEmailsSoon).

const BUYER = "very.secret.buyer@example.com";
const BUYER_NAME = "Marigold Buyerson";

let api: TestApi;
let reset: () => Promise<void>;
let serverUrl: string | undefined;
let admin: { token: string; userId: string };
let host: { token: string; userId: string; email: string; organiserId: string };
let event: EventRecord;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  serverUrl = testDb.url;
  api = new TestApi(testDb.db);
});

const TICKETS = [
  { id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 600 },
  { id: "vip", name: "VIP", priceCents: 8000, feePolicy: "organiser-absorbs", quantityAvailable: 20 },
];

let sessions = 0;
beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
  host = await approvedOrganiser(api, admin, {}, { saleEmails: true });
  event = await publish({ ticketTypes: TICKETS });
  api.stripe.checkout.sessions.create.mockImplementation(async () => embeddedSession(`cs_test_sale_${++sessions}`));
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Publishes the host's event, then drops what the setup queued, so the outbox holds only what a test makes. */
async function publish(overrides: Record<string, unknown>, who: { token: string; organiserId: string } = host) {
  const made = await publishedEvent(api, who, admin, overrides);
  if (who === host) await enablePayouts(api, who.organiserId);
  await api.runDeferred();
  await api.db.query(`delete from private.email_outbox`);
  api.sendEmail.mockClear();
  return made;
}

/** A real paid order: checkout, then Stripe's signed webhook. The after-response work is left for the test to run. */
async function pay(lineItems = [{ ticketTypeId: "ga", quantity: 1 }], paymentIntent = `pi_${sessions}`) {
  const res = await api.call(createCheckout, {
    params: { eventId: event.eventId },
    body: { lineItems, buyerEmail: BUYER, buyerName: BUYER_NAME },
  });
  expect(res.status).toBe(201);
  const orderId = api.stripe.checkout.sessions.create.mock.calls.at(-1)![0].client_reference_id as string;
  expect((await api.send(stripeWebhook, webhook(orderId, paymentIntent))).status).toBe(200);
  return orderId;
}

const webhook = async (orderId: string, paymentIntent: string) =>
  stripeWebhookRequest({
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_1",
        object: "checkout.session",
        client_reference_id: orderId,
        payment_status: "paid",
        customer_details: { email: BUYER },
        payment_intent: paymentIntent,
        ...(await sessionAmount(api.db, orderId)),
      },
    },
  });

/** `n` orders becoming paid at once, straight in the database (the trigger's path; no ticket emails). */
async function sell(n: number, of: { eventId: string; organiserId: string } = event, priceCents = 3000): Promise<string[]> {
  const rows = await api.db.query<{ id: string }>(
    `insert into public.orders (id, event_id, organiser_id, event_title, buyer_email, line_items,
       subtotal_cents, buyer_fee_cents, total_cents, application_fee_cents, status)
     select 'ord_' || replace(gen_random_uuid()::text, '-', ''), $1, $2, 'Test event', $3,
            jsonb_build_array(jsonb_build_object('ticketTypeId', 'ga', 'ticketTypeName', 'General admission', 'unitPriceCents', $5::int,
                                                 'feePolicy', 'buyer-pays', 'quantity', 1)),
            $5::int, $6::int, $5::int + $6::int, $6::int, 'pending'
       from generate_series(1, $4::int) returning id`,
    [of.eventId, of.organiserId, BUYER, n, priceCents, priceCents === 0 ? 0 : 230],
  );
  const ids = rows.map((r) => r.id);
  await api.db.query(`update public.orders set status = 'paid' where id = any($1::text[])`, [ids]);
  return ids;
}

const cron = (as: TestApi = api) =>
  as.send(runEmailOutboxCron, new Request(`${SITE_URL}/api/cron/email-outbox`, { headers: { authorization: `Bearer ${CRON_SECRET}` } }));

const toHost = (as: TestApi = api): EmailMessage[] => as.sendEmail.mock.calls.map(([m]) => m).filter((m) => m.to === host.email);

const jobs = () =>
  api.db.query<{ id: string; status: string; attempts: number; last_error: string | null; secs: number }>(
    `select id::text, status, attempts, last_error, extract(epoch from (next_attempt_at - now()))::float as secs
       from private.email_outbox where kind = 'host_sale' order by id`,
  );
const sales = () =>
  api.db.query<{ order_id: string; job_id: string | null; started: boolean }>(
    `select order_id, job_id::text as job_id, send_started_at is not null as started from private.host_sales order by sold_at, order_id`,
  );
/** Moves everything the outbox knows about sale emails into the past, as if `interval` had gone by. */
const later = (interval: string) =>
  api.db.query(
    `update private.email_outbox set next_attempt_at = next_attempt_at - $1::interval, sent_at = sent_at - $1::interval,
            lease_expires_at = lease_expires_at - $1::interval where kind = 'host_sale'`,
    [interval],
  );

async function queue() {
  for (const { call, params } of QUEUE_WAITING_SALES) await api.db.query(call, params);
}
/** Makes the sales recorded so far `interval` older. */
const age = (interval: string) => api.db.query(`update private.host_sales set sold_at = sold_at - $1::interval`, [interval]);
const hits = async (bucket: string) =>
  (
    await api.db.query<{ hits: number }>(
      `select hits from private.platform_rate_limits where bucket = $1 union all select hits from private.rate_limits where bucket = $1`,
      [bucket],
    )
  )[0]?.hits;
const FREE = [{ id: "ga", name: "Entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 40 }];

/** `n` confirmed free bookings, straight in the database. */
async function bookFree(n: number, of: { eventId: string; organiserId: string }) {
  for (const id of await sell(n, of, 0)) expect(id).toMatch(/^ord_/);
}

describe("every way an order is fulfilled", () => {
  it("a card payment (webhook): the buyer's ticket first, then the host is told, straight after the response", async () => {
    const orderId = await pay([
      { ticketTypeId: "ga", quantity: 2 },
      { ticketTypeId: "vip", quantity: 1 },
    ]);
    expect(api.sendEmail).not.toHaveBeenCalled(); // nothing is sent before the webhook has answered
    await api.runDeferred();
    expect(api.sendEmail.mock.calls.map(([m]) => m.to)).toEqual([BUYER, host.email]);

    const [mail] = toHost();
    expect(mail.subject).toBe("3 tickets sold: Neon Static");
    expect(mail.text).toContain("You sold 3 tickets to Neon Static.");
    expect(mail.text).toContain("2 × General admission: A$60.00");
    expect(mail.text).toContain("1 × VIP: A$80.00");
    // The VIP fee (6% + A$0.50) is the host's; the GA fee was on top.
    expect(mail.text).toContain("Booking fees you cover: −A$5.30");
    expect(mail.text).toContain("Your share, after fees: A$134.70");
    expect(mail.text).toContain("Tickets sold so far: 3 of 620");
    expect(mail.text).toContain(`View orders: ${SITE_URL}/dashboard/events/${event.eventId}/orders`);
    expect(mail.text).toContain(`Turn off sale emails: ${SITE_URL}/dashboard/profile#sale-emails`);

    // The share is what the payouts and analytics count for the order.
    const [order] = await api.db.query<{ net: number }>(
      `select total_cents - support_cents - application_fee_cents as net from public.orders where id = $1`,
      [orderId],
    );
    expect(order.net).toBe(13470);
  });

  it("Stripe redelivering the webhook never reports the sale twice", async () => {
    const orderId = await pay(undefined, "pi_again");
    await api.runDeferred();
    for (let i = 0; i < 2; i++) await api.send(stripeWebhook, webhook(orderId, "pi_again"));
    await api.runDeferred();
    await later("2 hours");
    await cron();
    expect(toHost()).toHaveLength(1);
    expect(await sales()).toHaveLength(1);
  });

  it("a signed-in member's free booking", async () => {
    event = await publish({ title: "Free Night", ticketTypes: [{ id: "ga", name: "Entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 40 }] });
    const member = await api.signUp({ email: BUYER });
    const res = await api.call(createCheckout, {
      token: member.token,
      params: { eventId: event.eventId },
      body: { lineItems: [{ ticketTypeId: "ga", quantity: 2 }], buyerEmail: BUYER, buyerName: BUYER_NAME },
    });
    expect(res.status).toBe(201);
    await api.runDeferred();
    const [mail] = toHost();
    expect(mail.subject).toBe("2 free tickets booked: Free Night");
    expect(mail.text).toContain("2 × Entry: Free");
    expect(mail.text).toContain("Total: Free");
    expect(mail.text).toContain("Tickets booked so far: 2 of 40");
    expect(mail.text).not.toMatch(/A\$|fees/);
  });

  it("a guest's free booking: only once they confirm it, not when they ask", async () => {
    event = await publish({ title: "Free Night", ticketTypes: [{ id: "ga", name: "Entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 40 }] });
    const res = await api.call(createCheckout, {
      params: { eventId: event.eventId },
      body: { lineItems: [{ ticketTypeId: "ga", quantity: 1 }], buyerEmail: BUYER, buyerName: BUYER_NAME },
    });
    expect(res.status).toBe(202);
    await api.runDeferred();
    expect(toHost()).toHaveLength(0);
    expect(await sales()).toEqual([]);
    const link = api.sendEmail.mock.calls.map(([m]) => m).find((m) => m.to === BUYER)!;
    const token = link.text.match(/\/checkout\/confirm#token=([A-Za-z0-9_-]+)/)![1];
    expect((await api.call(confirmFreeOrder, { body: { token } })).status).toBe(200);
    await api.runDeferred();
    // Again, by a second click: no second sale.
    expect((await api.call(confirmFreeOrder, { body: { token } })).body.alreadyConfirmed).toBe(true);
    await api.runDeferred();
    expect(toHost().map((m) => m.subject)).toEqual(["1 free ticket booked: Free Night"]);
  });

  it("any other path that makes an order paid is picked up by the next cron run", async () => {
    await sell(1);
    expect(await jobs()).toEqual([]);
    expect((await cron()).status).toBe(200);
    expect(toHost()).toHaveLength(1);
  });

  it("an order that never becomes paid is no sale", async () => {
    await insertOrder(api, event, BUYER, "pending");
    await insertOrder(api, event, BUYER, "failed");
    const oversold = await insertOrder(api, event, BUYER, "pending");
    await api.db.query(`update public.orders set status = 'oversold_refund_required' where id = $1`, [oversold]);
    await cron();
    expect(await sales()).toEqual([]);
    expect(toHost()).toHaveLength(0);
  });

  it("sales from before the migration have no record, so nothing is ever sent about them", async () => {
    // An order that was already paid when the trigger arrived: inserted paid, it never becomes paid.
    const old = await insertOrder(api, event, BUYER, "paid");
    await api.db.query(`update public.orders set status = 'paid', updated_at = now() where id = $1`, [old]);
    await cron();
    expect(await sales()).toEqual([]);
    expect(toHost()).toHaveLength(0);
  });
});

describe("no buyer details", () => {
  it("neither the email, the records nor the logs name the buyer, their address or the order's id", async () => {
    const logs = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const ids = [await pay(), await pay()];
    api.sendEmail.mockImplementation(async (m) => {
      if (m.to === host.email) throw new Error(`550 rejected ${BUYER}`);
    });
    await cron(); // fails, so the failure is logged
    api.sendEmail.mockResolvedValue(undefined);
    await later("10 minutes");
    await cron();
    const mails = toHost();
    expect(mails).toHaveLength(2); // the refused copy and the delivered one
    const records = JSON.stringify([
      await api.db.query(`select kind, host_sale_event_id, last_error from private.email_outbox where kind = 'host_sale'`),
      logs.map((l) => l.mock.calls),
    ]);
    for (const text of [...mails.flatMap((m) => [m.subject, m.text, m.html, JSON.stringify(m.headers)]), records]) {
      expect(text).not.toContain(BUYER);
      expect(text).not.toContain("secret.buyer");
      expect(text).not.toContain("Marigold");
      expect(text).not.toContain("Buyerson");
      for (const id of ids) {
        expect(text).not.toContain(id);
        expect(text.toUpperCase()).not.toContain(id.slice(4, 12).toUpperCase());
      }
    }
  });
});

describe("grouping and the ceiling", () => {
  it("the first sale goes out at once; the next ones wait for the window and share one email", async () => {
    await pay();
    await api.runDeferred();
    expect(toHost()).toHaveLength(1);
    for (let i = 0; i < 3; i++) await pay([{ ticketTypeId: "ga", quantity: 2 }]);
    await api.runDeferred();
    await cron();
    expect(toHost()).toHaveLength(1);
    const waiting = (await jobs()).filter((j) => j.status === "pending");
    expect(waiting).toHaveLength(1);
    expect(waiting[0].secs).toBeGreaterThan(29 * 60);
    expect(waiting[0].secs).toBeLessThanOrEqual(30 * 60);

    await later("31 minutes");
    await cron();
    expect(toHost()).toHaveLength(2);
    const grouped = toHost()[1];
    expect(grouped.subject).toBe("6 tickets sold: Neon Static");
    expect(grouped.text).toContain("You sold 6 tickets to Neon Static in 3 orders.");
    expect(grouped.text).toContain("6 × General admission: A$180.00");
    expect(grouped.text).toContain("Your share, after fees: A$180.00");
    expect(grouped.text).toContain("Sales close together are grouped into one email.");
    // Nothing left to say.
    await later("1 day");
    await cron();
    expect(toHost()).toHaveLength(2);
  });

  it("a sell-out of 500 orders is two emails, not 500", async () => {
    await sell(1);
    await cron();
    await sell(499);
    for (let i = 0; i < 4; i++) await cron();
    expect(toHost()).toHaveLength(1);
    await later("31 minutes");
    await cron();
    expect(toHost().map((m) => m.subject)).toEqual(["1 ticket sold: Neon Static", "499 tickets sold: Neon Static"]);
  });

  it("at most ten in any 24 hours, the tenth says so, and the next covers everything since", async () => {
    for (let i = 0; i < HOST_SALE_LIMITS.dailyPerEvent; i++) {
      await sell(1);
      await cron();
      await later("31 minutes");
    }
    expect(toHost()).toHaveLength(10);
    const notice = "This event has had 10 sale emails in a day, which is the most we send.";
    expect(toHost()[8].text).not.toContain(notice);
    expect(toHost()[9].text).toContain(notice);

    await sell(3);
    await cron();
    const held = (await jobs()).at(-1)!;
    // The first went out 10 x 31 minutes ago.
    expect(held.secs).toBeGreaterThan((24 * 60 - 311) * 60);
    expect(held.secs).toBeLessThanOrEqual((24 * 60 - 309) * 60);
    await later("6 hours");
    await cron();
    expect(toHost()).toHaveLength(10);
    await sell(2);
    await later("13 hours");
    await cron();
    expect(toHost().map((m) => m.subject).at(-1)).toBe("5 tickets sold: Neon Static");
    expect(toHost()).toHaveLength(11);
  });

  it("each event has its own window", async () => {
    const other = await publish({ title: "Second Room", ticketTypes: TICKETS });
    await sell(1);
    await sell(1, other);
    await cron();
    expect(toHost().map((m) => m.subject).sort()).toEqual(["1 ticket sold: Neon Static", "1 ticket sold: Second Room"]);
  });

  it("past the platform's daily allowance the email waits an hour, without using an attempt", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    await api.db.query(`insert into private.platform_rate_limits (bucket, window_started_at, hits) values ('host_sale_emails_daily', now(), $1)`, [
      HOST_SALE_EMAILS_DAILY.all,
    ]);
    const second = await publish({ title: "Second Room", ticketTypes: TICKETS });
    await sell(1);
    await cron();
    await sell(1, second);
    await cron();
    await api.runDeferred();
    expect(toHost()).toHaveLength(0);
    expect(await jobs()).toMatchObject([{ status: "pending", attempts: 0 }, { status: "pending", attempts: 0 }]);
    // The host's own allowance isn't used by an email that didn't go.
    expect(await hits("host_sale_emails")).toBeUndefined();
    // The admins hear once a day, not once a job.
    const alerts = api.sendEmail.mock.calls.map(([m]) => m);
    expect(alerts.map((m) => m.subject)).toEqual(["Sheltüh ops alert: Hosts' sale emails are on hold"]);
    expect(alerts[0].text).toContain("sent its 200 sale emails for the day");
    await api.db.query(`delete from private.email_outbox where host_sale_event_id = $1`, [second.eventId]);
    await api.db.query(`delete from private.platform_rate_limits`);
    await sell(1);
    await later("61 minutes");
    await cron();
    expect(toHost().map((m) => m.subject)).toEqual(["2 tickets sold: Neon Static"]);
  });

  it("an event whose tickets are all free waits three hours between emails, not 30 minutes", async () => {
    const free = await publish({ title: "Free Night", ticketTypes: FREE });
    await bookFree(1, free);
    await cron();
    expect(toHost()).toHaveLength(1);
    await bookFree(4, free);
    await cron();
    await later("31 minutes");
    await cron();
    expect(toHost()).toHaveLength(1);
    await later("150 minutes");
    await cron();
    expect(toHost().map((m) => m.subject)).toEqual(["1 free ticket booked: Free Night", "4 free tickets booked: Free Night"]);
  });

  it("a sale more than 48 hours old is never emailed, whether nothing queued it or its job waited too long", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    // Recorded while the app that emails them wasn't live (the migration ran early, or the app was rolled back).
    await sell(3);
    await age("49 hours");
    await cron();
    expect(await jobs()).toEqual([]);
    // With a newer one, only that.
    await sell(1);
    await cron();
    expect(toHost().map((m) => m.subject)).toEqual(["1 ticket sold: Neon Static"]);
    // Queued, tried once, and held up past the two days.
    await later("31 minutes");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await sell(2);
    api.sendEmail.mockRejectedValueOnce(new Error("451 later"));
    await cron();
    await age("49 hours");
    await later("1 hour");
    await cron();
    expect(toHost()).toHaveLength(2); // the first, and the refused try
    expect((await jobs()).at(-1)).toMatchObject({ status: "failed", last_error: "no sale left to report: refunded, or too old" });
  });

  it("totals past an integer are written out in full", async () => {
    await api.db.query(`update public.ticket_types set quantity_available = 2000000000 where event_id = $1`, [event.eventId]);
    await sell(1);
    await cron();
    expect(toHost()[0].text).toContain("Tickets sold so far: 0 of 4,000,000,000");
  });
});

describe("one host's bookings don't hold up another's", () => {
  /**
   * `n` more published events of the host's, copied in the database, each with one booking. Every column but the
   * generated ones (events.city), which can't be written.
   */
  async function busyHost(n: number, priceCents: number) {
    const [{ columns }] = await api.db.query<{ columns: string }>(
      `select string_agg(quote_ident(column_name), ', ' order by ordinal_position) as columns
         from information_schema.columns
        where table_schema = 'public' and table_name = 'events' and is_generated = 'NEVER'`,
    );
    const copies = await api.db.query<{ id: string }>(
      `insert into public.events (${columns})
       select ${columns} from (
         select (jsonb_populate_record(e, jsonb_build_object('id', gen_random_uuid(), 'slug', e.slug || '-' || n, 'is_free', $3::boolean))).*
           from public.events e, generate_series(1, $2::int) n where e.id = $1) copy
       returning id::text as id`,
      [event.eventId, n, priceCents === 0],
    );
    await api.db.query(`delete from private.email_outbox`);
    for (const { id } of copies) await sell(1, { eventId: id, organiserId: host.organiserId }, priceCents);
  }

  it("a paid sale goes out at once, and in the first cron run, past a host with 40 busy free events", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const other = await approvedOrganiser(api, admin, { displayName: "Quiet Host" }, { saleEmails: true });
    const quiet = await publish({ title: "Quiet Night", ticketTypes: TICKETS }, other);
    const quieter = await publish({ title: "Quieter Night", ticketTypes: TICKETS }, other);
    await api.db.query(`update public.organisers set stripe_account_id = 'acct_quiet', payouts_enabled = true where id = $1`, [other.organiserId]);
    const toOther = () => api.sendEmail.mock.calls.map(([m]) => m).filter((m) => m.to === other.email).map((m) => m.subject);
    await busyHost(40, 0);
    await queue();
    // At most 20 of theirs are queued at once, as they're all free.
    expect(await jobs()).toHaveLength(HOST_SALE_LIMITS.dailyPerHostFree);

    // Straight after the response: that event's own email, not the oldest of the 20 due.
    const own = event;
    event = quiet;
    await pay();
    await api.runDeferred();
    expect(api.sendEmail.mock.calls.map(([m]) => m.to)).toEqual([BUYER, other.email]);

    // Found by the cron run, together with the busy host's: the hosts take turns.
    await api.db.query(`delete from private.email_outbox where kind = 'host_sale' and status = 'pending'`);
    await sell(1, quieter);
    await cron();
    expect(toOther()).toEqual(["1 ticket sold: Quiet Night", "1 ticket sold: Quieter Night"]);
    expect(toHost().length).toBe(HOST_SALE_DRAIN_MAX_JOBS - 1);

    // Their day's 20 about free bookings, and no more: the rest wait without using an attempt.
    for (let i = 0; i < 4; i++) await cron();
    expect(toHost()).toHaveLength(HOST_SALE_LIMITS.dailyPerHostFree);
    const waiting = (await jobs()).filter((j) => j.status === "pending");
    expect(waiting).toHaveLength(20);
    expect(waiting.every((j) => j.attempts === 0 && j.secs > 3500)).toBe(true);
    expect(await hits("host_sale_emails_daily")).toBe(22);

    // Their own paid sales still go: at once after a payment, and by the cron run.
    event = own;
    await pay();
    await api.runDeferred();
    expect(toHost().at(-1)!.subject).toBe("1 ticket sold: Neon Static");
    const second = await publishedEvent(api, host, admin, { title: "Second Room", ticketTypes: TICKETS });
    await api.runDeferred();
    await sell(1, second);
    await cron();
    expect(toHost().at(-1)!.subject).toBe("1 ticket sold: Second Room");
  });

  it("a host's paid sales use all 30, free ones only 20 of them", async () => {
    for (let i = 0; i < HOST_SALE_LIMITS.dailyPerHostFree; i++) expect((await takeSaleAllowance(api.db, host.userId, true)).taken).not.toBeNull();
    expect(await takeSaleAllowance(api.db, host.userId, true)).toEqual({ taken: null, short: "host" });
    for (let i = 0; i < 10; i++) expect((await takeSaleAllowance(api.db, host.userId, false)).taken).not.toBeNull();
    expect(await takeSaleAllowance(api.db, host.userId, false)).toEqual({ taken: null, short: "host" });
    expect(await hits("host_sale_emails_daily")).toBe(30);
  });

  it("free bookings leave room in the day's allowance for paid sales", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    await api.db.query(
      `insert into private.platform_rate_limits (bucket, window_started_at, hits) values ('host_sale_free_emails_daily', now(), $1), ('host_sale_emails_daily', now(), $1)`,
      [HOST_SALE_EMAILS_DAILY.free],
    );
    const free = await publish({ title: "Free Night", ticketTypes: FREE });
    await bookFree(1, free);
    await sell(1);
    await cron();
    expect(toHost().map((m) => m.subject)).toEqual(["1 ticket sold: Neon Static"]);
    expect((await jobs()).map((j) => j.status).sort()).toEqual(["pending", "sent"]);
    // It waits for the allowance: that isn't a failed attempt.
    expect(await api.db.query(`select attempts from private.email_outbox where kind = 'host_sale' and status = 'pending'`)).toEqual([{ attempts: 0 }]);
  });
});

describe("an allowance is only used by an email that may have gone", () => {
  const BUCKETS = ["host_sale_emails", "host_sale_free_emails", "host_sale_free_emails_daily", "host_sale_emails_daily"];
  const used = () => Promise.all(BUCKETS.map(hits));
  /** Every counter at `n`, as if that many had gone out today. */
  async function goneToday(n: number) {
    for (const bucket of BUCKETS.slice(0, 2)) {
      await api.db.query(`insert into private.rate_limits (user_id, bucket, window_started_at, hits) values ($1, $2, now() - interval '1 hour', $3)`, [host.userId, bucket, n]);
    }
    for (const bucket of BUCKETS.slice(2)) {
      await api.db.query(`insert into private.platform_rate_limits (bucket, window_started_at, hits) values ($1, now() - interval '1 hour', $2)`, [bucket, n]);
    }
  }
  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    event = await publish({ title: "Free Night", ticketTypes: FREE });
    await goneToday(5);
    await bookFree(1, event);
  });

  it("sent: one from each", async () => {
    await cron();
    expect(toHost()).toHaveLength(1);
    expect(await used()).toEqual([6, 6, 6, 6]);
  });

  it("refused: that one is given back, and no other", async () => {
    api.sendEmail.mockRejectedValueOnce(new Error("451 later"));
    await cron();
    expect(await used()).toEqual([5, 5, 5, 5]);
  });

  it("refused, the day's first: given back, and the next one can go", async () => {
    await api.db.query(`delete from private.rate_limits`);
    await api.db.query(`delete from private.platform_rate_limits`);
    const { taken } = await takeSaleAllowance(api.db, host.userId, true);
    expect(await used()).toEqual([1, 1, 1, 1]);
    await returnSaleAllowance(api.db, taken!);
    expect(console.error).not.toHaveBeenCalled();
    const left = `select bucket from private.rate_limits where bucket like 'host_sale%' union all select bucket from private.platform_rate_limits where bucket like 'host_sale%'`;
    expect(await api.db.query(left)).toEqual([]);
    expect((await takeSaleAllowance(api.db, host.userId, true)).taken).not.toBeNull();
    expect(await used()).toEqual([1, 1, 1, 1]);
  });

  it("the platform's is used up, on the host's first of the day: short, not an error", async () => {
    await api.db.query(`delete from private.rate_limits`);
    await api.db.query(`update private.platform_rate_limits set hits = $1 where bucket = 'host_sale_emails_daily'`, [HOST_SALE_EMAILS_DAILY.all]);
    expect(await takeSaleAllowance(api.db, host.userId, true)).toEqual({ taken: null, short: "platform" });
  });

  it("it may have been delivered: not given back", async () => {
    api.sendEmail.mockRejectedValueOnce(Object.assign(new Error("Timeout"), { code: "ETIMEDOUT", command: "CONN" }));
    await cron();
    expect(await used()).toEqual([6, 6, 6, 6]);
  });

  it("held back just before sending (a refund, say): given back", async () => {
    const racing = new TestApi({
      query: async (text, params) => (text.includes("start_host_sale_email") ? ([{ ok: false }] as never) : api.db.query(text, params)),
    });
    await cron(racing);
    expect(racing.sendEmail).not.toHaveBeenCalled();
    expect(await used()).toEqual([5, 5, 5, 5]);
  });

  it("the platform's is used up: the host's two aren't touched", async () => {
    await api.db.query(`update private.platform_rate_limits set hits = $1 where bucket = 'host_sale_emails_daily'`, [HOST_SALE_EMAILS_DAILY.all]);
    await cron();
    expect(await used()).toEqual([5, 5, 5, HOST_SALE_EMAILS_DAILY.all]);
  });

  it("given back to a full counter that has turned others away, it makes room for one", async () => {
    await api.db.query(`update private.rate_limits set hits = 29 where bucket = 'host_sale_emails'`);
    const { taken } = await takeSaleAllowance(api.db, host.userId, false);
    expect((await takeSaleAllowance(api.db, host.userId, false)).taken).toBeNull();
    await returnSaleAllowance(api.db, taken!);
    expect((await takeSaleAllowance(api.db, host.userId, false)).taken).not.toBeNull();
    expect((await takeSaleAllowance(api.db, host.userId, false)).taken).toBeNull();
  });

  it("a counter that has started a new day since isn't touched, nor another host's, and a failure is only logged", async () => {
    const { taken } = await takeSaleAllowance(api.db, host.userId, true);
    const other = await api.signUp();
    await takeSaleAllowance(api.db, other.userId, true);
    await api.db.query(`update private.rate_limits set window_started_at = now() + interval '1 second' where user_id = $1`, [host.userId]);
    const before = await api.db.query(`select user_id::text, bucket, hits from private.rate_limits where bucket like 'host_sale%' order by 1, 2`);
    await returnSaleAllowance(api.db, taken!);
    expect(await api.db.query(`select user_id::text, bucket, hits from private.rate_limits where bucket like 'host_sale%' order by 1, 2`)).toEqual(before);
    expect((await used()).slice(2)).toEqual([6, 6]);
    await returnSaleAllowance({ query: () => Promise.reject(Object.assign(new Error("x"), { code: "57014" })) }, taken!);
    expect(console.error).toHaveBeenLastCalledWith("Host sale emails: an unused place in the day's allowance wasn't given back (SQLSTATE 57014).");
  });
});

describe("kinds of order", () => {
  it("a group ticket with Support Sheltüh: the people it admits, and never the support", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPPORT_SHELTUH", "1");
    vi.stubEnv("NEXT_PUBLIC_GROUP_TICKETS", "1");
    try {
      event = await publish({
        title: "Table Night",
        ticketTypes: [{ id: "grp", name: "Table", priceCents: 12000, feePolicy: "organiser-absorbs", quantityAvailable: 12, admits: 4 }],
      });
      const res = await api.call(createCheckout, {
        params: { eventId: event.eventId },
        body: { lineItems: [{ ticketTypeId: "grp", quantity: 2 }], supportCents: 500, buyerEmail: BUYER, buyerName: BUYER_NAME },
      });
      expect(res.status).toBe(201);
      const orderId = api.stripe.checkout.sessions.create.mock.calls.at(-1)![0].client_reference_id as string;
      await api.send(stripeWebhook, await webhook(orderId, "pi_group"));
      await api.runDeferred();
      const [order] = await api.db.query<{ total: number; support: number; fee: number }>(
        `select total_cents as total, support_cents as support, application_fee_cents as fee from public.orders where id = $1`,
        [orderId],
      );
      expect([order.total, order.support]).toEqual([24500, 500]);
      const [mail] = toHost();
      expect(mail.subject).toBe("8 tickets sold: Table Night");
      expect(mail.text).toContain("2 × Table (8 tickets): A$240.00");
      expect(mail.text).toContain(`Your share, after fees: A$${((24000 - order.fee) / 100).toFixed(2)}`);
      expect(mail.text).toContain("Tickets sold so far: 8 of 12");
      expect(mail.text + mail.html).not.toMatch(/support sheltüh|A\$5\.00|A\$245/i);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("a seated checkout: by ticket type, without the seats", async () => {
    const seated = await seatedEvent(api, host, admin);
    event = seated.event;
    await api.runDeferred();
    await api.db.query(`delete from private.email_outbox`);
    api.sendEmail.mockClear();
    const res = await api.call(createCheckout, {
      params: { eventId: event.eventId },
      body: { seats: { mapVersion: seated.map.version, seatIds: ["A1", "A2"] }, buyerEmail: BUYER, buyerName: BUYER_NAME },
    });
    expect(res.status).toBe(201);
    const [{ id: orderId }] = await api.db.query<{ id: string }>(`select id from public.orders where event_id = $1`, [event.eventId]);
    await api.send(stripeWebhook, await webhook(orderId, "pi_seated"));
    await api.runDeferred();
    const [mail] = toHost();
    expect(mail.subject).toMatch(/^2 tickets sold: /);
    const { sold, available } = (
      await api.db.query<{ sold: number; available: number }>(
        `select sum(quantity_sold)::int as sold, sum(quantity_available)::int as available from public.ticket_types where event_id = $1`,
        [event.eventId],
      )
    )[0];
    expect(sold).toBe(2);
    expect(mail.text).toContain(`Tickets sold so far: 2 of ${available}`);
    expect(mail.text).not.toMatch(/\bA1\b|\bA2\b/);
  });
});

describe("tickets and the other emails go first", () => {
  it("a cron run sends the buyers' reminders before any sale email", async () => {
    const [orderId] = await sell(1);
    await cron();
    api.sendEmail.mockClear();
    await sell(1);
    await later("31 minutes");
    await api.db.query(
      `with r as (insert into private.event_reminders (event_id, order_id, recipient_hash)
                  select event_id, id, private.email_recipient_hash(buyer_email) from public.orders where id = $1 returning id)
       insert into private.email_outbox (kind, reminder_id) select 'event_reminder', id from r`,
      [orderId],
    );
    await api.db.query(`update public.events set starts_at = now() + interval '20 hours', ends_at = now() + interval '23 hours' where id = $1`, [event.eventId]);
    await cron();
    expect(api.sendEmail.mock.calls.map(([m]) => m.to)).toEqual([BUYER, host.email]);
  });

  it("a cron run sends every ticket email before any sale email, and a bounded number of those", async () => {
    await pay();
    await pay();
    await api.db.query(`update private.email_outbox set next_attempt_at = now() - interval '1 minute' where kind = 'ticket_email'`);
    await api.db.query(
      `insert into private.email_outbox (kind, host_sale_event_id, next_attempt_at) values ('host_sale', $1, now() - interval '1 hour')`,
      [event.eventId],
    );
    await cron();
    expect(api.sendEmail.mock.calls.map(([m]) => m.to)).toEqual([BUYER, BUYER, host.email]);
    expect(HOST_SALE_DRAIN_MAX_JOBS).toBeLessThan(40); // BULK_SHARE_OF_DRAIN leaves the bulk kinds 60 of 100
  });

  it("while the mail server refuses tickets, no sale email is tried after an order", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.sendEmail.mockRejectedValue(new Error("421 try later"));
    await pay();
    await api.runDeferred();
    expect(api.sendEmail.mock.calls.map(([m]) => m.to)).toEqual([BUYER]);
    expect(await jobs()).toEqual([]);
    expect(await sales()).toMatchObject([{ job_id: null }]);
  });

  it("a lease without a kind never takes a sale job (a previous release can't send one)", async () => {
    await sell(1);
    await queue();
    const leased = await api.db.query(`select * from private.lease_outbox_jobs(10, '2 minutes', 6)`);
    expect(leased).toEqual([]);
  });

  it("the outbox still refuses a job with the wrong key, of this kind or any other", async () => {
    const orderId = await insertOrder(api, event, BUYER, "paid");
    const insert = (columns: string, values: string, params: unknown[]) =>
      api.db.query(`insert into private.email_outbox (${columns}) values (${values})`, params);
    await expect(insert("kind", "'host_sale'", [])).rejects.toThrow(/email_outbox_kind_key/);
    await expect(insert("kind, order_id", "'host_sale', $1", [orderId])).rejects.toThrow(/email_outbox_kind_key/);
    await expect(insert("kind, order_id, host_sale_event_id", "'ticket_email', $1, $2", [orderId, event.eventId])).rejects.toThrow(/email_outbox_kind_key/);
    await expect(insert("kind, order_id", "'nonsense', $1", [orderId])).rejects.toThrow(/email_outbox_kind_check/);
    await insert("kind, order_id", "'ticket_email', $1", [orderId]);
  });
});

describe("refunds", () => {
  const refund = (paymentIntent: string, amount: number) =>
    api.send(
      stripeWebhook,
      stripeWebhookRequest({
        type: "charge.refunded",
        data: { object: { id: "ch_1", object: "charge", payment_intent: paymentIntent, amount_refunded: amount, refunded: true } },
      }),
    );

  it("an order refunded before its email goes out isn't reported; the others are", async () => {
    await pay([{ ticketTypeId: "ga", quantity: 1 }], "pi_keep");
    await pay([{ ticketTypeId: "ga", quantity: 4 }], "pi_gone");
    expect((await refund("pi_gone", 4 * 3230)).status).toBe(200);
    await api.runDeferred();
    const [mail] = toHost();
    expect(mail.subject).toBe("1 ticket sold: Neon Static");
    expect(mail.text).toContain("Tickets sold so far: 1 of 620");
    await later("1 day");
    await cron();
    expect(toHost()).toHaveLength(1);
  });

  it("when every order was refunded first, nothing is sent, then or later", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    await pay(undefined, "pi_only");
    await refund("pi_only", 3230);
    await api.runDeferred();
    await later("1 day");
    await cron();
    expect(toHost()).toHaveLength(0);
    expect(await jobs()).toMatchObject([{ status: "failed", last_error: "no sale left to report: refunded, or too old" }]);
  });

  it("a refund landing while the email is being built holds it back, then it goes without that sale", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const [, gone] = await sell(2);
    const racing = new TestApi({
      query: async (text, params) => {
        if (text.includes("start_host_sale_email")) await api.db.query(`update public.orders set status = 'refunded' where id = $1`, [gone]);
        return api.db.query(text, params);
      },
    });
    await cron(racing);
    expect(toHost(racing)).toHaveLength(0);
    expect(await jobs()).toMatchObject([{ status: "pending", attempts: 0 }]);
    await later("61 seconds");
    await cron();
    expect(toHost().map((m) => m.subject)).toEqual(["1 ticket sold: Neon Static"]);
  });
});

describe("the off switch", () => {
  const get = (token?: string) => api.call(getSaleEmails, { token });
  const set = (enabled: unknown, token: string | undefined = host.token) => api.call(setSaleEmails, { token, method: "PUT", body: { enabled } });

  it("is on by default, and off or on again for the caller's own organiser", async () => {
    const res = await get(host.token);
    expect([res.status, res.body]).toEqual([200, { available: true, enabled: true }]);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect((await set(false)).body).toEqual({ available: true, enabled: false });
    expect((await set(false)).body).toEqual({ available: true, enabled: false });
    expect((await get(host.token)).body.enabled).toBe(false);
    expect((await set(true)).body).toEqual({ available: true, enabled: true });
    expect((await get(host.token)).body.enabled).toBe(true);
  });

  it("another host's setting is their own", async () => {
    const other = await approvedOrganiser(api, admin, { displayName: "Other Host" }, { saleEmails: true });
    await set(false);
    expect((await get(other.token)).body.enabled).toBe(true);
  });

  it("401 signed out, 403 without an approved organiser, 400 for anything but one boolean", async () => {
    const member = await api.signUp();
    expect((await get()).status).toBe(401);
    expect((await api.call(setSaleEmails, { method: "PUT", body: { enabled: false } })).status).toBe(401);
    expect((await get(member.token)).status).toBe(403);
    expect((await set(false, member.token)).status).toBe(403);
    for (const body of [{}, { enabled: "false" }, { enabled: null }, { enabled: false, organiserId: "x" }]) {
      const res = await api.call(setSaleEmails, { token: host.token, method: "PUT", body });
      expect([res.status, Object.keys(res.body.fieldErrors)]).toEqual([400, ["enabled"]]);
    }
  });

  it("429 past the hour's changes; asking for what it already is costs nothing", async () => {
    for (let i = 0; i < SALE_EMAILS_LIMIT.limit; i++) expect((await set(i % 2 === 1)).status).toBe(200);
    expect((await set(true)).status).toBe(200);
    expect((await set(false)).status).toBe(429);
  });

  it("off: no email, no record, and the order completes; on again, only sales from then on", async () => {
    await set(false);
    const orderId = await pay();
    await api.runDeferred();
    expect(api.sendEmail.mock.calls.map(([m]) => m.to)).toEqual([BUYER]);
    expect((await api.db.query<{ s: string }>(`select status::text as s from public.orders where id = $1`, [orderId]))[0].s).toBe("paid");
    expect(await sales()).toEqual([]);
    await set(true);
    await pay([{ ticketTypeId: "ga", quantity: 2 }]);
    await api.runDeferred();
    expect(toHost().map((m) => m.subject)).toEqual(["2 tickets sold: Neon Static"]);
  });

  it("off and on again before a retry: what was waiting is still never sent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    api.sendEmail.mockRejectedValueOnce(new Error("451 later"));
    await sell(2);
    await cron();
    await set(false);
    await set(true);
    await later("1 hour");
    await cron();
    expect(api.sendEmail).toHaveBeenCalledTimes(1);
    await sell(1);
    await cron();
    expect(toHost().at(-1)!.subject).toBe("1 ticket sold: Neon Static");
  });

  it("turning it off stops an email already waiting, for good", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    await sell(1);
    await queue();
    await set(false);
    await cron();
    await set(true);
    await later("1 day");
    await cron();
    expect(toHost()).toHaveLength(0);
  });
});

describe("who gets one", () => {
  it("the host's own account address, never the organiser's public contact email", async () => {
    await sell(1);
    await cron();
    expect(api.sendEmail.mock.calls.map(([m]) => m.to)).toEqual([host.email]);
    expect(host.email).not.toBe("hello@static.example");
  });

  it("a host suspended before the send gets none, nor for sales made while suspended", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    await sell(1);
    const res = await api.call(adminSuspendOrganiser, { token: admin.token, params: { organiserId: host.organiserId }, body: { reason: "Reported by buyers" } });
    expect(res.status).toBe(200);
    await cron();
    await sell(1);
    await later("1 day");
    await cron();
    // Reinstated: still nothing about those.
    await api.db.query(`update public.organisers set status = 'approved' where id = $1`, [host.organiserId]);
    await cron();
    expect(toHost().filter((m) => /sold/.test(m.subject))).toHaveLength(0);
    expect(await jobs()).toMatchObject([{ status: "failed", last_error: "the organiser isn't approved any more" }]);
  });

  it.each([
    ["banned", `banned_until = now() + interval '1 year'`],
    ["deleted", `deleted_at = now()`],
    ["unconfirmed", `email_confirmed_at = null`],
    ["not a plain address", `email = 'a@example.com, b@example.com'`],
  ])("none to an account that is %s", async (_, change) => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    await sell(1);
    await api.db.query(`update auth.users set ${change} where id = $1`, [host.userId]);
    await cron();
    expect(api.sendEmail).not.toHaveBeenCalled();
    expect(await jobs()).toMatchObject([{ status: "failed" }]);
  });
});

describe("never in the way of a payment", () => {
  it("a failure recording the sale: the order is paid, its tickets are issued and emailed", async () => {
    await api.db.query(`alter table private.host_sales rename to host_sales_gone`);
    try {
      const orderId = await pay();
      const [row] = await api.db.query<{ status: string; tickets: number }>(
        `select status::text as status, (select count(*)::int from public.tickets t where t.order_id = o.id) as tickets from public.orders o where id = $1`,
        [orderId],
      );
      expect(row).toEqual({ status: "paid", tickets: 1 });
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      await api.runDeferred();
      expect(api.sendEmail.mock.calls.map(([m]) => m.to)).toEqual([BUYER]);
      expect(error.mock.calls).toEqual([["Host sale emails: sending after an order failed (SQLSTATE 42P01)."]]);
      // The cron run still sends what's due.
      expect((await cron()).status).toBe(200);
    } finally {
      await api.db.query(`alter table private.host_sales_gone rename to host_sales`);
    }
  });

  it("recording a sale writes one row and no job inside the payment", async () => {
    await sell(1);
    expect(await sales()).toMatchObject([{ job_id: null, started: false }]);
    expect(await jobs()).toEqual([]);
  });
});

describe("retries and leases: at most once per sale", () => {
  it("a refused send is retried, with any newer sale, and then sent once", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.sendEmail.mockRejectedValueOnce(Object.assign(new Error("Message failed: 451 try later"), { code: "EMESSAGE", responseCode: 451, command: "DATA" }));
    await sell(1);
    await cron();
    expect(await jobs()).toMatchObject([{ status: "pending", attempts: 1 }]);
    expect(await sales()).toMatchObject([{ started: false }]);
    await sell(1);
    await cron(); // not due yet
    expect(api.sendEmail).toHaveBeenCalledTimes(1);
    await later("2 minutes");
    await cron();
    expect(api.sendEmail).toHaveBeenCalledTimes(2);
    expect(toHost()[1].subject).toBe("2 tickets sold: Neon Static");
    expect(await jobs()).toMatchObject([{ status: "sent", attempts: 2, last_error: null }]);
  });

  it("gives up after the sixth refusal, without a new try of its own; the next sale's email covers those sales too", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.sendEmail.mockRejectedValue(new Error("550 no"));
    await sell(2);
    for (let i = 0; i < 8; i++) {
      await cron();
      await later("8 hours");
    }
    expect(api.sendEmail).toHaveBeenCalledTimes(6);
    expect(await jobs()).toMatchObject([{ status: "failed", attempts: 6 }]);
    api.sendEmail.mockResolvedValue(undefined);
    await cron();
    expect(await jobs()).toHaveLength(1);
    await sell(1);
    await cron();
    expect(toHost().at(-1)!.subject).toBe("3 tickets sold: Neon Static");
    await later("1 day");
    await cron();
    expect(api.sendEmail).toHaveBeenCalledTimes(7);
  });

  it("delivered by the fifth attempt, whose worker died; the sixth can't claim: the next email doesn't repeat those sales", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await sell(2);
    await queue();
    await api.db.query(`update private.email_outbox set attempts = 4 where kind = 'host_sale'`);
    /** The database, except that calling `name` fails. */
    const failing = (name: string) =>
      new TestApi({ query: async (text, params) => (text.includes(name) ? Promise.reject(new Error("connection lost")) : api.db.query(text, params)) });
    const fifth = failing("finish_email_job");
    await cron(fifth);
    expect(toHost(fifth)).toHaveLength(1);
    await later("3 minutes"); // its lease runs out
    const sixth = failing("claim_host_sales");
    await cron(sixth);
    expect(sixth.sendEmail).not.toHaveBeenCalled();
    expect(await jobs()).toMatchObject([{ status: "failed", attempts: 6 }]);
    expect((await sales()).every((s) => s.started && s.job_id !== null)).toBe(true);
    await sell(1);
    await cron();
    expect(toHost().map((m) => m.subject)).toEqual(["1 ticket sold: Neon Static"]);
  });

  it("an error on the last attempt after claiming, before sending: the next email covers those sales", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await sell(2);
    await queue();
    await api.db.query(`update private.email_outbox set attempts = 5 where kind = 'host_sale'`);
    const failing = new TestApi({
      query: async (text, params) => (text.includes("take_host_sale_allowance") ? Promise.reject(new Error("connection lost")) : api.db.query(text, params)),
    });
    await cron(failing);
    await sell(1);
    await cron();
    expect(toHost().map((m) => m.subject)).toEqual(["3 tickets sold: Neon Static"]);
  });

  it("an uncertain last attempt keeps its sales out of the next email", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    await sell(2);
    await queue();
    await api.db.query(`update private.email_outbox set attempts = 5 where kind = 'host_sale'`);
    api.sendEmail.mockRejectedValueOnce(Object.assign(new Error("Timeout"), { code: "ETIMEDOUT", command: "CONN" }));
    await cron();
    await sell(1);
    await cron();
    expect(toHost().map((m) => m.subject)).toEqual(["2 tickets sold: Neon Static", "1 ticket sold: Neon Static"]);
  });

  it("a worker that dies after calling the mail server: the sale isn't sent again", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    await sell(1);
    const dying = new TestApi({
      query: async (text, params) => {
        if (text.includes("finish_email_job")) throw new Error("the process died");
        return api.db.query(text, params);
      },
    });
    await cron(dying);
    expect(toHost(dying)).toHaveLength(1);
    expect(await jobs()).toMatchObject([{ status: "sending" }]);
    await sell(1);
    await later("3 minutes"); // its lease runs out
    await cron();
    expect(toHost()).toHaveLength(0);
    expect(await jobs()).toMatchObject([{ status: "failed", last_error: HOST_SALE_UNCERTAIN }]);
    // The newer sale wasn't in that email: it gets its own.
    await cron();
    expect(toHost().map((m) => m.subject)).toEqual(["1 ticket sold: Neon Static"]);
  });

  it("a worker that dies before calling it: the next one sends", async () => {
    await sell(1);
    const dying = new TestApi({
      query: async (text, params) => {
        if (/start_host_sale_email|release_host_sale_email|finish_email_job/.test(text)) throw new Error("the process died");
        return api.db.query(text, params);
      },
    });
    await cron(dying);
    expect(dying.sendEmail).not.toHaveBeenCalled();
    await later("3 minutes");
    await cron();
    expect(toHost()).toHaveLength(1);
  });

  it("a worker whose lease ran out can't claim or start a send", async () => {
    await sell(1);
    await queue();
    const [job] = await api.db.query<{ job_id: string; job_lease_token: string }>(
      `select job_id::text, job_lease_token::text from private.lease_outbox_jobs(1, '2 minutes', 6, null, 'host_sale')`,
    );
    const call = async (sql: string, params: unknown[]) => Object.values((await api.db.query<Record<string, unknown>>(sql, params))[0])[0];
    const mine = [job.job_id, job.job_lease_token];
    expect(await call(`select private.claim_host_sales($1::bigint, $2::uuid, '48 hours')`, mine)).toBe("claimed");
    expect(await call(`select private.start_host_sale_email($1::bigint, $2::uuid, 5)`, mine)).toBe(false); // not the count it built
    await later("3 minutes");
    expect(await call(`select private.claim_host_sales($1::bigint, $2::uuid, '48 hours')`, mine)).toBe("lease_lost");
    expect(await call(`select private.start_host_sale_email($1::bigint, $2::uuid, 1)`, mine)).toBe(false);
  });

  it("purging old sent jobs never makes a sale waiting again", async () => {
    await sell(1);
    await cron();
    await later("91 days");
    await api.db.query(`select private.purge_operational_data()`);
    expect(await jobs()).toEqual([]);
    await cron();
    expect(toHost()).toHaveLength(1);
  });

  it("several runs at once report every sale once", async () => {
    await sell(5);
    await Promise.all([cron(), cron(), cron()]);
    expect(toHost().map((m) => m.subject)).toEqual(["5 tickets sold: Neon Static"]);
  });
});

/** An SMTP server that takes the message, then does `end` instead of (or as) its final answer. */
async function smtpServer(end: "drop" | "refuse" | "accept" | "drop at AUTH" | "drop at RCPT" | "drop at DATA"): Promise<{ server: Server; port: number; received: () => number }> {
  let received = 0;
  const server = createServer((socket) => {
    let inData = false;
    socket.on("error", () => {});
    socket.write("220 test\r\n");
    socket.on("data", (chunk) => {
      const text = chunk.toString("latin1");
      if (inData) {
        if (!text.endsWith("\r\n.\r\n")) return;
        inData = false;
        received += 1;
        if (end === "drop") socket.destroy();
        else socket.write(end === "refuse" ? "451 try later\r\n" : "250 ok\r\n");
      } else if (end.startsWith("drop at ") && text.toUpperCase().startsWith(end.slice(8))) socket.destroy();
      else if (/^EHLO/i.test(text)) socket.write("250-test\r\n250 AUTH PLAIN\r\n");
      else if (/^AUTH/i.test(text)) socket.write("235 ok\r\n");
      else if (/^DATA/i.test(text)) {
        inData = true;
        socket.write("354 go\r\n");
      } else if (/^QUIT/i.test(text)) socket.end("221 bye\r\n");
      else socket.write("250 ok\r\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: (server.address() as AddressInfo).port, received: () => received };
}

describe("a send that may have been delivered (real nodemailer, a local server)", () => {
  const message: EmailMessage = { to: "host@example.com", subject: "s", text: "t", html: "<p>t</p>" };
  const errorOf = async (port: number) => {
    const send = createSmtpSender({ SMTP_HOST: "127.0.0.1", SMTP_PORT: String(port), SMTP_USER: "u", SMTP_PASS: "p", EMAIL_FROM: "a@example.com" } as unknown as NodeJS.ProcessEnv)!;
    return send(message).then(() => null, (err: unknown) => err);
  };

  it("a dropped connection after the message counts; a refusal, or no connection at all, doesn't", async () => {
    const drop = await smtpServer("drop");
    const refuse = await smtpServer("refuse");
    const accept = await smtpServer("accept");
    try {
      const dropped = await errorOf(drop.port);
      expect(drop.received()).toBe(1);
      expect(mayHaveBeenDelivered(dropped)).toBe(true);
      expect(mayHaveBeenDelivered(await errorOf(refuse.port))).toBe(false);
      expect(await errorOf(accept.port)).toBeNull();
    } finally {
      for (const s of [drop, refuse, accept]) s.server.close();
    }
    const nobody = await errorOf(drop.port);
    expect(nobody).toBeInstanceOf(Error);
    expect(mayHaveBeenDelivered(nobody)).toBe(false);
  });

  it("a drop before the message was handed over doesn't count; from DATA on, it does", async () => {
    for (const [stage, uncertain] of [["drop at AUTH", false], ["drop at RCPT", false], ["drop at DATA", true]] as const) {
      const { server, port, received } = await smtpServer(stage);
      try {
        const err = await errorOf(port);
        expect(err).toBeInstanceOf(Error);
        expect([stage, mayHaveBeenDelivered(err), received()]).toEqual([stage, uncertain, 0]);
      } finally {
        server.close();
      }
    }
  });

  it("isn't sent again", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    api.sendEmail.mockRejectedValueOnce(Object.assign(new Error("Connection closed unexpectedly"), { code: "ECONNECTION", command: "CONN" }));
    await sell(1);
    await cron();
    await later("1 day");
    await cron();
    expect(api.sendEmail).toHaveBeenCalledTimes(1);
    expect(await jobs()).toMatchObject([{ status: "failed", last_error: HOST_SALE_UNCERTAIN }]);
  });
});

const MIGRATIONS = path.resolve(import.meta.dirname, "../../supabase/migrations");
const migration = (file: string) => readFileSync(path.join(MIGRATIONS, file), "utf8");
const OUTBOX_FILE = "20261227000000_host_sale_emails.sql";
const SALES_FILE = "20261227000100_host_sales.sql";
/** Everything a database has just before these two files. */
const setupBefore = () => {
  const [stubs] = setupSql();
  return [stubs, ...readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql") && f < OUTBOX_FILE).sort().map(migration)];
};

describe("the database without the migrations (the code deployed first)", () => {
  it.each([
    ["neither file", false],
    ["only the first", true],
  ])("%s: payments, tickets, the cron run and the setting all work, with no sale emails", { timeout: 120_000 }, async (_, first) => {
    const pg = new PGlite();
    for (const sql of setupBefore()) await pg.exec(sql);
    if (first) await pg.exec(migration(OUTBOX_FILE));
    const before = api;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      api = new TestApi({ query: async <T,>(text: string, params: unknown[] = []) => (await pg.query(text, params)).rows as T[] });
      api.stripe.checkout.sessions.create.mockImplementation(async () => embeddedSession(`cs_test_sale_${++sessions}`));
      admin = await signUpAdmin(api);
      host = await approvedOrganiser(api, admin, {}, { saleEmails: true });
      event = await publish({ ticketTypes: TICKETS });

      const old = await pay();
      await api.runDeferred();
      expect((await cron()).status).toBe(200);
      expect((await cron()).status).toBe(200);
      expect(api.sendEmail.mock.calls.map(([m]) => m.to)).toEqual([BUYER]);
      expect(error).not.toHaveBeenCalled();
      expect((await api.call(getSaleEmails, { token: host.token })).body).toEqual({ available: false, enabled: false });
      expect((await api.call(setSaleEmails, { token: host.token, method: "PUT", body: { enabled: false } })).status).toBe(503);

      // Applied by hand afterwards: the old sale stays unreported, the next one is.
      if (!first) await pg.exec(migration(OUTBOX_FILE));
      await pg.exec(migration(SALES_FILE));
      await cron();
      expect(toHost()).toHaveLength(0);
      const next = await pay([{ ticketTypeId: "ga", quantity: 2 }]);
      await api.runDeferred();
      expect(toHost().map((m) => m.subject)).toEqual(["2 tickets sold: Neon Static"]);
      expect((await sales()).map((s) => s.order_id)).toEqual([next]);
      expect(next).not.toBe(old);
      expect((await api.call(getSaleEmails, { token: host.token })).body).toEqual({ available: true, enabled: true });
    } finally {
      api = before;
      await pg.close();
    }
  });

  it("the second file refuses to run without the first; another kind added to the outbox before them keeps working", { timeout: 120_000 }, async () => {
    const pg = new PGlite();
    for (const sql of setupBefore()) await pg.exec(sql);
    await expect(pg.exec(migration(SALES_FILE))).rejects.toThrow("Run 20261227000000_host_sale_emails.sql first.");
    await pg.exec(`alter table private.email_outbox add column other_key text,
      drop constraint email_outbox_kind_check, add constraint email_outbox_kind_check check (kind in ('ticket_email', 'other')),
      drop constraint email_outbox_kind_key, add constraint email_outbox_kind_key check (
        case kind when 'other' then other_key is not null else other_key is null and order_id is not null end);
      insert into private.email_outbox (kind, other_key) values ('other', 'x')`);
    await pg.exec(migration(OUTBOX_FILE));
    await pg.exec(migration(SALES_FILE));
    await pg.exec(`insert into private.email_outbox (kind, other_key) values ('other', 'y')`);
    await expect(pg.exec(`insert into private.email_outbox (kind) values ('other')`)).rejects.toThrow(/email_outbox_kind_key/);
    await pg.close();
  });
});

// Real connections, truly at once: only a real server (PGlite is one connection). Run with TEST_DATABASE_URL.
describe.skipIf(!process.env.TEST_DATABASE_URL)("at once (real Postgres only)", () => {
  function runner(sql: postgres.Sql) {
    const db: Db = { query: async (text, params = []) => (await sql.unsafe(text, params as never[])) as never };
    const run = new TestApi(db);
    run.sendEmail.mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 40)));
    return run;
  }

  it("two workers, with sales landing meanwhile, report every sale exactly once", async () => {
    const events = [event, await publish({ title: "Second Room", ticketTypes: TICKETS }), await publish({ title: "Third Room", ticketTypes: TICKETS })];
    const conns = [1, 2].map(() => postgres(serverUrl as string, { max: 2, onnotice: () => {} }));
    try {
      const runners = conns.map(runner);
      let total = 0;
      for (let round = 0; round < 4; round++) {
        for (const e of events) total += (await sell(2, e)).length;
        await Promise.all([
          ...runners.map((r) => cron(r)),
          ...runners.map((r) => cron(r)),
          (async () => {
            for (const e of events) total += (await sell(1, e)).length;
          })(),
        ]);
        await later("31 minutes");
      }
      await cron(runners[0]);
      await later("31 minutes");
      await cron(runners[0]);
      const reported = runners.flatMap((r) => toHost(r)).map((m) => Number(m.subject.split(" ")[0]));
      expect(reported.reduce((a, b) => a + b, 0)).toBe(total);
      expect((await sales()).every((s) => s.job_id !== null && s.started)).toBe(true);
    } finally {
      await Promise.all(conns.map((sql) => sql.end()));
    }
  });

  it("the migrations against live traffic: no deadlock with a worker or a payment, and a lock timeout changes nothing", { timeout: 120_000 }, async () => {
    const name = `sheltuh_test_${crypto.randomUUID().replace(/-/g, "")}`;
    const server = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    await server.unsafe(`create database ${name}`);
    const url = new URL(serverUrl as string);
    url.pathname = `/${name}`;
    const [runner, traffic] = [1, 2].map(() => postgres(url.toString(), { max: 1, onnotice: () => {} }));
    try {
      for (const sql of setupBefore()) await runner.unsafe(sql);
      const waitForLock = async () => {
        for (;;) {
          const [{ n }] = await server`select count(*)::int as n from pg_stat_activity where datname = ${name} and wait_event_type = 'Lock'`;
          if (n > 0) return;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      };
      for (const file of [OUTBOX_FILE, SALES_FILE]) {
        // As finish_email_job and fulfil_order write them: the outbox, then the orders, with the migration arriving in between.
        let running: Promise<unknown> = Promise.resolve();
        await traffic.begin(async (tx) => {
          await tx`update private.email_outbox set last_error = null`;
          const wanted = file === OUTBOX_FILE ? waitForLock() : new Promise((resolve) => setTimeout(resolve, 200));
          running = runner.unsafe(migration(file).replace("lock_timeout = '5s'", "lock_timeout = '300ms'"));
          running.catch(() => {});
          await wanted;
          // Not held up by the migration (else each would wait for the other: a deadlock).
          if (file === OUTBOX_FILE) await tx`set local lock_timeout = '100ms'`;
          await tx`update public.orders set tickets_emailed_at = now() where false`;
          if (file === SALES_FILE) return;
          await expect(running).rejects.toMatchObject({ code: "55P03" });
        });
        // Timed out while the other held it: nothing was changed, so it runs again as it is.
        if (file === OUTBOX_FILE) running = runner.unsafe(migration(file));
        await running;
      }
      // The orders held by a payment: the second file times out, changes nothing, and runs again.
      await runner.unsafe(`drop trigger orders_host_sale on public.orders; drop table private.host_sales, private.host_sale_email_opt_outs;
        do $$ declare f record; begin
          for f in select oid::regprocedure as sig from pg_proc where pronamespace = 'private'::regnamespace and proname like '%host_sale%' loop
            execute 'drop function ' || f.sig; end loop; end $$`);
      await traffic.begin(async (tx) => {
        await tx`update public.orders set tickets_emailed_at = now() where false`;
        await expect(runner.unsafe(migration(SALES_FILE).replace("lock_timeout = '5s'", "lock_timeout = '300ms'"))).rejects.toMatchObject({ code: "55P03" });
      });
      expect((await runner`select to_regclass('private.host_sales') as t, to_regclass('private.host_sale_email_opt_outs') as o`)[0]).toEqual({ t: null, o: null });
      await runner.unsafe(migration(SALES_FILE));
    } finally {
      await Promise.all([runner.end(), traffic.end()]);
      await server.unsafe(`drop database if exists ${name} with (force)`);
      await server.end();
    }
  });

  it("a payment isn't held up while a worker holds the event's sale job, or the host changes the setting", async () => {
    await sell(1);
    await queue();
    const holder = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    const payer = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      const orderId = await insertOrder(api, event, BUYER, "pending");
      await holder.begin(async (tx) => {
        await tx`select * from private.email_outbox where kind = 'host_sale' for update`;
        await tx`select * from private.host_sales for update`;
        await tx`select private.set_host_sale_emails(${host.organiserId}, ${host.userId}, false, 30, '1 hour')`;
        await payer`set lock_timeout = '500ms'`;
        await payer`update public.orders set status = 'paid' where id = ${orderId}`;
      });
      expect((await sales()).map((s) => s.order_id)).toContain(orderId);
    } finally {
      await Promise.all([holder.end(), payer.end()]);
    }
  });
});

describe("drainEmailOutbox by kind", () => {
  it("sends only sale emails when asked for that kind", async () => {
    await pay();
    await queue();
    expect(await drainEmailOutbox(api.deps, { kind: "host_sale" })).toMatchObject({ claimed: 1, sent: 1 });
    expect(api.sendEmail.mock.calls.map(([m]) => m.to)).toEqual([host.email]);
  });
});
