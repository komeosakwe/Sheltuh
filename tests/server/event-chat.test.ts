import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EVENT_CHAT_JOIN_LIMIT,
  EVENT_CHAT_PAGE_SIZE,
  EVENT_CHAT_READ_LIMIT,
  EVENT_CHAT_SEND_PER_MINUTE,
  EVENT_MEDIA_KEEP_DAYS,
} from "@/lib/event-chat-rules";
import { createBlock } from "@/lib/server/handlers/blocks";
import {
  adminGetEventChat,
  adminSetEventChatLock,
  deleteEventChatMessage,
  getEventChat,
  getEventChatMessages,
  hideEventChatMessage,
  joinEventChat,
  leaveEventChat,
  markEventChatRead,
  muteEventChatMember,
  sendEventChatMessage,
  setEventChatSettings,
  unhideEventChatMessage,
} from "@/lib/server/handlers/event-chat";
import { adminListReports, createReport } from "@/lib/server/handlers/reports";
import type { EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { member, suspend, type Member } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";
import { accept, BUYER, mintToken, OFFER, offer, paidOrder, transferWorld } from "./helpers/ticket-transfers";

/**
 * Event chat, slice 1 (docs/architecture.md, "Event chat";
 * supabase/migrations/20270107000000_event_chat.sql): who can join, read and
 * post, ordering, retries, removals, moderation, reports, blocks, retention.
 */

const MIGRATION = "20270107000000_event_chat.sql";

type Account = { token: string; userId: string };

let api: TestApi;
let reset: () => Promise<void>;
let admin: Account;
let organiser: Account & { organiserId: string };
let event: EventRecord;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_EVENT_CHAT", "1");
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, organiser, admin);
  await setTimes("-1 hour", "2 hours");
  expect((await settings(organiser, true)).status).toBe(200);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

type E = { eventId: string };
const params = (e: E = event) => ({ eventId: e.eventId });

async function setTimes(startsIn: string, endsIn: string, e: E = event) {
  await api.db.query(`update public.events set starts_at = now() + $2::interval, ends_at = now() + $3::interval where id = $1`, [
    e.eventId,
    startsIn,
    endsIn,
  ]);
}

/** A member with a paid ticket for `e` under their email. */
async function holder(options: Parameters<typeof member>[1] = {}, e: EventRecord = event): Promise<Member> {
  const m = await member(api, options);
  await insertOrder(api, e, m.email);
  return m;
}

const state = (m: Account, e: E = event) => api.call(getEventChat, { token: m.token, params: params(e) });
const join = (m: Account, e: E = event, body: unknown = { acceptRules: true }) =>
  api.call(joinEventChat, { token: m.token, params: params(e), body, method: "PUT" });
const leave = (m: Account, e: E = event) => api.call(leaveEventChat, { token: m.token, params: params(e), method: "DELETE" });
const poll = (m: Account, query: Record<string, string> = {}, e: E = event) =>
  api.call(getEventChatMessages, { token: m.token, params: params(e), query });
const send = (m: Account, body: string, clientId: string = crypto.randomUUID(), e: E = event) =>
  api.call(sendEventChatMessage, { token: m.token, params: params(e), body: { body, clientId }, method: "POST" });
const settings = (m: Account, enabled: boolean, e: E = event) =>
  api.call(setEventChatSettings, { token: m.token, params: params(e), body: { enabled }, method: "PUT" });
const hide = (m: Account, messageId: string, e: E = event) =>
  api.call(hideEventChatMessage, { token: m.token, params: { ...params(e), messageId }, body: {}, method: "POST" });
const unhide = (m: Account, messageId: string, e: E = event) =>
  api.call(unhideEventChatMessage, { token: m.token, params: { ...params(e), messageId }, body: {}, method: "POST" });
const mute = (m: Account, chatMemberId: string, minutes: number | null, e: E = event) =>
  api.call(muteEventChatMember, { token: m.token, params: { ...params(e), chatMemberId }, body: { minutes }, method: "POST" });
const lock = (locked: boolean, reason?: string, e: E = event) =>
  api.call(adminSetEventChatLock, { token: admin.token, params: params(e), body: { locked, ...(reason ? { reason } : {}) }, method: "PUT" });
const report = (m: Account, chatMessageId: string, extra: Record<string, unknown> = {}) =>
  api.call(createReport, { token: m.token, body: { chatMessageId, reason: "harassment", ...extra }, method: "POST" });
const block = (m: Account, chatMemberId: string) => api.call(createBlock, { token: m.token, body: { chatMemberId }, method: "POST" });

/** Joins and expects it to work: the member's chatMemberId. */
async function joined(m: Account, e: E = event): Promise<string> {
  const res = await join(m, e);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.body.me.member).toBe(true);
  return res.body.me.chatMemberId as string;
}

/** Sends and expects it to work: the message. */
async function said(m: Account, body: string, e: E = event) {
  const res = await send(m, body, crypto.randomUUID(), e);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { messageId: string; seq: number; body: string };
}

const bodies = async (m: Account, query: Record<string, string> = {}) => {
  const res = await poll(m, query);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body.items as { body: string }[]).map((i) => i.body);
};

