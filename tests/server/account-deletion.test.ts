import postgres from "postgres";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE_ACCOUNT_CONFIRM, RECENT_SIGN_IN_MINUTES, SUPPORT_CLOSES_ACCOUNT } from "@/lib/account-deletion";
import { ACCOUNT_DELETED_SUBJECT } from "@/lib/server/account-deleted-email";
import { APPLE_REVOKE_URL, APPLE_TOKEN_URL } from "@/lib/server/apple-sign-in";
import { AuthUnavailableError, type Caller } from "@/lib/server/auth";
import type { Db } from "@/lib/server/db";
import {
  ACCOUNT_DELETION_RATE_LIMIT,
  deleteMe,
  getAccountDeletion,
  isRecentSignIn,
  TRY_AGAIN_SECONDS,
} from "@/lib/server/handlers/account-deletion";
import { createBlock } from "@/lib/server/handlers/blocks";
import { getEventOrders, getEventOrdersCsv, searchEventOrders } from "@/lib/server/handlers/event-orders";
import { putFavourite } from "@/lib/server/handlers/favourites";
import { followOrganiser } from "@/lib/server/handlers/follows";
import { putMyGoing } from "@/lib/server/handlers/going";
import { getMe } from "@/lib/server/handlers/me";
import { declineConversation, startConversation } from "@/lib/server/handlers/messages";
import { createCheckout, stripeWebhook } from "@/lib/server/handlers/orders";
import { applyAsOrganiser } from "@/lib/server/handlers/organisers";
import { createReport } from "@/lib/server/handlers/reports";
import { drainEmailOutbox } from "@/lib/server/email-outbox";
import { runHandler } from "@/lib/server/route";
import { ACCOUNT_DELETED_EMAIL_DAYS, ACCOUNT_DELETION_LOG_DAYS, USERNAME_HOLD_DAYS } from "@/lib/retention";
import { SITE_URL, sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
import {
  APPLE_ACCESS_TOKEN,
  APPLE_CLIENT_ID,
  APPLE_CLIENT_SECRET,
  APPLE_CODE,
  APPLE_ENV,
  APPLE_NOW,
  APPLE_REFRESH_TOKEN,
  APPLE_SUB,
  APPLE_TOKENS,
  appleAnswering,
  appleClientSecret,
  fakeApple,
  hangingResponse,
  jsonResponse,
} from "./helpers/apple";
import { application, approvedOrganiser, draftEvent } from "./helpers/fixtures";
import { goingMember, member } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";
import { accept, checkIn, codesOf, mintToken, offer, paidOrder, send, transferRow, transferWorld, type TransferWorld } from "./helpers/ticket-transfers";

// Account deletion (docs/architecture.md, "Account deletion";
// supabase/migrations/20270101000000_account_deletion.sql and 20270101000100_account_deletion_email.sql).

let api: TestApi;
let reset: () => Promise<void>;
let serverUrl: string | undefined;
let world: TransferWorld;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  serverUrl = testDb.url;
  api = new TestApi(testDb.db);
}, 120_000);

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  vi.stubEnv("ACCOUNT_DELETION", "1");
  vi.stubEnv("NEXT_PUBLIC_TICKET_TRANSFERS", "1");
  vi.spyOn(console, "info").mockImplementation(() => {});
  world = await transferWorld(api);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** private.delete_account, as DELETE /api/me runs it: one statement. */
async function deleteAccount(userId: string): Promise<{ result: string; email: string | null }> {
  const [row] = await api.db.query<{ result: string; email: string | null }>(`select * from private.delete_account($1)`, [userId]);
  return row;
}

async function accountExists(userId: string): Promise<boolean> {
  const rows = await api.db.query(`select 1 from auth.users where id = $1`, [userId]);
  return rows.length === 1;
}

/** Every column with a foreign key into auth.users, as `schema.table` and column. */
async function accountColumns(): Promise<{ tbl: string; col: string }[]> {
  return api.db.query<{ tbl: string; col: string }>(
    `select n.nspname || '.' || c.relname as tbl, a.attname as col
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid
       join pg_namespace n on n.oid = c.relnamespace
       join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey)
      where k.contype = 'f' and k.confrelid = 'auth.users'::regclass
      order by 1, 2`,
  );
}

