import { expect, test, type Page } from "@playwright/test";
import { salesCard } from "../tests/test-utils/sales";
import { addDays, salesDay, type SalesActivity, type SalesCard, type SalesCrm } from "@/lib/sales";
import type { AdminEventRecord, AdminInviteRecord, AdminOrganiserRecord, AdminSummary, CheckInSummary } from "@/lib/api/types";

/**
 * The admin area in a real browser: the hub and the sub-nav driven by GET
 * /api/admin/summary (the main nav's Admin shows no count: 807:10904 draws
 * none); the event queue's filters in
 * the URL, confirm before Approve, and focus and the status line after it;
 * the organiser list's filter and search in the URL; an admin's way back
 * from door check-in; inviting someone, then resending and revoking the
 * invite; the sales pages by keyboard and by dragging; no sideways scrolling
 * at 320px. Live mode, signed in as an admin with a
 * stored test session (the Supabase URL is a local placeholder), with every
 * /api/* request answered here.
 */

const DAY = 86_400_000;
const now = Date.now();

const SUMMARY: AdminSummary = {
  reportsOpen: { count: 2, oldestAt: new Date(now - 3 * DAY).toISOString() },
  eventsPending: {
    count: 2,
    soonestStartsAt: new Date(now + DAY).toISOString(),
    startingSoon: 1,
    startingSoonHours: 72,
  },
  organisersPending: { count: 1, oldestAt: new Date(now - DAY).toISOString() },
  emailsFailed: { count: 0 },
  emailsRetrying: { count: 1 },
  doorEvents: { count: 1, windowHours: 24 },
  eventsPublishedByOrganisers: { count: 2, windowHours: 72 },
};

function event(i: number, overrides: Partial<AdminEventRecord> = {}): AdminEventRecord {
  const start = now + i * DAY;
  return {
    organiserId: "org-1",
    eventId: `00000000-0000-4000-8000-00000000000${i}`,
    slug: `event-${i}`,
    title: `Event ${i}`,
    description: "Four bands, one room.",
    category: "live-music",
    venueName: "The Tote",
    venueAddress: "71 Johnston St",
    suburb: "Collingwood",
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(start + 3 * 3600_000).toISOString(),
    organiserName: "Static Collective",
    ticketTypes: [{ id: "ga", name: "General", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 100 }],
    ticketingMode: "sheltuh",
    externalFree: false,
    externalProvider: null,
    ticketingLocked: false,
    status: "pending_review",
    moderationLog: [],
    createdAt: new Date(now - DAY).toISOString(),
    updatedAt: new Date(now - DAY).toISOString(),
    organiserPlatformManaged: false,
    curation: { boost: 1, excluded: false },
    ...overrides,
  };
}

const ORGANISER: AdminOrganiserRecord = {
  ownerUserId: "u-org",
  organiserId: "org-1",
  displayName: "Neon Collective",
  contactEmail: "hello@neon.example",
  description: "Loud nights in small rooms.",
  categories: ["live-music"],
  status: "approved",
  createdAt: new Date(now - 30 * DAY).toISOString(),
  updatedAt: new Date(now - 30 * DAY).toISOString(),
  recentEdits: [],
};

const DOOR_SUMMARY: CheckInSummary = {
  event: {
    eventId: event(3).eventId,
    title: "Event 3",
    startsAt: event(3).startsAt,
    endsAt: event(3).endsAt,
  },
  checkedIn: 0,
  ticketsSold: 10,
  capacity: 100,
  byTicketType: [{ ticketTypeId: "ga", name: "General", checkedIn: 0, ticketsSold: 10, capacity: 100 }],
  recent: [],
};

/**
 * Signs in as an admin (unless `signedIn: false`; `role: "sales"` for the sales role) and answers the API;
 * returns the event-list and organiser-list queries seen, and every API path asked for.
 */
