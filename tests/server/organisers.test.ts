import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { adminApproveOrganiser, adminListOrganisers, adminRejectOrganiser } from "@/lib/server/handlers/admin";
import {
  applyAsOrganiser,
  connectOnboard,
  connectRefresh,
  getMyOrganiser,
  resubmitOrganiser,
} from "@/lib/server/handlers/organisers";
import { HttpError } from "@/lib/server/http";
import { TestApi } from "./helpers/api";
import { application, approvedOrganiser, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

let api: TestApi;
let reset: () => Promise<void>;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
});

describe("authentication", () => {
  it("rejects a request with no token, or an unrecognised one, with 401", async () => {
    expect((await api.call(getMyOrganiser)).status).toBe(401);
    expect((await api.call(getMyOrganiser, { token: "forged" })).status).toBe(401);
  });

  it("admin routes return 401 when signed out and 403 for a signed-in non-admin", async () => {
    expect((await api.call(adminListOrganisers)).status).toBe(401);
    const user = await api.signUp();
    const res = await api.call(adminListOrganisers, { token: user.token });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/admin/i);
  });
});

describe("organiser display names", () => {
  // The name appears in the emails Sheltüh sends for the organiser (lib/server/profile-input.ts, checkOrganiserDisplayName).
  it.each([
    ["Sheltüh Support"],
    ["Sheltuh Support"],
    ["SHELTÜH"],
    ["Ѕheltüh Events"], // a Cyrillic S
    ["Sheltüh Team"],
    ["Official Admin"],
    ["Platform Moderator"],
    ["Static\u200B Collective"], // zero-width space
    ["Static\u202E Collective"], // right-to-left override
    ["Static\nCollective"],
    ["Static\u2028Collective"],
    ["Static\u00AD Collective"], // soft hyphen
    ["Static\u2800Collective"], // blank Braille pattern
  ])("an application named %j is refused", async (displayName) => {
    const user = await api.signUp();
    const res = await api.call(applyAsOrganiser, { token: user.token, body: { ...application, displayName } });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fieldErrors)).toEqual(["displayName"]);
    expect(await api.db.query(`select 1 from public.organisers`)).toEqual([]);
  });

  it("says which rule: reserved, or invisible characters", async () => {
    const user = await api.signUp();
    const reserved = await api.call(applyAsOrganiser, { token: user.token, body: { ...application, displayName: "Sheltüh Support" } });
    expect(reserved.body.fieldErrors.displayName).toBe("That name is reserved. Choose another.");
    const hidden = await api.call(applyAsOrganiser, { token: user.token, body: { ...application, displayName: "Static\u200B Collective" } });
    expect(hidden.body.fieldErrors.displayName).toBe("Names can't contain invisible or control characters.");
  });

  it("ordinary names, accents, punctuation and long names are fine; a resubmission is held to the same rules", async () => {
    for (const displayName of ["Café Ünder", "100% Fun_Times", "Static Collective Pty. Ltd. (Melbourne) — Live Music & Art Nights", "Shelter Presents"]) {
      const user = await api.signUp();
      const res = await api.call(applyAsOrganiser, { token: user.token, body: { ...application, displayName } });
      expect(res.status, displayName).toBe(201);
    }
    const user = await api.signUp();
    await api.call(applyAsOrganiser, { token: user.token, body: application });
    const admin = await signUpAdmin(api);
    const [{ id }] = await api.db.query<{ id: string }>(`select id from public.organisers where owner_user_id = $1`, [user.userId]);
    await api.call(adminRejectOrganiser, { token: admin.token, params: { organiserId: id }, body: { reason: "Need a portfolio link" } });
    const res = await api.call(resubmitOrganiser, {
      token: user.token,
      body: { ...application, displayName: "Sheltüh Support" },
      method: "PATCH",
    });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fieldErrors)).toEqual(["displayName"]);
  });
});

