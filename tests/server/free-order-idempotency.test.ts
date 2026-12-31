import postgres from "postgres";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmFreeOrder, FREE_KEY_FUNCTIONS, FREE_LIMITS } from "@/lib/server/handlers/free-orders";
import { createCheckout } from "@/lib/server/handlers/orders";
import type { EventRecord, SeatMapRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { orderIdFromUrl, seatedEvent, seatStates } from "./helpers/seating";
import { createTestDb } from "./helpers/test-db";

// Free checkouts honour the Idempotency-Key, as paid ones do
// (lib/server/handlers/free-orders.ts, supabase/migrations/20261225000000_free_order_keys.sql;
// docs/architecture.md, "Checkout idempotency", "Free orders").

const KEY = "6f0d7a52-3b1c-4e8f-9a2d-1c5b7e9f0a11";
const OTHER_KEY = "0b9e4c3a-8d7f-4a6b-b5c4-d3e2f1a0b9c8";
const EMAIL = "fan@example.com";

const FREE = [
  { id: "rsvp", name: "RSVP", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 20 },
  { id: "kids", name: "Kids", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 20 },
];

let api: TestApi;
let reset: () => Promise<void>;
let serverUrl: string | undefined;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let event: EventRecord;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  serverUrl = testDb.url;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, organiser, admin, { ticketTypes: FREE });
});

afterEach(() => {
  vi.restoreAllMocks();
});

interface Options {
  token?: string;
  key?: string | null;
  ip?: string;
  on?: EventRecord;
}

function post(body: Record<string, unknown>, options: Options = {}) {
  const key = options.key === undefined ? KEY : options.key;
  return api.call(createCheckout, {
    token: options.token,
    params: { eventId: (options.on ?? event).eventId },
    body,
    headers: { ...(key !== null ? { "idempotency-key": key } : {}), ...(options.ip ? { "x-forwarded-for": options.ip } : {}) },
  });
}

const basket = (quantity = 1, extra: Record<string, unknown> = {}) => ({
  lineItems: [{ ticketTypeId: "rsvp", quantity }],
  buyerEmail: EMAIL,
  ...extra,
});

const orders = () =>
  api.db.query<{ id: string; status: string; tickets: number }>(
    `select o.id, o.status::text as status, (select count(*)::int from public.tickets t where t.order_id = o.id) as tickets
       from public.orders o order by o.created_at, o.id`,
  );

async function sold(eventId = event.eventId) {
  const [row] = await api.db.query<{ n: number }>(
    `select sum(quantity_sold)::int as n from public.ticket_types where event_id = $1`,
    [eventId],
  );
  return row.n;
}

/** Subjects of the emails sent, once everything deferred has run. */
async function emails() {
  await api.runDeferred();
  return api.sendEmail.mock.calls.map(([message]) => message.subject);
}

/** What the browser gets: everything but the date header. */
const seen = (res: Awaited<ReturnType<typeof post>>) => [res.status, res.body, Object.fromEntries(res.headers)];

