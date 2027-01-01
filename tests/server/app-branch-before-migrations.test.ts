import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cancelAccountDeletion,
  deleteMe,
  getAccountDeletion,
  requestAccountDeletion,
} from "@/lib/server/handlers/account-deletion";
import { drainEmailOutbox } from "@/lib/server/email-outbox";
import { listFavourites } from "@/lib/server/handlers/favourites";
import { getGoingSummary, getMyGoing, listGoingAttendees } from "@/lib/server/handlers/going";
import { deleteMyInterest, getMyInterest, putMyInterest } from "@/lib/server/handlers/interest";
import { getMe } from "@/lib/server/handlers/me";
import { getMemberProfile } from "@/lib/server/handlers/member-profiles";
import { listMyTickets } from "@/lib/server/handlers/my-tickets";
import { createCheckout } from "@/lib/server/handlers/orders";
import { getMyProfile } from "@/lib/server/handlers/profiles";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import { adminListReports } from "@/lib/server/handlers/reports";
import { getTrendingEvents } from "@/lib/server/handlers/trending";
import type { EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { goingMember, type GoingMember } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";

// The new app on the live database as it is before the app's migrations: none of the pages that work today may
// break, and what needs a migration says so. (The ticket holds' own migration has its own tests.) Then the files are
// applied, in order, under the running app, which picks them up.

const MISSING = [
  "20261231000000_event_interest.sql",
  "20261231000100_retention_jobs.sql",
  "20261231000400_member_social.sql",
  "20261231000500_profile_extras_event_reports.sql",
  "20270101000000_account_deletion.sql",
  "20270101000100_account_deletion_email.sql",
  "20270101000200_retention_jobs_account_deletions.sql",
  "20270101000300_account_deletion_requests.sql",
  "20270107000000_event_chat.sql",
  "20270107000100_retention_jobs_event_media.sql",
  "20270108000000_event_album.sql",
];

let api: TestApi;
let applyMissing: () => Promise<void>;
let admin: { token: string };
let host: { token: string };
let event: EventRecord;
let ada: GoingMember;
let ben: GoingMember;
let profileId: string;

afterAll(() => {
  vi.unstubAllEnvs();
});

beforeAll(async () => {
  vi.stubEnv("ACCOUNT_DELETION", "1"); // On: what's refused here is the missing migrations.
  const testDb = await createTestDb({ without: MISSING });
  applyMissing = testDb.applyMissing;
  api = new TestApi(testDb.db);
  admin = await signUpAdmin(api);
  const organiser = await approvedOrganiser(api, admin);
  host = organiser;
  event = await publishedEvent(api, organiser, admin, {
    ticketTypes: [{ id: "free", name: "Free entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 100 }],
  });
  ada = await goingMember(api, event, { displayName: "Ada" });
  ben = await goingMember(api, event, { displayName: "Ben" });
  await goingMember(api, event, { displayName: "Cleo" });
  [{ public_id: profileId }] = await api.db.query<{ public_id: string }>(
    `update public.profiles set profile_visible = true where user_id = $1 returning public_id`,
    [ada.userId],
  );
});

/** Every page that worked before, by name: each answers 200. */
async function livePages(): Promise<Record<string, number>> {
  const params = { eventId: event.eventId };
  const token = ada.token;
  const answers = {
    events: await api.call(listPublicEvents, {}),
    event: await api.call(getPublicEventBySlug, { params: { slug: event.slug } }),
    trending: await api.call(getTrendingEvents, {}),
    going: await api.call(getGoingSummary, { params }),
    myGoing: await api.call(getMyGoing, { token, params }),
    attendees: await api.call(listGoingAttendees, { token: ben.token, params }),
    me: await api.call(getMe, { token }),
    myProfile: await api.call(getMyProfile, { token }),
    memberProfile: await api.call(getMemberProfile, { token: ben.token, params: { profileId } }),
    tickets: await api.call(listMyTickets, { token }),
    saved: await api.call(listFavourites, { token }),
    reports: await api.call(adminListReports, { token: admin.token }),
  };
  return Object.fromEntries(Object.entries(answers).map(([name, res]) => [name, res.status]));
}

const deletion = async (token: string) => [
  await api.call(getAccountDeletion, { token }),
  await api.call(deleteMe, { token, method: "DELETE", body: { confirm: "DELETE" } }),
  await api.call(requestAccountDeletion, { token, method: "POST" }),
  await api.call(cancelAccountDeletion, { token, method: "POST" }),
];

describe("before the app's migrations", () => {
  it("every page that works today still does", async () => {
    const statuses = await livePages();
    expect(statuses).toEqual(Object.fromEntries(Object.keys(statuses).map((name) => [name, 200])));
  });

  it("a signed-in free booking still goes through, and the email queue still drains", async () => {
    const buyer = await api.signUp({ email: "free@example.com" });
    const res = await api.call(createCheckout, {
      token: buyer.token,
      params: { eventId: event.eventId },
      body: { lineItems: [{ ticketTypeId: "free", quantity: 1 }], buyerEmail: "free@example.com" },
    });
    expect(res.status).toBe(201);
    await api.runDeferred();
    await expect(drainEmailOutbox(api.deps)).resolves.toBeDefined();
  });

  it("GET /going keeps its count; interest reads as closed with no number, and a tap is a 503 with a code", async () => {
    const params = { eventId: event.eventId };
    expect((await api.call(getGoingSummary, { params })).body).toEqual({
      count: 3,
      closed: false,
      countHidden: false,
      interestedCount: null,
    });
    const closed = { interested: false, open: false };
    expect((await api.call(getMyInterest, { token: ada.token, params })).body).toEqual(closed);
    expect((await api.call(deleteMyInterest, { token: ada.token, method: "DELETE", params })).body).toEqual(closed);
    expect((await api.call(getMyInterest, { token: ada.token, params: { eventId: crypto.randomUUID() } })).status).toBe(404);
    const tap = await api.call(putMyInterest, { token: ada.token, method: "PUT", params });
    expect([tap.status, tap.body.code]).toEqual([503, "event_interest_unavailable"]);
  });

  it("deleting an account sends a member and a host to support: 503 with a code, nothing deleted; signed out is still a 401", async () => {
    for (const token of [ada.token, host.token]) {
      const answers = await deletion(token);
      expect(answers.map((r) => [r.status, r.body.code])).toEqual(answers.map(() => [503, "account_deletion_unavailable"]));
      expect(answers[0].body.error).toContain("support@sheltuh.com.au");
    }
    expect(await api.db.query(`select 1 from auth.users where id = $1`, [ada.userId])).toHaveLength(1);
    expect((await api.call(getAccountDeletion, {})).status).toBe(401);
  });
});

describe("once they're applied, under the same running app", () => {
  it("the pages still work, interest opens and accounts can be deleted", async () => {
    await applyMissing();
    const statuses = await livePages();
    expect(statuses).toEqual(Object.fromEntries(Object.keys(statuses).map((name) => [name, 200])));
    const params = { eventId: event.eventId };
    expect((await api.call(putMyInterest, { token: ada.token, method: "PUT", params })).body).toEqual({ interested: true, open: true });
    expect((await api.call(getAccountDeletion, { token: host.token })).body.mode).toBe("host");
    expect((await api.call(getAccountDeletion, { token: ada.token })).body.mode).toBe("delete");
  });
});