describe("organiser applications", () => {
  it("creates a pending application owned by the caller", async () => {
    const user = await api.signUp();
    expect((await api.call(getMyOrganiser, { token: user.token })).status).toBe(404);

    const res = await api.call(applyAsOrganiser, { token: user.token, body: application });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ...application, status: "pending", ownerUserId: user.userId, payoutsEnabled: false });

    const mine = await api.call(getMyOrganiser, { token: user.token });
    expect(mine.body.organiserId).toBe(res.body.organiserId);
  });

  it("returns field errors for an invalid application", async () => {
    const user = await api.signUp();
    const res = await api.call(applyAsOrganiser, {
      token: user.token,
      body: { ...application, contactEmail: "nope", categories: ["karaoke"], websiteUrl: "ftp://x" },
    });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fieldErrors).sort()).toEqual(["categories", "contactEmail", "websiteUrl"]);
  });

  it("allows only one application per account", async () => {
    const user = await api.signUp();
    await api.call(applyAsOrganiser, { token: user.token, body: application });
    const again = await api.call(applyAsOrganiser, { token: user.token, body: application });
    expect(again.status).toBe(409);
  });

  it("lets a rejected applicant edit and resubmit, clearing the old decision", async () => {
    const admin = await signUpAdmin(api);
    const user = await api.signUp();
    const applied = await api.call(applyAsOrganiser, { token: user.token, body: application });

    const earlyResubmit = await api.call(resubmitOrganiser, { token: user.token, body: application, method: "PATCH" });
    expect(earlyResubmit.status).toBe(409);

    await api.call(adminRejectOrganiser, {
      token: admin.token,
      params: { organiserId: applied.body.organiserId },
      body: { reason: "Need a portfolio link" },
    });
    const rejected = await api.call(getMyOrganiser, { token: user.token });
    expect(rejected.body).toMatchObject({ status: "rejected", rejectionReason: "Need a portfolio link" });
    // The applicant never sees which admin reviewed them.
    expect(rejected.body.reviewedBy).toBeUndefined();

    const res = await api.call(resubmitOrganiser, {
      token: user.token,
      body: { ...application, displayName: "Static Collective Inc." },
      method: "PATCH",
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "pending", displayName: "Static Collective Inc." });
    expect(res.body.rejectionReason).toBeUndefined();
    expect(res.body.reviewedAt).toBeUndefined();
  });
});

describe("admin review of applications", () => {
  it("approves a pending application exactly once", async () => {
    const admin = await signUpAdmin(api);
    const user = await api.signUp();
    const applied = await api.call(applyAsOrganiser, { token: user.token, body: application });
    const params = { organiserId: applied.body.organiserId };

    const first = await api.call(adminApproveOrganiser, { token: admin.token, params, method: "POST" });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: "approved", reviewedBy: admin.userId });
    expect(first.body.reviewedAt).toBeTruthy();

    // A second admin clicking approve on a stale queue gets a conflict, not a second decision.
    const second = await api.call(adminApproveOrganiser, { token: admin.token, params, method: "POST" });
    expect(second.status).toBe(409);
  });

  it("requires a reason to reject", async () => {
    const admin = await signUpAdmin(api);
    const user = await api.signUp();
    const applied = await api.call(applyAsOrganiser, { token: user.token, body: application });
    const res = await api.call(adminRejectOrganiser, {
      token: admin.token,
      params: { organiserId: applied.body.organiserId },
      body: { reason: "  " },
    });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors.reason).toBeTruthy();
  });

  it("a non-admin can't approve their own application", async () => {
    const user = await api.signUp();
    const applied = await api.call(applyAsOrganiser, { token: user.token, body: application });
    const res = await api.call(adminApproveOrganiser, {
      token: user.token,
      params: { organiserId: applied.body.organiserId },
      method: "POST",
    });
    expect(res.status).toBe(403);
    expect((await api.call(getMyOrganiser, { token: user.token })).body.status).toBe("pending");
  });

  it("returns 409 for an id that doesn't exist or isn't a uuid", async () => {
    const admin = await signUpAdmin(api);
    for (const organiserId of [crypto.randomUUID(), "not-a-uuid"]) {
      const res = await api.call(adminApproveOrganiser, { token: admin.token, params: { organiserId }, method: "POST" });
      expect(res.status).toBe(409);
    }
  });

  it("lists applications by status, paginated", async () => {
    const admin = await signUpAdmin(api);
    for (let i = 0; i < 3; i += 1) {
      const user = await api.signUp();
      await api.call(applyAsOrganiser, { token: user.token, body: { ...application, displayName: `Org ${i}` } });
    }
    const page1 = await api.call(adminListOrganisers, { token: admin.token, query: { status: "pending", limit: "2" } });
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.nextCursor).toBeTruthy();
    const page2 = await api.call(adminListOrganisers, {
      token: admin.token,
      query: { status: "pending", limit: "2", cursor: page1.body.nextCursor },
    });
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.nextCursor).toBeUndefined();

    const approved = await api.call(adminListOrganisers, { token: admin.token, query: { status: "approved" } });
    expect(approved.body.items).toEqual([]);
    expect((await api.call(adminListOrganisers, { token: admin.token, query: { status: "bogus" } })).status).toBe(400);
    expect((await api.call(adminListOrganisers, { token: admin.token, query: { cursor: "%%%" } })).status).toBe(400);
  });
});