async function signedInAsAdmin(
  page: Page,
  { signedIn = true, summary = SUMMARY, role = "admin" }: { signedIn?: boolean; summary?: AdminSummary; role?: "admin" | "sales" } = {},
) {
  const session = {
    access_token: "e2e.token.x",
    token_type: "bearer",
    expires_in: 31_536_000,
    expires_at: Math.floor(now / 1000) + 31_536_000,
    refresh_token: "r",
    user: {
      id: "u-admin",
      aud: "authenticated",
      role: "authenticated",
      email: "admin@sheltuh.example",
      email_confirmed_at: new Date(now - 300 * DAY).toISOString(),
      app_metadata: { provider: "email", role },
      user_metadata: {},
      created_at: new Date(now - 300 * DAY).toISOString(),
    },
  };
  const asked: string[] = [];
  const listQueries: string[] = [];
  const organiserQueries: string[] = [];
  /** POST /api/admin/events/{id}/unpublish bodies (null: none sent). */
  const unpublished: unknown[] = [];
  let approved = false;
  if (signedIn) {
    await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  }
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    asked.push(path);
    if (path === "/api/admin/summary") {
      return route.fulfill({
        json: approved ? { ...summary, eventsPending: { ...summary.eventsPending, count: 1 } } : summary,
      });
    }
    if (path === "/api/admin/events") {
      listQueries.push(url.search);
      const status = url.searchParams.get("status");
      if (status === "published" && url.searchParams.get("recent") === "1") {
        // Newest first: one the organiser published 2 hours ago, one an admin approved yesterday.
        return route.fulfill({
          json: {
            items: [
              event(4, { status: "published", publishedBy: "organiser", publishedAt: new Date(now - 2 * 3600_000 - 60_000).toISOString() }),
              event(5, { status: "published", publishedBy: "sheltuh", publishedAt: new Date(now - 26 * 3600_000).toISOString() }),
            ],
          },
        });
      }
      if (status === "published") {
        return route.fulfill({ json: { items: [event(3, { status: "published", organiserPlatformManaged: true })] } });
      }
      const items = [event(1), event(2)].filter((e) => !(approved && e.eventId === event(1).eventId));
      return route.fulfill({ json: { items } });
    }
    if (path === "/api/admin/organisers") {
      organiserQueries.push(url.search);
      return route.fulfill({ json: { items: url.searchParams.get("status") === "approved" ? [ORGANISER] : [] } });
    }
    // An admin with no organiser of their own, at a Sheltüh-run event's door.
    if (path === "/api/organisers/me") return route.fulfill({ status: 404, json: { error: "No organiser." } });
    if (path === `/api/organisers/me/events/${event(3).eventId}/check-ins`) return route.fulfill({ json: DOOR_SUMMARY });
    if (/^\/api\/admin\/events\/[^/]+\/unpublish$/.test(path)) {
      unpublished.push(route.request().postDataJSON());
      return route.fulfill({ json: event(4, { status: "draft" }) });
    }
    if (/^\/api\/admin\/events\/[^/]+\/approve$/.test(path)) {
      approved = true;
      return route.fulfill({ json: event(1, { status: "published" }) });
    }
    if (path === "/api/events/slug/event-1") {
      // The admin record is a public event plus admin-only fields, which the page ignores.
      return route.fulfill({ json: event(1, { status: "published" }) });
    }
    if (/\/view$/.test(path)) return route.fulfill({ status: 204 });
    if (/\/going(\/|$)/.test(path)) return route.fulfill({ json: { count: 0, countHidden: true, closed: false } });
    if (path === "/api/events/trending") return route.fulfill({ json: { items: [] } });
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (path === "/api/profiles/me") return route.fulfill({ json: { displayName: "Admin", suspended: false } });
    if (path.startsWith("/api/favourites")) return route.fulfill({ json: { items: [], ids: [] } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  return { listQueries, organiserQueries, unpublished, asked };
}

// Chromium names a link "Reports , 2 open" (a space before the visually hidden count), as it does
// "Messages , 2 unread"; screen readers read both the same, so the names are matched loosely.

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Three made-up people in sales, answered as the server would. `changes`: what the page asked to change. */
async function salesPeople(page: Page, role: "admin" | "sales" = "admin") {
  const { asked } = await signedInAsAdmin(page, { role });
  const ago = (days: number) => new Date(now - days * DAY).toISOString();
  const emailed: Partial<SalesActivity> = { tries: 1, emails: 1, contactedAt: ago(5), lastTryAt: ago(5), latest: { kind: "email", note: "", at: ago(5) }, reached: "contacted" };
  const people = [
    salesCard({ id: "p1", email: "sam@night.example", emailSource: "Their website", stage: "contacted", createdAt: ago(9), activity: emailed }),
    salesCard({ id: "p2", org: "Quiet Bar", email: "jo@quiet.example", createdAt: ago(8) }),
    salesCard({ id: "p3", org: "Harbour Hall", email: "hi@harbour.example", createdAt: ago(7), doNotContact: true }),
  ];
  const changes: unknown[] = [];
  const crm = (): SalesCrm => ({ me: "admin-1", admins: [{ id: "admin-1", name: "Alex Kim" }], people, targets: { host: 4, venue: 2, sponsor: 2, funding: 1 }, emails: { week: 1, replies: 0 } });
  await page.route("**/api/admin/sales/board", (route) => route.fulfill({ json: crm() }));
  await page.route("**/api/admin/sales/people/*", (route) => {
    const index = people.findIndex((person) => route.request().url().endsWith(`/${person.id}`));
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as Partial<SalesCard> & { was?: unknown };
      changes.push(body);
      const changed = { ...body };
      delete changed.was;
      people[index] = { ...people[index], ...changed };
      return route.fulfill({ json: people[index] });
    }
    return route.fulfill({ json: { person: people[index], log: [], moves: [], marks: [] } });
  });
  return { changes, people, asked };
}

for (const vp of [
  { width: 320, height: 640 },
  { width: 1280, height: 900 },
]) {
  test.describe(`admin at ${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp });

    test("the hub says what needs you, with counts, in headed sections; the sub-nav carries them too", async ({ page }) => {
      await signedInAsAdmin(page);
      await page.goto("/admin");
      const needs = page.getByRole("region", { name: "Needs you" });
      // The Figma's tiles: the count, the label, and how long the oldest has waited.
      const submissions = needs.getByRole("link", { name: /^Event submissions/ });
      await expect(submissions).toBeVisible({ timeout: 30_000 });
      await expect(submissions).toContainText(/^2Event submissions/);
      await expect(submissions).toContainText("Oldest waiting");
      await expect(needs.getByRole("link", { name: /^Failed ticket emails/ })).toContainText("All clear");
      await expect(page.getByRole("heading", { level: 2 })).toHaveText([
        "Needs you",
        "Manage",
        "Done outside Sheltüh admin",
      ]);
      const subNav = page.getByRole("navigation", { name: "Admin" });
      await expect(subNav.getByRole("link", { name: /^Reports\s*, 2 open$/ })).toBeVisible();
      await expect(subNav.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
      for (const link of await subNav.getByRole("link").all()) {
        const box = await link.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      if (vp.width === 320) {
        // Three rows of 44px links, and little else: on phones the links' own padding is the only gap.
        expect((await subNav.boundingBox())?.height ?? 0).toBeLessThanOrEqual(3 * 44 + 10);
      }
      await noSidewaysScroll(page);
    });

    test("the event queue: no sideways scrolling, and the published list keeps its filter in the URL", async ({ page }) => {
      const { listQueries } = await signedInAsAdmin(page);
      await page.goto("/admin/events");
      await expect(page.getByRole("heading", { level: 3, name: "Event 1" })).toBeVisible({ timeout: 30_000 });
      // Review opens the rest of the event under its row.
      await page.getByRole("button", { name: "Review Event 1" }).click();
      await expect(page.getByRole("article", { name: "Event 1" })).toContainText("General: A$32.30 incl. booking fee");
      await noSidewaysScroll(page);

      await page.getByRole("group", { name: "Show events" }).getByRole("button", { name: "Published" }).click();
      await expect(page).toHaveURL(/\/admin\/events\?status=published$/);
      await expect(page.getByRole("link", { name: "Door check-in: Event 3" })).toBeVisible();
      expect(listQueries.at(-1)).toBe("?status=published&upcoming=1");
      await noSidewaysScroll(page);

      await page.reload();
      await expect(page.getByRole("group", { name: "Show events" }).getByRole("button", { name: "Published" })).toHaveAttribute(
        "aria-pressed",
        "true",
        { timeout: 30_000 },
      );
    });

    test("Recently published: from the hub card, who published each, and Unpublish with a note for the organiser", async ({
      page,
    }) => {
      const { listQueries, unpublished } = await signedInAsAdmin(page);
      await page.goto("/admin");
      const card = page.getByRole("region", { name: "Manage" }).getByRole("link", { name: /^Recently published/ });
      await expect(card).toContainText("2 in the last 3 days", { timeout: 30_000 });
      await card.click();
      await expect(page).toHaveURL(/\/admin\/events\?status=published&view=recent$/);
      await expect(page.getByRole("heading", { level: 2, name: /^Recently published/ })).toBeVisible({ timeout: 30_000 });
      expect(listQueries.at(-1)).toBe("?status=published&recent=1");
      await expect(page.getByRole("button", { name: "Recently published" })).toHaveAttribute("aria-pressed", "true");
      const self = page.getByRole("article", { name: "Event 4" });
      await expect(self).toContainText("Published by the organiser · 2 h ago");
      await expect(page.getByRole("article", { name: "Event 5" })).toContainText("Published by Sheltüh · 26 h ago");
      await noSidewaysScroll(page);

      await self.getByRole("button", { name: "Unpublish Event 4…" }).click();
      const note = self.getByLabel("Reason (optional; the organiser sees this)");
      await expect(note).toBeFocused();
      await expect(self).toContainText("If they publish it again it comes to you for review.");
      // Off unless asked for: the organiser's next events stay as they are.
      const reviewFuture = self.getByRole("checkbox", { name: "Also review this organiser’s next events" });
      await expect(reviewFuture).not.toBeChecked();
      expect((await reviewFuture.locator("..").boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await note.fill("The photo isn't of this event.");
      await noSidewaysScroll(page);
      await self.getByRole("button", { name: "Yes, unpublish" }).click();
      await expect(page.getByText("Unpublished Event 4. It’s off the site and back with the organiser as a draft, with your note.")).toBeVisible();
      expect(unpublished).toEqual([{ reason: "The photo isn't of this event." }]);
      await expect(page.getByRole("article", { name: "Event 4" })).toHaveCount(0);
    });

    test("Find an organiser opens Approved, from the URL; a search keeps focus in the box", async ({ page }) => {
      const { organiserQueries } = await signedInAsAdmin(page);
      await page.goto("/admin");
      await page.getByRole("region", { name: "Manage" }).getByRole("link", { name: /^Find an organiser/ }).click();
      await expect(page).toHaveURL(/\/admin\/organisers\?status=approved$/, { timeout: 30_000 });
      await expect(page.getByRole("button", { name: "Approved" })).toHaveAttribute("aria-pressed", "true", {
        timeout: 30_000,
      });
      await expect(page.getByRole("heading", { level: 3, name: "Neon Collective" })).toBeVisible();
      const box = page.getByRole("searchbox", { name: "Search by name, email or handle" });
      await box.fill("neon");
      await box.press("Enter");
      await expect(page).toHaveURL(/\/admin\/organisers\?status=approved&q=neon$/);
      await expect(page.getByText("Matching “neon”.", { exact: true })).toBeVisible();
      await expect(box).toBeFocused();
      expect(organiserQueries.at(-1)).toBe("?status=approved&q=neon");
      await noSidewaysScroll(page);
    });

    test("an admin's door check-in leads back to the admin door list", async ({ page }) => {
      await signedInAsAdmin(page);
      await page.goto(`/dashboard/${event(3).eventId}/check-in`);
      const back = page.getByRole("link", { name: "← Admin door list" });
      await expect(back).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("heading", { level: 1, name: "Event 3" })).toBeVisible();
      await noSidewaysScroll(page);
      await back.click();
      await expect(page).toHaveURL(/\/admin\/events\?status=published&view=door$/);
      await expect(page.getByRole("heading", { level: 2, name: /^Sheltüh-run events/ })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("link", { name: "Door check-in: Event 3" })).toBeVisible();
    });

    test("Sales: the next thing to do, a person's record and moving them, by keyboard", async ({ page }) => {
      const { changes } = await salesPeople(page);
      await page.goto("/admin/sales");
      const write = page.getByRole("button", { name: "Follow up: Night Market" });
      await expect(write).toBeVisible({ timeout: 30_000 });
      await noSidewaysScroll(page);

      await write.press("Enter");
      const record = page.getByRole("dialog", { name: "Night Market" });
      await expect(record.getByRole("textbox", { name: "Email", exact: true })).toHaveValue(/Reply “stop” and I won’t email again\./);
      await noSidewaysScroll(page);
      await page.keyboard.press("Escape");
      await expect(record).toBeHidden();
      await expect(write).toBeFocused();

      const views = page.getByRole("navigation", { name: "Sales views" });
      await views.getByRole("link", { name: "Pipeline" }).press("Enter");
      await expect(page).toHaveURL(/\/admin\/sales\?view=pipeline/);
      await page.getByRole("button", { name: "Move Night Market" }).press("Enter");
      const sheet = page.getByRole("dialog", { name: "Move Night Market to" });
      await noSidewaysScroll(page);
      await sheet.getByRole("button", { name: "Talking" }).press("Enter");
      await expect(sheet).toBeHidden();
      await expect(page.getByText("Night Market moved to Talking.").first()).toBeVisible();
      await expect(page.getByRole("region", { name: /^Talking/ })).toContainText("1");
      expect(changes).toEqual([{ stage: "talking", step: "", was: { stage: "contacted", step: "" } }]);
      await noSidewaysScroll(page);

      for (const [view, seen] of [["List", "3 people"], ["Numbers", "Against targets"]]) {
        await views.getByRole("link", { name: view }).press("Enter");
        await expect(page.getByRole("heading", { level: 2, name: seen })).toBeVisible();
        await noSidewaysScroll(page);
      }
    });

    test("Sales: someone with an event coming up is first, tagged in every view, and the List filters by it", async ({ page }) => {
      const { people } = await salesPeople(page);
      const melbourneDay = (days: number) => salesDay(now + days * DAY);
      people.push(
        salesCard({ id: "p4", org: "Summer Fair", email: "hi@fair.example", stage: "contacted", createdAt: new Date(now - 6 * DAY).toISOString(), eventOn: melbourneDay(12), eventName: "Fair day", activity: people[0].activity }),
        // Emailed two days ago, so nothing else is due: here for their event alone.
        salesCard({ id: "p6", org: "Fernway", email: "hi@fernway.example", stage: "contacted", createdAt: new Date(now - 4 * DAY).toISOString(), eventOn: melbourneDay(20), activity: { ...people[0].activity, contactedAt: new Date(now - 2 * DAY).toISOString(), lastTryAt: new Date(now - 2 * DAY).toISOString() } }),
        salesCard({ id: "p5", org: "Old Mill", email: "hi@mill.example", createdAt: new Date(now - 2 * DAY).toISOString(), eventOn: melbourneDay(-3) }),
      );
      await page.goto("/admin/sales");
      // Due the same day as Night Market, and ahead of it.
      const next = page.locator("[data-sales-next-card]");
      await expect(next.getByRole("heading", { name: "Summer Fair" })).toBeVisible({ timeout: 30_000 });
      await expect(next).toContainText("Event soon");
      await expect(next).toContainText(/Fair day, .+, in 12 days/);
      await expect(page.getByText("Replies first, then anyone with an event in the next 3 weeks or just after one, then the longest overdue.")).toBeVisible();
      // Among new people too: added after Quiet Bar, listed before it.
      await expect(page.locator("[data-sales-person]")).toHaveText([/Fernway.*Pitch now.*Event soon/, /Night Market/, /Old Mill.*Just had an event/, /Quiet Bar/]);
      await noSidewaysScroll(page);

      await page.goto("/admin/sales?view=list&event=soon");
      await expect(page.getByRole("heading", { level: 2, name: "2 of 6 people" })).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("[data-sales-event]:visible")).toHaveText(["Event soon", "Event soon"]);
      await noSidewaysScroll(page);

      await page.locator('[data-sales-person="p4"]:visible').click();
      const record = page.getByRole("dialog", { name: "Summer Fair" });
      await expect(record.getByText(/Fair day, .+, in 12 days/)).toBeVisible();
      await noSidewaysScroll(page);
    });

    test("Sales: an email scheduled for later is in Today on its day, ready to open in Gmail, and not before", async ({ page }) => {
      const { changes } = await salesPeople(page);
      await page.goto("/admin/sales");
      const row = page.locator('[data-sales-person="p2"]');
      await expect(row).toContainText("Write email");
      await row.press("Enter");
      const record = page.getByRole("dialog", { name: "Quiet Bar" });
      await record.getByRole("button", { name: "Schedule for later" }).press("Enter");
      await expect(record.getByLabel("Schedule for")).toBeFocused();
      await noSidewaysScroll(page);
      // The first weekday after today in Melbourne.
      let day = addDays(salesDay(now), 1);
      while ([0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())) day = addDays(day, 1);
      await record.getByRole("button", { name: /^(Monday|Tuesday|Wednesday|Thursday|Friday), / }).first().press("Enter");
      await expect(record.getByLabel("Schedule for")).toHaveValue(day);
      await record.getByRole("button", { name: "Schedule email" }).press("Enter");
      await expect(record).toBeHidden();
      await expect(page.getByText(/^Email scheduled for .+\. Next is Night Market\.$/).first()).toBeVisible();
      expect(changes).toEqual([{ nextDate: day, nextStep: "Send email", was: { nextDate: null, nextStep: "" } }]);
      await expect(row).toBeHidden();

      // On the day.
      await page.clock.setFixedTime(new Date(`${day}T02:00:00Z`));
      await page.reload();
      await expect(row).toContainText("Send email");
      await expect(row).toContainText("Today");
      await noSidewaysScroll(page);
      await row.press("Enter");
      await expect(record.getByText("Email scheduled for today.")).toBeVisible();
      await expect(record.getByRole("button", { name: "Open in Gmail" })).toBeVisible();
      await expect(record.getByRole("button", { name: "Unschedule" })).toBeVisible();
      await noSidewaysScroll(page);
    });

    test("Sales: Back closes a record or asks about what's typed, and someone who asks us to stop is marked in one press", async ({ page }) => {
      const { changes } = await salesPeople(page);
      await page.goto("/admin/sales");
      const views = page.getByRole("navigation", { name: "Sales views" });
      await expect(page.getByRole("button", { name: "Follow up: Night Market" })).toBeVisible({ timeout: 30_000 });
      await views.getByRole("link", { name: "List" }).press("Enter");
      if (vp.width < 1024) {
        // Its sheet closes first, and what was chosen in it stays.
        const filters = page.getByRole("dialog", { name: "Filter and sort" });
        let shown = "all";
        for (const track of ["venue", "all"]) {
          await page.getByRole("button", { name: /^Filter and sort/ }).press("Enter");
          // The page has caught up with the address Back left (the router applies it a moment after the address changes).
          await expect(filters.getByLabel("Track")).toHaveValue(shown);
          await filters.getByLabel("Track").selectOption(track);
          await page.goBack();
          await expect(filters).toBeHidden();
          await expect(page).toHaveURL(track === "all" ? /\?view=list$/ : /\?view=list&track=venue$/);
          shown = track;
        }
      }
      const row = page.getByRole("button", { name: /^Night Market/ });
      const record = page.getByRole("dialog", { name: "Night Market" });

      await row.press("Enter");
      await expect(record).toBeVisible();
      await page.goBack();
      await expect(record).toBeHidden();
      await expect(page).toHaveURL(/\?view=list$/);
      await expect(row).toBeFocused();

      await row.press("Enter");
      const note = record.getByLabel("Add a note (optional)");
      await note.fill("Rang to say so");
      await page.goBack();
      const ask = page.getByRole("dialog", { name: "Discard what you’ve typed?" });
      await expect(ask).toBeVisible();
      await noSidewaysScroll(page);
      await ask.getByRole("button", { name: "Keep typing" }).press("Enter");
      await expect(note).toHaveValue("Rang to say so");
      await expect(note).toBeFocused();
      await note.fill("");

      await record.getByRole("button", { name: "They asked us to stop" }).press("Enter");
      await expect(record.getByText("Night Market won’t be contacted again.")).toBeVisible();
      await expect(record.getByRole("heading", { name: "What happened?" })).toBeFocused();
      expect(changes).toEqual([{ doNotContact: true, was: { doNotContact: false } }]);
      await page.keyboard.press("Escape");
      await expect(record).toBeHidden();
      // Closing takes the record's entry off with history.back(), which lands a moment after the record has gone.
      // A Back pressed before then is folded into it (one step instead of two), so wait for it to land.
      await expect.poll(() => page.evaluate(() => (history.state as Record<string, unknown> | null)?.salesOpen ?? null)).toBeNull();
      // No entry left over: Back leaves the List.
      await page.goBack();
      await expect(page).toHaveURL(/\/admin\/sales$/);
      await expect(views.getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
    });

    test("Trending page: no sideways scrolling", async ({ page }) => {
      await signedInAsAdmin(page);
      await page.goto("/admin/trending");
      await expect(page.getByText("Nothing boosted")).toBeVisible({ timeout: 30_000 });
      await page.getByRole("group", { name: "Show Trending" }).getByRole("button", { name: /^Ranked now/ }).click();
      await expect(page.getByText("Trending is hidden right now")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Admin");
      await noSidewaysScroll(page);
    });
  });
}

test.describe("approving by keyboard at 1280×900", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("searching and clearing the search keep focus in the search box", async ({ page }) => {
    const { listQueries } = await signedInAsAdmin(page);
    await page.goto("/admin/events");
    await expect(page.getByRole("heading", { level: 3, name: "Event 1" })).toBeVisible({ timeout: 30_000 });
    const box = page.getByRole("searchbox", { name: "Search by title or organiser" });
    await box.fill("event");
    await box.press("Enter");
    await expect(page).toHaveURL(/\/admin\/events\?q=event$/);
    await expect(page.getByText("Matching “event”.", { exact: true })).toBeVisible();
    await expect(box).toBeFocused();
    expect(listQueries.at(-1)).toBe("?status=pending_review&q=event&upcoming=0");
    // The same search again reloads the list.
    const before = listQueries.length;
    await box.press("Enter");
    await expect.poll(() => listQueries.length).toBe(before + 1);
    await page.getByRole("button", { name: "Clear search" }).first().click();
    await expect(page).toHaveURL(/\/admin\/events$/);
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("");
  });

  test("asks first, then announces the result and moves focus to the next event; the counts follow", async ({ page }) => {
    await signedInAsAdmin(page);
    await page.goto("/admin/events");
    const review = page.getByRole("button", { name: "Review Event 1" });
    await expect(review).toBeVisible({ timeout: 30_000 });
    await review.focus();
    await page.keyboard.press("Enter");
    await expect(review).toHaveAttribute("aria-expanded", "true");
    const approve = page.getByRole("button", { name: "Approve Event 1…" });
    await expect(approve).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: /^Events\s*, 2 waiting$/ })).toBeVisible();
    await approve.focus();
    await page.keyboard.press("Enter");
    const cancel = page.getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Publish and email followers" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: "Published Event 1." })).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: "Event 2" })).toBeFocused();
    await expect(page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: /^Events\s*, 1 waiting$/ })).toBeVisible();
  });
});

/** Answers /api/admin/invites* (after signedInAsAdmin, so these routes win); returns what was posted. */
async function mockInvites(page: Page) {
  const posted: { path: string; body: unknown }[] = [];
  let invites: AdminInviteRecord[] = [];
  const record = (email: string, overrides: Partial<AdminInviteRecord> = {}): AdminInviteRecord => ({
    inviteId: "22222222-2222-4222-8222-222222222222",
    kind: "organiser",
    email,
    status: "pending",
    organiserName: "Neon Collective",
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 14 * DAY).toISOString(),
    lastSentAt: new Date(now).toISOString(),
    sendCount: 1,
    ...overrides,
  });
  await page.route("**/api/admin/invites**", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (request.method() === "GET" && path === "/api/admin/invites") {
      const status = url.searchParams.get("status") ?? "pending";
      return route.fulfill({ json: { items: invites.filter((i) => i.status === status) } });
    }
    posted.push({ path, body: request.postData() ? request.postDataJSON() : undefined });
    if (path === "/api/admin/invites") {
      const created = record("mia@example.com");
      invites = [created];
      return route.fulfill({ status: 201, json: { invite: created, emailSent: true } });
    }
    if (path.endsWith("/resend")) {
      invites = invites.map((i) => ({ ...i, sendCount: i.sendCount + 1 }));
      return route.fulfill({ json: { invite: invites[0], emailSent: true } });
    }
    if (path.endsWith("/revoke")) {
      invites = invites.map((i) => ({ ...i, status: "revoked" as const, revokedAt: new Date().toISOString() }));
      return route.fulfill({ json: invites[0] });
    }
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  // The page's organiser links section (e2e/organiser-links.spec.ts): none yet.
  await page.route("**/api/admin/organiser-links", (route) => route.fulfill({ json: { items: [] } }));
  return posted;
}

for (const vp of [
  { width: 320, height: 640 },
  { width: 1280, height: 900 },
]) {
  test(`invites at ${vp.width}×${vp.height}: invite an organiser, resend it, revoke it`, async ({ page }) => {
    await page.setViewportSize(vp);
    await signedInAsAdmin(page);
    const posted = await mockInvites(page);
    await page.goto("/admin");
    await page.getByRole("region", { name: "Manage" }).getByRole("link", { name: "Invite someone" }).click();
    await expect(page).toHaveURL(/\/admin\/invites$/);
    await expect(page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: "Invites" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByText("No invites waiting")).toBeVisible({ timeout: 30_000 });

    const form = page.getByRole("form", { name: "Invite someone" });
    await form.getByLabel("Their email", { exact: true }).fill("mia@example.com");
    await form.getByLabel("Their email again").fill("mia@example.com");
    await form.getByLabel("Organiser name").fill("Neon Collective");
    await expect(form.getByLabel("Contact email")).toHaveValue("mia@example.com");
    await form.getByLabel("Description").fill("Loud nights in small rooms.");
    // The category chips are labels over visually hidden checkboxes: pick one by its label.
    await form.getByText("Music", { exact: true }).click();
    await expect(form.getByLabel("Music")).toBeChecked();
    await form.getByLabel("They asked to be invited (required)").check();
    await noSidewaysScroll(page);
    await form.getByRole("button", { name: "Send invite" }).click();

    await expect(form.getByText("Invite sent to mia@example.com. The link works for 14 days.")).toBeVisible();
    expect(posted[0]).toEqual({
      path: "/api/admin/invites",
      body: {
        kind: "organiser",
        email: "mia@example.com",
        consent: true,
        organiser: {
          displayName: "Neon Collective",
          contactEmail: "mia@example.com",
          description: "Loud nights in small rooms.",
          categories: ["live-music"],
          websiteUrl: null,
        },
      },
    });

    const article = page.getByRole("article", { name: "mia@example.com" });
    await expect(article).toContainText("Organiser: Neon Collective");
    await article.getByRole("button", { name: "Resend" }).click();
    await expect(article).toContainText("(2 emails)");
    expect(posted[1].path).toMatch(/\/resend$/);

    await article.getByRole("button", { name: "Revoke…" }).click();
    await expect(article.getByRole("button", { name: "Cancel" })).toBeFocused();
    await article.getByRole("button", { name: "Revoke invite" }).click();
    await expect(page.getByRole("article", { name: "mia@example.com" })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 2, name: "Invites waiting to be accepted" })).toBeFocused();
    expect(posted[2].path).toMatch(/\/revoke$/);
    await noSidewaysScroll(page);
  });
}

/** The header's height on a page, once its account links have settled. */
async function headerHeight(page: Page, path: string, ready: RegExp) {
  await page.goto(path);
  await expect(page.getByRole("link", { name: ready }).first()).toBeVisible({ timeout: 30_000 });
  const box = await page.locator("header").first().boundingBox();
  return Math.round(box?.height ?? 0);
}

test.describe("main nav", () => {
  for (const width of [1024, 1440]) {
    test(`the desktop header is the same height on every page at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await signedInAsAdmin(page, { signedIn: false });
      const heights: Record<string, number> = {};
      for (const path of ["/", "/search", "/events/event-1"]) heights[path] = await headerHeight(page, path, /^Sign in$/);
      const values = Object.values(heights);
      expect(new Set(values).size, JSON.stringify(heights)).toBe(1);
      // --header-h (app/globals.css) is 64px at every width (the 1203 frames' "Header · 64"): the header is exactly it.
      expect(values[0], JSON.stringify(heights)).toBe(64);
    });
  }

  // The admin's "Header" (807:10904) draws Admin with no count (the owner's call): what's waiting is on the admin's
  // own pages. Checked once the counts have loaded (the sub-nav shows them), so a count can't be still on its way.
  test("the header's Admin button and the avatar menu's Admin row carry no count, with things waiting", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signedInAsAdmin(page);
    await page.goto("/admin");
    await expect(page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: /^Events\s*, 2 waiting$/ })).toBeVisible({
      timeout: 30_000,
    });
    const primary = page.getByRole("navigation", { name: "Primary" });
    await expect(primary.getByRole("link", { name: "Admin", exact: true })).toBeVisible();
    await expect(primary.getByRole("link", { name: "Admin", exact: true })).toHaveText("Admin");
    await primary.getByRole("button", { name: "Account" }).click();
    const account = page.getByRole("navigation", { name: "Account" });
    await expect(account.getByRole("link", { name: "Admin", exact: true })).toBeVisible();
    await expect(page.locator("[data-admin-badge]")).toHaveCount(0);
    await expect(page.locator("header").getByRole("link", { name: /waiting/ })).toHaveCount(0);
  });

  test("the phone menu's Admin link carries no count either", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await signedInAsAdmin(page);
    await page.goto("/admin");
    await expect(page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: /^Events\s*, 2 waiting$/ })).toBeAttached({
      timeout: 30_000,
    });
    await page.getByRole("button", { name: "Menu" }).click();
    const admin = page.getByRole("navigation", { name: "Site menu" }).getByRole("link", { name: "Admin", exact: true });
    await expect(admin).toBeVisible();
    await expect(admin).toHaveText("Admin");
    await expect(page.locator("[data-admin-badge]")).toHaveCount(0);
    await noSidewaysScroll(page);
  });
});