/** `n` messages from `m` (already in the chat), straight into the table, numbered as the API numbers them. */
async function seed(m: Account, n: number) {
  await api.db.query(
    `with c as (update private.event_chats set last_seq = last_seq + $3 where event_id = $1 returning last_seq - $3 as base)
     insert into private.event_chat_messages (event_id, seq, sender_id, client_id, body)
     select $1, c.base + g, $2, gen_random_uuid(), 'Seeded ' || (c.base + g) from c, generate_series(1, $3::int) g`,
    [event.eventId, m.userId, n],
  );
}

describe("switched off, or before the migration", () => {
  it("with the flag off: 503 event_chat_off to read, join, send and switch; leaving still works", async () => {
    const m = await holder();
    await joined(m);
    vi.stubEnv("NEXT_PUBLIC_EVENT_CHAT", "");
    for (const res of [await state(m), await join(m), await poll(m), await send(m, "hi"), await settings(organiser, false)]) {
      expect([res.status, res.body.code]).toEqual([503, "event_chat_off"]);
    }
    expect((await leave(m)).status).toBe(204);
  });

  it("before the migration: 503 event_chat_unavailable, and chat reports and blocks too", async () => {
    const early = await createTestDb({ without: MIGRATION });
    const earlyApi = new TestApi(early.db);
    const a = await signUpAdmin(earlyApi);
    const o = await approvedOrganiser(earlyApi, a);
    const e = await publishedEvent(earlyApi, o, a);
    const m = await earlyApi.signUp();
    const id = crypto.randomUUID();
    const calls = [
      await earlyApi.call(getEventChat, { token: m.token, params: params(e) }),
      await earlyApi.call(joinEventChat, { token: m.token, params: params(e), body: { acceptRules: true }, method: "PUT" }),
      await earlyApi.call(leaveEventChat, { token: m.token, params: params(e), method: "DELETE" }),
      await earlyApi.call(getEventChatMessages, { token: m.token, params: params(e) }),
      await earlyApi.call(sendEventChatMessage, { token: m.token, params: params(e), body: { body: "hi", clientId: id }, method: "POST" }),
      await earlyApi.call(hideEventChatMessage, { token: o.token, params: { ...params(e), messageId: id }, body: {}, method: "POST" }),
      await earlyApi.call(setEventChatSettings, { token: o.token, params: params(e), body: { enabled: true }, method: "PUT" }),
      await earlyApi.call(adminGetEventChat, { token: a.token, params: params(e) }),
      await earlyApi.call(createReport, { token: m.token, body: { chatMessageId: id, reason: "spam" }, method: "POST" }),
      await earlyApi.call(createBlock, { token: m.token, body: { chatMemberId: id }, method: "POST" }),
    ];
    for (const res of calls) expect([res.status, res.body.code]).toEqual([503, "event_chat_unavailable"]);
    await early.applyMissing();
    expect((await earlyApi.call(getEventChat, { token: m.token, params: params(e) })).status).toBe(200);
  });
});

it("every answer is private, no-store", async () => {
  const a = await holder();
  await joined(a);
  await said(a, "Hi");
  for (const res of [
    await state(a),
    await poll(a),
    await api.call(adminGetEventChat, { token: admin.token, params: params() }),
  ]) {
    expect([res.status, res.headers.get("cache-control")]).toEqual([200, "private, no-store"]);
  }
});

