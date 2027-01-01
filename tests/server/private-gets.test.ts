import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { adminGetTicketHolds, adminListEvents, adminListOrganisers, adminSummary } from "@/lib/server/handlers/admin";
import { adminListEmailTemplates } from "@/lib/server/handlers/admin-email-templates";
import { adminGetEvent } from "@/lib/server/handlers/admin-authoring";
import { getAccountDeletion } from "@/lib/server/handlers/account-deletion";
import {
  getAnalyticsOverview,
  getAnalyticsOverviewCsv,
  adminGetEventAnalytics,
  adminGetEventAnalyticsCsv,
  getEventAnalytics,
  getEventAnalyticsCsv,
} from "@/lib/server/handlers/analytics";
import { listMyBeenTo } from "@/lib/server/handlers/been-to";
import { listBlocks } from "@/lib/server/handlers/blocks";
import { getCheckInSummary } from "@/lib/server/handlers/check-ins";
import { adminEmailOutboxHealth, adminListEmailJobs, runEmailOutboxCron } from "@/lib/server/handlers/email-outbox";
import { getEventOrders, getEventOrdersCsv } from "@/lib/server/handlers/event-orders";
import { getMyEvent, listMyEvents } from "@/lib/server/handlers/events";
import { adminListHolderMessages, getHolderMessages } from "@/lib/server/handlers/holder-messages";
import { listFavouriteIds, listFavourites } from "@/lib/server/handlers/favourites";
import { getFollow, listFollowingEvents, listMyFollowing, listMyFollowingIds } from "@/lib/server/handlers/follows";
import { getMyExternalGoing } from "@/lib/server/handlers/external-going";
import { getMyInterest } from "@/lib/server/handlers/interest";
import { getGoingSummary, getMyGoing, listGoingAttendees } from "@/lib/server/handlers/going";
import { getHealth } from "@/lib/server/handlers/health";
import { adminListInvites } from "@/lib/server/handlers/invites";
import { getMe } from "@/lib/server/handlers/me";
import { listMyTickets } from "@/lib/server/handlers/my-tickets";
import {
  getMySocialCounts,
  listMyFollowedMembers,
  listMyFollowers,
  listMyFollowRequests,
} from "@/lib/server/handlers/member-follows";
import { getMyPrivacy } from "@/lib/server/handlers/member-privacy";
import { adminGetMemberProfile } from "@/lib/server/handlers/member-profiles";
import { getUnreadCount, listConversations } from "@/lib/server/handlers/messages";
import { adminListOrganiserLinks } from "@/lib/server/handlers/organiser-links";
import { getMyOrganiser } from "@/lib/server/handlers/organisers";
import { getMyEventsSummary, getMyOverview } from "@/lib/server/handlers/organiser-summary";
import { adminListPaymentExceptions } from "@/lib/server/handlers/payment-exceptions";
import { runCheckoutExpiryCron } from "@/lib/server/handlers/checkout-expiry";
import { getPayoutAccount } from "@/lib/server/handlers/payout-account";
import { adminListTransfers, getMyPayouts, runPayoutsCron } from "@/lib/server/handlers/payouts";
import { adminGetHostPlan, getMyPlan } from "@/lib/server/handlers/host-plan";
import { getMyProfile, putMyProfile } from "@/lib/server/handlers/profiles";
import { listPromoCodes } from "@/lib/server/handlers/promo-codes";
import { adminListReports } from "@/lib/server/handlers/reports";
import { getSaleEmails } from "@/lib/server/handlers/sale-emails";
import { adminAddSalesPeople, adminGetSales } from "@/lib/server/handlers/sales";
import { adminGetSalesCrm, adminGetSalesPerson } from "@/lib/server/handlers/sales-board";
import { runSalesMailCron } from "@/lib/server/handlers/sales-mail";
import { listTrackingLinks } from "@/lib/server/handlers/tracking-links";
import { adminGetEventCuration, runTrendingCron } from "@/lib/server/handlers/trending";
import { adminListTicketTransfers } from "@/lib/server/handlers/ticket-transfers";
import { getWaitlistStatus } from "@/lib/server/handlers/waitlist";
import { runHandler, type Handler } from "@/lib/server/route";
import { CRON_SECRET, SITE_URL, TestApi } from "./helpers/api";
import { approvedOrganiser, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * Every GET about or for its caller (a signed-in member, an organiser, an
 * admin, the cron) answers `private`, so no browser, CDN or proxy cache can
 * hand one caller's data to another (docs/architecture.md, "CDN windows").
 * Errors are always `private, no-store` (errorJson), so each case here is a
 * 200. A guard below makes every GET route in app/ be listed here, as public
 * (shared on purpose), or as covered by its own file's tests.
 */

let api: TestApi;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let member: { token: string; userId: string };
let eventId: string;
let profileId: string;
let salesPersonId: string;

afterAll(() => {
  vi.unstubAllEnvs();
});

beforeAll(async () => {
  vi.stubEnv("ACCOUNT_DELETION", "1");
  const testDb = await createTestDb();
  api = new TestApi(testDb.db);
  await testDb.reset();
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  eventId = (await publishedEvent(api, organiser, admin)).eventId;
  member = await api.signUp();
  const profile = await api.call(putMyProfile, {
    token: member.token,
    method: "PUT",
    body: { displayName: "Sam", adultConfirmed: true },
  });
  if (profile.status !== 200 && profile.status !== 201) throw new Error(`putMyProfile failed: ${JSON.stringify(profile.body)}`);
  profileId = profile.body.profileId;
  const sales = await api.call(adminAddSalesPeople, { token: admin.token, method: "POST", body: { people: [{ track: "host", org: "Night Market" }] } });
  salesPersonId = sales.body.people[0].id;
}, 120_000);

type Case = {
  name: string;
  handler: Handler<Record<string, string>>;
  as: () => string;
  params?: () => Record<string, string>;
  /** Environment the route needs to answer at all (a feature switch). */
  env?: Record<string, string>;
};

const asAdmin = () => admin.token;
const asOrganiser = () => organiser.token;
const asMember = () => member.token;
const asCron = () => CRON_SECRET;
const event = () => ({ eventId });

/** Typed handlers (Handler<{ eventId: string }>, …) in one table. */
const h = <P extends Record<string, string>>(handler: Handler<P>) => handler as unknown as Handler<Record<string, string>>;

const PRIVATE_GETS: Case[] = [
  // Admin
  { name: "adminListEmailJobs", handler: h(adminListEmailJobs), as: asAdmin },
  { name: "adminListEmailTemplates", handler: h(adminListEmailTemplates), as: asAdmin },
  { name: "adminEmailOutboxHealth", handler: h(adminEmailOutboxHealth), as: asAdmin },
  { name: "adminGetHostPlan", handler: h(adminGetHostPlan), as: asAdmin, params: () => ({ organiserId: organiser.organiserId }) },
  { name: "getMyPlan", handler: h(getMyPlan), as: asOrganiser },
  { name: "adminListEvents", handler: h(adminListEvents), as: asAdmin },
  { name: "adminGetEvent", handler: h(adminGetEvent), as: asAdmin, params: event },
  { name: "adminGetEventCuration", handler: h(adminGetEventCuration), as: asAdmin, params: event },
  { name: "adminGetTicketHolds", handler: h(adminGetTicketHolds), as: asAdmin, params: event },
  { name: "adminListInvites", handler: h(adminListInvites), as: asAdmin },
  { name: "adminListOrganiserLinks", handler: h(adminListOrganiserLinks), as: asAdmin },
  { name: "adminListOrganisers", handler: h(adminListOrganisers), as: asAdmin },
  { name: "adminListPaymentExceptions", handler: h(adminListPaymentExceptions), as: asAdmin },
  { name: "adminGetMemberProfile", handler: h(adminGetMemberProfile), as: asAdmin, params: () => ({ profileId }) },
  { name: "adminListReports", handler: h(adminListReports), as: asAdmin },
  { name: "adminGetSales", handler: h(adminGetSales), as: asAdmin },
  { name: "adminGetSalesCrm", handler: h(adminGetSalesCrm), as: asAdmin },
  { name: "adminGetSalesPerson", handler: h(adminGetSalesPerson), as: asAdmin, params: () => ({ personId: salesPersonId }) },
  { name: "adminSummary", handler: h(adminSummary), as: asAdmin },
  { name: "adminListTransfers", handler: h(adminListTransfers), as: asAdmin },
  // Cron
  { name: "runEmailOutboxCron", handler: h(runEmailOutboxCron), as: asCron },
  { name: "runTrendingCron", handler: h(runTrendingCron), as: asCron },
  { name: "runPayoutsCron", handler: h(runPayoutsCron), as: asCron },
  { name: "runSalesMailCron", handler: h(runSalesMailCron), as: asCron },
  { name: "runCheckoutExpiryCron", handler: h(runCheckoutExpiryCron), as: asCron },
  // A member's own things
  { name: "listBlocks", handler: h(listBlocks), as: asMember },
  { name: "listConversations", handler: h(listConversations), as: asMember },
  { name: "getUnreadCount", handler: h(getUnreadCount), as: asMember },
  { name: "listFavourites", handler: h(listFavourites), as: asMember },
  { name: "listFavouriteIds", handler: h(listFavouriteIds), as: asMember },
  { name: "listMyFollowing", handler: h(listMyFollowing), as: asMember },
  { name: "listFollowingEvents", handler: h(listFollowingEvents), as: asMember },
  { name: "listMyFollowingIds", handler: h(listMyFollowingIds), as: asMember },
  { name: "getFollow", handler: h(getFollow), as: asMember, params: () => ({ organiserId: organiser.organiserId }) },
  { name: "getMe", handler: h(getMe), as: asMember },
  // Behind its switch (lib/server/account-deletion-flag.ts); account-deletion.test.ts covers what it answers.
  { name: "getAccountDeletion", handler: h(getAccountDeletion), as: asMember, env: { ACCOUNT_DELETION: "1" } },
  { name: "getMyPrivacy", handler: h(getMyPrivacy), as: asMember },
  { name: "getMySocialCounts", handler: h(getMySocialCounts), as: asMember },
  { name: "listMyFollowers", handler: h(listMyFollowers), as: asMember },
  { name: "listMyFollowedMembers", handler: h(listMyFollowedMembers), as: asMember },
  { name: "listMyFollowRequests", handler: h(listMyFollowRequests), as: asMember },
  { name: "listMyBeenTo", handler: h(listMyBeenTo), as: asMember },
  { name: "listMyTickets", handler: h(listMyTickets), as: asMember },
  { name: "getMyProfile", handler: h(getMyProfile), as: asMember },
  { name: "getMyGoing", handler: h(getMyGoing), as: asMember, params: event },
  { name: "getMyExternalGoing", handler: h(getMyExternalGoing), as: asMember, params: event },
  { name: "getMyInterest", handler: h(getMyInterest), as: asMember, params: event },
  { name: "listGoingAttendees", handler: h(listGoingAttendees), as: asMember, params: event },
  { name: "getWaitlistStatus", handler: h(getWaitlistStatus), as: asMember, params: event },
  // An organiser's own records
  { name: "getMyOrganiser", handler: h(getMyOrganiser), as: asOrganiser },
  { name: "getMyPayouts", handler: h(getMyPayouts), as: asOrganiser },
  { name: "getPayoutAccount", handler: h(getPayoutAccount), as: asOrganiser },
  { name: "getSaleEmails", handler: h(getSaleEmails), as: asOrganiser },
  { name: "listMyEvents", handler: h(listMyEvents), as: asOrganiser },
  { name: "getMyEvent", handler: h(getMyEvent), as: asOrganiser, params: event },
  { name: "getAnalyticsOverview", handler: h(getAnalyticsOverview), as: asOrganiser },
  { name: "getAnalyticsOverviewCsv", handler: h(getAnalyticsOverviewCsv), as: asOrganiser },
  { name: "getMyOverview", handler: h(getMyOverview), as: asOrganiser },
  { name: "getMyEventsSummary", handler: h(getMyEventsSummary), as: asOrganiser },
  { name: "adminGetEventAnalytics", handler: h(adminGetEventAnalytics), as: asAdmin, params: event },
  { name: "adminGetEventAnalyticsCsv", handler: h(adminGetEventAnalyticsCsv), as: asAdmin, params: event },
  { name: "getEventAnalytics", handler: h(getEventAnalytics), as: asOrganiser, params: event },
  { name: "getEventAnalyticsCsv", handler: h(getEventAnalyticsCsv), as: asOrganiser, params: event },
  { name: "listPromoCodes", handler: h(listPromoCodes), as: asOrganiser, params: event },
  { name: "listTrackingLinks", handler: h(listTrackingLinks), as: asOrganiser, params: event },
  { name: "getCheckInSummary", handler: h(getCheckInSummary), as: asOrganiser, params: event },
  { name: "getEventOrders", handler: h(getEventOrders), as: asOrganiser, params: event },
  { name: "getEventOrdersCsv", handler: h(getEventOrdersCsv), as: asOrganiser, params: event },
  { name: "getHolderMessages", handler: h(getHolderMessages), as: asOrganiser, params: event },
  { name: "adminListHolderMessages", handler: h(adminListHolderMessages), as: asAdmin },
  { name: "adminListTicketTransfers", handler: h(adminListTicketTransfers), as: asAdmin },
];

/**
 * Public GETs that may be shared at the CDN on purpose (their own tests pin
 * the header): the shared responses are the same for every caller. Some
 * answer `private` on some paths (a search, an unpublished event's image for
 * its owner, any non-current `v`).
 */
const PUBLIC_GETS = new Set([
  "listPublicEvents",
  "getPublicEventBySlug",
  "getPublicOrganiserProfile",
  "getTrendingEvents",
  "getEventImage",
  "getEventExtraPhoto", // event-extra-photos.test.ts pins its headers, live and not
  "getOrganiserLogo",
  "getOrganiserCover",
  "getSeatMap",
  "getSeatAvailability",
  "getEventClip",
  "eventCalendarRoute",
  "storyCardRoute", // story-card.test.ts pins its headers and that a token changes nothing
  "getExternalGoingSummary", // external-going.test.ts pins its cache header
  "getGoingSummary", // going.test.ts pins its cache header and that a token changes nothing
  "appleAppSiteAssociationRoute", // app-links.test.ts pins its headers (no caller, no database)
  "assetLinksRoute", // app-links.test.ts likewise
]);

/**
 * Public GETs that answer `no-store`: the same for every caller (they never
 * read a token) and never kept by any cache, because each answer must be
 * fresh (an uptime monitor's probe). health.test.ts covers the failure paths.
 */
const PUBLIC_NO_STORE_GETS: Case[] = [{ name: "getHealth", handler: h(getHealth), as: asMember }];

/** Private GETs that need more state than a table row; each file named asserts the header. */
const COVERED_ELSEWHERE: Record<string, string> = {
  getMessages: "messages.test.ts (a conversation between two members)",
  getMemberProfile: "member-profiles.test.ts (another member visible through a shared event)",
  listMemberBeenTo: "member-social.test.ts (another member who shows their Been to)",
  getMemberAvatar: "member-profiles.test.ts (`private, no-cache` with an ETag)",
  getMemberCover: "profile-extras.test.ts (`private, no-cache` with an ETag)",
  getMyCover: "profile-extras.test.ts (`private, no-cache` with an ETag, 304 included)",
  adminGetReport: "profile-extras.test.ts (a report something was added to)",
  adminGetReportCover: "profile-extras.test.ts (a report with a cover)",
  getMyAvatar: "member-profiles.test.ts (`private, no-cache` with an ETag, 304 included)",
  getMemberPhoto: "profile-photos.test.ts (`private, no-cache` with an ETag, 304 included)",
  adminGetReportAvatar: "member-profiles.test.ts (a report with a photo)",
  adminGetHolderMessage: "holder-messages.test.ts (a message sent to ticket holders)",
  openStopHolderMessages: "holder-messages.test.ts (the stop link redirects and changes nothing)",
  getMyInvite: "invites.test.ts (a pending invite)",
  getEventClipPreview: "event-clips.test.ts (an uploaded clip)",
  getOrderBySession: "orders.test.ts (a checkout session; no token: the session id is the capability)",
  getOrderPayment: "order-payment.test.ts (an open checkout session)",
  getAppleWalletPass: "wallet-passes.test.ts (a paid order and wallet keys)",
  getGoogleWalletPass: "wallet-passes.test.ts (a paid order and wallet keys)",
  getReceivedTicket: "ticket-transfers.test.ts (a ticket the caller accepted)",
  getEventInsights: "insights.test.ts (a host with Pro)",
  compareEvents: "insights.test.ts (a host with Pro; needs ?events)",
  getMyPayoutStatement: "order-transfers.test.ts (needs ?year; a `private, no-store` CSV attachment)",
  getEventChat: "event-chat.test.ts (needs NEXT_PUBLIC_EVENT_CHAT)",
  getEventChatMessages: "event-chat.test.ts (needs NEXT_PUBLIC_EVENT_CHAT and a member of the chat)",
  adminGetEventChat: "event-chat.test.ts (an event's chat)",
  getEventAlbum: "event-album.test.ts (needs the album's flags, storage and a member of the chat)",
  downloadAlbumPhoto: "event-album.test.ts (a signed download link; private, no-store)",
  adminGetEventAlbum: "event-album.test.ts (an event's album)",
  adminDownloadAlbumPhoto: "event-album.test.ts (an admin's signed download link, logged; private, no-store)",
  adminGetReportPhoto: "event-album.test.ts (a photo report's copy)",
};

describe("authenticated GETs are private", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  for (const c of PRIVATE_GETS) {
    it(c.name, async () => {
      for (const [name, value] of Object.entries(c.env ?? {})) vi.stubEnv(name, value);
      // The raw response: some are CSV, not JSON.
      const req = new Request(`${SITE_URL}/api/test`, { headers: { authorization: `Bearer ${c.as()}` } });
      const res = await runHandler(c.handler, req, c.params?.() ?? {}, api.deps);
      expect([c.name, res.status]).toEqual([c.name, 200]);
      expect(res.headers.get("cache-control") ?? "").toMatch(/(^|,\s*)private(\s*,|$)/);
      // Nobody signed in (no token, or one that isn't anyone's) is never answered.
      for (const headers of [undefined, { authorization: "Bearer not-a-token" }]) {
        const refused = await runHandler(c.handler, new Request(`${SITE_URL}/api/test`, { headers }), c.params?.() ?? {}, api.deps);
        expect([c.name, refused.status]).toEqual([c.name, 401]);
      }
    });
  }
});