test.describe("the sales pipeline with a mouse at 1280×900", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("dragging someone to another stage moves them, and Escape puts them back", async ({ page }) => {
    const { changes } = await salesPeople(page);
    await page.goto("/admin/sales?view=pipeline");
    const card = page.locator('[data-sales-card="p1"]').first();
    const contacted = page.getByRole("region", { name: /^Contacted/ });
    const talking = page.getByRole("region", { name: /^Talking/ });
    await expect(contacted.getByText("Night Market")).toBeVisible({ timeout: 30_000 });

    async function drag() {
      const from = await card.boundingBox();
      const to = await talking.boundingBox();
      if (!from || !to) throw new Error("The card or the column isn't on the page");
      await page.mouse.move(from.x + 40, from.y + 20);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width / 2, to.y + 80, { steps: 8 });
    }
    await drag();
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(contacted.getByText("Night Market")).toBeVisible();
    expect(changes).toEqual([]);

    await drag();
    await page.mouse.up();
    await expect(talking.getByText("Night Market")).toBeVisible();
    await expect(contacted.getByText("Night Market")).toBeHidden();
    await expect.poll(() => changes).toEqual([{ stage: "talking", step: "", was: { stage: "contacted", step: "" } }]);
    await expect(page.getByRole("dialog")).toBeHidden();
  });
});

