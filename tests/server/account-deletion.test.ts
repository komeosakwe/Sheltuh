import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createBlock } from "@/lib/server/handlers/blocks";
import { getEventOrders, getEventOrdersCsv } from "@/lib/server/handlers/event-orders";
import { putFavourite } from "@/lib/server/handlers/favourites";
import { followOrganiser } from "@/lib/server/handlers/follows";
import { putMyGoing } from "@/lib/server/handlers/going";
import { startConversation } from "@/lib/server/handlers/messages";
import { applyAsOrganiser } from "@/lib/server/handlers/organisers";
import { createReport } from "@/lib/server/handlers/reports";
import { runHandler } from "@/lib/server/route";
import { ACCOUNT_DELETION_LOG_DAYS, USERNAME_HOLD_DAYS } from "@/lib/retention";
import { SITE_URL, TestApi } from "./helpers/api";
import { application, draftEvent } from "./helpers/fixtures";
import { goingMember, member } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";
import { accept, checkIn, codesOf, mintToken, offer, paidOrder, send, transferRow, transferWorld, type TransferWorld } from "./helpers/ticket-transfers";

// Account deletion (docs/architecture.md, "Account deletion";
// supabase/migrations/20261209000000_account_deletion.sql).

let api: TestApi;
let reset: () => Promise<void>;
let world: TransferWorld;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
}, 120_000);

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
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
  const rows = await api.db.query<{ email: string }>(`select email from private.event_waitlist order by email`);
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
 * conversation, blocks both ways, a favourite, a follow, a waitlist entry, a
 * ticket offer they sent (pending) and a ticket they accepted from someone
 * else, a report about them, rate limits and a suspension.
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
  expect((await api.call(createBlock, { token: mia.token, body: { attendeeId: kim.attendeeId } })).status).toBe(201);
  // Sam blocks her too, from the conversation (she can't be seen by Kim any more, having blocked Kim).
  expect((await api.call(createBlock, { token: sam.token, body: { conversationId } })).status).toBe(201);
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

  await api.db.query(`insert into private.social_suspensions (user_id, reason) values ($1, 'test')`, [mia.userId]);
  return { mia, sam, order, pendingOffer, received, alexs, conversationId };
}

// ---------------------------------------------------------------------------
// The schema: nothing can block a deletion half-way
// ---------------------------------------------------------------------------

describe("foreign keys (the deletion has no exception block)", () => {
  /**
   * Every foreign key into `root`, or into a table a delete of `root` cascades
   * to, that neither cascades nor sets null (or a default): each would make a
   * deletion raise (and roll back) whenever it held a row.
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

  it("into organisers and everything it cascades to: cascade or set null, except events and orders (a host is refused)", async () => {
    expect(await blockingKeys("public.organisers")).toEqual([
      { child: "events", parent: "organisers", conname: "events_organiser_id_fkey", action: "r" },
      { child: "orders", parent: "organisers", conname: "orders_organiser_id_fkey", action: "r" },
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
        "private.social_suspensions.user_id",
        "private.ticket_transfers.accepted_user_id",
        "private.ticket_transfers.sender_user_id",
        "private.user_reports.reported_user_id",
        "public.event_favourites.user_id",
        "public.organiser_follows.user_id",
        "public.profiles.user_id",
        "public.user_blocks.blocked_id",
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

  it("a second deletion of the same account is `gone`", async () => {
    const m = await member(api);
    expect((await deleteAccount(m.userId)).result).toBe("deleted");
    expect((await deleteAccount(m.userId)).result).toBe("gone");
    expect(await api.db.query(`select count(*)::int as n from private.account_deletions`)).toEqual([{ n: 1 }]);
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

  it("refuses a missing address", async () => {
    await expect(api.db.query(`select * from private.withdraw_buyer_details(null)`)).rejects.toThrow(/address is required/);
    await expect(api.db.query(`select * from private.withdraw_buyer_details('  ')`)).rejects.toThrow(/address is required/);
  });
});

describe("the deletion log's retention", () => {
  it(`keeps a row ${ACCOUNT_DELETION_LOG_DAYS} days, then purge_account_deletions deletes it`, async () => {
    const m = await member(api);
    await deleteAccount(m.userId);
    const backdate = (days: number) =>
      api.db.query(`update private.account_deletions set deleted_at = now() - make_interval(days => $1) - interval '1 minute'`, [days]);

    await backdate(ACCOUNT_DELETION_LOG_DAYS - 1);
    expect(await api.db.query(`select * from private.purge_account_deletions()`)).toEqual([{ account_deletions_deleted: 0 }]);
    await backdate(ACCOUNT_DELETION_LOG_DAYS);
    expect(await api.db.query(`select * from private.purge_account_deletions()`)).toEqual([{ account_deletions_deleted: 1 }]);
    expect(await api.db.query(`select 1 from private.account_deletions`)).toEqual([]);
  });
});
