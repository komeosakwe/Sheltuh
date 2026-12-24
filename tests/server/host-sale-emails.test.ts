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
import { HOST_SALE_EMAILS_DAILY, HOST_SALE_LIMITS } from "@/lib/server/host-sales";
import type { Db } from "@/lib/server/db";
import { adminSuspendOrganiser } from "@/lib/server/handlers/admin";
import { runEmailOutboxCron } from "@/lib/server/handlers/email-outbox";
import { confirmFreeOrder } from "@/lib/server/handlers/free-orders";
import { createCheckout, stripeWebhook } from "@/lib/server/handlers/orders";
import { getSaleEmails, setSaleEmails, SALE_EMAILS_LIMIT } from "@/lib/server/handlers/sale-emails";
import type { EventRecord } from "@/lib/server/types";
import { CRON_SECRET, embeddedSession, sessionAmount, SITE_URL, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// Sale emails for hosts: docs/architecture.md, "Sale emails";
// supabase/migrations/20261227000000_host_sale_emails.sql; lib/server/host-sales.ts;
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
async function sell(n: number, of: { eventId: string; organiserId: string } = event): Promise<string[]> {
  const rows = await api.db.query<{ id: string }>(
    `insert into public.orders (id, event_id, organiser_id, event_title, buyer_email, line_items,
       subtotal_cents, buyer_fee_cents, total_cents, application_fee_cents, status)
     select 'ord_' || replace(gen_random_uuid()::text, '-', ''), $1, $2, 'Test event', $3,
            '[{"ticketTypeId":"ga","ticketTypeName":"General admission","unitPriceCents":3000,"feePolicy":"buyer-pays","quantity":1}]'::jsonb,
            3000, 230, 3230, 230, 'pending'
       from generate_series(1, $4::int) returning id`,
    [of.eventId, of.organiserId, BUYER, n],
  );
  const ids = rows.map((r) => r.id);
  for (const id of ids) await api.db.query(`update public.orders set status = 'paid' where id = $1`, [id]);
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
    await api.db.query(`insert into private.platform_rate_limits (bucket, window_started_at, hits) values ($1, now(), $2)`, [
      HOST_SALE_EMAILS_DAILY.bucket,
      HOST_SALE_EMAILS_DAILY.limit,
    ]);
    await sell(1);
    await cron();
    expect(toHost()).toHaveLength(0);
    expect(await jobs()).toMatchObject([{ status: "pending", attempts: 0 }]);
    await api.db.query(`delete from private.platform_rate_limits`);
    await sell(1);
    await later("61 minutes");
    await cron();
    expect(toHost().map((m) => m.subject)).toEqual(["2 tickets sold: Neon Static"]);
  });
});