test.describe("the sales role at 1280×900", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("opens the sales tracker with Sales its only place, and no other admin page", async ({ page }) => {
    const { asked } = await salesPeople(page, "sales");
    await page.goto("/admin/sales?view=pipeline");
    await expect(page.getByRole("region", { name: /^Contacted/ }).getByText("Night Market")).toBeVisible({ timeout: 30_000 });
    // The places, in the tab strip and the sidebar (collapsed on this page, and the strip hidden at this width): Sales alone.
    const places = page.locator('nav[aria-label="Admin"] a');
    await expect(places).not.toHaveCount(0);
    expect(new Set(await places.evaluateAll((links) => links.map((link) => link.getAttribute("href"))))).toEqual(new Set(["/admin/sales"]));
    // The header's way in is Sales, not Admin.
    const [header] = await page.getByRole("navigation", { name: "Primary" }).all();
    await expect(header.getByRole("link", { name: "Sales" })).toHaveAttribute("href", "/admin/sales");
    await expect(header.getByRole("link", { name: "Admin" })).toHaveCount(0);

    for (const path of ["/admin", "/admin/events", "/admin/organisers"]) {
      await page.goto(path);
      await expect(page.getByRole("alert").filter({ hasText: "sales tracker only" })).toHaveText("Your account has access to the sales tracker only.", { timeout: 30_000 });
      await expect(page.locator('nav[aria-label="Admin"]')).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Open the sales tracker" })).toHaveAttribute("href", "/admin/sales");
    }
    // Nothing of the admin's was asked for: only the sales tracker's API.
    expect(asked.filter((path) => path.startsWith("/api/admin/") && !path.startsWith("/api/admin/sales/"))).toEqual([]);
  });
});
