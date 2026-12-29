import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  localTokenCheck,
  localTokenCheckEnabled,
  networkOnly,
  requireAdmin,
  requireCaller,
  requireVerifiedCaller,
  type Caller,
  type LocalCaller,
  type LocalVerifyAccessToken,
  type VerifyAccessToken,
} from "@/lib/server/auth";
import { requireApprovedOrganiser, requireEventOperator } from "@/lib/server/handlers/organiser-guard";
import { deleteMe, getAccountDeletion } from "@/lib/server/handlers/account-deletion";
import { adminListEvents, adminSummary } from "@/lib/server/handlers/admin";
import { getEventOrders } from "@/lib/server/handlers/event-orders";
import { getMyEvent, listMyEvents } from "@/lib/server/handlers/events";
import { getMyExternalGoing } from "@/lib/server/handlers/external-going";
import { listFavouriteIds, listFavourites, putFavourite } from "@/lib/server/handlers/favourites";
import { getFollow, listFollowingEvents, listMyFollowing, listMyFollowingIds, followOrganiser } from "@/lib/server/handlers/follows";
import { getMyGoing } from "@/lib/server/handlers/going";
import { getMyPlan, startProCheckout } from "@/lib/server/handlers/host-plan";
import { getMe } from "@/lib/server/handlers/me";
import { getUnreadCount } from "@/lib/server/handlers/messages";
import { listMyTickets } from "@/lib/server/handlers/my-tickets";
import { getMyEventsSummary, getMyOverview } from "@/lib/server/handlers/organiser-summary";
import { connectOnboard, getMyOrganiser } from "@/lib/server/handlers/organisers";
import { getPayoutAccount } from "@/lib/server/handlers/payout-account";
import { getMyPayouts } from "@/lib/server/handlers/payouts";
import { deleteMyProfile, getMyAvatar, getMyProfile, putMyProfile } from "@/lib/server/handlers/profiles";
import { acceptTicketOffer, getReceivedTicket, sendHeldTicket } from "@/lib/server/handlers/ticket-transfers";
import { putMyUsername } from "@/lib/server/handlers/usernames";
import type { LocalTokenResult } from "@/lib/server/local-token";
import type { Handler } from "@/lib/server/route";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// Which routes check a token locally (Deps.verifyAccessTokenLocally) and which still ask Supabase Auth
// (verifyAccessToken / checkAccessToken), and what the local check gives a route. docs/architecture.md,
// "Local token checks". The verifier itself: tests/server/local-token.test.ts.

const USER = "6f1d2c3b-4a59-4e6f-8a7b-9c0d1e2f3a4b";

