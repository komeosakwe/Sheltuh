import { expect, test, type Page } from "@playwright/test";

/**
 * The admin's New event (/admin/events/new, FINAL frame 807:12529) from 1280px: the steps' rail, the
 * form and the Preview column (the frame's phone card, following the draft), Hide / Show, and the card
 * opening the real event page in the Preview sheet. Live mode, signed in as an admin with a stored test
 * session, every /api/* request answered here.
 */

const DAY = 86_400_000;

async function signedInAsAdmin(page: Page) {
  const now = Date.now();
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
  // The storage key supabase-js derives from the placeholder URL (http://127.0.0.1:…/supabase-mock).
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/profiles/me") return route.fulfill({ json: { displayName: "Admin", suspended: false } });
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (path.startsWith("/api/favourites")) return route.fulfill({ json: { items: [], ids: [] } });
    if (path === "/api/admin/organisers") return route.fulfill({ json: { items: [] } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

test.use({ viewport: { width: 1440, height: 900 } });

test("admin editor at 1440: the Preview column sits beside the form, follows the draft, opens the real page, and hides and shows", async ({ page }) => {
  await signedInAsAdmin(page);
  await page.goto("/admin/events/new");
  const name = page.getByLabel("Event name", { exact: true });
  await expect(name).toBeVisible({ timeout: 30_000 });
  const frame = page.frameLocator("iframe[title='Event page preview']");

  const panel = page.getByRole("complementary", { name: "Event page preview" });
  await expect(panel).toBeVisible();
  // Three columns: the rail, the form, the preview (320px, the frame's), side by side.
  expect(Math.round((await panel.boundingBox())?.width ?? 0)).toBe(320);
  const form = await page.locator("[data-step-panel='1']").boundingBox();
  expect(form?.width ?? 0).toBeGreaterThanOrEqual(560);
  expect((await panel.boundingBox())?.x ?? 0).toBeGreaterThan((form?.x ?? 0) + (form?.width ?? 0));
  // No Preview button where the column is.
  await expect(page.getByRole("button", { name: "Preview event page", exact: true }).filter({ visible: true })).toHaveCount(1);
  await expect(panel.getByRole("button", { name: "Preview event page" })).toBeVisible();

  const card = panel.locator("[data-phone-preview]");
  await expect(card).toContainText("Untitled event");
  await name.fill("Neon Static");
  await expect(card).toContainText("Neon Static");

  // The card opens the real event page: following the draft, nothing in it a control (inert).
  await panel.getByRole("button", { name: "Preview event page" }).click();
  await expect(frame.getByRole("heading", { level: 1, name: "Neon Static" })).toBeVisible({ timeout: 30_000 });
  await expect(frame.locator("[data-event-preview]")).toHaveJSProperty("inert", true);
  await page.getByRole("dialog", { name: "Preview" }).getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Hide preview" }).click();
  await expect(card).toBeHidden();
  expect((await page.locator("[data-step-panel='1']").boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(560);
  await page.getByRole("button", { name: "Show preview" }).click();
  await expect(card).toBeVisible();
});
