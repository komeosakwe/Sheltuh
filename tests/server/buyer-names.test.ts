import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORDER_ACCESS_HEADER } from "@/lib/api/types";
import { confirmFreeOrder } from "@/lib/server/handlers/free-orders";
import { adminChangeOrderEmail, changeOrderEmail } from "@/lib/server/handlers/order-email";
import { createCheckout, getOrderBySession, stripeWebhook } from "@/lib/server/handlers/orders";
import { cancelTicketTransfer, getReceivedTicket, viewTicketOffer } from "@/lib/server/handlers/ticket-transfers";
import { getAppleWalletPass, getGoogleWalletPass } from "@/lib/server/handlers/wallet";
import { hasInvisibleOrControl } from "@/lib/server/profile-input";
import { issueTickets } from "@/lib/server/ticket-issuance";
import type { EventRecord } from "@/lib/server/types";
import { appleWalletConfigFromEnv, googleWalletConfigFromEnv, type AppleWalletConfig, type GoogleWalletConfig } from "@/lib/server/wallet/config";
import { GOOGLE_SAVE_URL_BASE } from "@/lib/server/wallet/google";
import { embeddedSession, sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { orderIdFromUrl, seatedEvent } from "./helpers/seating";
import { createTestDb } from "./helpers/test-db";
import { accept, mintToken, OFFER, paidOrder, send } from "./helpers/ticket-transfers";
import { appleWalletEnv, decodeJwt, googleWalletEnv, readZip } from "./helpers/wallet";

// The buyer's name on the order (supabase/migrations/20261122000000_order_buyer_details.sql):
// stored, with details_notice_at stamped by the database, on every way an order is made.

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };

const TIERS = [
  { id: "ga", name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 20 },
  { id: "rsvp", name: "RSVP", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 20 },
];

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  let n = 0;
  api.stripe.checkout.sessions.create.mockImplementation(async () => {
    n += 1;
    return embeddedSession(`cs_test_${n}`);
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

interface Stored {
  id: string;
  status: string;
  buyer_name: string | null;
  noticed: boolean;
  notice_age_seconds: number | null;
}

async function stored(eventId: string): Promise<Stored[]> {
  return api.db.query<Stored>(
    `select id, status::text as status, buyer_name, details_notice_at is not null as noticed,
            extract(epoch from now() - details_notice_at)::float8 as notice_age_seconds
       from public.orders where event_id = $1 order by created_at, id`,
    [eventId],
  );
}

const checkout = (event: EventRecord, body: Record<string, unknown>, token?: string) =>
  api.call(createCheckout, { token, params: { eventId: event.eventId }, body });

async function pay(orderId: string, n: number) {
  const res = await api.send(
    stripeWebhook,
    stripeWebhookRequest({
      type: "checkout.session.completed",
      data: {
        object: {
          id: `cs_test_${n}`,
          object: "checkout.session",
          client_reference_id: orderId,
          ...(await sessionAmount(api.db, orderId)),
          payment_status: "paid",
          payment_intent: `pi_${orderId}`,
          customer_details: { email: "stripe-form@example.com" },
        },
      },
    }),
  );
  expect(res.status).toBe(200);
}

function confirmationToken(): string {
  const message = api.sendEmail.mock.calls.at(-1)![0];
  return message.text.match(/\/checkout\/confirm#token=([A-Za-z0-9_-]+)/)![1];
}

describe("general admission", () => {
  let event: EventRecord;
  beforeEach(async () => {
    event = await publishedEvent(api, organiser, admin, { ticketTypes: TIERS });
  });

  it("a paid checkout stores the cleaned name, stamped by the database, and the buyer's page never shows it", async () => {
    const res = await checkout(event, { lineItems: [{ ticketTypeId: "ga", quantity: 1 }], buyerName: "  Zoë   Smith " });
    expect(res.status).toBe(201);
    const [order] = await stored(event.eventId);
    expect(order).toMatchObject({ status: "pending", buyer_name: "Zoë Smith", noticed: true });
    expect(order.notice_age_seconds).toBeLessThan(30);

    await pay(order.id, 1);
    const page = await api.call(getOrderBySession, { params: { sessionId: order.id } });
    expect(page.status).toBe(200);
    expect(JSON.stringify(page.body)).not.toContain("Smith");
    expect(page.body).not.toHaveProperty("buyerName");
    expect(page.body).not.toHaveProperty("detailsNoticeAt");
    expect(JSON.stringify(res.body)).not.toContain("Smith");
  });

  it("a member's free checkout (own verified email) stores it", async () => {
    const fan = await api.signUp({ email: "fan@example.com" });
    const res = await checkout(event, { lineItems: [{ ticketTypeId: "rsvp", quantity: 2 }], buyerEmail: "fan@example.com", buyerName: "Fan One" }, fan.token);
    expect(res.status).toBe(201);
    expect(await stored(event.eventId)).toMatchObject([{ status: "paid", buyer_name: "Fan One", noticed: true }]);
  });

  it("a guest's free checkout stores it on the pending order and keeps it after the emailed link is confirmed", async () => {
    const res = await checkout(event, { lineItems: [{ ticketTypeId: "rsvp", quantity: 1 }], buyerEmail: "guest@example.com", buyerName: "Guest Two" });
    expect(res.status).toBe(202);
    expect(await stored(event.eventId)).toMatchObject([{ status: "pending", buyer_name: "Guest Two", noticed: true }]);
    await api.runDeferred();
    // The confirmation email says nothing about the name.
    expect(JSON.stringify(api.sendEmail.mock.calls[0][0])).not.toContain("Guest Two");
    const confirmed = await api.call(confirmFreeOrder, { body: { token: confirmationToken() } });
    expect(confirmed.status).toBe(200);
    expect(await stored(event.eventId)).toMatchObject([{ status: "paid", buyer_name: "Guest Two", noticed: true }]);
  });

  it("no name (omitted, null or empty): both columns stay null, on paid and free checkouts", async () => {
    const fan = await api.signUp({ email: "fan@example.com" });
    for (const extra of [{}, { buyerName: null }, { buyerName: "" }]) {
      expect((await checkout(event, { lineItems: [{ ticketTypeId: "ga", quantity: 1 }], ...extra })).status).toBe(201);
      expect(
        (await checkout(event, { lineItems: [{ ticketTypeId: "rsvp", quantity: 1 }], buyerEmail: "fan@example.com", ...extra }, fan.token)).status,
      ).toBe(201);
    }
    const rows = await stored(event.eventId);
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.buyer_name === null && !r.noticed)).toBe(true);
  });

  it("a bad name is a 400 fieldErrors.buyerName on any checkout and writes nothing", async () => {
    const fan = await api.signUp({ email: "fan@example.com" });
    const bad = ["a".repeat(81), "   ", "a@b.co", "https://spam.example", "A‮B", "A\nB", 7, "---"];
    for (const buyerName of bad) {
      for (const [lineItems, extra, token] of [
        [[{ ticketTypeId: "ga", quantity: 1 }], {}, undefined],
        [[{ ticketTypeId: "rsvp", quantity: 1 }], { buyerEmail: "fan@example.com" }, fan.token],
        [[{ ticketTypeId: "rsvp", quantity: 1 }], { buyerEmail: "guest@example.com" }, undefined],
      ] as const) {
        const res = await checkout(event, { lineItems, ...extra, buyerName }, token);
        expect([res.status, typeof res.body.fieldErrors?.buyerName]).toEqual([400, "string"]);
      }
    }
    expect(await stored(event.eventId)).toEqual([]);
    expect(api.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect(api.sendEmail).not.toHaveBeenCalled();
  });
});

describe("reserved seating", () => {
  it("a paid seated checkout stores the name through hold_seats", async () => {
    const { event, map } = await seatedEvent(api, organiser, admin);
    const res = await checkout(event, { seats: { mapVersion: map.version, seatIds: ["A1"] }, buyerName: "Seat Buyer" });
    expect(res.status).toBe(201);
    expect(await stored(event.eventId)).toMatchObject([{ status: "pending", buyer_name: "Seat Buyer", noticed: true }]);
    const bad = await checkout(event, { seats: { mapVersion: map.version, seatIds: ["A2"] }, buyerName: "x@y.co" });
    expect([bad.status, typeof bad.body.fieldErrors?.buyerName]).toEqual([400, "string"]);
    // The refused request held nothing.
    const held = await api.db.query(`select id from public.event_seats where event_id = $1 and hold_order_id is not null`, [event.eventId]);
    expect(held).toHaveLength(1);
  });

  describe("free seats", () => {
    let event: EventRecord;
    let map: { version: number };
    beforeEach(async () => {
      ({ event, map } = await seatedEvent(api, organiser, admin, {
        tiers: [{ id: "free", name: "Free seat", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 1 }],
        rows: [{ label: "A", tier: "free", seats: 6 }],
      }));
    });

    it("a member's order (place_free_seated_order) stores it", async () => {
      const fan = await api.signUp({ email: "fan@example.com" });
      const res = await checkout(
        event,
        { seats: { mapVersion: map.version, seatIds: ["A1"] }, buyerEmail: "fan@example.com", buyerName: "Seated Member" },
        fan.token,
      );
      expect(res.status).toBe(201);
      expect(orderIdFromUrl(res.body.url)).toMatch(/^ord_/);
      expect(await stored(event.eventId)).toMatchObject([{ status: "paid", buyer_name: "Seated Member", noticed: true }]);
    });

    it("a guest's order (request_free_seated_order) stores it, and it survives confirmation", async () => {
      const res = await checkout(event, { seats: { mapVersion: map.version, seatIds: ["A3"] }, buyerEmail: "guest@example.com", buyerName: "Seated Guest" });
      expect(res.status).toBe(202);
      expect(await stored(event.eventId)).toMatchObject([{ status: "pending", buyer_name: "Seated Guest", noticed: true }]);
      await api.runDeferred();
      expect((await api.call(confirmFreeOrder, { body: { token: confirmationToken() } })).status).toBe(200);
      expect(await stored(event.eventId)).toMatchObject([{ status: "paid", buyer_name: "Seated Guest", noticed: true }]);
    });
  });
});

describe("the database", () => {
  let event: EventRecord;
  beforeEach(async () => {
    event = await publishedEvent(api, organiser, admin, { ticketTypes: TIERS });
  });

  const insertWith = (columns: string, values: unknown[]) =>
    api.db.query(
      `insert into public.orders (id, event_id, organiser_id, event_title, line_items, subtotal_cents, buyer_fee_cents,
         total_cents, application_fee_cents, ${columns})
       values ($1, $2, $3, 'T', '[]'::jsonb, 0, 0, 0, 0, ${values.map((_, i) => `$${i + 4}`).join(", ")})`,
      [`ord_${crypto.randomUUID().replace(/-/g, "")}`, event.eventId, event.organiserId, ...values],
    );

  it("stamps details_notice_at itself: a name gets now(), a client-supplied stamp is overwritten, no name means none", async () => {
    await insertWith("buyer_name, details_notice_at", ["Dee", "2020-01-01T00:00:00Z"]);
    await insertWith("details_notice_at", ["2020-01-01T00:00:00Z"]);
    await insertWith("buyer_email", ["x@example.com"]);
    const rows = await api.db.query<{ buyer_name: string | null; age: number | null }>(
      `select buyer_name, extract(epoch from now() - details_notice_at)::float8 as age from public.orders order by buyer_name nulls last, created_at`,
    );
    expect(rows[0].buyer_name).toBe("Dee");
    expect(rows[0].age).toBeLessThan(30);
    expect(rows.slice(1).map((r) => [r.buyer_name, r.age])).toEqual([[null, null], [null, null]]);
  });

  it("refuses bad names itself: empty, untrimmed, too long, control or invisible characters", async () => {
    for (const bad of ["", " a", "a ", "a".repeat(81), "a\nb", "a\u0000b".replace("\u0000", "\u0001"), "a​b", "a‮b", "a b", "a﻿b", "a­b", "a\u0085b"]) {
      await expect(insertWith("buyer_name", [bad]), JSON.stringify(bad)).rejects.toThrow(/orders_buyer_name_check/);
    }
    await insertWith("buyer_name", ["a".repeat(80)]);
    await insertWith("buyer_name", ["😀".repeat(80)]);
  });

  it("keeps the pair: a name can't be set or cleared without its notice stamp", async () => {
    await insertWith("buyer_name", ["Dee"]);
    await expect(api.db.query(`update public.orders set details_notice_at = null`)).rejects.toThrow(/can only be cleared/);
    await expect(api.db.query(`update public.orders set buyer_name = null`)).rejects.toThrow(/can only be cleared/);
    // The runbook's withdrawal clears both.
    await api.db.query(`update public.orders set buyer_name = null, details_notice_at = null`);
  });

  describe("orders_details_immutable: details can only be cleared", () => {
    const stamp = () =>
      api.db.query<{ buyer_name: string | null; has_stamp: boolean }>(
        `select buyer_name, details_notice_at is not null as has_stamp from public.orders order by created_at`,
      );

    it("refuses changing a name, changing the stamp, and adding a name to an order without one", async () => {
      await insertWith("buyer_name", ["Dee"]);
      await insertWith("buyer_email", ["x@example.com"]);
      await expect(api.db.query(`update public.orders set buyer_name = 'Eve' where buyer_name = 'Dee'`)).rejects.toThrow(/can only be cleared/);
      await expect(
        api.db.query(`update public.orders set details_notice_at = now() - interval '2 years' where buyer_name = 'Dee'`),
      ).rejects.toThrow(/can only be cleared/);
      await expect(
        api.db.query(`update public.orders set buyer_name = 'Eve', details_notice_at = now() where buyer_name is null`),
      ).rejects.toThrow(/can only be cleared/);
      await expect(api.db.query(`update public.orders set buyer_name = 'Eve' where buyer_name is null`)).rejects.toThrow();
      expect(await stamp()).toEqual([
        { buyer_name: "Dee", has_stamp: true },
        { buyer_name: null, has_stamp: false },
      ]);
    });

    it("allows clearing both (the withdrawal runbook), and updates that leave them alone", async () => {
      await insertWith("buyer_name", ["Dee"]);
      await insertWith("buyer_name", ["Eve"]);
      await api.db.query(`update public.orders set status = 'failed' where buyer_name = 'Dee'`);
      await api.db.query(`update public.orders set buyer_name = buyer_name, details_notice_at = details_notice_at`);
      await api.db.query(`update public.orders set buyer_name = null, details_notice_at = null where buyer_name = 'Dee'`);
      expect(await stamp()).toEqual([
        { buyer_name: null, has_stamp: false },
        { buyer_name: "Eve", has_stamp: true },
      ]);
    });
  });

  describe("orders_buyer_name_check", () => {
    // The regex as it is written in the migration (a plain string there: standard_conforming_strings is on).
    const migration = readFileSync(
      path.resolve(import.meta.dirname, "../../supabase/migrations/20261122000000_order_buyer_details.sql"),
      "utf8",
    );
    const REGEX = /buyer_name !~ '(\[[^']+\])'/.exec(migration)![1];

    it("is written with escapes only: the migration file is pure ASCII", () => {
      expect([...migration].filter((c) => c.codePointAt(0)! > 0x7e || (c.codePointAt(0)! < 0x20 && c !== "\n" && c !== "\r" && c !== "\t"))).toEqual([]);
    });

    it("rejects exactly the control, C1, format (Cf), line and paragraph separator characters and U+034F, except the two joiners", async () => {
      const [{ cps }] = await api.db.query<{ cps: number[] }>(
        `select coalesce(array_agg(i order by i), '{}') as cps
           from generate_series(1, 1114111) i where i not between 55296 and 57343 and chr(i) ~ $1`,
        [REGEX],
      );
      const expected: number[] = [];
      for (let cp = 1; cp <= 0x10ffff; cp++) {
        if (cp >= 0xd800 && cp <= 0xdfff) continue;
        if (cp === 0x200c || cp === 0x200d) continue;
        if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(String.fromCodePoint(cp)) || cp === 0x34f) expected.push(cp);
      }
      expect(cps).toEqual(expected);
    });

    it("never refuses what the API would accept (the API is the stricter)", async () => {
      const [{ cps }] = await api.db.query<{ cps: number[] }>(
        `select array_agg(i order by i) as cps from generate_series(1, 1114111) i where i not between 55296 and 57343 and chr(i) ~ $1`,
        [REGEX],
      );
      const lenient = cps.filter((cp) => !hasInvisibleOrControl(String.fromCodePoint(cp)));
      expect(lenient).toEqual([]);
    });

    it("the table enforces it, on the bidi isolates, the Arabic letter mark and the Mongolian vowel separator too, and allows the joiners", async () => {
      const event = await publishedEvent(api, organiser, admin, { ticketTypes: TIERS });
      const insert = (name: string) =>
        api.db.query(
          `insert into public.orders (id, event_id, organiser_id, event_title, line_items, subtotal_cents, buyer_fee_cents,
             total_cents, application_fee_cents, buyer_name)
           values ($1, $2, $3, 'T', '[]'::jsonb, 0, 0, 0, 0, $4)`,
          [`ord_${crypto.randomUUID().replace(/-/g, "")}`, event.eventId, event.organiserId, name],
        );
      for (const cp of [0x2066, 0x2067, 0x2068, 0x2069, 0x61c, 0x180e, 0x34f, 0x2028, 0x2029, 0xfeff, 0xe0041]) {
        await expect(insert(`a${String.fromCodePoint(cp)}b`), cp.toString(16)).rejects.toThrow(/orders_buyer_name_check/);
      }
      await insert(`a${String.fromCodePoint(0x200c)}b`);
      await insert(`a${String.fromCodePoint(0x200d)}b`);
    });
  });

  it("the old argument lists still work (the name defaults to none)", async () => {
    const user = await api.signUp({ email: "old@example.com" });
    const lines = [{ ticketTypeId: "rsvp", ticketTypeName: "RSVP", unitPriceCents: 0, feePolicy: "buyer-pays" as const, quantity: 1 }];
    const items = JSON.stringify(lines);
    const ticket = () => JSON.stringify(issueTickets(lines));
    const [placed] = await api.db.query<{ result: string }>(
      `select private.place_free_order($1, $2, $3, 'T', $4::text::jsonb, 'old@example.com', null, $5, $6::text::jsonb, 4, 10, '24 hours'::interval) as result`,
      [`ord_${"a".repeat(32)}`, event.eventId, event.organiserId, items, user.userId, ticket()],
    );
    expect(placed.result).toBe("paid");
    // The 13-argument request_free_order (the previous release's) and the 15-argument one.
    for (const [id, email, thirteen] of [
      ["b", "g1@example.com", true],
      ["c", "g2@example.com", false],
    ] as const) {
      const [requested] = await api.db.query<{ result: string }>(
        thirteen
          ? `select private.request_free_order($1, $2, $3, 'T', $4::text::jsonb, $5, null, $6, '24 hours'::interval, 3, '1 hour'::interval, 60, '1 hour'::interval) as result`
          : `select private.request_free_order($1, $2, $3, 'T', $4::text::jsonb, $5, null, $6, '24 hours'::interval, 3, '1 hour'::interval, 60, '1 hour'::interval, 400, '24 hours'::interval) as result`,
        [`ord_${id.repeat(32)}`, event.eventId, event.organiserId, items, email, id.repeat(64).replace(/[^0-9a-f]/g, "0")],
      );
      expect(requested.result).toBe("requested");
    }
    const rows = await api.db.query<{ buyer_name: string | null; details_notice_at: string | null }>(
      `select buyer_name, details_notice_at from public.orders where event_id = $1`,
      [event.eventId],
    );
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.buyer_name === null && r.details_notice_at === null)).toBe(true);
  });
});