const linkTokens = () =>
  api.sendEmail.mock.calls.flatMap(([message]) => message.text.match(/\/checkout\/confirm#token=([A-Za-z0-9_-]+)/)?.[1] ?? []);

const signedIn = () => api.signUp({ email: EMAIL });

describe("a free checkout whose answer was lost, sent again with the same key", () => {
  it.each([1, 4])("signed in, %i ticket(s): the original order again, not a second one", async (quantity) => {
    const { token } = await signedIn();
    const first = await post(basket(quantity), { token });
    expect(first.status).toBe(201);
    expect(first.headers.get("idempotent-replayed")).toBeNull();

    const again = await post(basket(quantity), { token });
    expect(again.status).toBe(201);
    expect(again.body).toEqual(first.body);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(again.headers.get("cache-control")).toBe("private, no-store");

    expect(await orders()).toEqual([{ id: orderIdFromUrl(first.body.url), status: "paid", tickets: quantity }]);
    expect(await sold()).toBe(quantity);
    expect(await emails()).toHaveLength(1);
  });

  it("guest: one pending order and one confirmation link, which confirms once", async () => {
    const first = await post(basket(4));
    expect(first.status).toBe(202);
    const again = await post(basket(4));
    expect(again.status).toBe(202);
    expect(again.body).toEqual(first.body);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(again.headers.get("cache-control")).toBe("private, no-store");

    expect(await emails()).toEqual(["Confirm your free tickets: Neon Static"]);
    expect(await orders()).toMatchObject([{ status: "pending", tickets: 0 }]);
    expect((await api.call(confirmFreeOrder, { body: { token: linkTokens()[0] } })).status).toBe(200);
    expect(await orders()).toMatchObject([{ status: "paid", tickets: 4 }]);
    expect(await sold()).toBe(4);
  });

  describe("seated", () => {
    let map: SeatMapRecord;
    beforeEach(async () => {
      ({ event, map } = await seatedEvent(api, organiser, admin, {
        tiers: [{ id: "free", name: "Free seat", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 1 }],
        rows: [{ label: "A", tier: "free", seats: 6 }],
        overrides: { title: "Free Recital" },
      }));
    });
    const seated = (seatIds: string[]) => ({ seats: { mapVersion: map.version, seatIds }, buyerEmail: EMAIL });

    it("signed in: the same seats and order, not \"seats taken\"", async () => {
      const { token } = await signedIn();
      const first = await post(seated(["A1", "A2"]), { token });
      expect(first.status).toBe(201);
      const again = await post(seated(["A2", "A1"]), { token });
      expect(again.body).toEqual(first.body);
      expect(again.status).toBe(201);
      expect(again.headers.get("idempotent-replayed")).toBe("true");
      expect(await orders()).toHaveLength(1);
      const order = orderIdFromUrl(first.body.url);
      expect(await seatStates(api, event.eventId)).toMatchObject({ A1: `sold:${order}`, A2: `sold:${order}`, A3: "free" });
      expect(await emails()).toHaveLength(1);
    });

    it("guest: one pending order and one link; still the same answer once it's confirmed", async () => {
      const first = await post(seated(["A1"]));
      expect(first.status).toBe(202);
      expect((await post(seated(["A1"]))).body).toEqual(first.body);
      expect(await emails()).toHaveLength(1);
      expect(await orders()).toHaveLength(1);
      expect((await api.call(confirmFreeOrder, { body: { token: linkTokens()[0] } })).status).toBe(200);
      // The seat is the first request's own now: not "taken".
      const late = await post(seated(["A1"]));
      expect([late.status, late.body]).toEqual([202, first.body]);
      expect(await orders()).toHaveLength(1);
    });
  });
});

const attempts = () =>
  api.db.query<{ idempotency_key: string; status: string; free_answer: string | null; order_id: string | null }>(
    `select idempotency_key::text, status, free_answer, order_id from private.checkout_attempts order by created_at, idempotency_key`,
  );

const setPrice = (cents: number) =>
  api.db.query(`update public.ticket_types set price_cents = $2 where event_id = $1`, [event.eventId, cents]);

describe("what a repeat costs", () => {
  it("signed in: one use of the daily allowance, however often it's sent and from whichever connection", async () => {
    const { token, userId } = await signedIn();
    const first = await post(basket(), { token, ip: "203.0.113.7" });
    for (let i = 0; i < 12; i++) {
      const again = await post(basket(), { token, ip: `198.51.100.${i + 1}` });
      expect([again.status, again.body]).toEqual([201, first.body]);
    }
    const [row] = await api.db.query(`select hits from private.rate_limits where user_id = $1 and bucket = 'free_claims'`, [userId]);
    expect(row).toEqual({ hits: 1 });
  });

  it("guest: one use of the platform's allowance", async () => {
    await post(basket());
    await post(basket());
    expect(await api.db.query(`select hits from private.platform_rate_limits where bucket = 'free_order_confirmations'`)).toEqual([{ hits: 1 }]);
  });
});

describe("the same key for something else", () => {
  it("another basket, email, name or event: 422, as a paid checkout; nothing booked or sent", async () => {
    const { token } = await signedIn();
    const other = await publishedEvent(api, organiser, admin, { title: "Other Night", ticketTypes: FREE });
    for (const options of [{ token }, {}]) {
      const key = options.token ? KEY : OTHER_KEY;
      expect((await post(basket(), { ...options, key })).status).toBeLessThan(300);
      const before = await orders();
      for (const [body, on] of [
        [basket(2), event],
        [{ ...basket(), lineItems: [{ ticketTypeId: "kids", quantity: 1 }] }, event],
        [basket(1, { buyerEmail: "friend@example.com" }), event],
        [basket(1, { buyerName: "Mia Chen" }), event],
        [basket(), other],
      ] as const) {
        const res = await post(body, { ...options, key, on });
        expect([res.status, res.body.code]).toEqual([422, "idempotency_key_reused"]);
        expect(JSON.stringify(res.body)).not.toMatch(/ord_/);
      }
      expect(await orders()).toEqual(before);
    }
    expect(await emails()).toHaveLength(2); // the member's tickets and the guest's link
  });

  it("a key of a paid checkout: 422 for a free basket, and the other way round", async () => {
    const paid = await publishedEvent(api, organiser, admin, {
      title: "Paid Night",
      ticketTypes: [{ id: "ga", name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 5 }],
    });
    await enablePayouts(api, organiser.organiserId);
    const paidBasket = { lineItems: [{ ticketTypeId: "ga", quantity: 1 }], buyerEmail: EMAIL };
    expect((await post(paidBasket, { on: paid })).status).toBe(201);
    expect((await post(basket())).body.code).toBe("idempotency_key_reused");
    expect((await post(basket(), { key: OTHER_KEY })).status).toBe(202);
    expect((await post(paidBasket, { on: paid, key: OTHER_KEY })).body.code).toBe("idempotency_key_reused");
    expect(await orders()).toHaveLength(2);
  });
});

describe("a key never gives away someone's order", () => {
  it("a member's order goes only to their account: another member or nobody signed in gets a 409 that names nothing", async () => {
    const { token } = await signedIn();
    const first = await post(basket(), { token });
    const stranger = await api.signUp({ email: "stranger@example.com" });
    for (const options of [{ token: stranger.token }, {}, { token: "not-a-real-token" }]) {
      const res = await post(basket(), options);
      expect([res.status, res.body.code]).toEqual([409, "checkout_other_client"]);
      // Says what to do, and never blames the connection.
      expect(res.body.error).toBe(
        options.token === stranger.token
          ? "This booking was started from another account. Start a new booking."
          : "This booking was started while signed in. Sign in, then look in My tickets before booking again.",
      );
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(JSON.stringify(res.body)).not.toContain(orderIdFromUrl(first.body.url));
      expect(res.body).not.toHaveProperty("url");
    }
    expect(await orders()).toHaveLength(1);
    expect(await emails()).toHaveLength(1);
    // Theirs still answers.
    expect((await post(basket(), { token })).body).toEqual(first.body);
  });

  it("a guest's repeat says the same whether the address was sent a link or had used up its hour's", async () => {
    for (let i = 0; i < FREE_LIMITS.addressHourly.hits; i++) await post(basket(), { key: crypto.randomUUID() });
    const limited = await post(basket());
    const limitedAgain = await post(basket());
    const fresh = await post(basket(1, { buyerEmail: "new@example.com" }), { key: OTHER_KEY });
    const freshAgain = await post(basket(1, { buyerEmail: "new@example.com" }), { key: OTHER_KEY });
    expect(await orders()).toHaveLength(FREE_LIMITS.addressHourly.hits + 1);
    expect(seen(limited)).toEqual(seen(fresh));
    expect(seen(limitedAgain)).toEqual(seen(freshAgain));
    expect(limitedAgain.headers.get("idempotent-replayed")).toBe("true");
  });
});

describe("what is kept", () => {
  it("a free row keeps no trace of the connection", async () => {
    const { token } = await signedIn();
    await post(basket(), { token, ip: "203.0.113.7" });
    await post(basket(1, { buyerEmail: "new@example.com" }), { key: OTHER_KEY, ip: "203.0.113.7" });
    expect(await api.db.query(`select client_key from private.checkout_attempts`)).toEqual([{ client_key: null }, { client_key: null }]);
  });
});

describe("a flood of guest bookings with fresh keys", () => {
  const WIFI = "203.0.113.7";
  const book = (email: string, { ip = WIFI, key = crypto.randomUUID() as string } = {}) => post(basket(1, { buyerEmail: email }), { key, ip });
  /** Links on the connection's day, once everything deferred (the counting included) has run. */
  const linksCounted = async () => {
    await api.runDeferred();
    const [row] = await api.db.query<{ hits: number }>(`select hits from private.client_rate_limits where bucket = $1`, [FREE_LIMITS.perClient[0].bucket]);
    return row?.hits ?? 0;
  };
  const { hits: perAddress } = FREE_LIMITS.perClientAddress;
  const links = FREE_LIMITS.addressHourly.hits;

  it("for one address: a few rows from one connection, then 429; nobody else on it is held up", async () => {
    const results = [];
    for (let i = 0; i < perAddress + 15; i++) results.push(await book(EMAIL));
    expect(results.map((r) => r.status)).toEqual([...Array(perAddress).fill(202), ...Array(15).fill(429)]);
    expect(results.at(-1)?.body.code).toBe("client_rate_limited");
    expect(results.at(-1)?.headers.get("retry-after")).toBe("3600");
    expect(await attempts()).toHaveLength(perAddress);
    expect(await orders()).toHaveLength(links);
    // Another spelling of the same inbox is the same address.
    expect((await book(EMAIL.toUpperCase())).status).toBe(429);
    expect(await attempts()).toHaveLength(perAddress);

    // The venue's wifi: everyone else on it books, and only links sent have counted against it.
    for (let i = 0; i < 12; i++) expect((await book(`guest${i}@example.com`)).status).toBe(202);
    expect(await linksCounted()).toBe(links + 12);
    // The address's owner, on their own connection.
    expect((await book(EMAIL, { ip: "198.51.100.20" })).status).toBe(202);
  });

  it("all at once: never a row more", async () => {
    const results = await Promise.all(Array.from({ length: perAddress * 3 }, () => book(EMAIL)));
    expect(results.filter((r) => r.status === 202)).toHaveLength(perAddress);
    expect(results.filter((r) => r.status === 429)).toHaveLength(perAddress * 2);
    expect(await attempts()).toHaveLength(perAddress);
  });

  it("answers the same, repeats included, whether or not the address had used up its links before", async () => {
    for (let i = 0; i < links; i++) await book("used@example.com", { ip: "198.51.100.20" });
    const probe = async (email: string) => {
      const answers = [];
      const keys = Array.from({ length: perAddress + 2 }, () => crypto.randomUUID() as string);
      for (const key of keys) answers.push(seen(await book(email, { key })));
      for (const key of keys) answers.push(seen(await book(email, { key })));
      return answers;
    };
    expect(await probe("used@example.com")).toEqual(await probe("fresh@example.com"));
  });

  it("for many addresses: the site's hourly cap bounds the rows, and a refusal costs the connection nothing", async () => {
    const { hits: hourly } = FREE_LIMITS.platformHourly;
    const results = [];
    for (let i = 0; i < hourly + 5; i++) results.push(await book(`person${i}@example.com`));
    expect(results.map((r) => r.status)).toEqual([...Array(hourly).fill(202), ...Array(5).fill(503)]);
    expect(await attempts()).toHaveLength(hourly);
    expect(await linksCounted()).toBe(hourly);
  });

  it("the connection's count fails: the guest still gets their 202 and their one email, and it's logged without them", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const uncounted = new TestApi({
      async query(text, params, options) {
        if (text.includes("take_client_rate_limit(") && params?.includes(FREE_LIMITS.perClient[0].bucket))
          throw Object.assign(new Error(`count failed for ${WIFI}`), { code: "57014" });
        return api.db.query(text, params, options) as never;
      },
    });
    for (let i = 0; i < 2; i++) {
      const res = await uncounted.call(createCheckout, {
        params: { eventId: event.eventId },
        body: basket(),
        headers: { "idempotency-key": KEY, "x-forwarded-for": WIFI },
      });
      expect(res.status).toBe(202);
      await uncounted.runDeferred();
    }
    expect(uncounted.sendEmail).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0])).toContain("57014");
    expect(String(error.mock.calls[0])).not.toMatch(new RegExp(`${WIFI}|${EMAIL}`));
  });

  it("a link sent and an address with none left take as many database calls before the answer", async () => {
    let calls = 0;
    const counting = new TestApi({
      query(text, params, options) {
        calls += 1;
        return api.db.query(text, params, options) as never;
      },
    });
    const callsFor = async () => {
      calls = 0;
      const res = await counting.call(createCheckout, {
        params: { eventId: event.eventId },
        body: basket(),
        headers: { "idempotency-key": crypto.randomUUID(), "x-forwarded-for": WIFI },
      });
      expect(res.status).toBe(202);
      return calls;
    };
    const sent = await callsFor();
    for (let i = 1; i < links; i++) await callsFor();
    expect(await callsFor()).toBe(sent);
    expect(await orders()).toHaveLength(links);
  });

  it("a connection's day counts links sent, not repeats or used-up addresses; once spent, 429 and no row, but repeats still answer", async () => {
    const key = crypto.randomUUID();
    for (let i = 0; i < 4; i++) await book(EMAIL, { key });
    expect(await linksCounted()).toBe(1);
    for (let i = 0; i < links + 2; i++) await book(EMAIL);
    expect(await linksCounted()).toBe(links);

    const rows = (await attempts()).length;
    await api.db.query(`update private.client_rate_limits set hits = $1 where bucket = $2`, [FREE_LIMITS.perClient[0].hits, FREE_LIMITS.perClient[0].bucket]);
    for (const email of [EMAIL, "new@example.com"]) expect((await book(email)).status).toBe(429);
    expect(await attempts()).toHaveLength(rows);
    expect((await book(EMAIL, { key })).status).toBe(202);
  });
});

