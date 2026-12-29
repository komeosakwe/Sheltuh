import { expect, test, type Page } from "@playwright/test";
import type { AdminShareCounts, AdminSummary, ShareMethod } from "@/lib/api/types";

/**
 * /admin/shares (docs/architecture.md, "Share counts") in a real browser, at a phone's and a laptop's width: the
 * figures, every method, and each event's methods, with no sideways scrolling. Live mode, signed in as an admin
 * with a stored test session (the Supabase URL is a local placeholder), every /api/* request answered here.
 * SHARES_SCREENSHOTS=<dir> also saves a full-page screenshot of each width there.
 */

const DAY = 86_400_000;
const now = Date.now();

const SUMMARY: AdminSummary = {
  reportsOpen: { count: 0, oldestAt: null },
  eventsPending: { count: 0, soonestStartsAt: null, startingSoon: 0, startingSoonHours: 72 },
  organisersPending: { count: 0, oldestAt: null },
  emailsFailed: { count: 0 },
  emailsRetrying: { count: 0 },
  doorEvents: { count: 0, windowHours: 24 },
};

const METHODS: ShareMethod[] = ["native_share", "copy_link", "instagram_story", "story_download", "whatsapp", "messages", "email", "app_share"];
const counts = (c: Partial<Record<ShareMethod, [number, number]>>) =>
  METHODS.map((method) => ({ method, last30Days: c[method]?.[0] ?? 0, allTime: c[method]?.[1] ?? 0 }));

const day = (offset: number) => new Date(now + offset * DAY).toISOString().slice(0, 10);

const REPORT: AdminShareCounts = {
  available: true,
  recentFrom: day(-29),
  countedSince: day(-60),
  totals: {
    last30Days: 61,
    allTime: 148,
    byMethod: counts({ native_share: [14, 40], copy_link: [21, 51], instagram_story: [12, 25], story_download: [6, 13], whatsapp: [3, 8], messages: [1, 3], email: [0, 2], app_share: [4, 6] }),
  },
  eventCount: 3,
  events: [
    {
      eventId: "00000000-0000-4000-8000-000000000001",
      title: "Neon Static: four bands, one very long night at the Tote",
      slug: "neon-static",
      status: "published",
      startsAt: new Date(now + 5 * DAY).toISOString(),
      timeZone: "Australia/Melbourne",
      last30Days: 40,
      allTime: 96,
      byMethod: counts({ native_share: [10, 28], copy_link: [15, 33], instagram_story: [9, 20], story_download: [3, 9], whatsapp: [2, 4], app_share: [1, 2] }),
    },
    {
      eventId: "00000000-0000-4000-8000-000000000002",
      title: "Zine Fair",
      slug: "zine-fair",
      status: "published",
      startsAt: new Date(now + 12 * DAY).toISOString(),
      timeZone: "Australia/Perth",
      last30Days: 19,
      allTime: 44,
      byMethod: counts({ native_share: [4, 12], copy_link: [6, 16], instagram_story: [3, 5], story_download: [3, 4], whatsapp: [1, 4], messages: [1, 3], email: [0, 2], app_share: [1, 2] }),
    },
    {
      eventId: "00000000-0000-4000-8000-000000000003",
      title: "Print Club Open Studio",
      slug: "print-club",
      status: "draft",
      startsAt: new Date(now - 20 * DAY).toISOString(),
      timeZone: "Australia/Melbourne",
      last30Days: 2,
      allTime: 8,
      byMethod: counts({ copy_link: [0, 2], app_share: [2, 2], story_download: [0, 0] }),
    },
  ],
};

async function signedInAsAdmin(page: Page) {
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
      app_metadata: { provider: "email", role: "admin" },
      user_metadata: {},
      created_at: new Date(now - 300 * DAY).toISOString(),
    },
  };
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/admin/summary") return route.fulfill({ json: SUMMARY });
    if (path === "/api/admin/shares") return route.fulfill({ json: REPORT });
    if (path === "/api/organisers/me") return route.fulfill({ status: 404, json: { error: "No organiser." } });
    return route.fulfill({ status: 404, json: { error: "Not found." } });
  });
}

for (const vp of [
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
]) {
  test.describe(`admin shares at ${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp });

    test("the figures, every method, and each event's methods, with no sideways scrolling", async ({ page }) => {
      await signedInAsAdmin(page);
      await page.goto("/admin/shares");
      await expect(page.getByRole("heading", { level: 1, name: "Shares" })).toBeVisible({ timeout: 30_000 });
      const byMethod = page.getByRole("table", { name: "By method" });
      await expect(byMethod).toBeVisible();
      await expect(byMethod.getByRole("row")).toHaveCount(METHODS.length + 1);
      await expect(page.getByLabel("Shares", { exact: true })).toContainText("148");
      const events = page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3 }) });
      await expect(events).toHaveCount(3);
      await expect(events.first().getByRole("link", { name: /^Neon Static/ })).toHaveAttribute(
        "href",
        "/admin/events/00000000-0000-4000-8000-000000000001/analytics",
      );
      await expect(events.nth(2)).toContainText("Draft");
      const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(scroll).toBeLessThanOrEqual(0);
      const dir = process.env.SHARES_SCREENSHOTS;
      if (dir) await page.screenshot({ path: `${dir}/admin-shares-${vp.width}.png`, fullPage: true });
    });
  });
}

test("the Overview's Manage links to Shares", async ({ page }) => {
  await signedInAsAdmin(page);
  await page.goto("/admin");
  const card = page.getByRole("region", { name: "Manage" }).getByRole("link", { name: /^Shares/ });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.click();
  await expect(page).toHaveURL(/\/admin\/shares$/);
  await expect(page.getByRole("heading", { level: 1, name: "Shares" })).toBeVisible();
});
