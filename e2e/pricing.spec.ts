import { expect, test, type Page } from "@playwright/test";

/** /pricing in a real browser: its layout from 320px, the keyboard order, and where Free goes signed out and as a host. */

const DAY = 86_400_000;

async function open(page: Page, who: "signed-out" | "host" = "signed-out") {
  if (who === "host") {
    const now = Date.now();
    const session = {
      access_token: "e2e.token.x",
      token_type: "bearer",
      expires_in: 31_536_000,
      expires_at: Math.floor(now / 1000) + 31_536_000,
      refresh_token: "r",
      user: {
        id: "u-latte",
        aud: "authenticated",
        role: "authenticated",
        email: "latte@sheltuh.example",
        email_confirmed_at: new Date(now - DAY).toISOString(),
        app_metadata: { provider: "email" },
        user_metadata: {},
        created_at: new Date(now - DAY).toISOString(),
      },
    };
    await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  }
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", (route) => {
    if (who === "host" && new URL(route.request().url()).pathname === "/api/organisers/me") {
      return route.fulfill({ json: { organiserId: "org-1", displayName: "Latte", status: "approved", logoUrl: "/api/organisers/org-1/logo?v=1" } });
    }
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  await page.goto("/pricing");
  await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName("What does it cost you?", { timeout: 60_000 });
}

for (const width of [320, 390, 768, 1280]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("fits the screen, with the plan names in view while the comparison scrolls", async ({ page }) => {
      await open(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBe(0);
      const table = page.getByRole("table", { name: "Compare plans" });
      await table.getByRole("row", { name: /^Settlement report per event/ }).evaluate((row) => row.scrollIntoView({ block: "center" }));
      const banner = await page.getByRole("banner").boundingBox();
      if (!banner) throw new Error("no header");
      let right = 0;
      for (const name of ["Free", "Pro", "Enterprise"]) {
        const head = table.getByRole("columnheader", { name, exact: true });
        await expect(head).toBeInViewport({ ratio: 1 });
        const box = await head.boundingBox();
        if (!box) throw new Error("not laid out");
        expect(box.y).toBeGreaterThanOrEqual(banner.y + banner.height - 1);
        // Each name fits its own column.
        expect(await head.evaluate((th) => th.scrollWidth - th.clientWidth)).toBeLessThanOrEqual(0);
        expect(box.x).toBeGreaterThanOrEqual(right - 1);
        right = box.x + box.width;
      }
      expect(right).toBeLessThanOrEqual(width);
    });
  });
}

test("Tab goes through the plans in order, each action with a visible focus ring", async ({ page }) => {
  await open(page);
  const free = page.locator("#main").getByRole("link", { name: "Start hosting" });
  await free.focus();
  for (const name of ["Start hosting", "Tell me when it’s ready", "Talk to us", "support@sheltuh.com.au"]) {
    const link = page.locator("#main").getByRole("link", { name });
    await expect(link).toBeFocused();
    expect(await link.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    await page.keyboard.press("Tab");
  }
});

test("signed out, Free goes to the For organisers page; the footer and that page link back", async ({ page }) => {
  await open(page);
  await page.getByRole("link", { name: "Start hosting" }).click();
  await expect(page).toHaveURL(/\/organisers\/apply$/, { timeout: 30_000 });
  await expect(page.locator("#main").getByRole("link", { name: "See pricing" })).toHaveAttribute("href", "/pricing");
  await page.getByRole("contentinfo").getByRole("link", { name: "Pricing" }).click();
  await expect(page).toHaveURL(/\/pricing$/, { timeout: 30_000 });
});

test("an approved host's Free button goes to their dashboard", async ({ page }) => {
  await open(page, "host");
  await expect(page.getByRole("link", { name: "Start hosting" })).toHaveAttribute("href", "/dashboard", { timeout: 30_000 });
});