/** The tables (`schema.table.column`) that hold a row referencing the account, by every foreign key into auth.users. */
async function rowsReferencing(userId: string): Promise<string[]> {
  const found: string[] = [];
  for (const { tbl, col } of await accountColumns()) {
    // Names from the catalogue, never from input.
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from ${tbl} where "${col}" = $1`, [userId]);
    if (n > 0) found.push(`${tbl}.${col}`);
  }
  return found;
}

async function organiserOf(userId: string): Promise<string | undefined> {
  const [row] = await api.db.query<{ id: string }>(`select id from public.organisers where owner_user_id = $1`, [userId]);
  return row?.id;
}

/** A member's waitlist entry for the world's event, as a join would store it (the address as typed, its key). */
async function waitlistEntry(email: string, userId: string | null = null, eventId = world.eventId): Promise<string> {
  const [row] = await api.db.query<{ id: string }>(
    `insert into private.event_waitlist (event_id, email, email_key, user_id, confirmed_at)
     values ($1, $2, private.email_key($2), $3, now()) returning id`,
    [eventId, email, userId],
  );
  return row.id;
}

async function waitlistEmails(): Promise<string[]> {
  const rows = await api.db.query<{ email: string }>(`select email from private.event_waitlist order by email collate "C"`);
  return rows.map((r) => r.email);
}

async function csvText(token: string): Promise<string> {
  const res = await runHandler(
    getEventOrdersCsv,
    new Request(`${SITE_URL}/api/test.csv`, { headers: { authorization: `Bearer ${token}` } }),
    { eventId: world.eventId },
    api.deps,
  );
  expect(res.status).toBe(200);
  return new TextDecoder().decode(await res.arrayBuffer());
}

/**
 * A member with as much as the app can give one: a profile and photo, a
 * username, a paid order with their name (two tickets), Who's Going, a
 * conversation, a block of someone, a favourite, a follow, a waitlist entry, a
 * ticket offer they sent (pending) and a ticket they accepted from someone
 * else, a resolved report about them and rate limits. Nothing that makes the
 * account support's to close (those are "closed by support" below).
 */
async function busyMember() {
  const mia = await member(api, { email: "mia.rossi@example.com", displayName: "Mia" });
  await api.db.query(`insert into private.profile_avatars (user_id, image, thumb) values ($1, $2, $2)`, [mia.userId, Buffer.from([1, 2, 3])]);
  const [claim] = await api.db.query<{ result: string }>(`select result from private.claim_member_username($1, 'mia_r')`, [mia.userId]);
  expect(claim.result).toBe("claimed");

  const order = await paidOrder(api, world.eventId, mia.email, 2, "Mia Rossi");
  expect((await api.call(putMyGoing, { token: mia.token, params: { eventId: world.eventId }, method: "PUT" })).status).toBe(200);

  const sam = await goingMember(api, { eventId: world.eventId, organiserId: world.organiser.organiserId }, { displayName: "Sam" });
  const kim = await goingMember(api, { eventId: world.eventId, organiserId: world.organiser.organiserId }, { displayName: "Kim" });
  const started = await api.call(startConversation, { token: mia.token, body: { attendeeId: sam.attendeeId, body: "See you there" } });
  expect(started.status, JSON.stringify(started.body)).toBe(201);
  const conversationId = started.body.conversationId as string;
  const [{ id: messageId }] = await api.db.query<{ id: string }>(`select id::text as id from public.messages where conversation_id = $1`, [
    conversationId,
  ]);
  const reported = await api.call(createReport, {
    token: sam.token,
    body: { conversationId, messageId, reason: "harassment" },
  });
  expect(reported.status, JSON.stringify(reported.body)).toBe(201);
  // Looked at and closed: a resolved report is kept without her account, and doesn't hold the deletion up.
  await api.db.query(`update private.user_reports set status = 'dismissed', resolved_at = now()`);
  expect((await api.call(createBlock, { token: mia.token, body: { attendeeId: kim.attendeeId } })).status).toBe(201);
  expect((await api.call(putFavourite, { token: mia.token, params: { eventId: world.eventId }, method: "PUT" })).status).toBeLessThan(300);
  const followed = await api.call(followOrganiser, {
    token: mia.token,
    params: { organiserId: world.organiser.organiserId },
    body: { notifyNewEvents: true },
  });
  expect(followed.status, JSON.stringify(followed.body)).toBeLessThan(300);
  await waitlistEntry(mia.email, mia.userId);

  // Mia sends her second ticket to someone (still pending), signed in.
  const sent = await send(api, order.orderId, { ticket: 2, name: "Lee Park", email: "lee@example.com", senderName: "Mia" }, { token: mia.token });
  expect(sent.status, JSON.stringify(sent.body)).toBe(201);
  const pendingOffer = sent.body.transferId as string;

  // Alex sends Mia a ticket, and she accepts it.
  const alexs = await paidOrder(api, world.eventId, "alex@example.com", 1, "Alex Chen");
  const received = await offer(api, alexs, { name: "Mia", email: mia.email });
  const accepted = await accept(api, await mintToken(api, received), mia, "Mia Rossi");
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);

  return { mia, sam, order, pendingOffer, received, alexs, conversationId };
}

// ---------------------------------------------------------------------------
// The schema: nothing can block a deletion half-way
// ---------------------------------------------------------------------------

describe("foreign keys", () => {
  /**
   * Every foreign key into `root`, or into a table a delete of `root` cascades
   * to, that neither cascades nor sets null (or a default): each would make a
   * deletion support's (`host`) whenever it held a row.
   */
  async function blockingKeys(root: string) {
    return api.db.query<{ child: string; parent: string; conname: string; action: string }>(
      `with recursive fks as (
         select c.conrelid, c.confrelid, c.conname, c.confdeltype::text as action from pg_constraint c where c.contype = 'f'
       ),
       reach(tbl) as (
         select $1::regclass::oid
         union
         select f.conrelid from fks f join reach r on f.confrelid = r.tbl where f.action = 'c'
       )
       select f.conrelid::regclass::text as child, f.confrelid::regclass::text as parent, f.conname, f.action
         from fks f join reach r on f.confrelid = r.tbl
        where f.action not in ('c', 'n', 'd')
        order by 1, 3`,
      [root],
    );
  }

  it("into auth.users and everything it cascades to: cascade or set null, except organisers.owner_user_id", async () => {
    // delete_account deletes the account's organiser itself, after refusing a host.
    expect(await blockingKeys("auth.users")).toEqual([
      { child: "organisers", parent: "auth.users", conname: "organisers_owner_user_id_fkey", action: "r" },
    ]);
  });

  it("into organisers and everything it cascades to: cascade or set null, except events, orders and a Pro subscription (a host is refused)", async () => {
    expect(await blockingKeys("public.organisers")).toEqual([
      { child: "events", parent: "organisers", conname: "events_organiser_id_fkey", action: "r" },
      { child: "orders", parent: "organisers", conname: "orders_organiser_id_fkey", action: "r" },
      { child: "private.host_plans", parent: "organisers", conname: "host_plans_organiser_id_fkey", action: "r" },
    ]);
  });
});

// ---------------------------------------------------------------------------
// private.delete_account
// ---------------------------------------------------------------------------

describe("private.delete_account", () => {
  it("an account that isn't there is `gone`, and nothing is written", async () => {
    expect(await deleteAccount(crypto.randomUUID())).toEqual({ result: "gone", email: null });
    expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);
  });

  it("an admin is refused (`admin`), and nothing is written", async () => {
    expect(await deleteAccount(world.admin.userId)).toEqual({ result: "admin", email: null });
    expect(await accountExists(world.admin.userId)).toBe(true);
    expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);
  });

  it("a host with an event, even a draft, is refused (`host`), and nothing is written", async () => {
    const host = await api.signUp();
    const applied = await api.call(applyAsOrganiser, { token: host.token, body: application });
    expect(applied.status).toBe(201);
    const organiserId = applied.body.organiserId as string;
    await api.db.query(`update public.organisers set status = 'approved' where id = $1`, [organiserId]);
    await draftEvent(api, host);
    // Their own paid order, to show nothing of theirs is touched either.
    const order = await paidOrder(api, world.eventId, host.email, 1, "Hana Host");

    expect(await deleteAccount(host.userId)).toEqual({ result: "host", email: null });
    expect(await accountExists(host.userId)).toBe(true);
    expect(await organiserOf(host.userId)).toBe(organiserId);
    const [kept] = await api.db.query<{ buyer_name: string | null }>(`select buyer_name from public.orders where id = $1`, [order.orderId]);
    expect(kept.buyer_name).toBe("Hana Host");
    expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);
  });

  it("a host with a Stripe account and no events is refused too", async () => {
    const host = await api.signUp();
    const applied = await api.call(applyAsOrganiser, { token: host.token, body: application });
    await api.db.query(`update public.organisers set stripe_account_id = 'acct_test_host' where id = $1`, [applied.body.organiserId]);
    expect((await deleteAccount(host.userId)).result).toBe("host");
    expect(await accountExists(host.userId)).toBe(true);
  });

  it("a host who has had a Pro subscription and has no events is refused too, and it's kept", async () => {
    const host = await api.signUp();
    const applied = await api.call(applyAsOrganiser, { token: host.token, body: application });
    const organiserId = applied.body.organiserId as string;
    await api.db.query(`insert into private.host_plans (organiser_id, livemode, stripe_customer_id) values ($1, false, 'cus_test_host')`, [organiserId]);
    expect(await api.db.query(`select private.account_needs_support($1) as needs`, [host.userId])).toEqual([{ needs: true }]);
    expect((await deleteAccount(host.userId)).result).toBe("host");
    expect(await accountExists(host.userId)).toBe(true);
    expect(await api.db.query(`select 1 as kept from private.host_plans where organiser_id = $1`, [organiserId])).toEqual([{ kept: 1 }]);
  });

  it("the world's organiser (published events, Stripe) is a host", async () => {
    expect((await deleteAccount(world.organiser.userId)).result).toBe("host");
  });

  it("an application with no events and no Stripe account goes with the account, its log and follows included", async () => {
    const applicant = await api.signUp();
    const applied = await api.call(applyAsOrganiser, { token: applicant.token, body: application });
    const organiserId = applied.body.organiserId as string;
    await api.db.query(`update public.organisers set status = 'approved' where id = $1`, [organiserId]);
    await api.db.query(
      `insert into private.organiser_profile_edits (organiser_id, actor_id, kind, changed_fields) values ($1, $2, 'profile_edit', '{"description": {"old": "a", "new": "b"}}'::jsonb)`,
      [organiserId, applicant.userId],
    );
    const fan = await member(api);
    await api.db.query(`insert into public.organiser_follows (user_id, organiser_id) values ($1, $2)`, [fan.userId, organiserId]);

    expect(await deleteAccount(applicant.userId)).toEqual({ result: "deleted", email: applicant.email });
    expect(await accountExists(applicant.userId)).toBe(false);
    expect(await api.db.query(`select 1 from public.organisers where id = $1`, [organiserId])).toEqual([]);
    expect(await api.db.query(`select 1 from private.organiser_profile_edits where organiser_id = $1`, [organiserId])).toEqual([]);
    expect(await api.db.query(`select 1 from public.organiser_follows where organiser_id = $1`, [organiserId])).toEqual([]);
    expect(await accountExists(fan.userId)).toBe(true);
  });

  it("removes everything that references the account, and keeps the orders, tickets and offers", async () => {
    const { mia, order, pendingOffer, received } = await busyMember();
    const before = await rowsReferencing(mia.userId);
    expect(before).toEqual(
      expect.arrayContaining([
        "private.event_waitlist.user_id",
        "private.member_username_changes.user_id",
        "private.member_usernames.user_id",
        "private.onboarding_emails.user_id",
        "private.rate_limits.user_id",
        "private.ticket_transfers.accepted_user_id",
        "private.ticket_transfers.sender_user_id",
        "private.user_reports.reported_user_id",
        "public.event_favourites.user_id",
        "public.organiser_follows.user_id",
        "public.profiles.user_id",
        "public.user_blocks.blocker_id",
      ]),
    );
    // Low or high by the two ids' order.
    expect(before.some((c) => c.startsWith("private.conversation_pairs."))).toBe(true);
    expect(await api.db.query(`select 1 from private.profile_avatars where user_id = $1`, [mia.userId])).toHaveLength(1);
    expect(await api.db.query(`select 1 from public.event_attendees where user_id = $1`, [mia.userId])).toHaveLength(1);

    expect(await deleteAccount(mia.userId)).toEqual({ result: "deleted", email: mia.email });

    expect(await accountExists(mia.userId)).toBe(false);
    expect(await rowsReferencing(mia.userId)).toEqual([]);
    expect(await api.db.query(`select 1 from private.profile_avatars where user_id = $1`, [mia.userId])).toEqual([]);
    expect(await api.db.query(`select 1 from public.event_attendees where user_id = $1`, [mia.userId])).toEqual([]);
    // The conversation goes with her profile; the report about her keeps its evidence.
    expect(await api.db.query(`select 1 from public.conversations`)).toEqual([]);
    expect(await api.db.query(`select reported_user_id from private.user_reports`)).toEqual([{ reported_user_id: null }]);

    // The username is held for everyone, with no account.
    const [held] = await api.db.query<{ user_id: string | null; days: number }>(
      `select user_id, round(extract(epoch from held_until - now()) / 86400)::int as days from private.member_usernames where username = 'mia_r'`,
    );
    expect(held).toEqual({ user_id: null, days: USERNAME_HOLD_DAYS });

    // The order is kept, email and amounts included; the name and its notice are cleared.
    const [kept] = await api.db.query<{ buyer_email: string; buyer_name: string | null; details_notice_at: Date | null; status: string }>(
      `select buyer_email, buyer_name, details_notice_at, status from public.orders where id = $1`,
      [order.orderId],
    );
    expect(kept).toEqual({ buyer_email: mia.email, buyer_name: null, details_notice_at: null, status: "paid" });

    // The ticket she accepted: her details withdrawn, the account link gone, the ticket still good at the door.
    const holding = await transferRow(api, received);
    expect(holding.status).toBe("accepted");
    expect(holding.accepted_user_id).toBeNull();
    const [{ withdrawn }] = await api.db.query<{ withdrawn: boolean }>(
      `select holder_details_withdrawn_at is not null as withdrawn from private.ticket_transfers where id = $1`,
      [received],
    );
    expect(withdrawn).toBe(true);
    expect((await checkIn(api, world, holding.issued_code!)).body.outcome).toBe("admitted");
    // Her own first ticket still admits.
    expect((await checkIn(api, world, (await codesOf(api, order.orderId))[0])).body.outcome).toBe("admitted");

    // The offer she sent stays open, with no sender account, and can still be accepted.
    expect((await transferRow(api, pendingOffer)).sender_user_id).toBeNull();
    const lee = await member(api, { email: "lee@example.com" });
    const acceptedLater = await accept(api, await mintToken(api, pendingOffer), lee, "Lee Park");
    expect(acceptedLater.status, JSON.stringify(acceptedLater.body)).toBe(200);

    // The organiser's Orders view, search and CSV no longer show her (as a buyer or a holder).
    const list = await api.call(getEventOrders, { token: world.organiser.token, params: { eventId: world.eventId } });
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toMatch(/Mia|mia\.rossi/i);
    expect(await csvText(world.organiser.token)).not.toMatch(/Mia|mia\.rossi/i);
    for (const q of ["mia", "rossi", "mia.rossi@example.com"]) {
      const found = await api.call(searchEventOrders, { token: world.organiser.token, params: { eventId: world.eventId }, body: { q } });
      expect([q, found.status, found.body.total]).toEqual([q, 200, 0]);
    }

    // The log.
    expect(await api.db.query(`select user_id from private.account_deletions`)).toEqual([{ user_id: mia.userId }]);
  });

  it("waitlist rows of the exact address go; a Gmail dot or +tag variant (someone else's) stays", async () => {
    const mia = await member(api, { email: "Mia.Rossi@gmail.com" });
    await waitlistEntry("mia.rossi@gmail.com");
    // The same person's key on another event: someone else's address (a +tag variant) folds to it.
    const other = await draftEvent(api, world.organiser);
    await waitlistEntry("miarossi+gigs@gmail.com", null, other.eventId);
    expect(await waitlistEmails()).toEqual(["mia.rossi@gmail.com", "miarossi+gigs@gmail.com"]);

    expect((await deleteAccount(mia.userId)).result).toBe("deleted");
    expect(await waitlistEmails()).toEqual(["miarossi+gigs@gmail.com"]);
  });

  it("an unconfirmed email withdraws nothing by address, and isn't returned", async () => {
    // Someone signs up with Sam's address and never confirms it.
    const order = await paidOrder(api, world.eventId, "sam@example.com", 1, "Sam Lee");
    await waitlistEntry("sam@example.com");
    const impostor = await api.signUp({ email: "sam@example.com", emailVerified: false });

    expect(await deleteAccount(impostor.userId)).toEqual({ result: "deleted", email: null });
    const [kept] = await api.db.query<{ buyer_name: string | null }>(`select buyer_name from public.orders where id = $1`, [order.orderId]);
    expect(kept.buyer_name).toBe("Sam Lee");
    expect(await waitlistEmails()).toEqual(["sam@example.com"]);
  });

  it("a pending order's name is cleared, and stays clear when the order is paid later", async () => {
    // Mia starts a card checkout with her name, deletes her account before paying, then the payment lands.
    const mia = await member(api, { email: "mia.rossi@example.com" });
    const checkout = await api.call(createCheckout, {
      params: { eventId: world.eventId },
      body: { lineItems: [{ ticketTypeId: "ga", quantity: 1 }], buyerEmail: mia.email, buyerName: "Mia Rossi" },
    });
    expect(checkout.status, JSON.stringify(checkout.body)).toBe(201);
    const orderId = checkout.body.orderId as string;
    const details = () =>
      api.db.query<{ status: string; buyer_name: string | null; details_notice_at: Date | null }>(
        `select status, buyer_name, details_notice_at from public.orders where id = $1`,
        [orderId],
      );
    expect((await details())[0]).toMatchObject({ status: "pending", buyer_name: "Mia Rossi" });

    expect((await deleteAccount(mia.userId)).result).toBe("deleted");
    expect(await details()).toEqual([{ status: "pending", buyer_name: null, details_notice_at: null }]);

    const paid = await api.send(
      stripeWebhook,
      stripeWebhookRequest({
        type: "checkout.session.completed",
        data: {
          object: {
            id: `cs_paid_${orderId}`,
            object: "checkout.session",
            client_reference_id: orderId,
            ...(await sessionAmount(api.db, orderId)),
            payment_status: "paid",
            payment_intent: `pi_${orderId}`,
            customer_details: { email: mia.email },
          },
        },
      }),
    );
    expect(paid.status).toBe(200);
    await api.runDeferred();
    // Paid, and orders_details_immutable keeps the cleared pair cleared: nothing sets the name or notice again.
    expect(await details()).toEqual([{ status: "paid", buyer_name: null, details_notice_at: null }]);
    await expect(
      api.db.query(`update public.orders set buyer_name = 'Mia Rossi', details_notice_at = now() where id = $1`, [orderId]),
    ).rejects.toThrow(/can only be cleared/);
  });

  it("withdraws only the account's own address: an order bought with another one keeps its name (support's job)", async () => {
    const mia = await member(api, { email: "mia.rossi@example.com" });
    const own = await paidOrder(api, world.eventId, mia.email, 1, "Mia Rossi");
    const other = await paidOrder(api, world.eventId, "mia.work@example.com", 1, "Mia Rossi");
    expect((await deleteAccount(mia.userId)).result).toBe("deleted");
    const rows = await api.db.query<{ id: string; buyer_name: string | null }>(
      `select id, buyer_name from public.orders where id = any($1::text[])`,
      [[own.orderId, other.orderId]],
    );
    expect(Object.fromEntries(rows.map((r) => [r.id, r.buyer_name]))).toEqual({ [own.orderId]: null, [other.orderId]: "Mia Rossi" });
    // Support withdraws the other address on request.
    expect(await api.db.query(`select * from private.withdraw_buyer_details('mia.work@example.com')`)).toEqual([
      { orders_cleared: 1, holdings_withdrawn: 0 },
    ]);
  });

  it("a second deletion of the same account is `gone`", async () => {
    const m = await member(api);
    expect((await deleteAccount(m.userId)).result).toBe("deleted");
    expect((await deleteAccount(m.userId)).result).toBe("gone");
    expect(await api.db.query(`select count(*)::int as n from private.account_deletions`)).toEqual([{ n: 1 }]);
  });
});

// ---------------------------------------------------------------------------
// Accounts our support team closes (private.account_closed_by_support)
// ---------------------------------------------------------------------------

describe("closed by support", () => {
  /** Two members going to the world's event; `a` has sent `b` a message request. */
  async function pair() {
    const event = { eventId: world.eventId, organiserId: world.organiser.organiserId };
    const a = await goingMember(api, event, { displayName: "Ari" });
    const b = await goingMember(api, event, { displayName: "Bo" });
    const started = await api.call(startConversation, { token: a.token, body: { attendeeId: b.attendeeId, body: "Hello" } });
    expect(started.status, JSON.stringify(started.body)).toBe(201);
    return { a, b, conversationId: started.body.conversationId as string };
  }

  async function refused(userId: string) {
    expect(await deleteAccount(userId)).toEqual({ result: "support", email: null });
    expect(await accountExists(userId)).toBe(true);
    expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);
    expect(await api.db.query(`select 1 from private.email_outbox where kind = 'account_deleted'`)).toEqual([]);
  }

  async function deleted(userId: string) {
    expect((await deleteAccount(userId)).result).toBe("deleted");
    expect(await accountExists(userId)).toBe(false);
  }

  it("a suspended account: `support`, nothing written, the suspension kept", async () => {
    const m = await member(api);
    await api.db.query(`insert into private.social_suspensions (user_id, reason) values ($1, 'test')`, [m.userId]);
    await refused(m.userId);
    expect(await api.db.query(`select 1 from private.social_suspensions where user_id = $1`, [m.userId])).toHaveLength(1);
  });

  it("an account another member has blocked: `support`, the block kept; the member who blocked can delete theirs", async () => {
    const { a, b, conversationId } = await pair();
    expect((await api.call(createBlock, { token: b.token, body: { conversationId } })).status).toBe(201);
    await refused(a.userId);
    expect(await api.db.query(`select 1 from public.user_blocks where blocked_id = $1`, [a.userId])).toHaveLength(1);
    await deleted(b.userId);
  });

  it("an account with an open report about it: `support`, the report kept; once resolved, and for the member who reported, it deletes", async () => {
    const { a, b, conversationId } = await pair();
    const [{ id: messageId }] = await api.db.query<{ id: string }>(`select id::text as id from public.messages where conversation_id = $1`, [
      conversationId,
    ]);
    const reported = await api.call(createReport, { token: b.token, body: { conversationId, messageId, reason: "spam" } });
    expect(reported.status, JSON.stringify(reported.body)).toBe(201);
    await refused(a.userId);
    expect(await api.db.query(`select reported_user_id, status from private.user_reports`)).toEqual([{ reported_user_id: a.userId, status: "open" }]);

    await api.db.query(`update private.user_reports set status = 'dismissed', resolved_at = now()`);
    await deleted(a.userId);
    // The report outlives the account, as before; the member who made it isn't held up either.
    expect(await api.db.query(`select reported_user_id, status from private.user_reports`)).toEqual([{ reported_user_id: null, status: "dismissed" }]);
    await deleted(b.userId);
  });

  it("an account whose message request was declined: `support`, the decline kept; the member who declined can delete theirs", async () => {
    const { a, b, conversationId } = await pair();
    const declined = await api.call(declineConversation, { token: b.token, params: { conversationId }, method: "POST" });
    expect(declined.status, JSON.stringify(declined.body)).toBeLessThan(300);
    await refused(a.userId);
    expect(await api.db.query(`select status from public.conversations where id = $1`, [conversationId])).toEqual([{ status: "declined" }]);
    await deleted(b.userId);
  });

  it("a request still waiting, or accepted, holds nobody up", async () => {
    const { a } = await pair();
    await deleted(a.userId);
  });

  /** Every column that names an account, deleted or not, with what a deletion does to it. */
  const STAFF_COLUMNS = [
    "private.account_invites.invited_by",
    "private.account_invites.last_sent_by",
    "private.account_invites.revoked_by",
    "private.event_chat_moderation_log.admin_id",
    "private.event_curation.updated_by",
    "private.holder_messages.cancelled_by",
    "private.host_plan_comps.ended_by",
    "private.host_plan_comps.granted_by",
    "private.order_detail_exports.actor_id",
    "private.order_email_changes.admin_id",
    "private.order_transfers.last_admin_id",
    "private.organiser_invite_links.cancelled_by",
    "private.organiser_invite_links.created_by",
    "private.organiser_profile_edits.actor_id",
    "private.payment_exceptions.resolved_by",
    "private.profile_moderation_log.admin_id",
    "private.sales_log.created_by",
    "private.sales_mailboxes.connected_by",
    "private.sales_marks.marked_by",
    "private.sales_moves.moved_by",
    "private.sales_people.created_by",
    "private.sales_people.owner_id",
    "private.ticket_transfers.cancel_admin_id",
    "private.user_reports.resolved_by",
    "public.event_moderation_log.actor_id",
    "public.organisers.reviewed_by",
  ];
  /** Set null too, but the member's own doing (or about them): a deletion goes ahead and the row stays, without the account. */
  const MEMBER_COLUMNS = [
    // The member's own request to support (20270101000300_account_deletion_requests.sql): completed by the deletion.
    "private.account_deletion_requests.user_id",
    "private.account_invites.accepted_by",
    // An event's host hiding or pausing in their own event's chat (20270107000000_event_chat.sql).
    "private.event_chat_moderation_log.host_user_id",
    "private.holder_messages.sender_id",
    "private.member_usernames.user_id",
    "private.organiser_invite_links.used_by",
    "private.ticket_transfers.accepted_user_id",
    "private.ticket_transfers.sender_user_id",
    "private.user_reports.reported_user_id",
    "private.user_reports.reporter_id",
    "public.ticket_check_ins.actor_user_id",
  ];

  it("every set-null column on the account is known: a team member's action (support closes the account) or the member's own", async () => {
    const rows = await api.db.query<{ col: string }>(
      `select n.nspname || '.' || c.relname || '.' || a.attname as col
         from pg_constraint k
         join pg_class c on c.oid = k.conrelid
         join pg_namespace n on n.oid = c.relnamespace
         join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey)
        where k.contype = 'f' and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'n'
        order by 1`,
    );
    // A new one belongs in one list or the other, and a team member's also in private.account_closed_by_support.
    expect(rows.map((r) => r.col)).toEqual([...STAFF_COLUMNS, ...MEMBER_COLUMNS].sort());
    const [{ src }] = await api.db.query<{ src: string }>(`select prosrc as src from pg_proc where proname = 'account_closed_by_support'`);
    for (const column of STAFF_COLUMNS) {
      const [, table, col] = column.split(".");
      expect(src, column).toContain(table);
      expect(src, column).toContain(col);
    }
  });

  it("an account recorded as the team member who acted, in any one place: `support`, and the record keeps it", async () => {
    const order = await paidOrder(api, world.eventId, "buyer@example.com", 1);
    const cases: [string, (id: string) => Promise<unknown>][] = [
      ["organisers.reviewed_by", (id) => api.db.query(`update public.organisers set reviewed_by = $1 where id = $2`, [id, world.organiser.organiserId])],
      [
        "event_moderation_log.actor_id",
        (id) => api.db.query(`insert into public.event_moderation_log (event_id, action, actor_id, reason) values ($1, 'curated', $2, 'x')`, [world.eventId, id]),
      ],
      [
        "organiser_profile_edits.actor_id",
        (id) =>
          api.db.query(
            `insert into private.organiser_profile_edits (organiser_id, actor_id, kind, changed_fields)
             values ($1, $2, 'profile_edit', '{"description": {"old": "a", "new": "b"}}'::jsonb)`,
            [world.organiser.organiserId, id],
          ),
      ],
      [
        "order_email_changes.admin_id",
        (id) =>
          api.db.query(
            `insert into private.order_email_changes (order_id, changed_by, admin_id, reason, old_email_masked, new_email_masked)
             values ($1, 'admin', $2, 'Typo', 'b***@example.com', 'b***@example.org')`,
            [order.orderId, id],
          ),
      ],
      [
        "order_detail_exports.actor_id",
        (id) =>
          api.db.query(`insert into private.order_detail_exports (event_id, organiser_id, actor_id, row_count) values ($1, $2, $3, 1)`, [
            world.eventId,
            world.organiser.organiserId,
            id,
          ]),
      ],
      ["event_curation.updated_by", (id) => api.db.query(`insert into private.event_curation (event_id, updated_by) values ($1, $2)`, [world.eventId, id])],
      [
        "event_chat_moderation_log.admin_id",
        (id) => api.db.query(`insert into private.event_chat_moderation_log (event_id, admin_id, action) values ($1, $2, 'admin_read')`, [world.eventId, id]),
      ],
    ];
    for (const [name, record] of cases) {
      const m = await member(api);
      await record(m.userId);
      expect([name, (await deleteAccount(m.userId)).result]).toEqual([name, "support"]);
      expect([name, await accountExists(m.userId)]).toEqual([name, true]);
    }
    expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);
  });

  it("a member's own check-ins at a door, and an applicant's edits to their own page, hold nobody up", async () => {
    const m = await member(api);
    await api.db.query(
      `insert into public.ticket_check_ins (event_id, ticket_code, actor_user_id, request_id, result) values ($1, null, $2, gen_random_uuid(), 'invalid')`,
      [world.eventId, m.userId],
    );
    expect((await api.call(applyAsOrganiser, { token: m.token, body: application })).status).toBe(201);
    await api.db.query(
      `insert into private.organiser_profile_edits (organiser_id, actor_id, kind, changed_fields)
       values ($1, $2, 'profile_edit', '{"description": {"old": "a", "new": "b"}}'::jsonb)`,
      [await organiserOf(m.userId), m.userId],
    );
    await deleted(m.userId);
    expect(await api.db.query(`select actor_user_id from public.ticket_check_ins where event_id = $1`, [world.eventId])).toEqual([{ actor_user_id: null }]);
  });
});

describe("private.withdraw_buyer_details", () => {
  it("clears only orders that have a name, by the exact address; counts what it changed", async () => {
    const named = await paidOrder(api, world.eventId, "jo@example.com", 1, "Jo Bloggs");
    await paidOrder(api, world.eventId, "JO@example.com", 1);
    const variant = await paidOrder(api, world.eventId, "jo+gigs@example.com", 1, "Jo Bloggs");
    const [counts] = await api.db.query(`select * from private.withdraw_buyer_details('Jo@Example.com')`);
    expect(counts).toEqual({ orders_cleared: 1, holdings_withdrawn: 0 });
    const rows = await api.db.query<{ id: string; buyer_name: string | null }>(
      `select id, buyer_name from public.orders where id = any($1::text[]) order by buyer_email`,
      [[named.orderId, variant.orderId]],
    );
    expect(Object.fromEntries(rows.map((r) => [r.id, r.buyer_name]))).toEqual({ [named.orderId]: null, [variant.orderId]: "Jo Bloggs" });
  });

  it("ignores spaces around the address (and case), for orders and accepted tickets alike", async () => {
    const order = await paidOrder(api, world.eventId, "jo@example.com", 1, "Jo Bloggs");
    const alexs = await paidOrder(api, world.eventId, "alex@example.com", 1, "Alex Chen");
    const jo = await member(api, { email: "jo@example.com" });
    const holding = await offer(api, alexs, { name: "Jo", email: jo.email });
    expect((await accept(api, await mintToken(api, holding), jo, "Jo Bloggs")).status).toBe(200);

    expect(await api.db.query(`select * from private.withdraw_buyer_details($1)`, ["  JO@example.com   "])).toEqual([
      { orders_cleared: 1, holdings_withdrawn: 1 },
    ]);
    const [cleared] = await api.db.query<{ buyer_name: string | null }>(`select buyer_name from public.orders where id = $1`, [order.orderId]);
    expect(cleared.buyer_name).toBeNull();
    // Again: nothing left to change.
    expect(await api.db.query(`select * from private.withdraw_buyer_details('jo@example.com')`)).toEqual([
      { orders_cleared: 0, holdings_withdrawn: 0 },
    ]);
  });

  it("refuses a missing address, or one that's blank once trimmed", async () => {
    for (const blank of [null, "", "  ", "     "]) {
      await expect(api.db.query(`select * from private.withdraw_buyer_details($1)`, [blank]), JSON.stringify(blank)).rejects.toThrow(
        /address is required/,
      );
    }
  });
});

describe("the deletion log's retention", () => {
  it(`keeps a row ${ACCOUNT_DELETION_LOG_DAYS} days, then purge_account_deletions deletes it`, async () => {
    const m = await member(api);
    await deleteAccount(m.userId);
    const backdate = (days: number) =>
      api.db.query(`update private.account_deletions set deleted_at = now() - make_interval(days => $1) - interval '1 minute'`, [days]);

    await backdate(ACCOUNT_DELETION_LOG_DAYS - 1);
    expect(await api.db.query(`select account_deletions_deleted from private.purge_account_deletions()`)).toEqual([{ account_deletions_deleted: 0 }]);
    await backdate(ACCOUNT_DELETION_LOG_DAYS);
    expect(await api.db.query(`select account_deletions_deleted from private.purge_account_deletions()`)).toEqual([{ account_deletions_deleted: 1 }]);
    expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);
  });

  it(`deletes the note's outbox job ${ACCOUNT_DELETED_EMAIL_DAYS} days after the deletion, sent or not, address and all; other kinds are left`, async () => {
    const sent = await member(api, { email: "sent@example.com" });
    const unsent = await member(api, { email: "unsent@example.com" });
    await deleteAccount(sent.userId);
    await deleteAccount(unsent.userId);
    await api.db.query(
      `update private.email_outbox set status = 'sent', sent_at = now(), account_deleted_email = null where account_deleted_email = $1`,
      [sent.email],
    );
    const other = await api.db.query<{ n: number }>(`select count(*)::int as n from private.email_outbox where kind <> 'account_deleted'`);
    const purge = () => api.db.query(`select account_deleted_emails_deleted from private.purge_account_deletions()`);
    const backdate = (days: number) =>
      api.db.query(
        `update private.email_outbox set created_at = now() - make_interval(days => $1) - interval '1 minute' where kind = 'account_deleted'`,
        [days],
      );

    await backdate(ACCOUNT_DELETED_EMAIL_DAYS - 1);
    expect(await purge()).toEqual([{ account_deleted_emails_deleted: 0 }]);
    await backdate(ACCOUNT_DELETED_EMAIL_DAYS);
    expect(await purge()).toEqual([{ account_deleted_emails_deleted: 2 }]);
    expect(await api.db.query(`select 1 from private.email_outbox where kind = 'account_deleted'`)).toEqual([]);
    expect(await api.db.query(`select count(*)::int as n from private.email_outbox`)).toEqual(other);
  });
});