describe("a guest's link that was never sent", () => {
  /** An api whose database commits the booking, then loses the connection before answering. */
  function losingTheAnswer() {
    let lose = true;
    const db: TestApi["db"] = {
      async query(text, params, options) {
        const rows = await shared.query(text, params, options);
        if (lose && text.includes("request_free_order_once")) {
          lose = false;
          throw Object.assign(new Error("write CONNECTION_CLOSED"), { code: "CONNECTION_CLOSED" });
        }
        return rows as never;
      },
    };
    const shared = api.db;
    return db;
  }

  it("the booking was kept but its answer lost: the same key sends the link, once", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const lossy = new TestApi(losingTheAnswer());
    const failed = await lossy.call(createCheckout, { params: { eventId: event.eventId }, body: basket(2), headers: { "idempotency-key": KEY } });
    expect(failed.status).toBe(500);
    await lossy.runDeferred();
    expect(lossy.sendEmail).not.toHaveBeenCalled();
    expect(await orders()).toHaveLength(1);

    const again = await post(basket(2));
    expect([again.status, again.headers.get("idempotent-replayed")]).toEqual([202, "true"]);
    expect(await emails()).toEqual(["Confirm your free tickets: Neon Static"]);
    expect(api.sendEmail.mock.calls[0][0].to).toBe(EMAIL);
    expect(api.sendEmail.mock.calls[0][0].text).toContain("2 × RSVP");
    await post(basket(2));
    expect(await emails()).toHaveLength(1);

    expect((await api.call(confirmFreeOrder, { body: { token: linkTokens()[0] } })).status).toBe(200);
    expect(await orders()).toMatchObject([{ status: "paid", tickets: 2 }]);
    // Still one of the platform's links.
    expect(await api.db.query(`select hits from private.platform_rate_limits where bucket = 'free_order_confirmations'`)).toEqual([{ hits: 1 }]);
  });

  it("the server stopped before sending it: the same key sends it, its 24 hours counted from then; seats listed", async () => {
    const seatedOne = await seatedEvent(api, organiser, admin, {
      tiers: [{ id: "free", name: "Free seat", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 1 }],
      rows: [{ label: "A", tier: "free", seats: 6 }],
      overrides: { title: "Free Recital" },
    });
    const body = { seats: { mapVersion: seatedOne.map.version, seatIds: ["A3"] }, buyerEmail: EMAIL };
    await post(body, { on: seatedOne.event });
    api.deferred.length = 0;
    await api.db.query(`update public.orders set confirmation_expires_at = now() + interval '1 hour'`);
    await post(body, { on: seatedOne.event });
    expect(await emails()).toHaveLength(1);
    expect(api.sendEmail.mock.calls[0][0].text).toContain("Seats: Stalls · Row A · Seat 3");
    const [{ hours }] = await api.db.query<{ hours: number }>(
      `select (extract(epoch from confirmation_expires_at - now()) / 3600)::float8 as hours from public.orders`,
    );
    expect(hours).toBeGreaterThan(23.9);
    expect((await api.call(confirmFreeOrder, { body: { token: linkTokens()[0] } })).status).toBe(200);
  });

  it("a repeat while the first is about to send: one email, and its link works", async () => {
    const first = await post(basket());
    const again = await post(basket());
    expect(again.body).toEqual(first.body);
    expect(api.deferred.length).toBeGreaterThan(0);
    // Whichever sends first.
    api.deferred.reverse();
    expect(await emails()).toHaveLength(1);
    expect((await api.call(confirmFreeOrder, { body: { token: linkTokens()[0] } })).status).toBe(200);
  });

  it("repeats and sends all at once, again and again: always one email, and its link works", async () => {
    for (let round = 0; round < 5; round++) {
      const email = `fan${round}@example.com`;
      const key = crypto.randomUUID();
      const book = () => post(basket(1, { buyerEmail: email }), { key });
      const sendAll = () => Promise.all(api.deferred.splice(0).map((task) => task()));
      await book();
      await Promise.all([sendAll(), book(), book(), book()]);
      await Promise.all([sendAll(), book()]);
      await sendAll();
      const sent = api.sendEmail.mock.calls.filter(([message]) => message.to === email);
      expect(sent).toHaveLength(1);
      expect((await api.call(confirmFreeOrder, { body: { token: linkTokens().at(-1) } })).status).toBe(200);
      await sendAll();
    }
  });

  /** The api over a database that fails the first `times` claims of a link, after running them (`ran`) or before. */
  function failingClaims(times: number, ran: boolean) {
    const shared = api.db;
    let left = times;
    return new TestApi({
      async query(text, params, options) {
        const claiming = text.includes("claim_free_order_link") && left > 0;
        if (claiming) left -= 1;
        const rows = claiming && !ran ? [] : await shared.query(text, params, options);
        if (claiming) throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
        return rows as never;
      },
    });
  }
  const bookOn = (on: TestApi) =>
    on.call(createCheckout, { params: { eventId: event.eventId }, body: basket(), headers: { "idempotency-key": KEY } });

  it.each([
    ["never reached the database", false],
    ["was made, but its answer lost", true],
  ])("a claim that %s is tried again: one email, and its link works", async (_how, ran) => {
    const flaky = failingClaims(1, ran);
    expect((await bookOn(flaky)).status).toBe(202);
    await flaky.runDeferred();
    expect(flaky.sendEmail).toHaveBeenCalledTimes(1);
    await post(basket());
    expect(await emails()).toEqual([]);
    const [{ text }] = flaky.sendEmail.mock.calls[0];
    const token = /#token=([\w-]+)/.exec(text)?.[1];
    expect((await api.call(confirmFreeOrder, { body: { token } })).status).toBe(200);
  });

  it("claims that keep failing: logged without the address, nothing sent, and the same key can still send it", { timeout: 20_000 }, async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const down = failingClaims(Infinity, false);
    await bookOn(down);
    await down.runDeferred();
    expect(down.sendEmail).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0])).toContain("ECONNRESET");
    expect(String(error.mock.calls[0])).not.toContain(EMAIL);
    await post(basket());
    expect(await emails()).toHaveLength(1);
  });

  it("a link that was sent isn't sent again, nor its token replaced, even if it's repeated many times", async () => {
    await post(basket());
    expect(await emails()).toHaveLength(1);
    for (let i = 0; i < 3; i++) await post(basket());
    expect(await emails()).toHaveLength(1);
    expect((await api.call(confirmFreeOrder, { body: { token: linkTokens()[0] } })).status).toBe(200);
  });
});

