import { expect, test, type Page } from "@playwright/test";

/**
 * The For organisers page and the sign-in frame in a real browser (redesign PR 6), signed out in
 * live mode, at the widths the owner's mocks were drawn for, Light and Dark. Every /api/* request
 * is answered here (none is expected signed out). Sign-in's flows are in e2e/oauth.spec.ts.
 */

async function mockApi(page: Page) {
  await page.route("**/api/**", (route) => route.fulfill({ status: 404, json: { error: "not mocked in e2e" } }));
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBe(0);
}

/** Whether an <img> has loaded (a broken one has no natural width). */
const loaded = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0);

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 768, 390, 320]) {
    test.describe(`at ${width}px, ${theme}`, () => {
      test.use({ viewport: { width, height: 900 } });
      test.beforeEach(async ({ page }) => {
        if (theme === "dark") await page.addInitScript(() => localStorage.setItem("sheltuh:theme", "dark"));
        await mockApi(page);
      });

      test("/organisers/apply: the mock's sections in order, the photo, no sideways scroll", async ({ page }) => {
        await page.goto("/organisers/apply");
        await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName("Your event. Your community.", {
          timeout: 60_000,
        });
        await expect(page).toHaveTitle("For organisers — Sheltüh");
        // Signed out, the panel asks to sign in (it settles once the session is read).
        const panel = page.getByRole("region", { name: "Sign in to apply as an organiser." });
        await expect(panel).toBeVisible({ timeout: 30_000 });
        const h2s = (await page.locator("main h2").allTextContents()).map((h) => h.trim());
        expect(h2s).toEqual([
          "Create",
          "Reach",
          "Grow",
          "Publish your first event in four steps",
          "Creative audiences, not everyone.",
          "Sign in to apply as an organiser.",
        ]);
        await expect(page.locator("main")).toContainText("13 of 15 people we spoke to skipped an event");
        await expect(page.locator("main")).not.toContainText(/87\s*%|save and finish later|and event is checked/);
        await expect.poll(() => loaded(page, "main img")).toBe(true);
        await noSidewaysScroll(page);
      });

      test("/organisers/apply: Get started goes to the Start organising panel; its links come back here", async ({ page }) => {
        await page.goto("/organisers/apply");
        const panel = page.getByRole("region", { name: "Sign in to apply as an organiser." });
        await expect(panel).toBeVisible({ timeout: 60_000 });
        await page.getByRole("link", { name: "Get started" }).click();
        await expect(page).toHaveURL(/#start$/);
        await expect(panel).toBeInViewport();
        // The panel's heading is clear of the sticky header.
        const header = await page.getByRole("banner").boundingBox();
        const title = await panel.getByRole("heading", { level: 2 }).boundingBox();
        if (!header || !title) throw new Error("not laid out");
        expect(title.y).toBeGreaterThanOrEqual(header.y + header.height);
        // 48px buttons, coming back here after signing in or up.
        for (const [name, href] of [
          ["Sign in", "/login?next=%2Forganisers%2Fapply"],
          ["Create an account", "/signup?next=%2Forganisers%2Fapply"],
        ] as const) {
          const link = panel.getByRole("link", { name });
          await expect(link).toHaveAttribute("href", href);
          expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(48);
        }
        await page.getByRole("link", { name: "See how it works" }).click();
        await expect(page).toHaveURL(/#how-it-works$/);
        await expect(page.getByRole("region", { name: "Publish your first event in four steps" })).toBeInViewport();
      });

      test("/login: the card's copy, Continue, the links, the photo where it fits, no sideways scroll", async ({ page }) => {
        await page.goto("/login");
        await expect(page.getByRole("heading", { level: 1, name: "Welcome to Sheltüh" })).toBeVisible({ timeout: 60_000 });
        await expect(page.getByText("Find your place, find your people.")).toBeVisible();
        const main = page.locator("#main");
        await expect(main.getByLabel("Email")).toHaveAttribute("placeholder", "you@example.com");
        const submit = main.getByRole("button", { name: "Continue", exact: true });
        await expect(submit).toBeVisible();
        expect((await submit.boundingBox())?.height).toBeGreaterThanOrEqual(48);
        expect((await main.getByLabel("Email").boundingBox())?.height).toBeGreaterThanOrEqual(48);
        await expect(main.getByRole("link", { name: "Create an account" })).toHaveAttribute("href", "/signup");
        await expect(main.getByRole("link", { name: "Find my tickets" })).toHaveAttribute("href", "/help#where-are-my-tickets");
        // From 1024px the card sits on the photo; at 640 to 1023px the photo is a band above the
        // card's content; phones have none, so Email and Continue are in the first screen.
        const photo = page.locator("main img").first();
        if (width < 640) {
          await expect(photo).toBeHidden();
          await expect(main.getByLabel("Email")).toBeInViewport({ ratio: 1 });
          await expect(submit).toBeInViewport({ ratio: 1 });
        } else {
          await expect.poll(() => loaded(page, "main img")).toBe(true);
          const box = await photo.boundingBox();
          const h1 = await page.getByRole("heading", { level: 1 }).boundingBox();
          if (!box || !h1) throw new Error("not laid out");
          if (width >= 1024) expect(box.y + box.height).toBeGreaterThan(h1.y + h1.height);
          else expect(box.y + box.height).toBeLessThanOrEqual(h1.y);
        }
        await noSidewaysScroll(page);
      });
    });
  }
}

for (const width of [390, 320]) {
  test.describe(`the application form, signed in, at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("every field fits the screen: nothing scrolls sideways, and the last fields are whole", async ({ page }) => {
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
          email: "latte@example.com",
          email_confirmed_at: new Date(now - 86_400_000).toISOString(),
          app_metadata: { provider: "email" },
          user_metadata: {},
          created_at: new Date(now - 86_400_000).toISOString(),
        },
      };
      await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
      await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
      await mockApi(page); // No application yet (a 404), so the form is shown.
      await page.goto("/organisers/apply");
      const panel = page.getByRole("region", { name: "Become an organiser" });
      await expect(panel.getByLabel("Contact email")).toBeVisible({ timeout: 60_000 });
      await noSidewaysScroll(page);
      for (const field of await panel.locator("input:not([type=checkbox]), textarea").all()) {
        const box = await field.boundingBox();
        if (!box) throw new Error("not laid out");
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      await expect(panel.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
    });
  });
}

test("/partners, which has no page of its own, goes to the organisers page for good", async ({ page, request }) => {
  const answer = await request.get("/partners", { maxRedirects: 0 });
  expect(answer.status()).toBe(308);
  expect(answer.headers().location).toBe("/organisers/apply");
  await mockApi(page);
  await page.goto("/about");
  await expect(page.locator("#main").getByRole("link", { name: "Apply as an organiser" })).toHaveAttribute("href", "/organisers/apply");
  await expect(page.locator('a[href="/partners"]')).toHaveCount(0);
});

test("Find my tickets lands on Help's Where are my tickets?", async ({ page }) => {
  await mockApi(page);
  await page.goto("/login");
  await page.locator("#main").getByRole("link", { name: "Find my tickets" }).click();
  await expect(page).toHaveURL(/\/help#where-are-my-tickets$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 2, name: "Where are my tickets?" })).toBeInViewport();
});