// ---------------------------------------------------------------------------
// The API: GET /api/me/account-deletion and DELETE /api/me
// ---------------------------------------------------------------------------

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** A token for `user` whose session signed in `agoSeconds` ago (undefined: the token doesn't say). */
function tokenSignedIn(user: { userId: string; email: string }, agoSeconds: number | undefined, extra: Partial<Caller> = {}): string {
  return api.tokenFor({
    userId: user.userId,
    email: user.email,
    emailVerified: true,
    isAdmin: false,
    ...(agoSeconds === undefined ? {} : { authenticatedAt: nowSeconds() - agoSeconds }),
    ...extra,
  });
}

const preview = (token?: string) => api.call(getAccountDeletion, { token });
const del = (token?: string, body: unknown = { confirm: DELETE_ACCOUNT_CONFIRM }, a: TestApi = api) =>
  a.call(deleteMe, { token, body, method: "DELETE" });

describe("isRecentSignIn", () => {
  it(`is true within ${RECENT_SIGN_IN_MINUTES} minutes of the sign-in, and fails closed otherwise`, () => {
    const now = 1_800_000_000;
    expect(isRecentSignIn({ authenticatedAt: now }, now)).toBe(true);
    expect(isRecentSignIn({ authenticatedAt: now - RECENT_SIGN_IN_MINUTES * 60 }, now)).toBe(true);
    expect(isRecentSignIn({ authenticatedAt: now - RECENT_SIGN_IN_MINUTES * 60 - 1 }, now)).toBe(false);
    expect(isRecentSignIn({ authenticatedAt: now + 30 }, now)).toBe(true);
    expect(isRecentSignIn({ authenticatedAt: now + 3600 }, now)).toBe(false);
    expect(isRecentSignIn({}, now)).toBe(false);
    expect(isRecentSignIn({ authenticatedAt: Number.NaN }, now)).toBe(false);
  });
});

describe("GET /api/me/account-deletion", () => {
  it("401 signed out", async () => {
    expect((await preview()).status).toBe(401);
  });

  it("a member: delete mode, a recent sign-in, and their upcoming events, bought and received, distinct", async () => {
    const mia = await member(api, { email: "mia@example.com" });
    await paidOrder(api, world.eventId, mia.email, 2);
    await paidOrder(api, world.eventId, mia.email, 1);
    // A past event's ticket doesn't count (bought before it ended).
    const past = await draftEvent(api, world.organiser);
    await api.db.query(
      `insert into public.orders (id, event_id, organiser_id, event_title, buyer_email, line_items, subtotal_cents, buyer_fee_cents,
         total_cents, application_fee_cents, status)
       values ('ord_past_mia', $1, $2, 'Past', $3, '[]'::jsonb, 0, 0, 0, 0, 'paid')`,
      [past.eventId, world.organiser.organiserId, mia.email],
    );
    await api.db.query(
      `insert into public.tickets (code, order_id, event_id, ticket_type_id, ticket_type_name)
       select 'PAST-0001', 'ord_past_mia', event_id, id, name from public.ticket_types where event_id = $1 limit 1`,
      [past.eventId],
    );
    await api.db.query(`update public.events set starts_at = now() - interval '2 days', ends_at = now() - interval '1 day' where id = $1`, [
      past.eventId,
    ]);
    // A ticket someone sent her, accepted.
    const alexs = await paidOrder(api, world.eventId, "alex@example.com", 1);
    const accepted = await accept(api, await mintToken(api, await offer(api, alexs, { name: "Mia", email: mia.email })), mia, "Mia Rossi");
    expect(accepted.status).toBe(200);

    const res = await preview(mia.token);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body).toEqual({
      mode: "delete",
      recentSignIn: true,
      withdrawsBuyerDetails: true,
      upcoming: { bought: 1, received: 1 },
      requestedAt: null,
    });
  });

  it("an unverified email counts no bought tickets (only the account's received ones could count) and withdraws nothing", async () => {
    const sam = await api.signUp({ email: "sam@example.com", emailVerified: false });
    await paidOrder(api, world.eventId, sam.email, 1);
    expect((await preview(sam.token)).body).toEqual({
      mode: "delete",
      recentSignIn: true,
      withdrawsBuyerDetails: false,
      upcoming: { bought: 0, received: 0 },
      requestedAt: null,
    });
  });

  it("withdrawsBuyerDetails is what the deletion does: a confirmed email's orders are withdrawn, an unconfirmed one's aren't", async () => {
    for (const confirmed of [true, false]) {
      const email = `buyer-${confirmed}@example.com`;
      const order = await paidOrder(api, world.eventId, email, 1, "Pat Buyer");
      const u = await api.signUp({ email, emailVerified: confirmed });
      expect((await preview(u.token)).body.withdrawsBuyerDetails).toBe(confirmed);
      expect((await del(u.token)).status).toBe(204);
      const [row] = await api.db.query<{ buyer_name: string | null }>(`select buyer_name from public.orders where id = $1`, [order.orderId]);
      expect([confirmed, row.buyer_name]).toEqual([confirmed, confirmed ? null : "Pat Buyer"]);
    }
  });

  it("a stale or missing sign-in time is not recent", async () => {
    const m = await member(api);
    expect((await preview(tokenSignedIn(m, RECENT_SIGN_IN_MINUTES * 60 + 5))).body.recentSignIn).toBe(false);
    expect((await preview(tokenSignedIn(m, undefined))).body.recentSignIn).toBe(false);
    expect((await preview(tokenSignedIn(m, 60))).body.recentSignIn).toBe(true);
  });

  it("an organiser with events or Stripe: host mode, with its name and no request", async () => {
    const res = await preview(world.organiser.token);
    expect(res.body).toEqual({
      mode: "host",
      recentSignIn: true,
      withdrawsBuyerDetails: true,
      upcoming: { bought: 0, received: 0 },
      host: { name: application.displayName, requestedAt: null },
      requestedAt: null,
    });
  });

  it("an application with nothing behind it: delete mode (it goes with the account)", async () => {
    const applicant = await api.signUp();
    expect((await api.call(applyAsOrganiser, { token: applicant.token, body: application })).status).toBe(201);
    expect((await preview(applicant.token)).body.mode).toBe("delete");
  });

  it("an admin: admin mode", async () => {
    expect((await preview(world.admin.token)).body.mode).toBe("admin");
  });

  it("an admin whose session hasn't passed two-step sign-in (ADMIN_REQUIRE_MFA): admin mode all the same, and no deletion", async () => {
    const { userId } = world.admin;
    const token = api.tokenFor({ userId, email: "admin@example.com", emailVerified: true, isAdmin: false, mfaRequired: true, authenticatedAt: Math.floor(Date.now() / 1000) });
    expect((await preview(token)).body.mode).toBe("admin");
    const res = await del(token);
    expect([res.status, res.body.code]).toEqual([409, "admin_account"]);
  });
});