describe("Supabase Auth can't be reached", () => {
  it("a repeat with a token: 503, not \"signed out\"; the same key then still gets the order", async () => {
    const { token } = await signedIn();
    const first = await post(basket(), { token });
    api.authDown = true;
    const res = await post(basket(), { token });
    expect([res.status, res.body.code]).toEqual([503, "auth_unavailable"]);
    expect(res.headers.get("retry-after")).toBe("2");
    expect(JSON.stringify(res.body)).not.toMatch(/ord_/);
    api.authDown = false;
    expect((await post(basket(), { token })).body).toEqual(first.body);
    expect(await orders()).toHaveLength(1);
  });

  it("a first try with a token: 503 and nothing booked or emailed; without a token, guests still book", async () => {
    const { token } = await signedIn();
    api.authDown = true;
    for (const key of [KEY, null]) expect((await post(basket(), { token, key })).status).toBe(503);
    expect([await orders(), await emails()]).toEqual([[], []]);
    expect((await post(basket())).status).toBe(202);
  });
});

it("the arguments the API looks for are the migration's own", async () => {
  for (const signature of FREE_KEY_FUNCTIONS) {
    expect(await api.db.query(`select to_regprocedure($1::text) is not null as found`, [signature])).toEqual([{ found: true }]);
  }
});