describe("GET /admin/organisers?q (admin search)", () => {
  let admin: { token: string };

  async function search(q: string, extra: Record<string, string> = {}) {
    const res = await api.call(adminListOrganisers, { token: admin.token, query: { status: "approved", q, ...extra } });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    return (res.body.items as { displayName: string }[]).map((o) => o.displayName).sort();
  }

  beforeEach(async () => {
    admin = await signUpAdmin(api);
    await approvedOrganiser(api, admin, { displayName: "Néon Presents", contactEmail: "events@sheltuh.example" });
    await approvedOrganiser(api, admin, {
      displayName: "Static Collective",
      contactEmail: "bookings@warehouse.example",
      instagramHandle: "static.gigs",
      xHandle: "StaticGigs",
    });
    await approvedOrganiser(api, admin, { displayName: "100% Fun_Times", contactEmail: "hi@fun.example", tiktokHandle: "funtimes" });
    await approvedOrganiser(api, admin, { displayName: "Café Ünder", contactEmail: "cafe@under.example", facebookPage: "cafe.under" });
  });

  it("matches name, contact email and handles, ignoring case and accents", async () => {
    expect(await search("NEON")).toEqual(["Néon Presents"]);
    expect(await search("néon")).toEqual(["Néon Presents"]);
    expect(await search("cafe under")).toEqual(["Café Ünder"]);
    expect(await search("CAFÉ")).toEqual(["Café Ünder"]);
    expect(await search("warehouse.example")).toEqual(["Static Collective"]);
    expect(await search("static.GIGS")).toEqual(["Static Collective"]); // Instagram
    expect(await search("@staticgigs")).toEqual(["Static Collective"]); // X, with the "@"
    expect(await search("@funtimes")).toEqual(["100% Fun_Times"]); // TikTok
    expect(await search("cafe.under")).toEqual(["Café Ünder"]); // Facebook page
    // Fullwidth letters fold to ASCII (NFKD).
    expect(await search("ＳＴＡＴＩＣ")).toEqual(["Static Collective"]);
  });

  it("treats LIKE wildcards literally and ignores a blank query", async () => {
    expect(await search("100%")).toEqual(["100% Fun_Times"]);
    expect(await search("%")).toEqual(["100% Fun_Times"]);
    // "_" would match any one character: "c_fe" would find "Café", "un_er" "Ünder".
    expect(await search("c_fe")).toEqual([]);
    expect(await search("un_er")).toEqual([]);
    expect(await search("fun_")).toEqual(["100% Fun_Times"]);
    expect(await search("\\")).toEqual([]);
    expect(await search("nobody")).toEqual([]);
    expect(await search("   ")).toHaveLength(4);
    // A bare "@" is still text: every contact email has one.
    expect(await search("@")).toHaveLength(4);
  });

  it("only searches the status asked for", async () => {
    const user = await api.signUp();
    await api.call(applyAsOrganiser, { token: user.token, body: { ...application, displayName: "Neon Pending" } });
    expect(await search("neon")).toEqual(["Néon Presents"]);
    const pending = await api.call(adminListOrganisers, { token: admin.token, query: { status: "pending", q: "neon" } });
    expect(pending.body.items.map((o: { displayName: string }) => o.displayName)).toEqual(["Neon Pending"]);
  });

  it("pages the matches, at most 50 a page, so an organiser past any first page is reachable", async () => {
    for (let i = 0; i < 52; i += 1) {
      await approvedOrganiser(api, admin, { displayName: `Bulk Organiser ${String(i).padStart(2, "0")}` });
    }
    const first = await api.call(adminListOrganisers, { token: admin.token, query: { status: "approved", limit: "500" } });
    expect(first.body.items).toHaveLength(50);
    expect(first.body.nextCursor).toBeTruthy();
    // The oldest organiser isn't on the first page of everyone, but a search finds it.
    expect(first.body.items.map((o: { displayName: string }) => o.displayName)).not.toContain("Néon Presents");
    expect(await search("presents")).toEqual(["Néon Presents"]);

    const bulk1 = await api.call(adminListOrganisers, { token: admin.token, query: { status: "approved", q: "bulk", limit: "50" } });
    expect(bulk1.body.items).toHaveLength(50);
    const bulk2 = await api.call(adminListOrganisers, {
      token: admin.token,
      query: { status: "approved", q: "bulk", limit: "50", cursor: bulk1.body.nextCursor },
    });
    expect(bulk2.body.items).toHaveLength(2);
    expect(bulk2.body.nextCursor).toBeUndefined();
  });

  it("is admin only", async () => {
    const user = await api.signUp();
    expect((await api.call(adminListOrganisers, { query: { status: "approved", q: "x" } })).status).toBe(401);
    expect((await api.call(adminListOrganisers, { token: user.token, query: { status: "approved", q: "x" } })).status).toBe(403);
  });
});