/** A TestApi over the same database whose queries run `before` first when they match `pattern`. */
function apiWithHook(pattern: string, before: () => Promise<void>): TestApi {
  const hooked: Db = {
    query: async (text, params) => {
      if (text.includes(pattern)) await before();
      return api.db.query(text, params);
    },
  };
  return new TestApi(hooked);
}

describe("DELETE /api/me", () => {
  it("401 signed out", async () => {
    expect((await del(undefined)).status).toBe(401);
  });

  it("400 `confirm_required` without the exact word, and nothing changes", async () => {
    const m = await member(api);
    for (const body of [{}, { confirm: "delete" }, { confirm: " DELETE" }, { confirm: true }, "DELETE"]) {
      const res = await del(m.token, body);
      expect([JSON.stringify(body), res.status, res.body.code, Object.keys(res.body.fieldErrors ?? {})]).toEqual([
        JSON.stringify(body),
        400,
        "confirm_required",
        ["confirm"],
      ]);
    }
    expect(await accountExists(m.userId)).toBe(true);
  });

  it("403 `recent_sign_in_required` when this session signed in too long ago, or the token doesn't say", async () => {
    const m = await member(api);
    for (const token of [tokenSignedIn(m, RECENT_SIGN_IN_MINUTES * 60 + 5), tokenSignedIn(m, undefined)]) {
      const res = await del(token);
      expect([res.status, res.body.code]).toEqual([403, "recent_sign_in_required"]);
    }
    expect(await accountExists(m.userId)).toBe(true);
    // Checked before the allowance: no hit taken.
    expect(await api.db.query(`select 1 from private.rate_limits where user_id = $1`, [m.userId])).toEqual([]);
  });

  it("409 `host_account` for an organiser with events, `admin_account` for an admin; nothing changes", async () => {
    const host = await del(world.organiser.token);
    expect([host.status, host.body.code]).toEqual([409, "host_account"]);
    const admin = await del(world.admin.token);
    expect([admin.status, admin.body.code]).toEqual([409, "admin_account"]);
    expect(await accountExists(world.organiser.userId)).toBe(true);
    expect(await accountExists(world.admin.userId)).toBe(true);
    expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);
  });

  it("only ever the token's own account: naming another account in the body or the URL changes nothing for them", async () => {
    const owner = await member(api, { email: "owner@example.com" });
    const other = await member(api, { email: "other@example.com" });
    const ownersOrder = await paidOrder(api, world.eventId, owner.email, 1, "Olive Owner");

    // The other account's token, pointing at the owner every way a request could.
    const res = await api.call(deleteMe, {
      token: other.token,
      method: "DELETE",
      query: { userId: owner.userId, email: owner.email },
      body: { confirm: DELETE_ACCOUNT_CONFIRM, userId: owner.userId, user_id: owner.userId, email: owner.email },
    });
    expect(res.status).toBe(204);
    expect(await accountExists(other.userId)).toBe(false);

    // The owner is untouched: the account, its order's name, and no log row about it.
    expect(await accountExists(owner.userId)).toBe(true);
    expect(await api.db.query(`select buyer_name from public.orders where id = $1`, [ownersOrder.orderId])).toEqual([{ buyer_name: "Olive Owner" }]);
    expect(await api.db.query(`select user_id from private.account_deletions`)).toEqual([{ user_id: other.userId }]);
    expect((await preview(owner.token)).status).toBe(200);
    // And the deleted account's token opens nothing of anyone's.
    expect((await preview(other.token)).status).toBe(401);
    expect((await del(other.token)).status).toBe(401);
  });

  it.each([undefined, "", "0", "true", "on"])("ACCOUNT_DELETION=%s (anything but 1) is off: 503 `account_deletion_unavailable` on both routes, nothing read or changed", async (value) => {
    const m = await member(api, { email: "off@example.com" });
    const order = await paidOrder(api, world.eventId, m.email, 1, "Off Switch");
    vi.unstubAllEnvs();
    if (value !== undefined) vi.stubEnv("ACCOUNT_DELETION", value);
    else delete process.env.ACCOUNT_DELETION;

    for (const res of [await preview(m.token), await del(m.token)]) {
      expect([res.status, res.body.code]).toEqual([503, "account_deletion_unavailable"]);
      expect(res.body.error).toContain("support@sheltuh.com.au");
    }
    // Signed out is still a 401, before the switch says anything.
    expect((await preview()).status).toBe(401);
    expect((await del()).status).toBe(401);
    expect(await accountExists(m.userId)).toBe(true);
    expect(await api.db.query(`select buyer_name from public.orders where id = $1`, [order.orderId])).toEqual([{ buyer_name: "Off Switch" }]);
    expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);
    expect(await api.db.query(`select 1 from private.rate_limits where user_id = $1`, [m.userId])).toEqual([]);
  });

  it("a second DELETE with the same token after the deletion is a 401 (the account is gone), and nothing more is written", async () => {
    const m = await member(api, { email: "twice@example.com" });
    expect((await del(m.token)).status).toBe(204);
    expect((await del(m.token)).status).toBe(401);
    expect(await deleteAccount(m.userId)).toMatchObject({ result: "gone" });
    expect(await api.db.query(`select user_id from private.account_deletions`)).toEqual([{ user_id: m.userId }]);
  });

  it(`429 past ${ACCOUNT_DELETION_RATE_LIMIT.hits} an hour, with Retry-After`, async () => {
    for (let i = 0; i < ACCOUNT_DELETION_RATE_LIMIT.hits; i++) expect((await del(world.organiser.token)).status).toBe(409);
    const res = await del(world.organiser.token);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("3600");
  });

  it("204 deletes the account; the same token is then refused everywhere; nothing is logged about the person", async () => {
    const m = await member(api, { email: "jo.bloggs@example.com" });
    const order = await paidOrder(api, world.eventId, m.email, 1, "Jo Bloggs");
    const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));

    const res = await del(m.token);
    expect(res.status).toBe(204);
    expect(res.body).toBeUndefined();
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await accountExists(m.userId)).toBe(false);
    const [kept] = await api.db.query<{ buyer_name: string | null }>(`select buyer_name from public.orders where id = $1`, [order.orderId]);
    expect(kept.buyer_name).toBeNull();

    expect((await preview(m.token)).status).toBe(401);
    expect((await api.call(getMe, { token: m.token })).status).toBe(401);
    expect((await del(m.token)).status).toBe(401);

    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    for (const secret of [m.email, "jo.bloggs", m.token, m.userId]) expect(logged).not.toContain(secret);
  });

  it("a demoted ex-admin with audit rows (others' organisers, email changes, moderation, reviews): 409 `needs_support`, every actor kept", async () => {
    const ex = await api.signUp({ admin: true, email: "ex.admin@example.com" });
    // As an admin: approves someone's application (organisers.reviewed_by), edits the world's organiser's profile,
    // moderates the world's event, changes a buyer's email.
    const reviewed = await approvedOrganiser(api, ex);
    await api.db.query(
      `insert into private.organiser_profile_edits (organiser_id, actor_id, kind, changed_fields)
       values ($1, $2, 'profile_edit', '{"description": {"old": "a", "new": "b"}}'::jsonb)`,
      [world.organiser.organiserId, ex.userId],
    );
    await api.db.query(`insert into public.event_moderation_log (event_id, action, actor_id, reason) values ($1, 'curated', $2, 'Featured')`, [
      world.eventId,
      ex.userId,
    ]);
    const order = await paidOrder(api, world.eventId, "buyer@example.com", 1);
    await api.db.query(
      `insert into private.order_email_changes (order_id, changed_by, admin_id, reason, old_email_masked, new_email_masked)
       values ($1, 'admin', $2, 'Typo fixed by support', 'b***@example.com', 'b***@example.org')`,
      [order.orderId, ex.userId],
    );
    await api.db.query(`update auth.users set raw_app_meta_data = '{}'::jsonb where id = $1`, [ex.userId]);
    const token = api.tokenFor({ userId: ex.userId, email: ex.email, emailVerified: true, isAdmin: false, authenticatedAt: nowSeconds() });

    expect((await preview(token)).body.mode).toBe("support");
    const res = await del(token);
    expect([res.status, res.body.code, res.body.error]).toEqual([409, "needs_support", SUPPORT_CLOSES_ACCOUNT]);
    expect(await accountExists(ex.userId)).toBe(true);
    expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);

    // Every row still names who did it.
    expect(await api.db.query(`select actor_id from private.organiser_profile_edits where organiser_id = $1`, [world.organiser.organiserId])).toEqual([
      { actor_id: ex.userId },
    ]);
    expect(await api.db.query(`select actor_id from public.event_moderation_log where action = 'curated' and event_id = $1`, [world.eventId])).toEqual([
      { actor_id: ex.userId },
    ]);
    expect(await api.db.query(`select admin_id from private.order_email_changes where order_id = $1`, [order.orderId])).toEqual([{ admin_id: ex.userId }]);
    expect(await api.db.query(`select reviewed_by from public.organisers where id = $1`, [reviewed.organiserId])).toEqual([{ reviewed_by: ex.userId }]);
  });

  it("409 `needs_support`, in the same words whatever the reason, and nothing changes; the preview says `support`", async () => {
    const m = await member(api, { email: "held@example.com" });
    const order = await paidOrder(api, world.eventId, m.email, 1, "Held Member");
    await api.db.query(`insert into private.social_suspensions (user_id, reason) values ($1, 'test')`, [m.userId]);

    const shown = await preview(m.token);
    expect([shown.status, shown.body.mode]).toEqual([200, "support"]);
    const res = await del(m.token);
    expect(res.status).toBe(409);
    // The code and the one neutral line: nothing else, so nothing about why.
    expect(res.body).toEqual({ error: SUPPORT_CLOSES_ACCOUNT, code: "needs_support" });
    expect(SUPPORT_CLOSES_ACCOUNT).toBe("We need to close this account for you. Email support@sheltuh.com.au from the address on your account.");
    expect(JSON.stringify([shown.body, res.body])).not.toMatch(/suspen|block|report|declin|admin|staff/i);

    expect(await accountExists(m.userId)).toBe(true);
    expect(await api.db.query(`select buyer_name from public.orders where id = $1`, [order.orderId])).toEqual([{ buyer_name: "Held Member" }]);
    expect(await api.db.query(`select 1 from private.social_suspensions where user_id = $1`, [m.userId])).toHaveLength(1);
    expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);
    expect(await api.db.query(`select 1 from private.email_outbox where kind = 'account_deleted'`)).toEqual([]);
  });

  it("a deletion queues one short note to the confirmed address, sent after the response; the address is then held nowhere, and never logged", async () => {
    const m = await member(api, { email: "pat.nguyen@example.com" });
    const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));

    expect((await del(m.token)).status).toBe(204);
    // Queued with the deletion, not yet sent: the job is the one place the address is.
    expect(await api.db.query(`select kind, status, account_deleted_email, order_id from private.email_outbox where kind = 'account_deleted'`)).toEqual([
      { kind: "account_deleted", status: "pending", account_deleted_email: m.email, order_id: null },
    ]);
    expect(api.sendEmail).not.toHaveBeenCalled();

    await api.runDeferred();
    expect(api.sendEmail).toHaveBeenCalledTimes(1);
    const [message] = api.sendEmail.mock.calls[0];
    expect(message.to).toBe(m.email);
    expect(message.subject).toBe(ACCOUNT_DELETED_SUBJECT);
    expect(message.subject).toBe("Your Sheltüh account is deleted");
    expect(message.text).toContain("Your Sheltüh account has been deleted, and you’re signed out everywhere.");
    expect(message.text).toContain("Tickets you’ve bought still work from the emails we sent you.");
    expect(message.text).toContain("If this wasn’t you, email support@sheltuh.com.au.");
    for (const body of [message.text, message.html]) expect(body).not.toContain(m.email);
    expect(await api.db.query(`select status, account_deleted_email from private.email_outbox where kind = 'account_deleted'`)).toEqual([
      { status: "sent", account_deleted_email: null },
    ]);

    // Run again (the cron route, or a lease that ran out): never a second note.
    await api.db.query(`update private.email_outbox set status = 'pending', next_attempt_at = now() where kind = 'account_deleted'`);
    await drainEmailOutbox(api.deps, { kind: "account_deleted" });
    expect(api.sendEmail).toHaveBeenCalledTimes(1);

    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    for (const secret of [m.email, "pat.nguyen", m.token, m.userId]) expect(logged).not.toContain(secret);
  });

  it("a failed send keeps the address for the retry, and logs the job id only", async () => {
    const m = await member(api, { email: "retry.me@example.com" });
    const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    api.sendEmail.mockRejectedValueOnce(new Error(`550 mailbox ${m.email} unavailable`));

    expect((await del(m.token)).status).toBe(204);
    await api.runDeferred();
    expect(await api.db.query(`select status, account_deleted_email from private.email_outbox where kind = 'account_deleted'`)).toEqual([
      { status: "pending", account_deleted_email: m.email },
    ]);
    expect(JSON.stringify(await api.db.query(`select last_error from private.email_outbox where kind = 'account_deleted'`))).not.toContain("retry.me");
    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    for (const secret of [m.email, "retry.me", m.userId]) expect(logged).not.toContain(secret);

    await api.db.query(`update private.email_outbox set next_attempt_at = now() where kind = 'account_deleted'`);
    await drainEmailOutbox(api.deps, { kind: "account_deleted" });
    expect(api.sendEmail).toHaveBeenCalledTimes(2);
    expect(await api.db.query(`select status, account_deleted_email from private.email_outbox where kind = 'account_deleted'`)).toEqual([
      { status: "sent", account_deleted_email: null },
    ]);
  });

  it("an unconfirmed address gets no note: nothing is queued", async () => {
    const u = await api.signUp({ emailVerified: false });
    expect((await del(u.token)).status).toBe(204);
    await api.runDeferred();
    expect(await api.db.query(`select 1 from private.email_outbox where kind = 'account_deleted'`)).toEqual([]);
    expect(api.sendEmail).not.toHaveBeenCalled();
  });

  it("an unverified account can delete itself too", async () => {
    const u = await api.signUp({ emailVerified: false });
    expect((await del(u.token)).status).toBe(204);
    expect(await accountExists(u.userId)).toBe(false);
  });

  it("204 when a concurrent deletion got there first: at the allowance (its foreign key) or at the deletion (`gone`)", async () => {
    for (const pattern of ["private.take_rate_limit", "private.delete_account"]) {
      const m = await member(api);
      const racing = apiWithHook(pattern, async () => {
        await api.db.query(`select * from private.delete_account($1)`, [m.userId]);
      });
      const res = await del(racing.tokenFor({ userId: m.userId, email: m.email, emailVerified: true, isAdmin: false, authenticatedAt: nowSeconds() }), undefined, racing);
      expect([pattern, res.status]).toEqual([pattern, 204]);
      expect(await accountExists(m.userId)).toBe(false);
    }
    expect(await api.db.query(`select count(*)::int as n from private.account_deletions`)).toEqual([{ n: 2 }]);
  });

  it("no account's row, but the token is still accepted or couldn't be checked: a 500, never a 204 on our word alone", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const m = await member(api);
    const caller: Caller = { userId: m.userId, email: m.email, emailVerified: true, isAdmin: false, authenticatedAt: nowSeconds() };
    const accepted = async () => caller;
    const unavailable = async (): Promise<Caller | null> => {
      throw new AuthUnavailableError();
    };
    const refused = async () => null;
    // The row goes at the allowance (its foreign key), or at the deletion itself (`gone`).
    for (const pattern of ["private.take_rate_limit", "private.delete_account"]) {
      for (const [name, checkAccessToken, status] of [
        ["accepted", accepted, 500],
        ["unavailable", unavailable, 500],
        ["refused", refused, 204],
      ] as const) {
        await api.db.query(`insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now()) on conflict (id) do nothing`, [m.userId, m.email]);
        const racing = apiWithHook(pattern, async () => {
          await api.db.query(`delete from auth.users where id = $1`, [m.userId]);
        });
        const res = await runHandler(
          deleteMe,
          new Request(`${SITE_URL}/api/me`, {
            method: "DELETE",
            headers: { authorization: "Bearer any", "content-type": "application/json" },
            body: JSON.stringify({ confirm: DELETE_ACCOUNT_CONFIRM }),
          }),
          {},
          { ...racing.deps, verifyAccessToken: accepted, checkAccessToken },
        );
        expect([pattern, name, res.status]).toEqual([pattern, name, status]);
        if (status === 500) expect(await res.text()).not.toMatch(/gone|token/i);
      }
    }
  });

  it("503 `try_again` with Retry-After on a deadlock, serialization failure or lock timeout; anything else is a 500", async () => {
    const m = await member(api);
    for (const [code, status] of [
      ["40P01", 503],
      ["40001", 503],
      ["55P03", 503],
      ["42501", 500],
    ] as const) {
      const failing = new TestApi({
        query: async (text, params) => {
          if (text.includes("private.delete_account")) throw Object.assign(new Error("simulated"), { code });
          return api.db.query(text, params);
        },
      });
      vi.spyOn(console, "error").mockImplementation(() => {});
      const res = await del(failing.tokenFor({ userId: m.userId, email: m.email, emailVerified: true, isAdmin: false, authenticatedAt: nowSeconds() }), undefined, failing);
      expect([code, res.status]).toEqual([code, status]);
      if (status === 503) {
        expect(res.body.code).toBe("try_again");
        expect(res.headers.get("retry-after")).toBe(String(TRY_AGAIN_SECONDS));
      }
    }
    expect(await accountExists(m.userId)).toBe(true);
  });

  describe("a row that must be kept, in a table the deletion knows nothing about: support's, never a 500", () => {
    /** Everything the deletion would touch first, so a half-done one shows. */
    async function applicant() {
      const m = await member(api, { email: "kept@example.com" });
      expect((await api.call(applyAsOrganiser, { token: m.token, body: application })).status).toBe(201);
      const order = await paidOrder(api, world.eventId, m.email, 1, "Kept Buyer");
      await waitlistEntry(m.email, m.userId);
      return { ...m, orderId: order.orderId, organiserId: (await organiserOf(m.userId))! };
    }
    async function expectUntouched(m: Awaited<ReturnType<typeof applicant>>) {
      expect(await accountExists(m.userId)).toBe(true);
      expect(await organiserOf(m.userId)).toBe(m.organiserId);
      expect(await api.db.query(`select buyer_name from public.orders where id = $1`, [m.orderId])).toEqual([{ buyer_name: "Kept Buyer" }]);
      expect(await waitlistEmails()).toContain(m.email);
      expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);
    }

    it.each([
      ["the organiser", "public.organisers", "restrict"],
      ["the organiser", "public.organisers", "no action"],
      ["the account", "auth.users", "restrict"],
    ])("a key into %s (%s, on delete %s): host mode, 409 `host_account`, nothing changed", async (_, parent, action) => {
      const m = await applicant();
      await api.db.query(`create table private.temp_kept (ref uuid not null references ${parent} (id) on delete ${action})`);
      try {
        // Empty: nothing in the way.
        expect((await preview(m.token)).body.mode).toBe("delete");
        await api.db.query(`insert into private.temp_kept (ref) values ($1)`, [parent === "auth.users" ? m.userId : m.organiserId]);
        expect((await preview(m.token)).body).toMatchObject({ mode: "host", host: { name: application.displayName } });
        const res = await del(m.token);
        expect([res.status, res.body.code]).toEqual([409, "host_account"]);
        await expectUntouched(m);
        // Once support has dealt with the row, the deletion goes through.
        await api.db.query(`delete from private.temp_kept`);
        expect((await del(m.token)).status).toBe(204);
        expect(await accountExists(m.userId)).toBe(false);
      } finally {
        await api.db.query(`drop table private.temp_kept`);
      }
    });

    it.each([
      ["found while deleting (deeper in the cascade)", ""],
      ["found as it commits (a deferred key)", " deferrable initially deferred"],
    ])("one the check can't see, %s: 409 `host_account`, all of it rolled back", async (_, deferred) => {
      const m = await applicant();
      await api.db.query(`create table private.temp_child (id uuid primary key references auth.users (id) on delete cascade)`);
      await api.db.query(`create table private.temp_kept (ref uuid not null references private.temp_child (id) on delete no action${deferred})`);
      try {
        await api.db.query(`insert into private.temp_child (id) values ($1)`, [m.userId]);
        await api.db.query(`insert into private.temp_kept (ref) values ($1)`, [m.userId]);
        const res = await del(m.token);
        expect([res.status, res.body.code]).toEqual([409, "host_account"]);
        await expectUntouched(m);
      } finally {
        await api.db.query(`drop table private.temp_kept, private.temp_child`);
      }
    });
  });
});