describe("two at once", () => {
  it("signed in: one order, and both get it, even for the last tickets", async () => {
    await api.db.query(`update public.ticket_types set quantity_available = 2 where event_id = $1`, [event.eventId]);
    const { token } = await signedIn();
    const results = await Promise.all([1, 2, 3, 4].map(() => post(basket(2), { token })));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect(new Set(results.map((r) => r.body.url)).size).toBe(1);
    expect(results.filter((r) => r.headers.get("idempotent-replayed") === null)).toHaveLength(1);
    expect(await orders()).toMatchObject([{ status: "paid", tickets: 2 }]);
    expect(await emails()).toHaveLength(1);
  });

  it("guest: one pending order and one link", async () => {
    const results = await Promise.all([1, 2, 3, 4].map(() => post(basket(2))));
    expect(results.map((r) => r.status)).toEqual([202, 202, 202, 202]);
    expect(await orders()).toHaveLength(1);
    expect(await emails()).toHaveLength(1);
  });

  it("seated: one order, and both get it", async () => {
    const seatedOne = await seatedEvent(api, organiser, admin, {
      tiers: [{ id: "free", name: "Free seat", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 1 }],
      rows: [{ label: "A", tier: "free", seats: 2 }],
      overrides: { title: "Free Recital" },
    });
    const { token } = await signedIn();
    const body = { seats: { mapVersion: seatedOne.map.version, seatIds: ["A1", "A2"] }, buyerEmail: EMAIL };
    const results = await Promise.all([1, 2, 3, 4].map(() => post(body, { token, on: seatedOne.event })));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect(new Set(results.map((r) => r.body.url)).size).toBe(1);
    expect(await orders()).toHaveLength(1);
  });

  // Two transactions open at once: needs a real Postgres (TEST_DATABASE_URL; CI has one).
  it.skipIf(!process.env.TEST_DATABASE_URL)("a paid checkout taking the key while the free order is being made: the order is undone, nothing is emailed", async () => {
    const { token } = await signedIn();
    const paid = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      let booking!: ReturnType<typeof post>;
      await paid.begin(async (tx) => {
        await tx`insert into private.checkout_attempts (event_id, idempotency_key, kind, fingerprint, status)
                 values (${event.eventId}, ${KEY}, 'ga', ${"a".repeat(64)}, 'failed')`;
        booking = post(basket(), { token });
        // Wait until the booking is blocked on this uncommitted row.
        await vi.waitFor(async () => {
          // Not on `tx`: a transaction sees pg_stat_activity as it first read it.
          const rows = await api.db.query(
            `select 1 from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock' and query like '%place_free_order_once%'`,
          );
          expect(rows).toHaveLength(1);
        }, 3000);
      });
      const res = await booking;
      expect([res.status, res.body.code]).toEqual([422, "idempotency_key_reused"]);
    } finally {
      await paid.end();
    }
    expect(await orders()).toEqual([]);
    expect(await sold()).toBe(0);
    expect(await emails()).toEqual([]);
  });
});