describe("localTokenCheck", () => {
  const networkCaller: Caller = { userId: USER, email: "mia@example.com", emailVerified: true, isAdmin: true };
  const setUp = (local: LocalTokenResult | Error, fromNetwork: Caller | null = networkCaller) => {
    const network = vi.fn<VerifyAccessToken>(async () => fromNetwork);
    const verifyLocally = vi.fn(async () => {
      if (local instanceof Error) throw local;
      return local;
    });
    return { check: localTokenCheck(verifyLocally, network), network, verifyLocally };
  };

  it("a valid token: a LocalCaller (the user id only), without asking Supabase Auth", async () => {
    const { check, network } = setUp({ kind: "valid", claims: { sub: USER, adminRole: false } });
    expect(await check("t")).toEqual({ userId: USER, local: true });
    expect(network).not.toHaveBeenCalled();
  });

  it("an invalid token: null (401), without asking Supabase Auth", async () => {
    const { check, network } = setUp({ kind: "invalid" });
    expect(await check("t")).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it("a token that says admin, or one it can't check: Supabase Auth decides, and the answer is still a LocalCaller", async () => {
    for (const local of [{ kind: "valid", claims: { sub: USER, adminRole: true } } as const, { kind: "unverifiable" } as const]) {
      const { check, network } = setUp(local);
      expect(await check("t")).toEqual({ userId: USER, local: true });
      expect(network).toHaveBeenCalledWith("t");
    }
    const mfa = setUp({ kind: "unverifiable" }, { userId: USER, emailVerified: true, isAdmin: false, mfaRequired: true });
    expect(await mfa.check("t")).toEqual({ userId: USER, mfaRequired: true, local: true });
    expect(await setUp({ kind: "unverifiable" }, null).check("t")).toBeNull();
  });

  it("a check that throws: logged by error name only (never the token), then Supabase Auth decides", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { check, network } = setUp(new TypeError("secret-token-text"));
      expect(await check("eyJ.secret")).toEqual({ userId: USER, local: true });
      expect(network).toHaveBeenCalledWith("eyJ.secret");
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0])).toContain("TypeError");
      expect(String(warn.mock.calls[0])).not.toMatch(/secret/);
    } finally {
      warn.mockRestore();
    }
  });

  it("the types keep a LocalCaller, even spread into a new object, out of everything that takes a Caller", () => {
    expectTypeOf<LocalCaller>().not.toExtend<Caller>();
    // Spread into a new object with every Caller field: still not a Caller (`local: true` comes along).
    expectTypeOf<LocalCaller & { email: string; emailVerified: true; isAdmin: true }>().not.toExtend<Caller>();
    expectTypeOf<Omit<LocalCaller, never> & { emailVerified: boolean; isAdmin: boolean }>().not.toExtend<Caller>();
    expectTypeOf<LocalVerifyAccessToken>().not.toExtend<Parameters<typeof requireCaller>[1]>();
    expectTypeOf<LocalVerifyAccessToken>().not.toExtend<Parameters<typeof requireVerifiedCaller>[1]>();
    expectTypeOf<LocalVerifyAccessToken>().not.toExtend<Parameters<typeof requireAdmin>[1]>();
    expectTypeOf<LocalVerifyAccessToken>().not.toExtend<Parameters<typeof requireEventOperator>[1]["verifyAccessToken"]>();
    // The one shared read helper that takes either.
    expectTypeOf<LocalCaller>().toExtend<Parameters<typeof requireApprovedOrganiser>[1]>();
  });

  it("AUTH_LOCAL_TOKEN_CHECK: on only for on, 1, true or yes; networkOnly asks Supabase Auth every time", async () => {
    for (const value of ["on", "1", "true", "yes", " ON ", "True", "YES"]) {
      expect([value, localTokenCheckEnabled({ AUTH_LOCAL_TOKEN_CHECK: value })]).toEqual([value, true]);
    }
    for (const value of [undefined, "", "off", "0", "false", "no", "enabled", "onn"]) {
      expect([value, localTokenCheckEnabled({ AUTH_LOCAL_TOKEN_CHECK: value })]).toEqual([value, false]);
    }
    expect(localTokenCheckEnabled({})).toBe(false);
    const network = vi.fn<VerifyAccessToken>(async () => networkCaller);
    expect(await networkOnly(network)("t")).toEqual({ userId: USER, local: true });
    expect(network).toHaveBeenCalledWith("t");
  });
});

/**
 * Every top-level declaration under lib/server that uses the local check, comments aside: the handlers that opt in
 * (reads of the caller's own data, needing nothing but the user id), and where it's defined. A new one is a decision
 * (docs/architecture.md, "Local token checks").
 */
const LOCAL_CHECK_USES = [
  "auth.ts:requireLocalCaller",
  "deps.ts:Deps",
  "deps.ts:getDeps",
  "handlers/events.ts:getMyEvent",
  "handlers/events.ts:listMyEvents",
  "handlers/external-going.ts:getMyExternalGoing",
  "handlers/favourites.ts:listFavouriteIds",
  "handlers/favourites.ts:listFavourites",
  "handlers/follows.ts:getFollow",
  "handlers/follows.ts:listFollowingEvents",
  "handlers/follows.ts:listMyFollowing",
  "handlers/follows.ts:listMyFollowingIds",
  "handlers/organiser-summary.ts:getMyEventsSummary",
  "handlers/organiser-summary.ts:getMyOverview",
  "handlers/profiles.ts:getMyAvatar",
  "handlers/profiles.ts:getMyProfile",
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourceFiles(path.join(dir, entry.name))
      : /\.tsx?$/.test(entry.name)
        ? [path.join(dir, entry.name)]
        : [],
  );
}