// ---------------------------------------------------------------------------
// Races, on a real Postgres server (TEST_DATABASE_URL): PGlite is one connection
// ---------------------------------------------------------------------------

describe.skipIf(!process.env.TEST_DATABASE_URL)("concurrency (real Postgres only)", () => {
  function connections(n: number) {
    return Array.from({ length: n }, () => postgres(serverUrl as string, { max: 1, onnotice: () => {} }));
  }

  /** Resolves once `conn`'s backend is waiting on a lock. */
  async function blocked(conn: postgres.Sql) {
    const [{ pid }] = await conn.unsafe("select pg_backend_pid() as pid");
    return async () => {
      for (let i = 0; ; i++) {
        const [row] = await api.db.query<{ wait_event_type: string | null }>(`select wait_event_type from pg_stat_activity where pid = $1`, [pid]);
        if (row?.wait_event_type === "Lock") return;
        if (i > 400) throw new Error("never blocked");
        await new Promise((r) => setTimeout(r, 25));
      }
    };
  }

  const insertApplication = (conn: postgres.Sql, userId: string) =>
    conn.unsafe(
      `insert into public.organisers (owner_user_id, display_name, contact_email, description, categories)
       values ($1, 'Late Collective', 'late@example.com', 'x', '{live-music}') returning id`,
      [userId],
    );

  it("an application committed while the deletion waits: deleted with the account, no orphan", async () => {
    const [applier, deleter] = connections(2);
    const deleterBlocked = await blocked(deleter);
    try {
      const m = await member(api);
      await applier.unsafe("begin");
      await insertApplication(applier, m.userId);
      const deletion = deleter.unsafe(`select result from private.delete_account($1)`, [m.userId]).then((r) => r);
      await deleterBlocked();
      await applier.unsafe("commit");
      const [row] = await deletion;
      expect(row.result).toBe("deleted");
      expect(await api.db.query(`select 1 from public.organisers where display_name = 'Late Collective'`)).toEqual([]);
    } finally {
      await applier.unsafe("rollback").catch(() => {});
      await Promise.all([applier.end(), deleter.end()]);
    }
  });

  it("an application made while the deletion holds the account: refused by its foreign key, no orphan", async () => {
    const [applier, deleter] = connections(2);
    const applierBlocked = await blocked(applier);
    try {
      const m = await member(api);
      await deleter.unsafe("begin");
      const [row] = await deleter.unsafe(`select result from private.delete_account($1)`, [m.userId]);
      expect(row.result).toBe("deleted");
      const application = insertApplication(applier, m.userId).then(
        () => "inserted",
        (err: { code?: string }) => err.code,
      );
      await applierBlocked();
      await deleter.unsafe("commit");
      expect(await application).toBe("23503");
      expect(await api.db.query(`select 1 from public.organisers where display_name = 'Late Collective'`)).toEqual([]);
    } finally {
      await deleter.unsafe("rollback").catch(() => {});
      await Promise.all([applier.end(), deleter.end()]);
    }
  });

  it("a username claim racing the deletion: no deadlock, and no live name left behind", async () => {
    for (let round = 0; round < 5; round++) {
      const [claimer, deleter] = connections(2);
      try {
        const m = await member(api);
        const [claim, deletion] = await Promise.all([
          claimer.unsafe(`select result from private.claim_member_username($1, $2)`, [m.userId, `race_${round}`]).then(
            ([r]) => r.result as string,
            (err: { code?: string }) => err.code,
          ),
          deleter.unsafe(`select result from private.delete_account($1)`, [m.userId]).then(([r]) => r.result as string),
        ]);
        expect(deletion).toBe("deleted");
        expect(["claimed", "user_unavailable", "23503"]).toContain(claim);
        expect(await api.db.query(`select 1 from private.member_usernames where user_id = $1`, [m.userId])).toEqual([]);
      } finally {
        await Promise.all([claimer.end(), deleter.end()]);
      }
    }
  });

  it("an accept racing the deletion: one way or the other, never a holding left with the details shown", async () => {
    for (let round = 0; round < 4; round++) {
      const mia = await member(api);
      const alexs = await paidOrder(api, world.eventId, `alex${round}@example.com`, 1);
      const link = await mintToken(api, await offer(api, alexs, { name: "Mia", email: mia.email }));
      const [accepted, deleted] = await Promise.all([accept(api, link, mia, "Mia Rossi"), del(mia.token)]);
      expect([200, 401, 404, 409, 503]).toContain(accepted.status);
      expect([204, 503]).toContain(deleted.status);
      if (deleted.status === 204) {
        expect(await accountExists(mia.userId)).toBe(false);
        const shown = await api.db.query(
          `select 1 from private.ticket_transfers where status = 'accepted' and lower(accepted_email) = lower($1)
              and holder_details_withdrawn_at is null`,
          [mia.email],
        );
        expect(shown).toEqual([]);
      } else {
        // Nothing partial: the account and its log are as they were.
        expect(deleted.body.code).toBe("try_again");
        expect(await accountExists(mia.userId)).toBe(true);
        expect(await api.db.query(`select 1 from private.account_deletions where user_id = $1`, [mia.userId])).toEqual([]);
      }
    }
  });

  it("two deletions at once: one deletes, the other is a 204 too (or the token is already refused); one log row", async () => {
    const m = await member(api);
    const results = await Promise.all([del(m.token), del(m.token), del(m.token)]);
    for (const res of results) expect([204, 401]).toContain(res.status);
    expect(results.some((res) => res.status === 204)).toBe(true);
    expect(await accountExists(m.userId)).toBe(false);
    expect(await api.db.query(`select count(*)::int as n from private.account_deletions where user_id = $1`, [m.userId])).toEqual([{ n: 1 }]);
  });

  it("a lock held past the 5-second lock timeout: 503 `try_again`, and nothing changed", { timeout: 30_000 }, async () => {
    const [holder] = connections(1);
    try {
      const m = await member(api);
      await holder.unsafe("begin");
      await holder.unsafe(`select 1 from auth.users where id = $1 for key share`, [m.userId]);
      const res = await del(m.token);
      expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([503, "try_again", String(TRY_AGAIN_SECONDS)]);
      await holder.unsafe("commit");
      expect(await accountExists(m.userId)).toBe(true);
      expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);
      expect((await del(m.token)).status).toBe(204);
    } finally {
      await holder.unsafe("rollback").catch(() => {});
      await holder.end();
    }
  });
});