describe("a key whose first try booked nothing can be tried again", () => {
  it("sold out, then tickets again", async () => {
    const { token } = await signedIn();
    const stock = (n: number) => api.db.query(`update public.ticket_types set quantity_available = $2 where event_id = $1`, [event.eventId, n]);
    await api.db.query(`update public.ticket_types set quantity_available = 1, quantity_sold = 1 where event_id = $1`, [event.eventId]);
    expect((await post(basket(), { token })).status).toBe(409);
    expect(await attempts()).toEqual([]);
    await stock(5);
    expect((await post(basket(), { token })).status).toBe(201);
  });

  it("over the person's limit: refused each time, and nothing recorded for the key", async () => {
    const { token } = await signedIn();
    expect((await post(basket(4), { token, key: OTHER_KEY })).status).toBe(201);
    for (let i = 0; i < 2; i++) {
      const res = await post(basket(), { token });
      expect([res.status, res.body.error]).toEqual([409, expect.stringMatching(/already has them/)]);
    }
    expect((await attempts()).map((a) => a.idempotency_key)).toEqual([OTHER_KEY]);
  });

  it("the platform's link allowance used up: 503, then booked with the same key", async () => {
    await api.db.query(`insert into private.platform_rate_limits (bucket, window_started_at, hits) values ('free_order_confirmations', now(), $1)`, [
      FREE_LIMITS.platformHourly.hits,
    ]);
    expect((await post(basket())).status).toBe(503);
    await api.db.query(`delete from private.platform_rate_limits`);
    expect((await post(basket())).status).toBe(202);
    // Beside the admins' notice that the cap was reached.
    expect((await emails()).filter((subject) => subject.startsWith("Confirm your free tickets"))).toHaveLength(1);
  });

  it("a confirmation email that couldn't be sent: the same key sends a new link", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.sendEmail.mockRejectedValueOnce(new Error("no route"));
    expect((await post(basket())).status).toBe(202);
    await api.runDeferred();
    expect([await orders(), await attempts()]).toEqual([[], []]);
    const again = await post(basket());
    expect([again.status, again.headers.get("idempotent-replayed")]).toEqual([202, null]);
    await api.runDeferred();
    expect((await api.call(confirmFreeOrder, { body: { token: linkTokens().at(-1) } })).status).toBe(200);
  });
});