/**
 * Holds every call to the fake Stripe's accounts.create until `count` of them
 * have arrived, so requests "at once" have all read the organiser (no account
 * yet) before any of them stores one, whatever the driver's timing.
 */
function untilAllArrive(count: number) {
  let arrived = 0;
  let open = () => {};
  const all = new Promise<void>((resolve) => (open = resolve));
  return async () => {
    arrived += 1;
    if (arrived >= count) open();
    await all;
  };
}

describe("Stripe Connect onboarding", () => {
  it("requires an approved organiser", async () => {
    const user = await api.signUp();
    await api.call(applyAsOrganiser, { token: user.token, body: application });
    expect((await api.call(connectOnboard, { token: user.token, method: "POST" })).status).toBe(403);
  });

  it("creates the Express account once and reuses it for later links", async () => {
    const admin = await signUpAdmin(api);
    const organiser = await approvedOrganiser(api, admin);

    const first = await api.call(connectOnboard, { token: organiser.token, method: "POST" });
    expect(first.status).toBe(200);
    expect(first.body.url).toBe("https://connect.stripe.test/onboard");
    await api.call(connectOnboard, { token: organiser.token, method: "POST" });

    expect(api.stripe.accounts.create).toHaveBeenCalledTimes(1);
    expect(api.stripe.accounts.create).toHaveBeenCalledWith(
      expect.objectContaining({
        controller: {
          stripe_dashboard: { type: "express" },
          requirement_collection: "stripe",
          fees: { payer: "application" },
          losses: { payments: "application" },
        },
        country: "AU",
        email: application.contactEmail,
      }),
      { idempotencyKey: expect.stringMatching(new RegExp(`^connect-account-${organiser.organiserId}-[0-9a-f]{16}$`)) },
    );
    expect(api.stripe.accountLinks.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ account: "acct_test_1", return_url: "https://sheltuh.test/dashboard/payouts?connected=1" }),
    );
  });

  it("answers a Stripe refusal with a short 502 that carries none of Stripe's wording, and saves nothing", async () => {
    const admin = await signUpAdmin(api);
    const organiser = await approvedOrganiser(api, admin);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const stripeMessage = "Please complete your platform profile before creating connected accounts (acct_platform_123).";
    api.stripe.accounts.create.mockRejectedValueOnce(
      Object.assign(new Error(stripeMessage), { type: "StripeInvalidRequestError", code: "platform_profile_incomplete", statusCode: 400 }),
    );
    const res = await api.call(connectOnboard, { token: organiser.token, method: "POST" });
    expect(res.status).toBe(502);
    expect(res.body.error).toBe("Payouts setup isn't available right now. Try again in a moment.");
    expect(JSON.stringify(res.body)).not.toMatch(/platform profile|connected accounts|acct_platform_123|StripeInvalidRequestError/);
    expect((await api.call(getMyOrganiser, { token: organiser.token })).body.stripeAccountId).toBeFalsy();
    // The detail stays on the server: Stripe's error type and code, and its message.
    expect(errors).toHaveBeenCalledWith(
      "Stripe Connect onboarding refused (StripeInvalidRequestError/platform_profile_incomplete/400):",
      stripeMessage,
    );

    // The onboarding link's refusal reads the same.
    api.stripe.accountLinks.create.mockRejectedValueOnce(
      Object.assign(new Error("You requested an account link for an account that is not connected to your platform."), {
        type: "StripeInvalidRequestError",
      }),
    );
    const link = await api.call(connectOnboard, { token: organiser.token, method: "POST" });
    expect(link.status).toBe(502);
    expect(link.body.error).toBe("Payouts setup isn't available right now. Try again in a moment.");
    expect(JSON.stringify(link.body)).not.toMatch(/account link|not connected/);

    // Anything that isn't a Stripe API error stays a plain 500.
    await api.db.query(`update public.organisers set stripe_account_id = null where id = $1`, [organiser.organiserId]);
    api.stripe.accounts.create.mockRejectedValueOnce(new Error("socket hang up"));
    const other = await api.call(connectOnboard, { token: organiser.token, method: "POST" });
    expect(other.status).toBe(500);
    expect(other.body.error).toBe("Something went wrong.");
    errors.mockRestore();
  });

  it("keeps Stripe's error as the 502's cause, for error tracking", async () => {
    const admin = await signUpAdmin(api);
    const organiser = await approvedOrganiser(api, admin);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const refusal = Object.assign(new Error("Invalid URL: business_profile[url]"), { type: "StripeInvalidRequestError" });
    api.stripe.accounts.create.mockRejectedValueOnce(refusal);
    const thrown = await connectOnboard(
      new Request("https://sheltuh.test/api/organisers/me/connect/onboard", {
        method: "POST",
        headers: { authorization: `Bearer ${organiser.token}` },
      }),
      {},
      api.deps,
    ).catch((err: unknown) => err);
    expect(thrown).toBeInstanceOf(HttpError);
    expect((thrown as HttpError).statusCode).toBe(502);
    expect((thrown as HttpError).message).not.toContain("business_profile");
    expect((thrown as HttpError).cause).toBe(refusal);
    errors.mockRestore();
  });

  it("two requests at once send Stripe one idempotency key and end with the one stored account", async () => {
    const admin = await signUpAdmin(api);
    const organiser = await approvedOrganiser(api, admin);
    // As Stripe: one account per idempotency key, whoever asks.
    const byKey = new Map<string, string>();
    const bothArrived = untilAllArrive(2);
    api.stripe.accounts.create.mockImplementation(async (_params: unknown, options?: { idempotencyKey?: string }) => {
      await bothArrived();
      const key = options?.idempotencyKey ?? `none-${byKey.size}`;
      if (!byKey.has(key)) byKey.set(key, `acct_test_made_${byKey.size + 1}`);
      return { id: byKey.get(key)! };
    });

    const [first, second] = await Promise.all([
      api.call(connectOnboard, { token: organiser.token, method: "POST" }),
      api.call(connectOnboard, { token: organiser.token, method: "POST" }),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);

    expect(api.stripe.accounts.create).toHaveBeenCalledTimes(2);
    const keys = api.stripe.accounts.create.mock.calls.map(([, options]) => (options as { idempotencyKey?: string }).idempotencyKey);
    expect(keys[0]).toMatch(new RegExp(`^connect-account-${organiser.organiserId}-[0-9a-f]{16}$`));
    expect(keys[1]).toBe(keys[0]);
    expect(byKey.size).toBe(1);

    const [row] = await api.db.query<{ stripe_account_id: string }>(
      `select stripe_account_id from public.organisers where id = $1`,
      [organiser.organiserId],
    );
    expect(row.stripe_account_id).toBe("acct_test_made_1");
    const linked = api.stripe.accountLinks.create.mock.calls.map(([params]) => (params as { account: string }).account);
    expect(linked).toStrictEqual(["acct_test_made_1", "acct_test_made_1"]);

    // A later click makes nothing new.
    await api.call(connectOnboard, { token: organiser.token, method: "POST" });
    expect(api.stripe.accounts.create).toHaveBeenCalledTimes(2);
  });

  it("uses the account already stored when two requests were each given a different one", async () => {
    const admin = await signUpAdmin(api);
    const organiser = await approvedOrganiser(api, admin);
    let made = 0;
    const bothArrived = untilAllArrive(2);
    api.stripe.accounts.create.mockImplementation(async () => {
      await bothArrived();
      return { id: `acct_test_other_${(made += 1)}` };
    });

    const responses = await Promise.all([
      api.call(connectOnboard, { token: organiser.token, method: "POST" }),
      api.call(connectOnboard, { token: organiser.token, method: "POST" }),
    ]);
    expect(responses.map((res) => res.status)).toStrictEqual([200, 200]);
    expect(api.stripe.accounts.create).toHaveBeenCalledTimes(2);

    const [row] = await api.db.query<{ stripe_account_id: string }>(
      `select stripe_account_id from public.organisers where id = $1`,
      [organiser.organiserId],
    );
    expect(["acct_test_other_1", "acct_test_other_2"]).toContain(row.stripe_account_id);
    // Both onboarding links are for the stored account, never the other one.
    const linked = api.stripe.accountLinks.create.mock.calls.map(([params]) => (params as { account: string }).account);
    expect(linked).toStrictEqual([row.stripe_account_id, row.stripe_account_id]);
  });

  it("a request Stripe turned away while another was creating the account uses the one that request stored", async () => {
    const admin = await signUpAdmin(api);
    const organiser = await approvedOrganiser(api, admin);
    // The other request finishes first; this one's key was still in use at Stripe (409).
    api.stripe.accounts.create.mockImplementationOnce(async () => {
      await api.db.query(`update public.organisers set stripe_account_id = 'acct_test_first' where id = $1`, [organiser.organiserId]);
      throw Object.assign(new Error("There is currently another in-progress request using this Idempotent Key."), {
        type: "StripeIdempotencyError",
        code: "idempotency_key_in_use",
        statusCode: 409,
      });
    });
    const res = await api.call(connectOnboard, { token: organiser.token, method: "POST" });
    expect(res.status).toBe(200);
    expect(api.stripe.accountLinks.create).toHaveBeenLastCalledWith(expect.objectContaining({ account: "acct_test_first" }));
  });

  it("an organiser who changed their contact details since gets another key", async () => {
    const admin = await signUpAdmin(api);
    const organiser = await approvedOrganiser(api, admin);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    api.stripe.accounts.create.mockRejectedValueOnce(Object.assign(new Error("Try again."), { type: "StripeAPIError" }));
    expect((await api.call(connectOnboard, { token: organiser.token, method: "POST" })).status).toBe(502);
    await api.db.query(`update public.organisers set contact_email = 'new-contact@example.com' where id = $1`, [organiser.organiserId]);
    expect((await api.call(connectOnboard, { token: organiser.token, method: "POST" })).status).toBe(200);
    const [before, after] = api.stripe.accounts.create.mock.calls.map(
      ([, options]) => (options as { idempotencyKey: string }).idempotencyKey,
    );
    expect(before).not.toBe(after);
    expect(after.startsWith(`connect-account-${organiser.organiserId}-`)).toBe(true);
    errors.mockRestore();
  });

  it("a second request that loses the race with another account uses the stored one; its own account is deleted", async () => {
    const admin = await signUpAdmin(api);
    const organiser = await approvedOrganiser(api, admin);
    // While this request waits on Stripe, another one creates and saves its own account.
    api.stripe.accounts.create.mockImplementationOnce(async () => {
      await api.db.query(`update public.organisers set stripe_account_id = 'acct_test_first' where id = $1`, [organiser.organiserId]);
      return { id: "acct_test_second" };
    });
    const res = await api.call(connectOnboard, { token: organiser.token, method: "POST" });
    expect(res.status).toBe(200);
    expect(api.stripe.accounts.del).toHaveBeenCalledExactlyOnceWith("acct_test_second");
    expect(api.stripe.accountLinks.create).toHaveBeenLastCalledWith(expect.objectContaining({ account: "acct_test_first" }));
    expect((await api.call(getMyOrganiser, { token: organiser.token })).body.stripeAccountId).toBe("acct_test_first");

    // Clicking again reuses the saved account.
    const again = await api.call(connectOnboard, { token: organiser.token, method: "POST" });
    expect(again.status).toBe(200);
    expect(api.stripe.accounts.create).toHaveBeenCalledTimes(1);
    expect(api.stripe.accountLinks.create).toHaveBeenLastCalledWith(expect.objectContaining({ account: "acct_test_first" }));
  });

  it("an organiser deleted while Stripe creates the account (its owner deleted their account): 404, the account deleted", async () => {
    const admin = await signUpAdmin(api);
    const organiser = await approvedOrganiser(api, admin);
    api.stripe.accounts.create.mockImplementationOnce(async () => {
      const [{ result }] = await api.db.query<{ result: string }>(`select result from private.delete_account($1)`, [organiser.userId]);
      expect(result).toBe("deleted");
      return { id: "acct_test_orphan" };
    });
    const res = await api.call(connectOnboard, { token: organiser.token, method: "POST" });
    expect(res.status).toBe(404);
    expect(api.stripe.accounts.del).toHaveBeenCalledExactlyOnceWith("acct_test_orphan");
    expect(await api.db.query(`select 1 from public.organisers where id = $1`, [organiser.organiserId])).toEqual([]);
  });

  it("a failed delete of the unused account is logged (its id and Stripe's code, nothing personal), and the answer is the same", async () => {
    const admin = await signUpAdmin(api);
    const organiser = await approvedOrganiser(api, admin);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    api.stripe.accounts.create.mockImplementationOnce(async () => {
      await api.db.query(`update public.organisers set stripe_account_id = 'acct_test_first' where id = $1`, [organiser.organiserId]);
      return { id: "acct_test_second" };
    });
    api.stripe.accounts.del.mockRejectedValueOnce(
      Object.assign(new Error(`Stripe can't reach ${application.contactEmail}`), { type: "StripeAPIError", code: "api_error" }),
    );
    const res = await api.call(connectOnboard, { token: organiser.token, method: "POST" });
    expect(res.status).toBe(200);
    const logged = JSON.stringify(errors.mock.calls);
    expect(logged).toContain("acct_test_second");
    expect(logged).toContain("api_error");
    expect(logged).not.toContain(application.contactEmail);
    expect(logged).not.toContain(organiser.email);
    errors.mockRestore();
  });

  it("refresh mirrors Stripe's own account status", async () => {
    const admin = await signUpAdmin(api);
    const organiser = await approvedOrganiser(api, admin);
    await api.call(connectOnboard, { token: organiser.token, method: "POST" });

    api.stripe.accounts.retrieve.mockResolvedValueOnce({ charges_enabled: true, payouts_enabled: false });
    expect((await api.call(connectRefresh, { token: organiser.token, method: "POST" })).body.payoutsEnabled).toBe(false);

    const res = await api.call(connectRefresh, { token: organiser.token, method: "POST" });
    expect(res.body.payoutsEnabled).toBe(true);
    expect((await api.call(getMyOrganiser, { token: organiser.token })).body.payoutsEnabled).toBe(true);
  });
});
