import { expect, test, type Page } from "@playwright/test";

/**
 * The organiser's Settings (Latte's 434:7610 / 492:17865) and the Analytics head and top bar (FINAL 807:11685) in a
 * real browser: live mode, signed in with a stored test session (no network: the Supabase URL is a local
 * placeholder), every /api/* request answered here.
 */

const DAY = 86_400_000;

function totals(overrides: Record<string, unknown> = {}) {
  return { views: 0, orders: 0, ticketsSold: 0, grossCents: 0, netCents: 0, feesCents: 0, refundedCents: 0, conversionRate: null, ...overrides };
}

async function signedInOrganiser(page: Page) {
  const now = Date.now();
  const session = {
    access_token: "e2e.token.x",
    token_type: "bearer",
    expires_in: 31_536_000,
    expires_at: Math.floor(now / 1000) + 31_536_000,
    refresh_token: "r",
    user: {
      id: "u1",
      aud: "authenticated",
      role: "authenticated",
      email: "hello@hereandnow.example",
      email_confirmed_at: new Date(now - 300 * DAY).toISOString(),
      app_metadata: { provider: "google", providers: ["google"] },
      user_metadata: {},
      created_at: new Date(now - 300 * DAY).toISOString(),
    },
  };
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  // The Sale emails switch, as the server would keep it.
  let saleEmails = true;
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/organisers/me") {
      return route.fulfill({
        json: {
          ownerUserId: "u1",
          organiserId: "org-demo",
          displayName: "Here & Now Collective",
          contactEmail: "hello@hereandnow.example",
          description: "Phone-free nights for people who want to be in the room.",
          categories: ["live-music"],
          status: "approved",
          logoUrl: "/api/organisers/org-1/logo?v=1",
          createdAt: new Date(now - 200 * DAY).toISOString(),
          updatedAt: new Date(now - 2 * DAY).toISOString(),
          payoutsEnabled: true,
        },
      });
    }
    if (path === "/api/organisers/me/events") return route.fulfill({ json: { items: [] } });
    if (path === "/api/organisers/me/analytics/overview") {
      const to = new Date().toISOString().slice(0, 10);
      const from = new Date(now - 29 * DAY).toISOString().slice(0, 10);
      const event = (eventId: string, title: string, views: number) => ({
        eventId,
        title,
        slug: eventId,
        status: "published",
        startsAt: new Date(now + 10 * DAY).toISOString(),
        timeZone: "Australia/Melbourne",
        totals: totals({ views, orders: 2, ticketsSold: 3, grossCents: 6000, netCents: 5400, conversionRate: 2 / views }),
      });
      return route.fulfill({
        json: {
          range: { from, to },
          viewsTrackedSince: "2026-01-01",
          totals: totals({ views: 300, orders: 4, ticketsSold: 6, grossCents: 12000, netCents: 10800, conversionRate: 4 / 300 }),
          byDay: [],
          events: [event("e1", "Neon Static: warehouse night", 200), event("e2", "Late Bloom Markets", 100)],
          eventsTruncated: false,
          outboundClicks: null,
          followerCount: 3,
        },
      });
    }
    if (path === "/api/profiles/me") return route.fulfill({ json: { displayName: "Here & Now", suspended: false } });
    if (path === "/api/organisers/me/sale-emails") {
      if (route.request().method() === "PUT") saleEmails = (route.request().postDataJSON() as { enabled: boolean }).enabled;
      return route.fulfill({ json: { available: true, enabled: saleEmails } });
    }
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (path.startsWith("/api/favourites")) return route.fulfill({ json: { items: [], ids: [] } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const width of [390, 1440]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("Settings: Organiser profile and Team, then Notifications and Sign-in (two columns from 768px), and the Public profile card", async ({ page }) => {
      await signedInOrganiser(page);
      await page.goto("/dashboard/profile");
      await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText("Your organiser profile, team and notifications.")).toHaveCount(0);
      const profile = page.getByRole("region", { name: "Organiser profile" });
      await expect(profile.getByLabel("Name")).toHaveValue("Here & Now Collective");
      await expect(profile.getByLabel("About")).toHaveValue("Phone-free nights for people who want to be in the room.");
      const team = page.getByRole("region", { name: "Team" });
      await expect(team.getByText("Owner")).toBeVisible();
      const signIn = page.getByRole("region", { name: "Sign-in" });
      await expect(signIn).toContainText("Signed in as hello@hereandnow.example · Google");
      await expect(page.getByRole("region", { name: "Public profile" }).getByLabel("Website (optional)")).toBeVisible();

      const profileBox = await profile.boundingBox();
      const notifications = page.getByRole("region", { name: "Notifications" });
      await expect(notifications).toBeVisible();
      const notificationsBox = await notifications.boundingBox();
      const signInBox = await signIn.boundingBox();
      const teamBox = await team.boundingBox();
      if (!profileBox || !notificationsBox || !signInBox || !teamBox) throw new Error("no cards");
      if (width >= 768) {
        // Notifications beside Organiser profile, as the frame's right column, and Sign-in under it.
        expect(Math.abs(notificationsBox.y - profileBox.y)).toBeLessThan(2);
        expect(Math.abs(signInBox.x - notificationsBox.x)).toBeLessThan(2);
        expect(signInBox.x).toBeGreaterThan(profileBox.x + profileBox.width);
      } else {
        // Stacked: profile, Team, Notifications, then Sign-in.
        expect(teamBox.y).toBeGreaterThan(profileBox.y + profileBox.height);
        expect(notificationsBox.y).toBeGreaterThan(teamBox.y + teamBox.height);
      }
      expect(signInBox.y).toBeGreaterThan(notificationsBox.y + notificationsBox.height);
      await noSidewaysScroll(page);
    });

    test("Settings: a sale email's link lands on the Sale emails switch, which stays off once turned off", async ({ page }) => {
      await signedInOrganiser(page);
      await page.goto("/dashboard/profile#sale-emails");
      const card = page.getByRole("region", { name: "Notifications" });
      await expect(card.getByRole("heading", { name: "Notifications" })).toBeFocused({ timeout: 30_000 });
      await expect(card).toBeInViewport();
      const toggle = card.getByRole("switch", { name: "Sale emails" });
      await expect(toggle).toBeChecked();
      await toggle.click();
      await expect(card.getByRole("status")).toHaveText("Sale emails are off.");
      await noSidewaysScroll(page);
      await page.reload();
      await expect(toggle).not.toBeChecked({ timeout: 30_000 });
    });

    test("Analytics: a black H1, the toolbar, ••• with the range, compare and export, and By event's rows", async ({ page }) => {
      await signedInOrganiser(page);
      await page.goto("/dashboard/analytics");
      const h1 = page.getByRole("heading", { level: 1, name: "Analytics" });
      await expect(page.getByRole("region", { name: "By event" })).toBeVisible({ timeout: 30_000 });
      const [h1Colour, bodyColour] = await h1.evaluate((el) => [
        getComputedStyle(el).color,
        getComputedStyle(document.body).color,
      ]);
      expect(h1Colour).toBe(bodyColour);

      await expect(page.getByRole("combobox", { name: "Date range" })).toBeHidden();
      const more = page.getByRole("button", { name: "Date range and export" });
      expect((await more.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await more.click();
      await expect(page.getByRole("combobox", { name: "Date range" })).toBeVisible();
      await expect(page.getByRole("checkbox", { name: "Compare with the previous period" })).toBeVisible();
      const exportButton = page.getByRole("button", { name: /Export CSV/ });
      await expect(exportButton).toBeVisible();
      // The panel stays on screen.
      const panel = await page.locator("[data-analytics-more]").boundingBox();
      if (!panel) throw new Error("no panel");
      expect(panel.x).toBeGreaterThanOrEqual(0);
      expect(panel.x + panel.width).toBeLessThanOrEqual(width);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("combobox", { name: "Date range" })).toBeHidden();
      await expect(more).toBeFocused();

      const byEvent = page.getByRole("region", { name: "By event" });
      if (width === 390) {
        // Rows that open, by touch or keyboard, on to the event's own report.
        const row = byEvent.getByRole("button", { name: /^Neon Static: warehouse night/ });
        await expect(row).toHaveAccessibleName(/^Neon Static: warehouse night Published .* Views 200 Tickets 3$/);
        await expect(byEvent.getByRole("table")).toBeHidden();
        await row.focus();
        await page.keyboard.press("Enter");
        await expect(row).toHaveAttribute("aria-expanded", "true");
        await expect(byEvent.locator("dl > div:visible")).toHaveCount(6);
        await expect(byEvent.getByRole("link", { name: "Event analytics for Neon Static: warehouse night" })).toHaveAttribute(
          "href",
          "/dashboard/events/e1/analytics",
        );
        // The search is behind the toolbar's magnifier.
        await page.getByRole("button", { name: "Search your events" }).click();
        await expect(page.getByRole("searchbox", { name: "Search your events" })).toBeFocused();
      } else {
        await expect(byEvent.getByRole("button")).toHaveCount(0);
      }
      const event = (name: string) => byEvent.getByRole(width === 390 ? "button" : "link", { name: new RegExp(`^${name}`) });
      await expect(event("Neon Static: warehouse night")).toBeVisible();
      await page.getByRole("searchbox", { name: "Search your events" }).fill("bloom");
      await expect(event("Late Bloom Markets")).toBeVisible();
      await expect(event("Neon Static: warehouse night")).toHaveCount(0);
      await noSidewaysScroll(page);
      const field = page.getByRole("searchbox", { name: "Search your events" });
      if (width === 390) {
        // × clears the search, brings the chips back and leaves the focus on the magnifier.
        await page.getByRole("button", { name: "Close search" }).click();
        await expect(field).toBeHidden();
        await expect(page.getByRole("button", { name: "Search your events" })).toBeFocused();
        await expect(event("Neon Static: warehouse night")).toBeVisible();
      } else {
        // A window made narrow keeps the field while its words are being deleted.
        await page.setViewportSize({ width: 390, height: 844 });
        await field.fill("");
        await expect(field).toBeFocused();
      }
    });
  });
}

test("/dashboard/settings goes to Settings", async ({ page }) => {
  await signedInOrganiser(page);
  await page.goto("/dashboard/settings");
  await expect(page).toHaveURL(/\/dashboard\/profile$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible({ timeout: 30_000 });
});