describe("who can join", () => {
  it("a ticket holder sees they can join, joins (idempotently), and is counted only once there are three", async () => {
    const m = await holder();
    const before = await state(m);
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ eventId: event.eventId, enabled: true, locked: false, phase: "open", memberCount: null });
    expect(before.body.me).toMatchObject({ member: false, isHost: false, canJoin: true, canPost: false, unreadCount: 0 });
    expect(before.body.me.joinBlocked).toBeUndefined();
    const id = await joined(m);
    expect((await join(m)).body.me.chatMemberId).toBe(id);
    expect((await state(m)).body.me).toMatchObject({ member: true, canPost: true, chatMemberId: id });
    await joined(await holder());
    expect((await state(m)).body.memberCount).toBeNull();
    await joined(await holder());
    expect((await state(m)).body.memberCount).toBe(3);
    // Someone not in it never sees the count.
    expect((await state(await holder())).body.memberCount).toBeNull();
  });

  it("refuses without accepting the rules (400)", async () => {
    const m = await holder();
    for (const body of [{}, { acceptRules: false }, { acceptRules: "yes" }, { acceptRules: true, extra: 1 }]) {
      expect((await join(m, event, body)).status).toBe(400);
    }
  });

  it("no ticket, a refunded or unpaid order, another event's ticket: 403 no_ticket", async () => {
    const other = await publishedEvent(api, organiser, admin, { title: "Other night" });
    const cases = [
      await member(api),
      await (async () => {
        const m = await member(api);
        await insertOrder(api, event, m.email, "refunded");
        return m;
      })(),
      await (async () => {
        const m = await member(api);
        await insertOrder(api, event, m.email, "pending");
        return m;
      })(),
      await holder({}, other),
    ];
    for (const m of cases) {
      expect((await state(m)).body.me).toMatchObject({ canJoin: false, joinBlocked: "no_ticket" });
      const res = await join(m);
      expect([res.status, res.body.code]).toEqual([403, "no_ticket"]);
    }
  });

  it("an unverified email: 403 for everything but leaving", async () => {
    const m = await holder({ emailVerified: false });
    for (const res of [await state(m), await join(m), await poll(m), await send(m, "hi")]) expect(res.status).toBe(403);
    expect((await leave(m)).status).toBe(204);
  });

  it("no profile: 409 no_profile", async () => {
    const m = await holder({ profile: false });
    expect((await state(m)).body.me.joinBlocked).toBe("no_profile");
    expect([(await join(m)).status, (await join(m)).body.code]).toEqual([409, "no_profile"]);
  });

  it("suspended: 403 suspended", async () => {
    const m = await holder();
    await suspend(api, m);
    expect((await state(m)).body.me.joinBlocked).toBe("suspended");
    const res = await join(m);
    expect([res.status, res.body.code]).toEqual([403, "suspended"]);
  });

  it("an unknown, draft, unpublished or externally ticketed event is a 404, as is a malformed id", async () => {
    const m = await holder();
    const external = await publishedEvent(api, organiser, admin, {
      title: "Elsewhere",
      ticketingMode: "external",
      externalTicketUrl: "https://events.humanitix.com/neon",
      ticketTypes: [],
    });
    for (const e of [{ eventId: crypto.randomUUID() }, { eventId: "not-a-uuid" }, external]) {
      expect((await state(m, e)).status).toBe(404);
      expect((await join(m, e)).status).toBe(404);
    }
    await api.db.query(`update public.events set status = 'draft' where id = $1`, [event.eventId]);
    expect((await state(m)).status).toBe(404);
    expect((await join(m)).status).toBe(404);
  });

  it("switched off or locked: 409 chat_off; the host can't switch a locked chat on", async () => {
    const m = await holder();
    expect((await settings(organiser, false)).body).toEqual({ eventId: event.eventId, enabled: false, locked: false });
    expect((await state(m)).body.me.joinBlocked).toBe("chat_off");
    expect([(await join(m)).status, (await join(m)).body.code]).toEqual([409, "chat_off"]);
    await settings(organiser, true);
    expect((await lock(true, "Abuse")).body).toEqual({ eventId: event.eventId, enabled: false, locked: true });
    expect((await state(m)).body).toMatchObject({ enabled: false, locked: true });
    expect((await join(m)).status).toBe(409);
    const refused = await settings(organiser, true);
    expect([refused.status, refused.body.code]).toEqual([409, "chat_locked"]);
    // Unlocked, it stays off until the host switches it on.
    expect((await lock(false)).body).toEqual({ eventId: event.eventId, enabled: false, locked: false });
    expect((await settings(organiser, true)).body.enabled).toBe(true);
    await joined(m);
  });

  it("is off by default: a new event's chat needs the host to switch it on", async () => {
    const fresh = await publishedEvent(api, organiser, admin, { title: "Fresh" });
    await setTimes("-1 hour", "2 hours", fresh);
    const m = await holder({}, fresh);
    expect((await state(m, fresh)).body.enabled).toBe(false);
    expect((await join(m, fresh)).status).toBe(409);
  });

  it("opens 24 hours before the start, joinable to read until 90 days after the end", async () => {
    const m = await holder();
    await setTimes("25 hours", "28 hours");
    expect((await state(m)).body).toMatchObject({ phase: "not_open", me: { joinBlocked: "not_open" } });
    expect([(await join(m)).status, (await join(m)).body.code]).toEqual([409, "chat_not_open"]);
    await setTimes("23 hours", "26 hours");
    await joined(m);
    await leave(m);
    await setTimes("-3 days", "-2 days");
    expect((await state(m)).body.phase).toBe("read_only");
    await joined(m);
    expect((await state(m)).body.me.canPost).toBe(false);
    await leave(m);
    await setTimes(`-${EVENT_MEDIA_KEEP_DAYS + 2} days`, `-${EVENT_MEDIA_KEEP_DAYS + 1} days`);
    expect((await state(m)).body).toMatchObject({ phase: "deleted", me: { joinBlocked: "ended" } });
    expect([(await join(m)).status, (await join(m)).body.code]).toEqual([409, "chat_ended"]);
  });

  it("the host joins without a ticket or a profile; an admin without a ticket can't join as a member", async () => {
    const res = await join(organiser);
    expect(res.status).toBe(200);
    expect(res.body.me).toMatchObject({ member: true, isHost: true, canPost: true });
    await api.db.query(`insert into public.profiles (user_id, display_name, adult_confirmed_at) values ($1, 'Admin', now())`, [admin.userId]);
    const denied = await join(admin);
    expect([denied.status, denied.body.code]).toEqual([403, "no_ticket"]);
  });

  it("an organiser who isn't approved is no host", async () => {
    await api.db.query(`update public.organisers set status = 'rejected' where id = $1`, [organiser.organiserId]);
    expect((await state(organiser)).body.me.isHost).toBe(false);
  });

  it("joining (or rejoining) is limited; being in it already uses nothing", async () => {
    const m = await holder();
    await api.db.query(`insert into private.rate_limits (user_id, bucket, window_started_at, hits) values ($1, 'event_chat_joins', now(), $2)`, [
      m.userId,
      EVENT_CHAT_JOIN_LIMIT.hits,
    ]);
    const res = await join(m);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    await api.db.query(`update private.rate_limits set hits = $2 where user_id = $1`, [m.userId, EVENT_CHAT_JOIN_LIMIT.hits - 1]);
    await joined(m);
    await joined(m);
  });
});