describe("public GETs that are never stored", () => {
  for (const c of PUBLIC_NO_STORE_GETS) {
    it(c.name, async () => {
      const responses = await Promise.all(
        [undefined, c.as()].map((token) =>
          runHandler(
            c.handler,
            new Request(`${SITE_URL}/api/test`, { headers: token ? { authorization: `Bearer ${token}` } : {} }),
            c.params?.() ?? {},
            api.deps,
          ),
        ),
      );
      for (const res of responses) {
        expect([c.name, res.status, res.headers.get("cache-control")]).toEqual([c.name, 200, "no-store"]);
      }
      // Nothing in it depends on who asks.
      const [anonymous, signedIn] = await Promise.all(responses.map((res) => res.json()));
      expect(signedIn).toEqual(anonymous);
    });
  }
});

/**
 * The handler a route file's GET export names, or null when it exports no
 * GET. Only `export const GET = route(handler);` or `export const GET =
 * handler;` is understood; any other way of exporting GET (a function,
 * `export { … }` naming it, `export *`, a second export) throws, so a route
 * the guard can't read fails it rather than being skipped.
 */
function routeGetHandler(source: string): string | null {
  // Anything that could export GET: a declaration, an export list naming it
  // (`GET`, `x as GET`), or a re-export of everything.
  const anyGetExport =
    source.match(/export\s+(?:const|let|var|(?:async\s+)?function\*?)\s+GET\b|export\s*\{[^}]*\bGET\b[^}]*\}|export\s*\*/g) ?? [];
  const recognised = [...source.matchAll(/^export const GET = (?:route\((\w+)\)|(\w+));$/gm)];
  if (anyGetExport.length === 0) return null;
  if (anyGetExport.length !== 1 || recognised.length !== 1) throw new Error("GET export not recognised");
  return recognised[0][1] ?? recognised[0][2];
}