describe("the buyer's own ticket page (CustomerOrder.buyerName)", () => {
  // The holder line on the buyer's own tickets: only for a request that controls the paid order (orderControl),
  // never for the order's link alone, never in a wallet pass or the recipient's views.
  const NAME = "Zoë Smith";
  const BUYER_EMAIL = "zoe@example.com";
  let event: EventRecord;

  beforeEach(async () => {
    event = await publishedEvent(api, organiser, admin, { ticketTypes: TIERS });
    await enablePayouts(api, organiser.organiserId);
  });

  const page = (orderId: string, options: { access?: string; token?: string } = {}) =>
    api.call(getOrderBySession, {
      params: { sessionId: orderId },
      token: options.token,
      headers: options.access ? { [ORDER_ACCESS_HEADER]: options.access } : undefined,
    });

  it("the paying browser and the buyer's verified account get it; the link alone, another account or an unverified one don't", async () => {
    const order = await paidOrder(api, event.eventId, BUYER_EMAIL, 2, NAME);
    const browser = await page(order.orderId, { access: order.access });
    expect(browser.status).toBe(200);
    expect(browser.body).toMatchObject({ status: "paid", buyerName: NAME });

    const owner = await api.signUp({ email: "Zoe@Example.com" });
    expect((await page(order.orderId, { token: owner.token })).body.buyerName).toBe(NAME);

    const linkOnly = await page(order.orderId);
    expect(linkOnly.status).toBe(200);
    expect(linkOnly.body).not.toHaveProperty("buyerName");
    expect(JSON.stringify(linkOnly.body)).not.toContain("Smith");

    const other = await api.signUp({ email: "someone@example.com" });
    expect((await page(order.orderId, { token: other.token })).body).not.toHaveProperty("buyerName");
    const unverified = await api.signUp({ email: BUYER_EMAIL, emailVerified: false });
    expect((await page(order.orderId, { token: unverified.token })).body).not.toHaveProperty("buyerName");
    // A wrong token on the paying browser's header is the link alone.
    expect((await page(order.orderId, { access: "x".repeat(43) })).body).not.toHaveProperty("buyerName");
  });

  it("an order without a name has none, even with control", async () => {
    const order = await paidOrder(api, event.eventId, BUYER_EMAIL, 1);
    const res = await page(order.orderId, { access: order.access });
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty("buyerName");
  });

  /** Support changes the order's email to `email` (POST /admin/email-outbox/{jobId}/change-email). */
  async function supportChangesEmail(orderId: string, email: string) {
    const [job] = await api.db.query<{ id: string }>(
      `select id::text as id from private.email_outbox where order_id = $1 and kind = 'ticket_email'`,
      [orderId],
    );
    const changed = await api.call(adminChangeOrderEmail, {
      token: admin.token,
      params: { jobId: job.id },
      body: { email, reason: "Buyer called" },
    });
    expect([changed.status, changed.body.result]).toEqual([200, "changed"]);
  }

  it("after support changes the order's email: none for the paying browser or the old address's account", async () => {
    const order = await paidOrder(api, event.eventId, BUYER_EMAIL, 1, NAME);
    await supportChangesEmail(order.orderId, "zoe.new@example.com");
    expect((await page(order.orderId, { access: order.access })).body).not.toHaveProperty("buyerName");
    // The old address's account no longer matches the order either.
    const old = await api.signUp({ email: BUYER_EMAIL });
    expect((await page(order.orderId, { token: old.token })).body).not.toHaveProperty("buyerName");
  });

  it("after support changes the order's email: none for the new address's verified account either, though it controls the order", async () => {
    vi.stubEnv("NEXT_PUBLIC_TICKET_TRANSFERS", "1");
    try {
      const order = await paidOrder(api, event.eventId, BUYER_EMAIL, 2, NAME);
      await supportChangesEmail(order.orderId, "bob@example.com");
      const bob = await api.signUp({ email: "Bob@Example.com" });
      const res = await page(order.orderId, { token: bob.token });
      expect(res.status).toBe(200);
      // Bob's account controls the order (it may send its tickets) ...
      expect(res.body.transfers).toMatchObject({ canSend: true });
      // ... but the tickets aren't Zoë's to name any more: no one gets the original buyer's name.
      expect(res.body).not.toHaveProperty("buyerName");
      expect(JSON.stringify(res.body)).not.toContain("Smith");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("after the buyer's own email change, their verified account at the new address still gets it", async () => {
    const order = await paidOrder(api, event.eventId, BUYER_EMAIL, 1, NAME);
    const changed = await api.call(changeOrderEmail, {
      params: { sessionId: order.orderId },
      body: { email: "zoe.right@example.com" },
      headers: { [ORDER_ACCESS_HEADER]: order.access },
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    const owner = await api.signUp({ email: "zoe.right@example.com" });
    const res = await page(order.orderId, { token: owner.token });
    expect(res.status).toBe(200);
    expect(res.body.buyerName).toBe(NAME);
    // The paying browser keeps it too.
    expect((await page(order.orderId, { access: order.access })).body.buyerName).toBe(NAME);
  });

  it("once the event has ended: none for the paying browser, still for the buyer's verified account", async () => {
    const order = await paidOrder(api, event.eventId, BUYER_EMAIL, 1, NAME);
    expect((await page(order.orderId, { access: order.access })).body.buyerName).toBe(NAME);
    await api.db.query(
      `update public.events set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 second' where id = $1`,
      [event.eventId],
    );
    const browser = await page(order.orderId, { access: order.access });
    expect(browser.status).toBe(200);
    expect(browser.body).not.toHaveProperty("buyerName");
    expect(JSON.stringify(browser.body)).not.toContain("Smith");
    const owner = await api.signUp({ email: BUYER_EMAIL });
    expect((await page(order.orderId, { token: owner.token })).body.buyerName).toBe(NAME);
    // The buyer signed in on the paying browser (both credentials): the account still shows it.
    expect((await page(order.orderId, { access: order.access, token: owner.token })).body.buyerName).toBe(NAME);
    // Another account alongside the token doesn't.
    const other = await api.signUp({ email: "someone@example.com" });
    expect((await page(order.orderId, { access: order.access, token: other.token })).body).not.toHaveProperty("buyerName");
  });

  it("none once the withdrawal runbook has cleared it", async () => {
    const order = await paidOrder(api, event.eventId, BUYER_EMAIL, 1, NAME);
    await api.db.query(`update public.orders set buyer_name = null, details_notice_at = null where id = $1`, [order.orderId]);
    expect((await page(order.orderId, { access: order.access })).body).not.toHaveProperty("buyerName");
  });

  it("none for a pending or refunded order, even with control", async () => {
    const pending = await checkout(event, { lineItems: [{ ticketTypeId: "ga", quantity: 1 }], buyerEmail: BUYER_EMAIL, buyerName: NAME });
    expect(pending.status).toBe(201);
    const pendingPage = await page(pending.body.orderId, { access: pending.body.orderAccess });
    expect(pendingPage.body).toEqual({ status: "pending" });

    const order = await paidOrder(api, event.eventId, BUYER_EMAIL, 1, NAME);
    await api.db.query(`update public.orders set status = 'refunded' where id = $1`, [order.orderId]);
    const refunded = await page(order.orderId, { access: order.access });
    expect(refunded.body.status).toBe("refunded");
    expect(refunded.body).not.toHaveProperty("buyerName");
    const owner = await api.signUp({ email: BUYER_EMAIL });
    expect((await page(order.orderId, { token: owner.token })).body).not.toHaveProperty("buyerName");

    // An order inserted straight into a paid state with a name but no control: none.
    const inserted = await insertOrder(api, event, BUYER_EMAIL, "paid");
    expect((await page(inserted)).body).not.toHaveProperty("buyerName");
  });

  it("the email change's, a send's and a cancel's answers carry it (the same ticket page)", async () => {
    vi.stubEnv("NEXT_PUBLIC_TICKET_TRANSFERS", "1");
    vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const order = await paidOrder(api, event.eventId, BUYER_EMAIL, 2, NAME);
      const changed = await api.call(changeOrderEmail, {
        params: { sessionId: order.orderId },
        body: { email: "zoe.right@example.com" },
        headers: { [ORDER_ACCESS_HEADER]: order.access },
      });
      expect(changed.status, JSON.stringify(changed.body)).toBe(200);
      expect(changed.body.order.buyerName).toBe(NAME);

      const sent = await send(api, order.orderId, OFFER, { access: order.access });
      expect(sent.status, JSON.stringify(sent.body)).toBe(201);
      expect(sent.body.order.buyerName).toBe(NAME);

      const cancelled = await api.call(cancelTicketTransfer, {
        params: { sessionId: order.orderId, transferId: sent.body.transferId },
        body: {},
        headers: { [ORDER_ACCESS_HEADER]: order.access },
      });
      expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
      expect(cancelled.body.order.buyerName).toBe(NAME);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("the recipient's offer and received ticket never carry it", async () => {
    vi.stubEnv("NEXT_PUBLIC_TICKET_TRANSFERS", "1");
    vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const order = await paidOrder(api, event.eventId, BUYER_EMAIL, 2, NAME);
      const sent = await send(api, order.orderId, OFFER, { access: order.access });
      expect(sent.status).toBe(201);
      const token = await mintToken(api, sent.body.transferId);
      const offer = await api.call(viewTicketOffer, { body: { token } });
      expect(offer.status).toBe(200);
      expect(JSON.stringify(offer.body)).not.toContain("Smith");
      const sam = await api.signUp({ email: OFFER.email });
      expect((await accept(api, token, sam)).status).toBe(200);
      const received = await api.call(getReceivedTicket, { token: sam.token, params: { transferId: sent.body.transferId } });
      expect(received.status).toBe(200);
      expect(JSON.stringify(received.body)).not.toContain("Smith");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("Google and Apple passes never contain it, even for the paying browser and the buyer's account", async () => {
    const google = googleWalletEnv();
    const apple = appleWalletEnv();
    api.googleWallet = (googleWalletConfigFromEnv(google.env) as { config: GoogleWalletConfig }).config;
    api.appleWallet = (appleWalletConfigFromEnv(apple.env) as { config: AppleWalletConfig }).config;
    const order = await paidOrder(api, event.eventId, BUYER_EMAIL, 1, NAME);
    const owner = await api.signUp({ email: BUYER_EMAIL });
    const headers = { [ORDER_ACCESS_HEADER]: order.access, authorization: `Bearer ${owner.token}`, "x-forwarded-for": "203.0.113.9" };
    // The page itself has it for this request.
    expect((await page(order.orderId, { access: order.access, token: owner.token })).body.buyerName).toBe(NAME);

    const googleRes = await api.callRaw(getGoogleWalletPass, { params: { sessionId: order.orderId }, query: { ticket: "1" }, headers });
    expect(googleRes.status).toBe(302);
    const location = googleRes.headers.get("location")!;
    const { claims } = decodeJwt(location.slice(GOOGLE_SAVE_URL_BASE.length), google.keys.publicKey);
    expect(JSON.stringify(claims)).not.toMatch(/Zoë|Smith/);

    const appleRes = await api.callRaw(getAppleWalletPass, { params: { sessionId: order.orderId }, query: { ticket: "1" }, headers });
    expect(appleRes.status).toBe(200);
    const files = readZip(Buffer.from(await appleRes.arrayBuffer()));
    for (const [name, bytes] of files) {
      if (name.endsWith(".json")) expect(bytes.toString("utf8"), name).not.toMatch(/Zoë|Smith/);
    }
  });
});