describe("a ticket given to someone else", () => {
  it("the new holder can join and post; the buyer who gave it away can't", async () => {
    vi.stubEnv("NEXT_PUBLIC_TICKET_TRANSFERS", "1");
    const world = await transferWorld(api);
    const given = { eventId: world.eventId };
    expect((await settings(world.organiser, true, given)).status).toBe(200);
    const buyer = await member(api, { email: BUYER });
    const order = await paidOrder(api, world.eventId, BUYER, 1);
    await setTimes("-1 hour", "2 hours", given);
    await joined(buyer, given);
    await setTimes("20 days", "21 days", given);
    const friend = await member(api, { email: OFFER.email });
    const transferId = await offer(api, order);
    expect((await accept(api, await mintToken(api, transferId), friend)).status).toBe(200);
    await setTimes("-1 hour", "2 hours", given);
    await joined(friend, given);
    await said(friend, "Thanks for the ticket", given);
    const res = await send(buyer, "Still here?", crypto.randomUUID(), given);
    expect([res.status, res.body.code]).toEqual([403, "no_ticket"]);
    expect((await state(buyer, given)).body.me.canPost).toBe(false);
  });
});

describe("sending and reading", () => {
  it("numbers messages in order, without gaps, and polls from nextAfter", async () => {
    const a = await holder({ displayName: "Avery" });
    const b = await holder({ displayName: "Blair" });
    await joined(a);
    await joined(b);
    const first = await said(a, "Hello");
    expect(first).toMatchObject({ seq: 1, body: "Hello", fromYou: true, sender: { displayName: "Avery", isHost: false } });
    const page = await poll(b);
    expect(page.body).toMatchObject({ hasMore: false, nextAfter: 1, removedSince: [] });
    expect(page.body.items).toEqual([expect.objectContaining({ messageId: first.messageId, seq: 1, fromYou: false })]);
    await said(b, "Hi Avery");
    await said(a, "See you at the bar");
    const next = await poll(b, { after: "1", since: page.body.serverTime });
    expect(next.body.items.map((i: { seq: number }) => i.seq)).toEqual([2, 3]);
    expect(next.body.nextAfter).toBe(3);
    const quiet = await poll(b, { after: "3" });
    expect(quiet.body).toMatchObject({ items: [], nextAfter: 3, hasMore: false });
  });

  it("pages backwards 50 at a time with `before`, and forwards with hasMore", async () => {
    const a = await holder();
    await joined(a);
    await seed(a, EVENT_CHAT_PAGE_SIZE + 10);
    const newest = await poll(a);
    expect(newest.body.items).toHaveLength(EVENT_CHAT_PAGE_SIZE);
    expect(newest.body.items[0].seq).toBe(11);
    expect(newest.body).toMatchObject({ hasMore: true, nextAfter: EVENT_CHAT_PAGE_SIZE + 10 });
    const older = await poll(a, { before: "11" });
    expect(older.body.items.map((i: { seq: number }) => i.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(older.body.hasMore).toBe(false);
    expect(older.body.nextAfter).toBeUndefined();
    const forward = await poll(a, { after: "0" });
    expect(forward.body.items[EVENT_CHAT_PAGE_SIZE - 1].seq).toBe(EVENT_CHAT_PAGE_SIZE);
    expect(forward.body).toMatchObject({ hasMore: true, nextAfter: EVENT_CHAT_PAGE_SIZE });
    expect((await poll(a, { after: "0", before: "5" })).status).toBe(400);
    expect((await poll(a, { after: "-1" })).status).toBe(400);
    expect((await poll(a, { since: "yesterday" })).status).toBe(400);
  });

  it("a retried send (same clientId) comes back once, at 200, and uses no allowance", async () => {
    const a = await holder();
    await joined(a);
    const clientId = crypto.randomUUID();
    const first = await send(a, "Once", clientId);
    expect(first.status).toBe(201);
    for (let i = 0; i < EVENT_CHAT_SEND_PER_MINUTE + 2; i += 1) {
      const again = await send(a, "Once", clientId.toUpperCase());
      expect([again.status, again.body.messageId, again.body.seq]).toEqual([200, first.body.messageId, 1]);
    }
    for (let i = 1; i < EVENT_CHAT_SEND_PER_MINUTE; i += 1) await said(a, `Message ${i}`);
    const limited = await send(a, "One too many");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    // A refusal used no number: the next message follows on.
    await api.db.query(`delete from private.rate_limits where user_id = $1`, [a.userId]);
    expect((await said(a, "After the wait")).seq).toBe(EVENT_CHAT_SEND_PER_MINUTE + 1);
  });

  it("the whole chat's limit is `busy`", async () => {
    const a = await holder();
    await joined(a);
    await api.db.query(
      `insert into private.event_rate_limits (event_id, bucket, window_started_at, hits) values ($1, 'event_chat_messages', now(), 100000)`,
      [event.eventId],
    );
    const res = await send(a, "Anyone?");
    expect([res.status, res.body.code]).toEqual([429, "busy"]);
  });

  it("checks the text: empty, too long, a member's link, a bad clientId (400); the host may post links", async () => {
    const a = await holder();
    await joined(a);
    await joined(organiser);
    expect((await send(a, "   ")).status).toBe(400);
    expect((await send(a, "x".repeat(501))).status).toBe(400);
    const link = await send(a, "Tickets at https://scalper.example");
    expect([link.status, Object.keys(link.body.fieldErrors ?? {})]).toEqual([400, ["body"]]);
    expect((await send(a, "hi", "not-a-uuid")).status).toBe(400);
    expect((await api.call(sendEventChatMessage, { token: a.token, params: params(), body: { body: "hi" }, method: "POST" })).status).toBe(400);
    const hostLink = await said(organiser, "Set times: https://example.com/times");
    expect(hostLink).toMatchObject({ sender: { isHost: true, displayName: expect.any(String) } });
  });

  it("not in it, left, or the event unpublished: 404; posting closes 24 hours after the end but reading goes on", async () => {
    const a = await holder();
    const outsider = await holder();
    await joined(a);
    await said(a, "Before");
    expect((await poll(outsider)).status).toBe(404);
    expect((await send(outsider, "hi")).status).toBe(404);
    await setTimes("-30 hours", "-25 hours");
    const closed = await send(a, "After");
    expect([closed.status, closed.body.code]).toEqual([409, "posting_closed"]);
    expect(await bodies(a)).toEqual(["Before"]);
    expect((await state(a)).body).toMatchObject({ phase: "read_only", me: { canPost: false } });
    await setTimes("-1 hour", "2 hours");
    await settings(organiser, false);
    const off = await send(a, "Off?");
    expect([off.status, off.body.code]).toEqual([409, "chat_closed"]);
    await settings(organiser, true);
    expect((await leave(a)).status).toBe(204);
    expect((await poll(a)).status).toBe(404);
    expect((await send(a, "Left")).status).toBe(404);
    await joined(a);
    expect(await bodies(a)).toEqual(["Before"]);
    await api.db.query(`update public.events set status = 'draft' where id = $1`, [event.eventId]);
    expect((await poll(a)).status).toBe(404);
    expect((await send(a, "Gone")).status).toBe(404);
  });

  it("a member whose ticket was refunded after joining can read but not post", async () => {
    const a = await holder();
    await joined(a);
    await api.db.query(`update public.orders set status = 'refunded' where buyer_email = $1`, [a.email]);
    expect((await poll(a)).status).toBe(200);
    expect((await state(a)).body.me.canPost).toBe(false);
    expect([(await send(a, "hi")).status, (await send(a, "hi")).body.code]).toEqual([403, "no_ticket"]);
  });

  it("blocks hide each one's messages from the other, both ways; a suspended member's are hidden and they can't read", async () => {
    const a = await holder({ displayName: "Avery" });
    const b = await holder({ displayName: "Blair" });
    const c = await holder({ displayName: "Casey" });
    await joined(a);
    const bId = await joined(b);
    await joined(c);
    await said(a, "From A");
    await said(b, "From B");
    await said(c, "From C");
    expect((await block(a, bId)).status).toBe(201);
    expect(await bodies(a)).toEqual(["From A", "From C"]);
    expect(await bodies(b)).toEqual(["From B", "From C"]);
    expect(await bodies(c)).toEqual(["From A", "From B", "From C"]);
    await suspend(api, c);
    expect(await bodies(a)).toEqual(["From A"]);
    const res = await poll(c);
    expect([res.status, res.body.code]).toEqual([403, "suspended"]);
    expect([(await send(c, "hi")).status, (await send(c, "hi")).body.code]).toEqual([403, "suspended"]);
  });

  it("removedSince lists what was hidden or deleted since `since` (with a minute's overlap)", async () => {
    const a = await holder();
    const b = await holder();
    await joined(a);
    await joined(b);
    const one = await said(a, "One");
    const two = await said(a, "Two");
    const first = await poll(b);
    expect(first.body.removedSince).toEqual([]);
    expect((await hide(organiser, one.messageId)).status).toBe(200);
    expect((await api.call(deleteEventChatMessage, { token: a.token, params: { ...params(), messageId: two.messageId }, method: "DELETE" })).status).toBe(204);
    const next = await poll(b, { after: String(first.body.nextAfter), since: first.body.serverTime });
    expect(new Set(next.body.removedSince)).toEqual(new Set([one.messageId, two.messageId]));
    expect(await bodies(b)).toEqual([]);
    // Long after: not listed again.
    const later = new Date(Date.now() + 10 * 60_000).toISOString();
    expect((await poll(b, { since: later })).body.removedSince).toEqual([]);
  });

  it("deleting a message is the sender's own, idempotent, and a no-op for anyone else's", async () => {
    const a = await holder();
    const b = await holder();
    await joined(a);
    await joined(b);
    const msg = await said(a, "Mine");
    const del = (m: Account) => api.call(deleteEventChatMessage, { token: m.token, params: { ...params(), messageId: msg.messageId }, method: "DELETE" });
    expect((await del(b)).status).toBe(204);
    expect(await bodies(b)).toEqual(["Mine"]);
    expect((await del(a)).status).toBe(204);
    expect((await del(a)).status).toBe(204);
    expect(await bodies(b)).toEqual([]);
    // Deleting works with the feature off too.
    vi.stubEnv("NEXT_PUBLIC_EVENT_CHAT", "");
    expect((await del(a)).status).toBe(204);
  });

  it("counts unread messages from others, and marks read without moving back", async () => {
    const a = await holder();
    const b = await holder();
    await joined(a);
    await joined(b);
    await said(a, "1");
    await said(a, "2");
    expect((await state(b)).body.me).toMatchObject({ unreadCount: 2, lastReadSeq: 0 });
    // Sending marks everything before it read.
    await said(b, "3");
    expect((await state(b)).body.me).toMatchObject({ unreadCount: 0, lastReadSeq: 3 });
    expect((await state(a)).body.me).toMatchObject({ unreadCount: 1, lastReadSeq: 2 });
    const read = (m: Account, seq: unknown) => api.call(markEventChatRead, { token: m.token, params: params(), body: { seq }, method: "POST" });
    expect((await read(a, 99)).status).toBe(204);
    expect((await state(a)).body.me).toMatchObject({ unreadCount: 0, lastReadSeq: 3 });
    await read(a, 1);
    expect((await state(a)).body.me.lastReadSeq).toBe(3);
    expect((await read(a, -1)).status).toBe(400);
    expect((await read(await holder(), 1)).status).toBe(404);
  });

  it("reading is limited per member (429 with Retry-After)", async () => {
    const a = await holder();
    await joined(a);
    await api.db.query(`insert into private.rate_limits (user_id, bucket, window_started_at, hits) values ($1, 'event_chat_reads', now(), $2)`, [
      a.userId,
      EVENT_CHAT_READ_LIMIT.hits,
    ]);
    const res = await poll(a);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe(String(10 * 60));
  });
});

describe("the host's moderation", () => {
  it("hides and shows messages; members don't see hidden ones, the host sees them marked", async () => {
    const a = await holder();
    await joined(a);
    await joined(organiser);
    const msg = await said(a, "Rude");
    const hidden = await hide(organiser, msg.messageId);
    expect(hidden.status).toBe(200);
    expect(hidden.body).toMatchObject({ messageId: msg.messageId, hidden: true });
    expect((await hide(organiser, msg.messageId)).status).toBe(200);
    expect(await bodies(a)).toEqual([]);
    const hostView = await poll(organiser);
    expect(hostView.body.items).toEqual([expect.objectContaining({ messageId: msg.messageId, hidden: true })]);
    expect((await unhide(organiser, msg.messageId)).body.hidden).toBeUndefined();
    expect(await bodies(a)).toEqual(["Rude"]);
    const log = await api.db.query(`select action, host_user_id, admin_id, message_id from private.event_chat_moderation_log order by id`);
    expect(log).toEqual([
      { action: "chat_on", host_user_id: organiser.userId, admin_id: null, message_id: null },
      { action: "hide", host_user_id: organiser.userId, admin_id: null, message_id: msg.messageId },
      { action: "unhide", host_user_id: organiser.userId, admin_id: null, message_id: msg.messageId },
    ]);
  });

  it("a member, another host or a stranger gets 404; the host can't show what Sheltüh hid", async () => {
    const a = await holder();
    const b = await holder();
    await joined(a);
    await joined(b);
    const msg = await said(a, "Hmm");
    const otherHost = await approvedOrganiser(api, admin);
    for (const m of [b, otherHost, a]) expect((await hide(m, msg.messageId)).status).toBe(404);
    expect((await hide(organiser, crypto.randomUUID())).status).toBe(404);
    expect((await hide(admin, msg.messageId)).status).toBe(200);
    const refused = await unhide(organiser, msg.messageId);
    expect([refused.status, refused.body.code]).toEqual([409, "hidden_by_sheltuh"]);
    expect((await unhide(admin, msg.messageId)).status).toBe(200);
  });

  it("times a member out of posting, and lets them back; never the host or themselves", async () => {
    const a = await holder();
    const aId = await joined(a);
    const hostId = await joined(organiser);
    const muted = await mute(organiser, aId, 30);
    expect(muted.status).toBe(200);
    expect(muted.body.chatMemberId).toBe(aId);
    expect(new Date(muted.body.mutedUntil).getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);
    const res = await send(a, "Let me talk");
    expect([res.status, res.body.code, res.body.mutedUntil]).toEqual([403, "muted", muted.body.mutedUntil]);
    expect((await state(a)).body.me).toMatchObject({ canPost: false, mutedUntil: muted.body.mutedUntil });
    // Leaving and joining again doesn't lift it.
    await leave(a);
    await joined(a);
    expect((await send(a, "Again")).status).toBe(403);
    expect((await mute(organiser, aId, null)).body).toEqual({ chatMemberId: aId });
    await said(a, "Thanks");
    expect((await mute(organiser, hostId, 5)).status).toBe(400);
    expect((await mute(admin, hostId, 5)).status).toBe(400);
    expect((await mute(a, hostId, 5)).status).toBe(404);
    expect((await mute(organiser, crypto.randomUUID(), 5)).status).toBe(404);
    for (const minutes of [0, 10081, 1.5]) expect((await mute(organiser, aId, minutes)).status).toBe(400);
  });

  it("switches: only the event's approved host or an admin; external events can't have one", async () => {
    const otherHost = await approvedOrganiser(api, admin);
    expect((await settings(otherHost, false)).status).toBe(404);
    expect((await settings(await member(api), false)).status).toBe(404);
    expect((await settings(admin, false)).body.enabled).toBe(false);
    expect((await settings(organiser, true)).body.enabled).toBe(true);
    expect((await settings(organiser, true)).status).toBe(200);
    const external = await publishedEvent(api, organiser, admin, {
      title: "Elsewhere",
      ticketingMode: "external",
      externalTicketUrl: "https://events.humanitix.com/neon",
      ticketTypes: [],
    });
    const res = await settings(organiser, true, external);
    expect([res.status, res.body.code]).toEqual([409, "external"]);
    expect((await settings(organiser, "yes" as unknown as boolean)).status).toBe(400);
  });
});

describe("admin", () => {
  it("reads any chat, hidden messages included, and the read is logged without the content", async () => {
    const a = await holder({ displayName: "Avery" });
    await joined(a);
    const msg = await said(a, "Something secret");
    await hide(organiser, msg.messageId);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const res = await api.call(adminGetEventChat, { token: admin.token, params: params() });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ eventId: event.eventId, enabled: true, locked: false, hasMore: false });
    expect(res.body.items).toEqual([expect.objectContaining({ messageId: msg.messageId, body: "Something secret", hiddenBy: "host" })]);
    const logged = info.mock.calls.map((args) => args.join(" ")).join("\n");
    expect(logged).toContain(event.eventId);
    expect(logged).not.toContain("Something secret");
    const [log] = await api.db.query(`select admin_id, reason, message_id from private.event_chat_moderation_log where action = 'admin_read'`);
    expect(log).toEqual({ admin_id: admin.userId, reason: null, message_id: null });
  });

  it("refuses anyone else (403) and an unknown event (404)", async () => {
    expect((await api.call(adminGetEventChat, { token: organiser.token, params: params() })).status).toBe(403);
    expect((await api.call(adminSetEventChatLock, { token: organiser.token, params: params(), body: { locked: true }, method: "PUT" })).status).toBe(403);
    expect((await api.call(adminGetEventChat, { token: admin.token, params: { eventId: crypto.randomUUID() } })).status).toBe(404);
    expect((await lock(true, undefined, { eventId: crypto.randomUUID() })).status).toBe(404);
  });
});