describe("a key used a while ago", () => {
  it("the order was refunded or is gone, or the link lapsed: 409, start again", async () => {
    const { token } = await signedIn();
    await post(basket(), { token });
    await post(basket(), { key: OTHER_KEY });
    await api.db.query(`update public.orders set status = 'refunded' where status = 'paid'`);
    const refunded = await post(basket(), { token });
    expect(refunded.body.code).toBe("checkout_completed");
    expect(refunded.body.error).toBe("This booking was cancelled, so it has no tickets. Book again if you still want tickets.");
    await api.db.query(`update private.checkout_attempts set order_id = 'ord_' || repeat('0', 32) where free_answer = 'placed'`);
    expect((await post(basket(), { token })).body.code).toBe("checkout_expired");
    await api.db.query(`update private.checkout_attempts set session_expires_at = now() where free_answer = 'confirmation_sent'`);
    expect((await post(basket(), { key: OTHER_KEY })).body.code).toBe("checkout_expired");
  });

  it("free when booked, priced since: the same key still gets the free order, never a payment", async () => {
    await enablePayouts(api, organiser.organiserId);
    const { token } = await signedIn();
    const first = await post(basket(), { token });
    await setPrice(3000);
    const again = await post(basket(), { token });
    expect([again.status, again.body]).toEqual([201, first.body]);
    expect(api.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("priced when started, free since: the same key is still that checkout; one that failed is over", async () => {
    await enablePayouts(api, organiser.organiserId);
    await setPrice(3000);
    const { token } = await signedIn();
    const paid = await post(basket(), { token });
    expect(paid.body.url).toMatch(/^\/checkout\/pay\?/);
    await setPrice(0);
    expect((await post(basket(), { token })).body.url).toBe(paid.body.url);
    await api.db.query(`update private.checkout_attempts set status = 'failed'`);
    expect((await post(basket(), { token })).body.code).toBe("checkout_expired");
    expect(await orders()).toHaveLength(1);
  });

  it("rows go with the other attempts after 2 days; a guest's order waiting on its link is left alone", async () => {
    await post(basket());
    await api.db.query(`update private.checkout_attempts set created_at = now() - interval '49 hours'`);
    await api.db.query(`select * from private.purge_operational_data()`);
    expect(await attempts()).toEqual([]);
    expect(await orders()).toMatchObject([{ status: "pending" }]);
  });
});

describe("without a key", () => {
  it("every request books, as before, and no attempt is recorded", async () => {
    const { token } = await signedIn();
    const [a, b] = [await post(basket(), { token, key: null }), await post(basket(), { token, key: null })];
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.url).not.toBe(b.body.url);
    expect((await post(basket(), { key: null })).headers.get("idempotent-replayed")).toBeNull();
    expect((await post(basket(), { key: null })).status).toBe(202);
    expect(await orders()).toHaveLength(4);
    expect(await attempts()).toEqual([]);
  });

  it("a malformed key is a 400 that books nothing", async () => {
    const res = await post(basket(), { key: "not-a-uuid" });
    expect([res.status, res.body.code]).toEqual([400, "invalid_idempotency_key"]);
    expect(await orders()).toEqual([]);
  });
});

describe("before 20261225000000_free_order_keys.sql is applied", () => {
  let shared: TestApi["db"];
  let old: Awaited<ReturnType<typeof createTestDb>>;

  beforeAll(async () => {
    old = await createTestDb();
    for (const sql of [
      `drop function private.place_free_order_once`,
      `drop function private.request_free_order_once`,
      `drop function if exists private.renew_free_order_link`,
      `drop function if exists private.claim_free_order_link`,
      `alter table private.checkout_attempts drop constraint checkout_attempts_free, drop column free_answer, drop column member_id, drop column if exists link_sent_at`,
    ])
      await old.db.query(sql);
  });

  beforeEach(async () => {
    shared = api.db;
    await old.reset();
    api = new TestApi(old.db);
    admin = await signUpAdmin(api);
    organiser = await approvedOrganiser(api, admin);
    event = await publishedEvent(api, organiser, admin, { ticketTypes: FREE });
  });

  afterEach(() => {
    api = new TestApi(shared);
  });

  it("free checkouts work as they did (the key is ignored), warning once; paid ones still replay", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { token } = await signedIn();
    const [a, b] = [await post(basket(), { token }), await post(basket(), { token })];
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.url).not.toBe(b.body.url);
    expect((await post(basket())).status).toBe(202);
    await api.runDeferred();
    expect((await api.call(confirmFreeOrder, { body: { token: linkTokens()[0] } })).status).toBe(200);
    expect(warn.mock.calls.flat().filter((line) => String(line).includes("20261225000000_free_order_keys.sql"))).toHaveLength(1);

    // A failed confirmation email still drops its order.
    await api.runDeferred();
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.sendEmail.mockRejectedValueOnce(new Error("no route"));
    await post(basket(1, { buyerEmail: "new@example.com" }));
    await api.runDeferred();
    expect((await orders()).map((o) => o.status)).toEqual(["paid", "paid", "paid"]);

    await enablePayouts(api, organiser.organiserId);
    await setPrice(3000);
    const paid = await post(basket(), { token });
    expect(paid.status).toBe(201);
    const again = await post(basket(), { token });
    expect([again.status, again.body.url, again.headers.get("idempotent-replayed")]).toEqual([200, paid.body.url, "true"]);
  });

  it("functions of the same names with other arguments don't count as the migration", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const names = ["place_free_order_once", "request_free_order_once"];
    for (const name of names) await old.db.query(`create function private.${name}(p_key uuid) returns text language sql as 'select null::text'`);
    try {
      const { token } = await signedIn();
      expect((await post(basket(), { token })).status).toBe(201);
      expect((await post(basket())).status).toBe(202);
    } finally {
      for (const name of names) await old.db.query(`drop function private.${name}(uuid)`);
    }
  });
});