describe("tickets and the other emails go first", () => {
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
    await api.db.query(`select private.queue_host_sale_emails(10, '30 minutes', 10)`);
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
    expect(await jobs()).toMatchObject([{ status: "failed", last_error: "the orders were refunded first" }]);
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

  it("turning it off stops an email already waiting, for good", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    await sell(1);
    await api.db.query(`select private.queue_host_sale_emails(10, '30 minutes', 10)`);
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

  it("gives up after the sixth refusal; later sales still get their own email", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.sendEmail.mockRejectedValue(new Error("550 no"));
    await sell(1);
    for (let i = 0; i < 7; i++) {
      await cron();
      await later("8 hours");
    }
    expect(api.sendEmail).toHaveBeenCalledTimes(6);
    expect(await jobs()).toMatchObject([{ status: "failed", attempts: 6 }]);
    api.sendEmail.mockResolvedValue(undefined);
    await sell(2);
    await cron();
    expect(toHost().at(-1)!.subject).toBe("2 tickets sold: Neon Static");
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
    await api.db.query(`select private.queue_host_sale_emails(10, '30 minutes', 10)`);
    const [job] = await api.db.query<{ job_id: string; job_lease_token: string }>(
      `select job_id::text, job_lease_token::text from private.lease_outbox_jobs(1, '2 minutes', 6, null, 'host_sale')`,
    );
    const call = async (sql: string, params: unknown[]) => Object.values((await api.db.query<Record<string, unknown>>(sql, params))[0])[0];
    const mine = [job.job_id, job.job_lease_token];
    expect(await call(`select private.claim_host_sales($1::bigint, $2::uuid)`, mine)).toBe("claimed");
    expect(await call(`select private.start_host_sale_email($1::bigint, $2::uuid, 5)`, mine)).toBe(false); // not the count it built
    await later("3 minutes");
    expect(await call(`select private.claim_host_sales($1::bigint, $2::uuid)`, mine)).toBe("lease_lost");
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
async function smtpServer(end: "drop" | "refuse" | "accept"): Promise<{ server: Server; port: number; received: () => number }> {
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
      } else if (/^EHLO/i.test(text)) socket.write("250-test\r\n250 AUTH PLAIN\r\n");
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

describe("the database without the migration (the code deployed first)", () => {
  it("payments, tickets, the cron run and the setting all work, with no sale emails", { timeout: 120_000 }, async () => {
    const dir = path.resolve(import.meta.dirname, "../../supabase");
    const pg = new PGlite();
    await pg.exec(readFileSync(path.join(dir, "test/supabase-stubs.sql"), "utf8"));
    const files = readdirSync(path.join(dir, "migrations")).filter((f) => f.endsWith(".sql")).sort();
    const mine = files.filter((f) => f.startsWith("20261227000000"));
    for (const f of files.filter((f) => !mine.includes(f))) await pg.exec(readFileSync(path.join(dir, "migrations", f), "utf8"));
    const before = api;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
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
      expect(warn.mock.calls.flat().filter((w) => String(w).includes("20261227000000_host_sale_emails.sql"))).toHaveLength(1);
      expect(error).not.toHaveBeenCalled();
      expect((await api.call(getSaleEmails, { token: host.token })).body).toEqual({ available: false, enabled: false });
      expect((await api.call(setSaleEmails, { token: host.token, method: "PUT", body: { enabled: false } })).status).toBe(503);

      // Applied by hand afterwards: the old sale stays unreported, the next one is.
      await pg.exec(readFileSync(path.join(dir, "migrations", mine[0]), "utf8"));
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

  it("another kind added to the outbox first keeps working after this migration", { timeout: 120_000 }, async () => {
    const dir = path.resolve(import.meta.dirname, "../../supabase");
    const pg = new PGlite();
    await pg.exec(readFileSync(path.join(dir, "test/supabase-stubs.sql"), "utf8"));
    const files = readdirSync(path.join(dir, "migrations")).filter((f) => f.endsWith(".sql")).sort();
    const sql = (f: string) => readFileSync(path.join(dir, "migrations", f), "utf8");
    for (const f of files.filter((f) => f < "20261227000000")) await pg.exec(sql(f));
    await pg.exec(`alter table private.email_outbox add column other_key text,
      drop constraint email_outbox_kind_check, add constraint email_outbox_kind_check check (kind in ('ticket_email', 'other')),
      drop constraint email_outbox_kind_key, add constraint email_outbox_kind_key check (
        case kind when 'other' then other_key is not null else other_key is null and order_id is not null end);
      insert into private.email_outbox (kind, other_key) values ('other', 'x')`);
    await pg.exec(sql(files.find((f) => f.startsWith("20261227000000"))!));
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

  it("a payment isn't held up while a worker holds the event's sale job, or the host changes the setting", async () => {
    await sell(1);
    await api.db.query(`select private.queue_host_sale_emails(10, '30 minutes', 10)`);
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
    await api.db.query(`select private.queue_host_sale_emails(10, '30 minutes', 10)`);
    expect(await drainEmailOutbox(api.deps, { kind: "host_sale" })).toMatchObject({ claimed: 1, sent: 1 });
    expect(api.sendEmail.mock.calls.map(([m]) => m.to)).toEqual([host.email]);
  });
});