describe("reports", () => {
  it("a member reports a message: a copy with the messages around it, by display name, in the admin queue", async () => {
    const a = await holder({ displayName: "Avery" });
    const b = await holder({ displayName: "Blair" });
    await joined(a);
    await joined(b);
    await joined(organiser);
    await said(organiser, "Welcome all");
    await said(b, "Hi");
    const bad = await said(a, "Nasty words");
    await said(b, "Not cool");
    const res = await report(b, bad.messageId, { details: "Aimed at me" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await report(b, bad.messageId)).status).toBe(200);
    const queue = await api.call(adminListReports, { token: admin.token });
    const [entry] = queue.body.items;
    expect(entry).toMatchObject({
      targetType: "event_message",
      eventId: event.eventId,
      reportedDisplayName: "Avery",
      messageBody: "Nasty words",
    });
    expect(entry.context.map((c: { from: string; name: string; body: string }) => [c.from, c.name, c.body])).toEqual([
      ["other", expect.any(String), "Welcome all"],
      ["reporter", "Blair", "Hi"],
      ["reporter", "Blair", "Not cool"],
    ]);
    // Deleting the message keeps the report's copy.
    await api.call(deleteEventChatMessage, { token: a.token, params: { ...params(), messageId: bad.messageId }, method: "DELETE" });
    const again = await api.call(adminListReports, { token: admin.token });
    expect(again.body.items[0].messageBody).toBe("Nasty words");
  });

  it("their own message is 400; a message from a chat they're not in, or none, is 404; mixed targets are 400", async () => {
    const a = await holder();
    await joined(a);
    const msg = await said(a, "Hello");
    expect((await report(a, msg.messageId)).status).toBe(400);
    expect((await report(await holder(), msg.messageId)).status).toBe(404);
    expect((await report(a, crypto.randomUUID())).status).toBe(404);
    expect((await report(a, msg.messageId, { eventId: event.eventId })).status).toBe(400);
    expect((await report(a, msg.messageId, { reason: "boring" })).status).toBe(400);
  });

  it("three different members' reports hide it until an admin looks; the host can't show it", async () => {
    const author = await holder();
    await joined(author);
    const msg = await said(author, "Spam spam");
    const reporters = [await holder(), await holder(), await holder()];
    for (const r of reporters) await joined(r);
    await report(reporters[0], msg.messageId);
    await report(reporters[0], msg.messageId);
    await report(reporters[1], msg.messageId);
    expect(await bodies(reporters[2])).toEqual(["Spam spam"]);
    await report(reporters[2], msg.messageId);
    expect(await bodies(reporters[2])).toEqual([]);
    const [row] = await api.db.query(`select hidden_by from private.event_chat_messages where id = $1`, [msg.messageId]);
    expect(row).toEqual({ hidden_by: "reports" });
    expect((await unhide(organiser, msg.messageId)).status).toBe(409);
  });
});