describe("DELETE /api/me: Sign in with Apple revocation", () => {
  /** A member who signs in with Apple: an 'apple' identity (provider_id Apple's `sub`) beside the email one. */
  async function appleMember(sub = APPLE_SUB) {
    const m = await member(api, { email: "apple.person@privaterelay.appleid.com" });
    // Supabase's 'email' identity has the user id as its provider_id.
    await api.db.query(`insert into auth.identities (user_id, provider, provider_id) values ($1, 'email', $3), ($1, 'apple', $2)`, [
      m.userId,
      sub,
      m.userId,
    ]);
    return m;
  }

  const withCode = (code: unknown = APPLE_CODE) => ({ confirm: DELETE_ACCOUNT_CONFIRM, appleAuthorizationCode: code });

  /** Every console line so far, as one string, and the spies. */
  function captureLogs() {
    const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    return { text: () => JSON.stringify(spies.flatMap((spy) => spy.mock.calls)) };
  }

  it("204, then after the response: the code exchanged, then the refresh token revoked, with the app's client id and secret", async () => {
    const m = await appleMember();
    const apple = fakeApple();
    api.appleSignIn = apple.apple;
    const logs = captureLogs();

    const res = await del(m.token, withCode());
    expect(res.status, JSON.stringify(res.body)).toBe(204);
    expect(await accountExists(m.userId)).toBe(false);
    // Apple isn't waited on: nothing is sent until the response has gone.
    expect(apple.fetch).not.toHaveBeenCalled();

    await api.runDeferred();
    expect(apple.urls()).toEqual([APPLE_TOKEN_URL, APPLE_REVOKE_URL]);
    expect(apple.form(0)).toEqual({ client_id: APPLE_CLIENT_ID, client_secret: APPLE_CLIENT_SECRET, code: APPLE_CODE, grant_type: "authorization_code" });
    expect(apple.form(1)).toEqual({
      client_id: APPLE_CLIENT_ID,
      client_secret: APPLE_CLIENT_SECRET,
      token: APPLE_REFRESH_TOKEN,
      token_type_hint: "refresh_token",
    });

    const logged = logs.text();
    expect(logged).toContain("Sign in with Apple revoked");
    for (const secret of [APPLE_CODE, APPLE_CLIENT_SECRET, APPLE_REFRESH_TOKEN, APPLE_ACCESS_TOKEN, APPLE_SUB, m.email, m.userId, m.token]) {
      expect(logged).not.toContain(secret);
    }
  });

  it("another Apple ID's code (a `sub` mismatch): exchanged, never revoked; still 204", async () => {
    const m = await appleMember("000999.someone.else.0001");
    const apple = fakeApple();
    api.appleSignIn = apple.apple;
    const logs = captureLogs();

    expect((await del(m.token, withCode())).status).toBe(204);
    expect(await accountExists(m.userId)).toBe(false);
    await api.runDeferred();
    expect(apple.urls()).toEqual([APPLE_TOKEN_URL]);
    expect(logs.text()).toContain("not revoked (subject_mismatch)");
  });

  it("Apple failing, refusing or timing out: still 204, the account deleted, the outcome logged without the code or a token", async () => {
    const answers: [string, (url: string, init: RequestInit) => Response | Promise<Response>, string][] = [
      ["exchange 500", appleAnswering(() => new Response("down", { status: 500 })), "exchange_http_500"],
      ["exchange refused", appleAnswering(() => jsonResponse({ error: "invalid_grant" }, 400)), "exchange_http_400 invalid_grant"],
      ["exchange unreachable", () => Promise.reject(new TypeError("fetch failed")), "exchange_network"],
      ["exchange timeout", hangingResponse, "exchange_timeout"],
      ["revoke timeout", (url, init) => (url === APPLE_TOKEN_URL ? jsonResponse(APPLE_TOKENS) : hangingResponse(url, init)), "revoke_timeout"],
      ["revoke 503", appleAnswering(undefined, () => new Response(null, { status: 503 })), "revoke_http_503"],
    ];
    for (const [name, respond, outcome] of answers) {
      const m = await appleMember();
      api.appleSignIn = fakeApple(respond, { timeoutMs: 20 }).apple;
      const logs = captureLogs();
      const res = await del(m.token, withCode());
      expect([name, res.status]).toEqual([name, 204]);
      expect(await accountExists(m.userId)).toBe(false);
      await api.runDeferred();
      const logged = logs.text();
      expect(logged, name).toContain(`not revoked (${outcome})`);
      for (const secret of [APPLE_CODE, APPLE_CLIENT_SECRET, APPLE_REFRESH_TOKEN, APPLE_SUB]) expect(logged, name).not.toContain(secret);
      vi.restoreAllMocks();
    }
  });

  it("only the deleting account's own Apple sign-in counts: another account's code is never revoked, and that account is untouched", async () => {
    // A signs in with Apple (APPLE_SUB, the code's Apple ID). B sends A's code with its own deletion.
    const a = await appleMember(APPLE_SUB);
    for (const bSub of [undefined, "000999.someone.else.0001"]) {
      const b = bSub === undefined ? await member(api) : await appleMember(bSub);
      const apple = fakeApple();
      api.appleSignIn = apple.apple;
      const logs = captureLogs();

      expect((await del(b.token, withCode())).status).toBe(204);
      expect(await accountExists(b.userId)).toBe(false);
      await api.runDeferred();
      // No Apple sign-in on B: Apple isn't asked. B's own (another sub): exchanged, and A's sub doesn't match it.
      expect([String(bSub), apple.urls()]).toEqual([String(bSub), bSub === undefined ? [] : [APPLE_TOKEN_URL]]);
      if (bSub !== undefined) expect(logs.text()).toContain("not revoked (subject_mismatch)");
      vi.restoreAllMocks();
    }
    expect(await accountExists(a.userId)).toBe(true);
    expect(await api.db.query(`select provider, provider_id from auth.identities where user_id = $1 order by provider`, [a.userId])).toEqual([
      { provider: "apple", provider_id: APPLE_SUB },
      { provider: "email", provider_id: a.userId },
    ]);
  });

  it("Apple refusing our client, or an expired secret: still 204, logged as an error naming the variables (not a warning)", async () => {
    for (const [name, respond, env, outcome] of [
      ["invalid_client", appleAnswering(() => jsonResponse({ error: "invalid_client" }, 401)), APPLE_ENV, "exchange_http_401 invalid_client"],
      ["expired", appleAnswering(), { ...APPLE_ENV, APPLE_SIGN_IN_APP_CLIENT_SECRET: appleClientSecret(APPLE_CLIENT_ID, APPLE_NOW - 1) }, "client_secret_expired"],
    ] as const) {
      const m = await appleMember();
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(console, "warn").mockImplementation(() => {});
      api.appleSignIn = fakeApple(respond, { env }).apple;
      expect([name, (await del(m.token, withCode())).status]).toEqual([name, 204]);
      await api.runDeferred();
      const logged = JSON.stringify(errors.mock.calls);
      expect(logged, name).toContain(`not revoked (${outcome}): check APPLE_SIGN_IN_APP_CLIENT_ID / _SECRET`);
      expect(logged, name).not.toContain(APPLE_CODE);
      vi.restoreAllMocks();
    }
  });

  it("APPLE_SIGN_IN_APP_* unset: 204, Apple never called, a warning that names no one", async () => {
    const m = await appleMember();
    api.appleSignIn = undefined;
    // Never reaches the network, whatever happens.
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in tests"));
    const logs = captureLogs();

    expect((await del(m.token, withCode())).status).toBe(204);
    expect(await accountExists(m.userId)).toBe(false);
    await api.runDeferred();
    expect(fetch).not.toHaveBeenCalled();
    const logged = logs.text();
    expect(logged).toContain("isn't configured");
    for (const secret of [APPLE_CODE, m.email, m.userId]) expect(logged).not.toContain(secret);
  });

  it("an account without Apple sign-in ignores the code: 204, Apple never called", async () => {
    const m = await member(api);
    const apple = fakeApple();
    api.appleSignIn = apple.apple;
    expect((await del(m.token, withCode())).status).toBe(204);
    expect(await accountExists(m.userId)).toBe(false);
    await api.runDeferred();
    expect(apple.fetch).not.toHaveBeenCalled();
  });

  it("no code: unchanged, 204 and Apple never called, even for an Apple account", async () => {
    const m = await appleMember();
    const apple = fakeApple();
    api.appleSignIn = apple.apple;
    const identityReads: string[] = [];
    const watching = new TestApi({
      query: async (text, params) => {
        if (text.includes("auth.identities")) identityReads.push(text);
        return api.db.query(text, params);
      },
    });
    watching.appleSignIn = apple.apple;
    const token = watching.tokenFor({ userId: m.userId, email: m.email, emailVerified: true, isAdmin: false, authenticatedAt: nowSeconds() });

    expect((await del(token, { confirm: DELETE_ACCOUNT_CONFIRM }, watching)).status).toBe(204);
    expect(await accountExists(m.userId)).toBe(false);
    await watching.runDeferred();
    expect(apple.fetch).not.toHaveBeenCalled();
    expect(identityReads).toEqual([]);
  });

  it("400 `invalid_apple_authorization_code` for a malformed code, before recency and the allowance; nothing changes, Apple never called", async () => {
    const m = await appleMember();
    const apple = fakeApple();
    api.appleSignIn = apple.apple;
    for (const code of ["", "a b", `${APPLE_CODE}\n`, 'a"b', "x".repeat(1025), null, 42, true, { code: APPLE_CODE }, [APPLE_CODE]]) {
      const res = await del(m.token, withCode(code));
      expect([JSON.stringify(code).slice(0, 40), res.status, res.body.code, Object.keys(res.body.fieldErrors ?? {})]).toEqual([
        JSON.stringify(code).slice(0, 40),
        400,
        "invalid_apple_authorization_code",
        ["appleAuthorizationCode"],
      ]);
    }
    // A stale session with a malformed code: the body is checked first.
    const stale = await del(tokenSignedIn(m, RECENT_SIGN_IN_MINUTES * 60 + 5), withCode("a b"));
    expect([stale.status, stale.body.code]).toEqual([400, "invalid_apple_authorization_code"]);
    // The confirmation word is still checked before the code.
    const unconfirmed = await del(m.token, { confirm: "nope", appleAuthorizationCode: "a b" });
    expect([unconfirmed.status, unconfirmed.body.code]).toEqual([400, "confirm_required"]);

    expect(await accountExists(m.userId)).toBe(true);
    expect(await api.db.query(`select 1 from private.rate_limits where user_id = $1`, [m.userId])).toEqual([]);
    await api.runDeferred();
    expect(apple.fetch).not.toHaveBeenCalled();
  });

  it("a deletion refused (403, 409 host or admin) or already done by another call (`gone`, the allowance's foreign key) never revokes", async () => {
    const apple = fakeApple();
    api.appleSignIn = apple.apple;
    for (const u of [world.organiser, world.admin]) {
      await api.db.query(`insert into auth.identities (user_id, provider, provider_id) values ($1, 'apple', $2)`, [u.userId, `${APPLE_SUB}-${u.userId}`]);
    }
    expect((await del(world.organiser.token, withCode())).status).toBe(409);
    expect((await del(world.admin.token, withCode())).status).toBe(409);
    const stale = await appleMember();
    expect((await del(tokenSignedIn(stale, RECENT_SIGN_IN_MINUTES * 60 + 5), withCode())).status).toBe(403);

    for (const pattern of ["private.take_rate_limit", "private.delete_account"]) {
      const m = await appleMember(`${APPLE_SUB}-${pattern}`);
      const racing = apiWithHook(pattern, async () => {
        await api.db.query(`select * from private.delete_account($1)`, [m.userId]);
      });
      racing.appleSignIn = apple.apple;
      const token = racing.tokenFor({ userId: m.userId, email: m.email, emailVerified: true, isAdmin: false, authenticatedAt: nowSeconds() });
      expect([pattern, (await del(token, withCode(), racing)).status]).toEqual([pattern, 204]);
      await racing.runDeferred();
    }
    await api.runDeferred();
    expect(apple.fetch).not.toHaveBeenCalled();
  });

  it("the account's Apple sign-in can't be read: the deletion still happens (204), with no revocation", async () => {
    const m = await appleMember();
    const apple = fakeApple();
    const failing = new TestApi({
      query: async (text, params) => {
        if (text.includes("auth.identities")) throw Object.assign(new Error("simulated"), { code: "42501" });
        return api.db.query(text, params);
      },
    });
    failing.appleSignIn = apple.apple;
    const logs = captureLogs();
    const token = failing.tokenFor({ userId: m.userId, email: m.email, emailVerified: true, isAdmin: false, authenticatedAt: nowSeconds() });

    expect((await del(token, withCode(), failing)).status).toBe(204);
    expect(await accountExists(m.userId)).toBe(false);
    await failing.runDeferred();
    expect(apple.fetch).not.toHaveBeenCalled();
    expect(logs.text()).toContain("couldn't read the account's Apple sign-in (42501)");
  });
});

