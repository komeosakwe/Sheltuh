import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  localTokenCheck,
  localTokenCheckEnabled,
  networkOnly,
  requireAdmin,
  requireVerifiedCaller,
  type Caller,
  type LocalVerifyAccessToken,
  type VerifyAccessToken,
} from "@/lib/server/auth";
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
  const setUp = (local: LocalTokenResult | Error) => {
    const network = vi.fn<VerifyAccessToken>(async () => networkCaller);
    const verifyLocally = vi.fn(async () => {
      if (local instanceof Error) throw local;
      return local;
    });
    return { check: localTokenCheck(verifyLocally, network), network, verifyLocally };
  };

  it("a valid token: the user id only, everything else fail-closed, without asking Supabase Auth", async () => {
    const { check, network } = setUp({ kind: "valid", claims: { sub: USER, adminRole: false } });
    expect(await check("t")).toEqual({ userId: USER, emailVerified: false, isAdmin: false });
    expect(network).not.toHaveBeenCalled();
  });

  it("an invalid token: null (401), without asking Supabase Auth", async () => {
    const { check, network } = setUp({ kind: "invalid" });
    expect(await check("t")).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it("a token that says admin, one it can't check, or a check that throws: Supabase Auth decides", async () => {
    for (const local of [
      { kind: "valid", claims: { sub: USER, adminRole: true } } as const,
      { kind: "unverifiable" } as const,
      new Error("boom"),
    ]) {
      const { check, network } = setUp(local);
      expect(await check("t")).toBe(networkCaller);
      expect(network).toHaveBeenCalledWith("t");
    }
  });

  it("is marked local, and the types keep it out of requireVerifiedCaller and requireAdmin", () => {
    const { check } = setUp({ kind: "invalid" });
    expect(check.local).toBe(true);
    expectTypeOf<LocalVerifyAccessToken>().not.toExtend<Parameters<typeof requireVerifiedCaller>[1]>();
    expectTypeOf<LocalVerifyAccessToken>().not.toExtend<Parameters<typeof requireAdmin>[1]>();
    expectTypeOf<VerifyAccessToken>().toExtend<Parameters<typeof requireAdmin>[1]>();
  });

  it("AUTH_LOCAL_TOKEN_CHECK=off: networkOnly asks Supabase Auth every time", async () => {
    expect(localTokenCheckEnabled({})).toBe(true);
    expect(localTokenCheckEnabled({ AUTH_LOCAL_TOKEN_CHECK: "1" })).toBe(true);
    expect(localTokenCheckEnabled({ AUTH_LOCAL_TOKEN_CHECK: " OFF " })).toBe(false);
    const network = vi.fn<VerifyAccessToken>(async () => networkCaller);
    expect(await networkOnly(network)("t")).toBe(networkCaller);
    expect(network).toHaveBeenCalledWith("t");
  });
});

/**
 * Every handler that opts in, by file. A new one is a decision (docs/architecture.md, "Local token checks"):
 * reads of the caller's own data only, needing nothing but the user id.
 */
const LOCAL_CHECK_USES: Record<string, number> = {
  "events.ts": 4, // listMyEvents, getMyEvent
  "external-going.ts": 2, // getMyExternalGoing
  "favourites.ts": 4, // listFavourites, listFavouriteIds
  "follows.ts": 7, // getFollow, listMyFollowing, listMyFollowingIds, listFollowingEvents
  "organiser-summary.ts": 2, // requireOrganiser: getMyEventsSummary, getMyOverview (and its doc comment)
  "organisers.ts": 2, // getMyOrganiser
  "profiles.ts": 4, // getMyProfile, getMyAvatar
};

function handlerFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? handlerFiles(path.join(dir, entry.name)) : entry.name.endsWith(".ts") ? [path.join(dir, entry.name)] : [],
  );
}

describe("which handlers opt in", () => {
  it("only the listed ones (the token is checked locally nowhere else)", () => {
    const root = path.resolve(import.meta.dirname, "../../lib/server/handlers");
    const found: Record<string, number> = {};
    for (const file of handlerFiles(root)) {
      const uses = readFileSync(file, "utf8").match(/verifyAccessTokenLocally/g)?.length ?? 0;
      if (uses > 0) found[path.relative(root, file)] = uses;
    }
    expect(found).toEqual(LOCAL_CHECK_USES);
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
    api.tokenChecks.network = 0;
    api.tokenChecks.local = 0;
  });

  const counted = async (handler: Handler<Record<string, string>>, token: string, options: { params?: Record<string, string>; body?: unknown; method?: string } = {}) => {
    api.tokenChecks.network = 0;
    api.tokenChecks.local = 0;
    const res = await api.call(handler, { token, ...options });
    return { status: res.status, ...api.tokenChecks };
  };

  // Each opted-in route, as a member (or the organiser): answered from a local check alone.
  const localRoutes = (): [string, Handler<Record<string, string>>, () => string, Record<string, string>?][] => [
    ["GET /favourites", listFavourites, () => member.token],
    ["GET /favourites/ids", listFavouriteIds, () => member.token],
    ["GET /me/following", listMyFollowing, () => member.token],
    ["GET /me/following/ids", listMyFollowingIds, () => member.token],
    ["GET /me/following/events", listFollowingEvents, () => member.token],
    ["GET /organisers/[id]/follow", getFollow as Handler<Record<string, string>>, () => member.token, { organiserId: organiser.organiserId }],
    ["GET /events/[id]/external-going/me", getMyExternalGoing as Handler<Record<string, string>>, () => member.token, { eventId }],
    ["GET /profiles/me", getMyProfile, () => member.token],
    ["GET /profiles/me/avatar", getMyAvatar, () => member.token],
    ["GET /organisers/me", getMyOrganiser, () => organiser.token],
    ["GET /organisers/me/events", listMyEvents, () => organiser.token],
    ["GET /organisers/me/events/[id]", getMyEvent as Handler<Record<string, string>>, () => organiser.token, { eventId }],
    ["GET /organisers/me/events/summary", getMyEventsSummary, () => organiser.token],
    ["GET /organisers/me/overview", getMyOverview, () => organiser.token],
  ];

  it("the opted-in routes check the token locally, and don't ask Supabase Auth", async () => {
    for (const [name, handler, token, params] of localRoutes()) {
      const result = await counted(handler, token(), { params });
      expect([name, result.network, result.local]).toEqual([name, 0, 1]);
      expect([name, result.status < 500 && result.status !== 401]).toEqual([name, true]);
    }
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
    const result = await counted(listFavourites, admin.token);
    expect(result).toEqual({ status: 200, network: 1, local: 0 });
  });

  it("with a shared-secret (HS256) project, or the keys unreachable, the opted-in routes ask Supabase Auth as before", async () => {
    api.localTokens = "unverifiable";
    for (const [name, handler, token, params] of localRoutes()) {
      const result = await counted(handler, token(), { params });
      expect([name, result.network, result.local]).toEqual([name, 1, 0]);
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