describe("blocks by chatMemberId", () => {
  it("only someone in the same chat; never themselves; already blocked either way is 404", async () => {
    const a = await holder();
    const b = await holder({ displayName: "Blair" });
    const aId = await joined(a);
    const bId = await joined(b);
    const res = await block(a, bId);
    expect(res.status).toBe(201);
    expect(res.body.displayName).toBe("Blair");
    expect((await block(b, aId)).status).toBe(404);
    expect((await block(a, aId)).status).toBe(400);
    expect((await block(await holder(), bId)).status).toBe(404);
    expect((await block(a, crypto.randomUUID())).status).toBe(404);
    expect((await api.call(createBlock, { token: a.token, body: { chatMemberId: bId, profileId: crypto.randomUUID() }, method: "POST" })).status).toBe(400);
  });
});

describe("retention and account deletion", () => {
  it("a chat is deleted EVENT_MEDIA_KEEP_DAYS after its event ends, not before", async () => {
    const a = await holder();
    await joined(a);
    await said(a, "Memories");
    await setTimes(`-${EVENT_MEDIA_KEEP_DAYS} days`, `-${EVENT_MEDIA_KEEP_DAYS} days + 1 hour`);
    const [kept] = await api.db.query(`select * from private.purge_event_media()`);
    expect(kept).toMatchObject({ chats_deleted: 0 });
    expect(await bodies(a)).toEqual(["Memories"]);
    await setTimes(`-${EVENT_MEDIA_KEEP_DAYS} days - 2 hours`, `-${EVENT_MEDIA_KEEP_DAYS} days - 1 hour`);
    const [purged] = await api.db.query(`select * from private.purge_event_media()`);
    expect(purged).toMatchObject({ chats_deleted: 1 });
    for (const table of ["event_chats", "event_chat_members", "event_chat_messages", "event_chat_removals"]) {
      expect(await api.db.query(`select 1 from private.${table}`), table).toEqual([]);
    }
  });

  it("deleting an account removes its membership and messages; deleting a profile ends its chats", async () => {
    const a = await holder();
    const b = await holder();
    await joined(a);
    await joined(b);
    await said(a, "Bye");
    await said(b, "Still here");
    const [deleted] = await api.db.query<{ result: string }>(`select * from private.delete_account($1)`, [a.userId]);
    expect(deleted.result).toBe("deleted");
    expect(await api.db.query(`select 1 from private.event_chat_messages where sender_id = $1`, [a.userId])).toEqual([]);
    expect(await api.db.query(`select 1 from private.event_chat_members where user_id = $1`, [a.userId])).toEqual([]);
    expect(await bodies(b)).toEqual(["Still here"]);
    await api.db.query(`delete from public.profiles where user_id = $1`, [b.userId]);
    expect(await api.db.query(`select 1 from private.event_chat_members where user_id = $1`, [b.userId])).toEqual([]);
  });

  it("the host's own membership outlives their missing profile", async () => {
    await joined(organiser);
    await said(organiser, "Doors at 8");
    await api.db.query(`delete from public.profiles where user_id = $1`, [organiser.userId]);
    expect(await api.db.query(`select 1 from private.event_chat_members where user_id = $1`, [organiser.userId])).toHaveLength(1);
  });
});