// ---------------------------------------------------------------------------
// Races, on a real Postgres server (TEST_DATABASE_URL): PGlite is one connection
// ---------------------------------------------------------------------------

describe.skipIf(!process.env.TEST_DATABASE_URL)("concurrency (real Postgres only)", () => {
  function connections(n: number) {
    return Array.from({ length: n }, () => postgres(serverUrl as string, { max: 1, onnotice: () => {} }));
  }

  /** Resolves once `conn`'s backend is waiting on a lock. */
  async function blocked(conn: postgres.Sql) {
    const [{ pid }] = await conn.unsafe("select pg_backend_pid() as pid");
    return async () => {
      for (let i = 0; ; i++) {
        const [row] = await api.db.query<{ wait_event_type: string | null }>(`select wait_event_type from pg_stat_activity where pid = $1`, [pid]);
        if (row?.wait_event_type === "Lock") return;
        if (i > 400) throw new Error("never blocked");
        await new Promise((r) => setTimeout(r, 25));
      }
    };
  }

  const insertApplication = (conn: postgres.Sql, userId: string) =>
    conn.unsafe(
      `insert into public.organisers (owner_user_id, display_name, contact_email, description, categories)
       values ($1, 'Late Collective', 'late@example.com', 'x', '{live-music}') returning id`,
      [userId],
    );

  it("an application committed while the deletion waits: deleted with the account, no orphan", async () => {
    const [applier, deleter] = connections(2);
    const deleterBlocked = await blocked(deleter);
    try {
      const m = await member(api);
      await applier.unsafe("begin");
      await insertApplication(applier, m.userId);
      const deletion = deleter.unsafe(`select result from private.delete_account($1)`, [m.userId]).then((r) => r);
      await deleterBlocked();
      await applier.unsafe("commit");
      const [row] = await deletion;
      expect(row.result).toBe("deleted");
      expect(await api.db.query(`select 1 from public.organisers where display_name = 'Late Collective'`)).toEqual([]);
    } finally {
      await applier.unsafe("rollback").catch(() => {});
      await Promise.all([applier.end(), deleter.end()]);
    }
  });

  it("an application made while the deletion holds the account: refused by its foreign key, no orphan", async () => {
    const [applier, deleter] = connections(2);
    const applierBlocked = await blocked(applier);
    try {
      const m = await member(api);
      await deleter.unsafe("begin");
      const [row] = await deleter.unsafe(`select result from private.delete_account($1)`, [m.userId]);
      expect(row.result).toBe("deleted");
      const application = insertApplication(applier, m.userId).then(
        () => "inserted",
        (err: { code?: string }) => err.code,
      );
      await applierBlocked();
      await deleter.unsafe("commit");
      expect(await application).toBe("23503");
      expect(await api.db.query(`select 1 from public.organisers where display_name = 'Late Collective'`)).toEqual([]);
    } finally {
      await deleter.unsafe("rollback").catch(() => {});
      await Promise.all([applier.end(), deleter.end()]);
    }
  });

  it("a username claim racing the deletion: no deadlock, and no live name left behind", async () => {
    for (let round = 0; round < 5; round++) {
      const [claimer, deleter] = connections(2);
      try {
        const m = await member(api);
        const [claim, deletion] = await Promise.all([
          claimer.unsafe(`select result from private.claim_member_username($1, $2)`, [m.userId, `race_${round}`]).then(
            ([r]) => r.result as string,
            (err: { code?: string }) => err.code,
          ),
          deleter.unsafe(`select result from private.delete_account($1)`, [m.userId]).then(([r]) => r.result as string),
        ]);
        expect(deletion).toBe("deleted");
        expect(["claimed", "user_unavailable", "23503"]).toContain(claim);
        expect(await api.db.query(`select 1 from private.member_usernames where user_id = $1`, [m.userId])).toEqual([]);
      } finally {
        await Promise.all([claimer.end(), deleter.end()]);
      }
    }
  });

  it("an accept racing the deletion: one way or the other, never a holding left with the details shown", async () => {
    for (let round = 0; round < 4; round++) {
      const mia = await member(api);
      const alexs = await paidOrder(api, world.eventId, `alex${round}@example.com`, 1);
      const link = await mintToken(api, await offer(api, alexs, { name: "Mia", email: mia.email }));
      const [accepted, deleted] = await Promise.all([accept(api, link, mia, "Mia Rossi"), del(mia.token)]);
      expect([200, 401, 404, 409, 503]).toContain(accepted.status);
      expect([204, 503]).toContain(deleted.status);
      if (deleted.status === 204) {
        expect(await accountExists(mia.userId)).toBe(false);
        const shown = await api.db.query(
          `select 1 from private.ticket_transfers where status = 'accepted' and lower(accepted_email) = lower($1)
              and holder_details_withdrawn_at is null`,
          [mia.email],
        );
        expect(shown).toEqual([]);
      } else {
        // Nothing partial: the account and its log are as they were.
        expect(deleted.body.code).toBe("try_again");
        expect(await accountExists(mia.userId)).toBe(true);
        expect(await api.db.query(`select 1 from private.account_deletions where user_id = $1`, [mia.userId])).toEqual([]);
      }
    }
  });

  it("two deletions at once: one deletes, the other is a 204 too (or the token is already refused); one log row", async () => {
    const m = await member(api);
    const results = await Promise.all([del(m.token), del(m.token), del(m.token)]);
    for (const res of results) expect([204, 401]).toContain(res.status);
    expect(results.some((res) => res.status === 204)).toBe(true);
    expect(await accountExists(m.userId)).toBe(false);
    expect(await api.db.query(`select count(*)::int as n from private.account_deletions where user_id = $1`, [m.userId])).toEqual([{ n: 1 }]);
  });

  it("a lock held past the 5-second lock timeout: 503 `try_again`, and nothing changed", { timeout: 30_000 }, async () => {
    const [holder] = connections(1);
    try {
      const m = await member(api);
      await holder.unsafe("begin");
      await holder.unsafe(`select 1 from auth.users where id = $1 for key share`, [m.userId]);
      const res = await del(m.token);
      expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([503, "try_again", String(TRY_AGAIN_SECONDS)]);
      await holder.unsafe("commit");
      expect(await accountExists(m.userId)).toBe(true);
      expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);
      expect((await del(m.token)).status).toBe(204);
    } finally {
      await holder.unsafe("rollback").catch(() => {});
      await holder.end();
    }
  });
});