/** Every GET export of a route file under app/, as the handler's name. */
function getRouteHandlers(): string[] {
  const root = path.resolve(import.meta.dirname, "../../app");
  const names: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/^route\.(?:ts|tsx|js|mjs)$/.test(entry.name)) {
        let name: string | null;
        try {
          name = routeGetHandler(readFileSync(full, "utf8"));
        } catch (err) {
          throw new Error(`${full}: ${String(err)}`);
        }
        if (name) names.push(name);
      }
    }
  };
  walk(root);
  return names;
}

describe("the route finder", () => {
  it("reads the two supported forms and nothing else", () => {
    expect(routeGetHandler(`import { route } from "x";\nexport const GET = route(getThing);\n`)).toBe("getThing");
    expect(routeGetHandler(`export const GET = eventCalendarRoute;\n`)).toBe("eventCalendarRoute");
    expect(routeGetHandler(`export const POST = route(postThing);\n`)).toBeNull();
  });

  it("fails on a GET export it can't read", () => {
    for (const source of [
      `export function GET() {}\n`,
      `export async function GET(req: Request) {}\n`,
      `const handler = route(x);\nexport { handler as GET };\n`,
      `export { GET } from "./other";\n`,
      `export * from "./other";\n`,
      `export const GET = wrap(route(x));\n`,
      `export const GET = route(a);\nexport const GET = route(b);\n`,
      `export let GET = route(x);\n`,
    ]) {
      expect(() => routeGetHandler(source), source).toThrow(/not recognised/);
    }
  });
});

describe("every GET route is classified", () => {
  it("as private (tested above), public on purpose, or covered by its own tests", () => {
    const listed = new Set([
      ...PRIVATE_GETS.map((c) => c.name),
      ...PUBLIC_GETS,
      ...PUBLIC_NO_STORE_GETS.map((c) => c.name),
      ...Object.keys(COVERED_ELSEWHERE),
    ]);
    const routes = getRouteHandlers();
    expect(routes.length).toBeGreaterThan(50);
    expect(routes.filter((name) => !listed.has(name))).toEqual([]);
  });
});