// Real concurrency needs a real server (PGlite runs one statement at a time).
describe.skipIf(!process.env.TEST_DATABASE_URL)("races (real Postgres)", () => {
  it("concurrent sends get consecutive numbers, and a poller following nextAfter sees each once", async () => {
    const senders = await Promise.all([holder(), holder(), holder(), holder()]);
    for (const s of senders) await joined(s);
    const reader = await holder();
    await joined(reader);
    let after = 0;
    const seen: number[] = [];
    let done = false;
    const poller = (async () => {
      while (!done) {
        const page = await poll(reader, { after: String(after) });
        seen.push(...page.body.items.map((i: { seq: number }) => i.seq));
        after = page.body.nextAfter;
      }
    })();
    await Promise.all(senders.flatMap((s) => [0, 1, 2, 3, 4].map((i) => send(s, `m${i}`))));
    done = true;
    await poller;
    const last = await poll(reader, { after: String(after) });
    seen.push(...last.body.items.map((i: { seq: number }) => i.seq));
    expect(seen).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("a send racing the host switching off either lands or is refused 409", async () => {
    const a = await holder();
    await joined(a);
    const [sent, off] = await Promise.all([send(a, "Quick"), settings(organiser, false)]);
    expect(off.status).toBe(200);
    expect([201, 409]).toContain(sent.status);
  });

  it("a hide racing the author's account deletion doesn't deadlock", async () => {
    const a = await holder();
    await joined(a);
    const msg = await said(a, "Hide me");
    const [hidden, deleted] = await Promise.all([
      hide(organiser, msg.messageId),
      api.db.query<{ result: string }>(`select * from private.delete_account($1)`, [a.userId]),
    ]);
    expect([200, 404]).toContain(hidden.status);
    expect(deleted[0].result).toBe("deleted");
  });
});