/** Source without its comments (block, and line comments not inside a URL like https://). */
const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

const DECLARATION = /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|interface|type|enum)\s+([A-Za-z0-9_$]+)/gm;

describe("which code uses the local check", () => {
  it("only the listed declarations (handlers by name), anywhere in lib/server", () => {
    const root = path.resolve(import.meta.dirname, "../../lib/server");
    const found: string[] = [];
    for (const file of sourceFiles(root)) {
      const source = withoutComments(readFileSync(file, "utf8"));
      const starts = [...source.matchAll(DECLARATION)].map((m) => ({ name: m[1], at: m.index }));
      starts.forEach((decl, i) => {
        const body = source.slice(decl.at, starts[i + 1]?.at ?? source.length);
        if (/verifyAccessTokenLocally|requireLocalCaller\s*\(/.test(body)) {
          found.push(`${path.relative(root, file).split(path.sep).join("/")}:${decl.name}`);
        }
      });
      // Nothing outside a declaration (e.g. a top-level call) either; imports aside.
      const before = source.slice(0, starts[0]?.at ?? source.length).replace(/^import[\s\S]*?from\s+["'][^"']+["'];/gm, "");
      expect([file, /verifyAccessTokenLocally|requireLocalCaller/.test(before)]).toEqual([file, false]);
    }
    expect(found.sort()).toEqual([...LOCAL_CHECK_USES].sort());
  });
});

describe("routes", () => {
  let api: TestApi;
  let reset: () => Promise<void>;
  let admin: { token: string; userId: string };
  let organiser: { token: string; userId: string; organiserId: string };
  let member: { token: string; userId: string };
  let eventId: string;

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
    eventId = (await publishedEvent(api, organiser, admin)).eventId;
    member = await api.signUp();
    // Something for each read to find: a favourite, a follow, a profile with a photo.
    expect((await api.call(putFavourite, { token: member.token, params: { eventId }, method: "PUT" })).status).toBe(200);
    expect((await api.call(followOrganiser, { token: member.token, params: { organiserId: organiser.organiserId }, body: {} })).status).toBe(201);
    expect((await api.call(putMyProfile, { token: member.token, method: "PUT", body: { displayName: "Mia", adultConfirmed: true } })).status).toBe(200);
    await api.db.query(`insert into private.profile_avatars (user_id, image, thumb) values ($1, $2, $3)`, [
      member.userId,
      Buffer.from("full-photo"),
      Buffer.from("thumb"),
    ]);
    api.tokenChecks.network = 0;
    api.tokenChecks.local = 0;
  });

  const counted = async (
    handler: Handler<Record<string, string>>,
    token: string,
    options: { params?: Record<string, string>; body?: unknown; method?: string } = {},
  ) => {
    api.tokenChecks.network = 0;
    api.tokenChecks.local = 0;
    const res = await api.call(handler, { token, ...options });
    return { status: res.status, ...api.tokenChecks };
  };

  // Each opted-in route, as a member (or the organiser), and what it answers: answered from a local check alone.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- response JSON, as TestApi.call returns it
  type Expectation = (body: any) => void;
  const localRoutes = (): [string, Handler<Record<string, string>>, () => string, Record<string, string> | undefined, Expectation][] => [
    ["GET /favourites", listFavourites, () => member.token, undefined, (b) => expect(b.items.map((e: { eventId: string }) => e.eventId)).toEqual([eventId])],
    ["GET /favourites/ids", listFavouriteIds, () => member.token, undefined, (b) => expect(b).toEqual({ eventIds: [eventId] })],
    ["GET /me/following", listMyFollowing, () => member.token, undefined, (b) => expect(b.items).toMatchObject([{ organiserId: organiser.organiserId }])],
    ["GET /me/following/ids", listMyFollowingIds, () => member.token, undefined, (b) => expect(b).toEqual({ organiserIds: [organiser.organiserId] })],
    ["GET /me/following/events", listFollowingEvents, () => member.token, undefined, (b) => expect(b.items.map((e: { eventId: string }) => e.eventId)).toEqual([eventId])],
    ["GET /organisers/[id]/follow", getFollow as Handler<Record<string, string>>, () => member.token, { organiserId: organiser.organiserId }, (b) => expect(b).toMatchObject({ following: true })],
    ["GET /events/[id]/external-going/me", getMyExternalGoing as Handler<Record<string, string>>, () => member.token, { eventId }, (b) => expect(b).toEqual({ going: false, open: false })],
    ["GET /profiles/me", getMyProfile, () => member.token, undefined, (b) => expect(b).toMatchObject({ displayName: "Mia" })],
    ["GET /organisers/me/events", listMyEvents, () => organiser.token, undefined, (b) => expect(b.items.map((e: { eventId: string }) => e.eventId)).toEqual([eventId])],
    ["GET /organisers/me/events/[id]", getMyEvent as Handler<Record<string, string>>, () => organiser.token, { eventId }, (b) => expect(b).toMatchObject({ eventId, status: "published" })],
    ["GET /organisers/me/events/summary", getMyEventsSummary, () => organiser.token, undefined, (b) => expect(JSON.stringify(b)).toContain(eventId)],
    ["GET /organisers/me/overview", getMyOverview, () => organiser.token, undefined, (b) => expect(b).toHaveProperty("thisWeek")],
  ];

  it("the opted-in routes answer from a local check, without asking Supabase Auth", async () => {
    for (const [name, handler, token, params, expectBody] of localRoutes()) {
      api.tokenChecks.network = 0;
      api.tokenChecks.local = 0;
      const res = await api.call(handler, { token: token(), params });
      expect([name, res.status, api.tokenChecks.network, api.tokenChecks.local]).toEqual([name, 200, 0, 1]);
      expectBody(res.body);
    }
    // The photo (a binary answer).
    api.tokenChecks.network = 0;
    api.tokenChecks.local = 0;
    const photo = await api.callRaw(getMyAvatar, { headers: { authorization: `Bearer ${member.token}` } });
    expect(photo.status).toBe(200);
    expect(Buffer.from(await photo.arrayBuffer()).toString()).toBe("full-photo");
    expect(api.tokenChecks).toEqual({ network: 0, local: 1 });
  });

  it("an opted-in route still refuses a missing or invalid token (401) without asking Supabase Auth", async () => {
    for (const token of [undefined, "token-not-issued"]) {
      api.tokenChecks.network = 0;
      const res = await api.call(listFavourites, { token });
      expect(res.status).toBe(401);
      expect(api.tokenChecks.network).toBe(0);
    }
  });

  it("an admin's token on an opted-in route is checked by Supabase Auth (the admin role is only Auth's to say)", async () => {
    const result = await counted(listFavouriteIds, admin.token);
    expect(result).toEqual({ status: 200, network: 1, local: 0 });
  });

  it("with a shared-secret (HS256) project, or the keys unreachable, the opted-in routes ask Supabase Auth as before", async () => {
    api.localTokens = "unverifiable";
    for (const [name, handler, token, params] of localRoutes()) {
      const result = await counted(handler, token(), { params });
      expect([name, result.status, result.network, result.local]).toEqual([name, 200, 1, 0]);
    }
    // And Supabase Auth's refusal is the answer.
    api.authDown = true;
    expect((await api.call(listFavourites, { token: member.token })).status).toBe(401);
  });

  it("Supabase Auth down: an opted-in route still answers from the local check", async () => {
    api.authDown = true;
    expect((await api.call(listFavourites, { token: member.token })).status).toBe(200);
  });

  it("the documented gap: a deleted account's unexpired token still reads (its own, now empty) data locally, and nothing else", async () => {
    await api.call(putFavourite, { token: member.token, params: { eventId }, method: "PUT" });
    await api.db.query(`delete from auth.users where id = $1`, [member.userId]);
    // Locally the token is still valid until it expires: the account's data went with it.
    const list = await api.call(listFavourites, { token: member.token });
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([]);
    expect((await api.call(getMyProfile, { token: member.token })).status).toBe(404);
    // Every other route asks Supabase Auth, which no longer knows the account.
    expect((await api.call(putFavourite, { token: member.token, params: { eventId }, method: "PUT" })).status).toBe(401);
    expect((await api.call(getMe, { token: member.token })).status).toBe(401);
  });

  // Checkout: a paid one takes no token at all; a free one's buyer is checked with checkAccessToken (free-orders.ts
  // checkoutCaller), and the allowlist above keeps orders/ and free-orders.ts off the local check.
  it("sensitive routes ask Supabase Auth: admin, account and deletion, payments and payouts, transfers, and writes", async () => {
    const transferId = "00000000-0000-4000-8000-000000000001";
    const routes: [string, Handler<Record<string, string>>, () => string, { params?: Record<string, string>; body?: unknown; method?: string }?][] = [
      ["GET /admin/summary", adminSummary, () => admin.token],
      ["GET /organisers/me (payout state)", getMyOrganiser, () => organiser.token],
      ["GET /admin/events", adminListEvents, () => admin.token],
      ["GET /me", getMe, () => member.token],
      ["GET /me/account-deletion", getAccountDeletion, () => member.token],
      ["DELETE /me", deleteMe, () => member.token, { method: "DELETE", body: { confirm: "DELETE" } }],
      ["GET /me/tickets", listMyTickets, () => member.token],
      ["PUT /me/username", putMyUsername, () => member.token, { method: "PUT", body: { username: "mia_local" } }],
      ["PUT /profiles/me", putMyProfile, () => member.token, { method: "PUT", body: { displayName: "Mia", adultConfirmed: true } }],
      ["DELETE /profiles/me", deleteMyProfile, () => member.token, { method: "DELETE" }],
      ["POST /organisers/me/connect/onboard", connectOnboard, () => organiser.token, { body: {} }],
      ["GET /organisers/me/payout-account", getPayoutAccount, () => organiser.token],
      ["GET /organisers/me/payouts", getMyPayouts, () => organiser.token],
      ["GET /organisers/me/plan", getMyPlan, () => organiser.token],
      ["POST /organisers/me/plan/checkout", startProCheckout, () => organiser.token, { body: {} }],
      ["GET /organisers/me/events/[id]/orders", getEventOrders as Handler<Record<string, string>>, () => organiser.token, { params: { eventId } }],
      ["POST /ticket-transfers/accept", acceptTicketOffer, () => member.token, { body: { token: "x".repeat(43) } }],
      ["GET /me/received-tickets/[id]", getReceivedTicket as Handler<Record<string, string>>, () => member.token, { params: { transferId } }],
      ["POST /me/received-tickets/[id]/ticket-transfers", sendHeldTicket as Handler<Record<string, string>>, () => member.token, { params: { transferId }, body: {} }],
      ["PUT /events/[id]/favourite", putFavourite as Handler<Record<string, string>>, () => member.token, { params: { eventId }, method: "PUT" }],
      ["POST /organisers/[id]/follow", followOrganiser as Handler<Record<string, string>>, () => member.token, { params: { organiserId: organiser.organiserId }, body: {} }],
      ["GET /events/[id]/going/me", getMyGoing as Handler<Record<string, string>>, () => member.token, { params: { eventId } }],
      ["GET /conversations/unread", getUnreadCount, () => member.token],
    ];
    for (const [name, handler, token, options] of routes) {
      const result = await counted(handler, token(), options);
      expect([name, result.local]).toEqual([name, 0]);
      expect([name, result.network >= 1]).toEqual([name, true]);
    }
  });
});
