import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * /account/delete in a real browser (live mode; every /api/* request and Supabase Auth answered here): the public
 * page signed out, and the signed-in journey, confirming it's you with a password, then deleting, at a 375px phone
 * and a 1280px desktop; then a host, an admin, and a server with self-serve deletion off (its 503). The dev server
 * has ACCOUNT_DELETION=1 (playwright.config.ts); the demo's page, with it off, is in e2e/demo.spec.ts. Screenshots
 * go to E2E_SCREENSHOT_DIR when it's set.
 */

const DAY = 86_400_000;
const SHOTS = process.env.E2E_SCREENSHOT_DIR;
const TOKEN_KEY = "sb-127-auth-token";

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

function session() {
  const now = Date.now();
  return {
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
      last_sign_in_at: new Date(now - 2 * DAY).toISOString(),
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: {},
      created_at: new Date(now - 300 * DAY).toISOString(),
    },
  };
}

/**
 * Signed in as mia@example.com, a member (not an organiser). `recent`: what GET /api/me/account-deletion says
 * about this session's sign-in, until a password sign-in here (Supabase's token endpoint) makes it recent. Records
 * the DELETE /api/me bodies and Supabase's logout scopes.
 */
async function signedIn(
  page: Page,
  { recent, mode = "delete", unavailable = false }: { recent: boolean; mode?: "delete" | "host" | "support" | "admin"; unavailable?: boolean },
) {
  let recentSignIn = recent;
  const deletes: unknown[] = [];
  const logouts: string[] = [];
  await page.addInitScript(([key, s]) => {
    // Only on the first load: the deletion signs this browser out, and a reload must not sign it back in.
    if (!sessionStorage.getItem("e2e-seeded")) {
      localStorage.setItem(key, JSON.stringify(s));
      sessionStorage.setItem("e2e-seeded", "1");
    }
  }, [TOKEN_KEY, session()] as const);
  await page.route("**/supabase-mock/**", (route: Route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/token") && url.searchParams.get("grant_type") === "password") {
      recentSignIn = true;
      const fresh = session();
      fresh.access_token = "e2e.token.fresh";
      fresh.user.last_sign_in_at = new Date().toISOString();
      return route.fulfill({ status: 200, json: fresh });
    }
    if (url.pathname.endsWith("/logout")) {
      logouts.push(url.searchParams.get("scope") ?? "");
      return route.fulfill({ status: 204, body: "" });
    }
    return route.fulfill({ status: 200, json: {} });
  });
  await page.route("**/api/**", (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/me/account-deletion" && request.method() === "GET") {
      if (unavailable) {
        return route.fulfill({
          status: 503,
          json: { error: "You can't delete your account here yet.", code: "account_deletion_unavailable" },
        });
      }
      return route.fulfill({
        json: {
          mode,
          recentSignIn,
          withdrawsBuyerDetails: true,
          upcoming: { bought: 2, received: 0 },
          ...(mode === "host" ? { host: { name: "Northside Noise" } } : {}),
        },
      });
    }
    if (path === "/api/me" && request.method() === "DELETE") {
      deletes.push(request.postDataJSON());
      return route.fulfill({ status: 204, body: "" });
    }
    if (path === "/api/me") {
      return route.fulfill({ json: { upcomingCount: 2 } });
    }
    if (path === "/api/profiles/me") return route.fulfill({ status: 404, json: { error: "No profile." } });
    if (path === "/api/organisers/me") return route.fulfill({ status: 404, json: { error: "No organiser application." } });
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (path.startsWith("/api/favourites")) return route.fulfill({ json: { items: [], ids: [], eventIds: [] } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  return { deletes, logouts };
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function height(locator: ReturnType<Page["locator"]>) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("not rendered");
  return box.height;
}

for (const vp of [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 800 },
]) {
  test.describe(`/account/delete at ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test("signed out: the public explainer in the panel, with no sidebar or tabs, and Sign in coming back here", async ({ page }) => {
      await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
      await page.goto("/account/delete");
      await expect(page.getByRole("heading", { level: 1, name: "Delete your Sheltüh account" })).toBeVisible({
        timeout: 60_000,
      });
      const signIn = page.getByRole("main").getByRole("link", { name: "Sign in", exact: true });
      await expect(signIn).toHaveAttribute("href", "/login?next=%2Faccount%2Fdelete");
      expect(await height(signIn)).toBeGreaterThanOrEqual(44);
      await expect(page.getByRole("heading", { name: "What’s deleted straight away" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "What’s kept, and for how long" })).toBeVisible();
      await expect(page.locator("[data-account-shell]")).toBeVisible();
      await expect(page.locator("[data-account-sidebar]")).toHaveCount(0);
      await expect(page.locator("[data-account-tabs]")).toHaveCount(0);
      await expect(page).toHaveTitle("Delete your account — Sheltüh");
      await noSidewaysScroll(page);
      await shot(page, `account-delete-signed-out-${vp.name}`);
    });

    test("signed in: confirm it's you with the password, then delete; signed out here, and the page says it's deleted", async ({
      page,
    }) => {
      const { deletes, logouts } = await signedIn(page, { recent: false });
      await page.goto("/account/delete");
      const confirm = page.getByRole("heading", { name: "Confirm it’s you" });
      await expect(confirm).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText("You have tickets for upcoming events")).toBeVisible();
      await expect(page.getByText("Bought: 2 events")).toBeVisible();
      await expect(page.getByRole("button", { name: "Delete account" })).toHaveCount(0);
      await expect(page.getByRole("textbox", { name: "Email" })).toHaveValue("mia@example.com");
      await noSidewaysScroll(page);
      await shot(page, `account-delete-confirm-${vp.name}`);

      await page.getByLabel("Password").fill("hunter2");
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      const deleteButton = page.getByRole("button", { name: "Delete account" });
      await expect(deleteButton).toBeFocused();
      expect(await height(deleteButton)).toBeGreaterThanOrEqual(44);

      await deleteButton.click();
      const group = page.getByRole("group", { name: "Delete your Sheltüh account?" });
      await expect(group.getByRole("button", { name: "Cancel" })).toBeFocused();
      await noSidewaysScroll(page);
      await shot(page, `account-delete-confirm-step-${vp.name}`);
      await page.keyboard.press("Escape");
      await expect(deleteButton).toBeFocused();

      await deleteButton.click();
      await group.getByRole("button", { name: "Yes, delete my account" }).click();
      const deleted = page.getByRole("heading", { level: 1, name: "Your account is deleted" });
      await expect(deleted).toBeFocused();
      expect(deletes).toEqual([{ confirm: "DELETE" }]);
      // This browser only: the account's other sessions died with it.
      await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), TOKEN_KEY)).toBeNull();
      expect(logouts).toEqual(["local"]);
      await expect(page.getByRole("link", { name: "Back to Sheltüh" })).toHaveAttribute("href", "/");
      await expect(page.locator("[data-account-sidebar]")).toHaveCount(0);
      await noSidewaysScroll(page);
      await shot(page, `account-delete-deleted-${vp.name}`);
    });

    test("a host can't delete here: why, the support email, what's kept, and nothing to press", async ({ page }) => {
      const { deletes } = await signedIn(page, { recent: true, mode: "host" });
      await page.goto("/account/delete");
      const host = page.getByRole("region", { name: "Your host page: Northside Noise" });
      await expect(host).toBeVisible({ timeout: 60_000 });
      await expect(host).toContainText("Because you host on Sheltüh, you can’t delete your account yourself.");
      await expect(host).toContainText("We’ll reply within 30 days about closing Northside Noise and your account.");
      await expect(host.getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
      await expect(page.getByRole("heading", { name: "What goes when your account is closed" })).toBeVisible();
      await expect(page.getByRole("button", { name: /delet/i })).toHaveCount(0);
      expect(deletes).toEqual([]);
      await noSidewaysScroll(page);
      await shot(page, `account-delete-host-${vp.name}`);
    });

    test("an account our support team closes: one neutral line with the address, and nothing to press", async ({ page }) => {
      const { deletes } = await signedIn(page, { recent: true, mode: "support" });
      await page.goto("/account/delete");
      const support = page.getByRole("region", { name: "Contact support" });
      await expect(support).toContainText(
        "We need to close this account for you. Email support@sheltuh.com.au from the address on your account.",
        { timeout: 60_000 },
      );
      await expect(support.getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
      await expect(page.getByRole("button", { name: /delet/i })).toHaveCount(0);
      expect(deletes).toEqual([]);
      await noSidewaysScroll(page);
      await shot(page, `account-delete-support-${vp.name}`);
    });

    test("an admin can't delete here either", async ({ page }) => {
      const { deletes } = await signedIn(page, { recent: true, mode: "admin" });
      await page.goto("/account/delete");
      const admin = page.getByRole("region", { name: "Admin account" });
      await expect(admin).toContainText("Admin accounts can’t be deleted here.", { timeout: 60_000 });
      await expect(page.getByRole("button", { name: /delet/i })).toHaveCount(0);
      expect(deletes).toEqual([]);
      await noSidewaysScroll(page);
      await shot(page, `account-delete-admin-${vp.name}`);
    });

    test("self-serve deletion off on the server (its 503): Contact support, with the address and nothing to press", async ({ page }) => {
      const { deletes } = await signedIn(page, { recent: true, unavailable: true });
      await page.goto("/account/delete");
      const support = page.getByRole("region", { name: "Contact support" });
      await expect(support).toContainText("You can’t delete your account here yet.", { timeout: 60_000 });
      await expect(support).toContainText("from mia@example.com to have it deleted.");
      await expect(support.getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
      await expect(page.getByRole("button", { name: /delet/i })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "What’s deleted straight away" })).toHaveCount(0);
      expect(deletes).toEqual([]);
      await noSidewaysScroll(page);
      await shot(page, `account-delete-unavailable-${vp.name}`);
    });
  });
}

for (const vp of [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 800 },
]) {
  test.describe(`the policy and help pages at ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test("the delete page's privacy link lands on Deleting your account, and help answers how", async ({ page }) => {
      await page.goto("/privacy#account-deletion");
      const section = page.locator("section#account-deletion");
      await expect(section.getByRole("heading", { name: "Deleting your account" })).toBeInViewport({ timeout: 60_000 });
      await expect(section).toContainText("You can delete your account yourself: sign in, go to Settings, then Delete your account.");
      await expect(section).toContainText("a record that the account was deleted (its id and the time, nothing else) for 35 days.");
      await expect(page.getByRole("link", { name: "Deleting your account" })).toHaveCount(2);
      await noSidewaysScroll(page);
      await shot(page, `privacy-account-deletion-${vp.name}`);

      await page.goto("/help#delete-account");
      const answer = page.locator("section#delete-account");
      await expect(answer.getByRole("heading", { name: "How do I delete my account?" })).toBeVisible({ timeout: 60_000 });
      await answer.getByRole("link", { name: "Delete your account" }).click();
      await expect(page).toHaveURL(/\/account\/delete$/);
    });
  });
}

test.describe("Settings at 1280px", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("Delete your account opens the delete page", async ({ page }) => {
    await signedIn(page, { recent: true });
    await page.goto("/account");
    const card = page.getByRole("region", { name: "Delete account" });
    await card.getByRole("link", { name: "Delete your account" }).click({ timeout: 60_000 });
    await expect(page).toHaveURL(/\/account\/delete$/);
    await expect(page.getByRole("button", { name: "Delete account" })).toBeVisible({ timeout: 30_000 });
  });
});
