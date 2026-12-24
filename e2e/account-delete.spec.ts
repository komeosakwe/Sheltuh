import { expect, test, type Page } from "@playwright/test";

/**
 * /account/delete in a real browser (live mode, every /api/* request answered here): signed out it shows the
 * steps and Sign in back to the page; signed in, Delete my account → confirm → Request received, which stays on a
 * reload; and /account links to it. At a 320px phone and a 1280px desktop.
 */

const DAY = 86_400_000;

/** Signed in as mia@example.com; the account deletion route remembers a POST. */
async function signedIn(page: Page) {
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
      email: "mia@example.com",
      email_confirmed_at: new Date(now - 300 * DAY).toISOString(),
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: {},
      created_at: new Date(now - 300 * DAY).toISOString(),
    },
  };
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  const posts: string[] = [];
  let requestedAt: string | null = null;
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/me/account-deletion/cancel" && request.method() === "POST") {
      requestedAt = null;
      return route.fulfill({ json: { requested: false } });
    }
    if (path === "/api/me/account-deletion") {
      expect(request.headers().authorization).toBe("Bearer e2e.token.x");
      if (request.method() === "POST") {
        posts.push(path);
        requestedAt ??= new Date().toISOString();
      }
      return route.fulfill({ json: requestedAt ? { requested: true, requestedAt } : { requested: false } });
    }
    if (path === "/api/profiles/me") return route.fulfill({ status: 404, json: { error: "You haven't set up a profile yet." } });
    if (path === "/api/organisers/me") return route.fulfill({ status: 404, json: { error: "No organiser application." } });
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (path.startsWith("/api/favourites")) return route.fulfill({ json: { items: [], ids: [], eventIds: [] } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  return posts;
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const vp of [
  { width: 320, height: 640 },
  { width: 1280, height: 800 },
]) {
  test.describe(`/account/delete at ${vp.width}px`, () => {
    test.use({ viewport: vp });

    test("signed out: the steps, what's kept, and Sign in back to the page", async ({ page }) => {
      await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
      await page.goto("/account/delete");
      await expect(page.getByRole("heading", { level: 1, name: "Delete your Sheltüh account" })).toBeVisible();
      await expect(page.getByText(/Sheltüh Door app/).first()).toBeVisible();
      await expect(page.getByRole("heading", { name: "What’s kept, and for how long" })).toBeVisible();
      const signIn = page.getByRole("link", { name: "Sign in", exact: true }).last();
      await expect(signIn).toHaveAttribute("href", "/login?next=%2Faccount%2Fdelete", { timeout: 60_000 });
      await expect(page.getByRole("button", { name: "Delete my account" })).toHaveCount(0);
      await noSidewaysScroll(page);
    });

    test("signed in: confirm, then Request received, which stays on a reload; Cancel my request withdraws it", async ({ page }) => {
      const posts = await signedIn(page);
      await page.goto("/account/delete");
      const del = page.getByRole("button", { name: "Delete my account" });
      await del.click({ timeout: 60_000 });
      const cancel = page.getByRole("button", { name: "Cancel" });
      await expect(cancel).toBeFocused();
      const yes = page.getByRole("button", { name: "Yes, delete my account" });
      const box = await yes.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await noSidewaysScroll(page);
      await yes.click();
      const received = page.getByRole("heading", { name: "Request received" });
      await expect(received).toBeFocused();
      await expect(page.getByText(/the account mia@example\.com to be deleted/)).toBeVisible();
      expect(posts).toHaveLength(1);

      await page.reload();
      await expect(page.getByRole("heading", { name: "Request received" })).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole("button", { name: "Delete my account" })).toHaveCount(0);
      expect(posts).toHaveLength(1);
      await noSidewaysScroll(page);

      // Cancel my request: withdrawn, said, and Delete my account is back.
      await page.getByRole("button", { name: "Cancel my request" }).click();
      await expect(page.getByText("Your request is cancelled. Your account stays.")).toBeFocused();
      await expect(page.getByRole("button", { name: "Delete my account" })).toBeVisible();
      await page.reload();
      await expect(page.getByRole("button", { name: "Delete my account" })).toBeVisible({ timeout: 60_000 });
    });
  });
}

test("/account links to the deletion page instead of an email address", async ({ page }) => {
  await signedIn(page);
  await page.goto("/account");
  const link = page.getByRole("link", { name: "Delete your account" });
  await expect(link).toHaveAttribute("href", "/account/delete", { timeout: 60_000 });
  await link.click();
  await expect(page).toHaveURL(/\/account\/delete$/);
  await expect(page.getByRole("button", { name: "Delete my account" })).toBeVisible({ timeout: 60_000 });
});
