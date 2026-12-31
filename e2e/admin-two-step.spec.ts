import { expect, test, type Page } from "@playwright/test";
import { RIGHT_CODE, SECRET, signedInAsAdminWithTwoStep, VERIFIED_FACTOR } from "./two-step-mocks";

/**
 * Two-step sign-in for admins in a real browser, with the real Supabase client against a stand-in for
 * Supabase Auth's MFA endpoints (e2e/two-step-mocks.ts): setting up an authenticator app, a wrong code,
 * the code asked for when the API answers `mfa_required` (and the set-up, for an admin who has no app
 * yet), removing it, and the admin pages as they were while the API doesn't ask.
 */

const codeField = (page: Page) => page.getByRole("textbox", { name: "6-digit code" });

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const vp of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test.describe(`two-step sign-in at ${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp });

    test("setting it up: the QR code and the key, a wrong code, then the right one turns it on", async ({ page }) => {
      const world = await signedInAsAdminWithTwoStep(page);
      await page.goto("/admin");
      await page.getByRole("region", { name: "Manage" }).getByRole("link", { name: "Two-step sign-in" }).click();
      await expect(page).toHaveURL(/\/admin\/two-step$/);
      await expect(page.getByRole("heading", { level: 1, name: "Two-step sign-in" })).toBeVisible();
      const status = page.getByRole("region", { name: "Authenticator app" });
      await expect(status.getByText("Off", { exact: true })).toBeVisible();

      await status.getByRole("button", { name: "Set up" }).click();
      const setup = page.getByRole("region", { name: "Set up two-step sign-in" });
      await expect(setup.getByRole("heading", { name: "Set up two-step sign-in" })).toBeFocused();
      await expect(setup.getByRole("img", { name: "QR code to set up your authenticator app" })).toBeVisible();
      // The key, in fours, is the one Supabase Auth returned.
      const key = setup.locator("[data-two-step-key]");
      expect((await key.innerText()).replace(/\s/g, "")).toBe(SECRET);
      await noSidewaysScroll(page);

      const field = codeField(page);
      await expect(field).toHaveAttribute("inputmode", "numeric");
      await expect(field).toHaveAttribute("autocomplete", "one-time-code");
      await field.fill("000000");
      await setup.getByRole("button", { name: "Turn on" }).click();
      await expect(field).toHaveAccessibleDescription("That code isn’t right. Check your app and try again.");
      await expect(field).toHaveAttribute("aria-invalid", "true");
      await expect(field).toBeFocused();
      await expect(field).toHaveValue("");
      expect(world.factors.every((f) => f.status === "unverified")).toBe(true);

      await field.fill(RIGHT_CODE);
      await field.press("Enter");
      await expect(page.getByRole("status").filter({ hasText: "Two-step sign-in is on." })).toBeVisible();
      await expect(status.getByText("On", { exact: true })).toBeVisible();
      await expect(status.getByRole("heading", { name: "Authenticator app" })).toBeFocused();
      await expect(status.getByRole("button", { name: "Remove" })).toBeVisible();
      expect(world.factors.filter((f) => f.status === "verified")).toHaveLength(1);
      // Never asked for a code by the API: the switch is off.
      expect(world.refused).toEqual([]);
      await noSidewaysScroll(page);
    });

    test("the API asks for a code: a wrong one, then the right one, and the admin page follows", async ({ page }) => {
      const world = await signedInAsAdminWithTwoStep(page, { requireCode: true, enrolled: true });
      await page.goto("/admin/invites");
      await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: "Invites" })).toHaveCount(0);
      expect(world.refused).toContain("/api/admin/summary");
      const field = codeField(page);
      await expect(field).toBeFocused();
      await noSidewaysScroll(page);

      // Nothing typed: said at the field, and nothing is sent.
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(field).toHaveAccessibleDescription("Enter the 6-digit code");
      expect(world.authCalls).toEqual([]);

      await field.fill("999999");
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(field).toHaveAccessibleDescription("That code isn’t right. Check your app and try again.");
      await expect(field).toBeFocused();

      await field.fill(RIGHT_CODE);
      await page.getByRole("button", { name: "Continue" }).click();
      // The page that was asked for, on the session the code upgraded.
      await expect(page.getByRole("heading", { level: 1, name: "Invites" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Enter your code" })).toHaveCount(0);
      await expect(page.locator("[data-admin-main]")).toBeFocused();
      expect(world.authCalls).toContain(`POST /factors/${VERIFIED_FACTOR}/verify`);

      // Still let in after a reload: the upgraded session is the stored one.
      const refusedBefore = world.refused.length;
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Invites" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Enter your code" })).toHaveCount(0);
      expect(world.refused).toHaveLength(refusedBefore);
    });

    test("the API asks for a code from an admin with no app yet: they set it up there, then the page follows", async ({ page }) => {
      const world = await signedInAsAdminWithTwoStep(page, { requireCode: true });
      await page.goto("/admin");
      const intro = page.getByRole("region", { name: "Set up two-step sign-in" });
      await expect(intro.getByText(/Admin needs a second step/)).toBeVisible();
      await noSidewaysScroll(page);
      await intro.getByRole("button", { name: "Set up" }).click();
      await expect(page.getByRole("img", { name: "QR code to set up your authenticator app" })).toBeVisible();
      await codeField(page).fill(RIGHT_CODE);
      await page.getByRole("button", { name: "Turn on" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Admin" })).toBeVisible();
      await expect(page.getByRole("region", { name: "Manage" })).toBeVisible();
      expect(world.factors.filter((f) => f.status === "verified")).toHaveLength(1);
    });

    test("removing it asks for a code, then says it's off", async ({ page }) => {
      const world = await signedInAsAdminWithTwoStep(page, { enrolled: true });
      await page.goto("/admin/two-step");
      const status = page.getByRole("region", { name: "Authenticator app" });
      await expect(status.getByText("On", { exact: true })).toBeVisible();
      await status.getByRole("button", { name: "Remove" }).click();
      const remove = page.getByRole("region", { name: "Remove two-step sign-in" });
      await expect(codeField(page)).toBeFocused();
      await noSidewaysScroll(page);
      await codeField(page).fill(RIGHT_CODE);
      await remove.getByRole("button", { name: "Remove" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Two-step sign-in is off." })).toBeVisible();
      await expect(status.getByText("Off", { exact: true })).toBeVisible();
      expect(world.factors).toEqual([]);
    });

    test("no connection to Supabase Auth: the page says so, and Try again loads it", async ({ page }) => {
      const world = await signedInAsAdminWithTwoStep(page, { enrolled: true });
      world.offline = true;
      await page.goto("/admin/two-step");
      await expect(page.getByRole("alert").filter({ hasText: "Couldn’t reach Sheltüh. Check your connection and try again." })).toBeVisible();
      world.offline = false;
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByRole("region", { name: "Authenticator app" }).getByText("On", { exact: true })).toBeVisible();
    });

    test("while the API doesn't ask, the admin pages are as they were: no code, no call to the MFA endpoints", async ({ page }) => {
      const world = await signedInAsAdminWithTwoStep(page, { enrolled: true });
      await page.goto("/admin");
      await expect(page.getByRole("heading", { level: 1, name: "Admin" })).toBeVisible();
      await expect(page.getByRole("region", { name: "Needs you" })).toBeVisible();
      await page.goto("/admin/invites");
      await expect(page.getByRole("heading", { level: 1, name: "Invites" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Enter your code" })).toHaveCount(0);
      expect(world.refused).toEqual([]);
      expect(world.authCalls).toEqual([]);
    });
  });
}
