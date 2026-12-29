import { expect, test, type Page } from "@playwright/test";

/**
 * /pricing in a real browser: its layout from 320px, the plan card's switch by keyboard and by itself, and where
 * Start hosting goes signed out and as a host.
 */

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
  await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName("Host for free.", { timeout: 60_000 });
}

const plans = (page: Page) => page.getByRole("group", { name: "Plan" });
const card = (page: Page) => page.locator("[data-plan-card]");

// The card stays on the plan a test puts it on: it never turns by itself for someone who has asked for less motion.
// "By itself" below turns motion back on.
test.use({ reducedMotion: "reduce" });

for (const width of [320, 390, 768, 1280]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("fits the screen: the card under the headline on a phone, beside it on a desktop, and every column name in its column", async ({ page }) => {
      await open(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBe(0);

      const title = await page.getByRole("heading", { level: 1 }).boundingBox();
      const plan = await card(page).boundingBox();
      if (!title || !plan) throw new Error("not laid out");
      if (width < 768) expect(plan.y).toBeGreaterThan(title.y + title.height);
      else expect(plan.x).toBeGreaterThan(title.x + title.width);
      expect(plan.x + plan.width).toBeLessThanOrEqual(width);

      const table = page.getByRole("table", { name: "Compare the features" });
      let right = 0;
      for (const name of ["Feature", "Free Now", "Pro Coming soon", "Enterprise Coming soon", "Others Now"]) {
        const head = table.getByRole("columnheader", { name, exact: true });
        const box = await head.boundingBox();
        if (!box) throw new Error("not laid out");
        // Each name fits its own column, and the columns follow one another across the screen.
        expect(await head.evaluate((th) => th.scrollWidth - th.clientWidth), name).toBeLessThanOrEqual(0);
        expect(box.x).toBeGreaterThanOrEqual(right - 1);
        right = box.x + box.width;
      }
      expect(right).toBeLessThanOrEqual(width);
      // The same for every feature's name and what's in its cells: "Ask us" and "Some" stay inside theirs.
      for (const cell of await table.locator("tbody th, tbody td").all()) {
        expect(await cell.evaluate((el) => el.scrollWidth - el.clientWidth), await cell.innerText()).toBeLessThanOrEqual(0);
      }
    });
  });
}

test("Tab goes from Start hosting through the switch to the showing plan's action, each with a visible focus ring", async ({ page }) => {
  await open(page);
  const main = page.locator("#main");
  await main.getByRole("link", { name: "Start hosting" }).focus();
  const stops = [
    main.getByRole("link", { name: "Start hosting" }),
    plans(page).getByRole("button", { name: "Pro" }),
    plans(page).getByRole("button", { name: "Enterprise" }),
    main.getByRole("link", { name: "Tell me when it’s ready" }),
  ];
  for (const stop of stops) {
    await expect(stop).toBeFocused();
    expect(await stop.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    await page.keyboard.press("Tab");
  }
  // The plan that isn't showing has no stop of its own: the next one is past the card.
  await expect(main.getByRole("link", { name: "Talk to us" })).toBeHidden();
  await expect(card(page).locator(":focus")).toHaveCount(0);
});

test("the switch works from the keyboard: Enterprise shows, its action is the next stop, and Pro's is out of reach", async ({ page }) => {
  await open(page);
  const pro = plans(page).getByRole("button", { name: "Pro" });
  const enterprise = plans(page).getByRole("button", { name: "Enterprise" });
  await expect(pro).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("region", { name: "Pro" })).toBeVisible();

  await enterprise.focus();
  await page.keyboard.press("Enter");
  await expect(enterprise).toHaveAttribute("aria-pressed", "true");
  await expect(pro).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("region", { name: "Enterprise" })).toBeVisible();
  await expect(page.getByText("Let’s talk")).toBeVisible();
  await expect(page.getByRole("link", { name: "Tell me when it’s ready" })).toBeHidden();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Talk to us" })).toBeFocused();

  // The card is no taller or shorter for the plan it shows.
  const tall = (await card(page).boundingBox())?.height;
  await pro.click();
  await expect(page.getByRole("region", { name: "Pro" })).toBeVisible();
  expect((await card(page).boundingBox())?.height).toBe(tall);
});

test.describe("by itself", () => {
  test.use({ reducedMotion: "no-preference" });

  test("the card turns to the other plan every 4 seconds, waits under the pointer, and stops once a plan is chosen", async ({ page }) => {
    await open(page);
    await page.mouse.move(2, 2);
    const pro = plans(page).getByRole("button", { name: "Pro" });
    const enterprise = plans(page).getByRole("button", { name: "Enterprise" });
    await expect(enterprise).toHaveAttribute("aria-pressed", "true", { timeout: 8_000 });
    await expect(page.getByRole("region", { name: "Enterprise" })).toBeVisible();
    await expect(pro).toHaveAttribute("aria-pressed", "true", { timeout: 8_000 });

    // Under the pointer it waits, for longer than a turn.
    await card(page).hover({ position: { x: 12, y: 200 } });
    await page.waitForTimeout(5_000);
    await expect(pro).toHaveAttribute("aria-pressed", "true");

    // Chosen, it stays, with the pointer gone too.
    await enterprise.click();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(5_000);
    await expect(enterprise).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("link", { name: "Talk to us" })).toBeVisible();
  });
});

test("signed out, Start hosting goes to the For organisers page; the footer and that page link back", async ({ page }) => {
  await open(page);
  await page.getByRole("link", { name: "Start hosting" }).click();
  await expect(page).toHaveURL(/\/organisers\/apply$/, { timeout: 30_000 });
  await expect(page.locator("#main").getByRole("link", { name: "See pricing" })).toHaveAttribute("href", "/pricing");
  await page.getByRole("contentinfo").getByRole("link", { name: "Pricing" }).click();
  await expect(page).toHaveURL(/\/pricing$/, { timeout: 30_000 });
});

test("an approved host's Start hosting goes to their dashboard", async ({ page }) => {
  await open(page, "host");
  await expect(page.getByRole("link", { name: "Start hosting" })).toHaveAttribute("href", "/dashboard", { timeout: 30_000 });
});
