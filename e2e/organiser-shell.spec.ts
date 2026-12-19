import { expect, test, type Page } from "@playwright/test";

/**
 * The organiser area's frame and nav in a real browser (Latte's FINAL dashboard frames, 807:11406 and the
 * Org / Sidebar 807:16303): the black sidebar from 1024px; the 64px rail at 768–1023 with » opening the
 * sidebar as a drawer that keeps focus inside, closes on Escape and gives focus back to »; on a phone the
 * row of tabs under the site header (the 390 frames 807:11772 and 807:11867). Live mode, signed in with a
 * stored test session, every /api/* request answered here.
 */

const DAY = 86_400_000;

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
      app_metadata: { provider: "email" },
      user_metadata: {},
      created_at: new Date(now - 300 * DAY).toISOString(),
    },
  };
  // The storage key supabase-js derives from the placeholder URL (http://127.0.0.1:…/supabase-mock).
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/organisers/me") {
      return route.fulfill({
        json: {
          ownerUserId: "u1",
          organiserId: "org-demo",
          displayName: "Here & Now Collective",
          contactEmail: "hello@hereandnow.example",
          description: "Warehouse nights.",
          categories: ["live-music"],
          status: "approved",
          createdAt: new Date(now - 200 * DAY).toISOString(),
          updatedAt: new Date(now - 2 * DAY).toISOString(),
          payoutsEnabled: true,
        },
      });
    }
    if (path === "/api/organisers/me/events/summary") {
      return route.fulfill({
        json: {
          items: [],
          counts: {
            all: 0,
            live: 0,
            drafts: 0,
            past: 0,
            byStage: { live: 0, sold_out: 0, ended: 0, in_review: 0, changes_needed: 0, unpublished: 0, draft: 0 },
          },
        },
      });
    }
    if (path === "/api/organisers/me/overview") {
      return route.fulfill({
        json: {
          thisWeek: { range: { from: "2026-11-18", to: "2026-11-24" }, ticketsSold: 0, views: 0, viewsUnreliable: false, viewsComplete: true, newFollowers: 0 },
          highlight: null,
          upcoming: [],
          draftsCount: 0,
          performance: [],
        },
      });
    }
    if (path === "/api/profiles/me") return route.fulfill({ json: { displayName: "Mia T.", suspended: false } });
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (path.startsWith("/api/favourites")) return route.fulfill({ json: { items: [], ids: [] } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

test.describe("desktop 1440", () => {
  test.use({ viewport: { width: 1440, height: 1024 } });

  test("the black sidebar beside the page: their name, the places with Events current, Log out; no rail", async ({ page }) => {
    await signedInOrganiser(page);
    await page.goto("/dashboard/events");
    const sidebar = page.getByRole("complementary", { name: "Organiser account" });
    await expect(sidebar).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-organiser-rail]")).toBeHidden();

    // Latte's geometry: the panel 32px under the 64px header (the 1203 frames' "Header · 64"), 64px in; the sidebar 264px wide.
    const box = await sidebar.boundingBox();
    expect(box).toMatchObject({ x: 64, y: 96, width: 264 });
    await expect(sidebar.getByText("Here & Now Collective")).toBeVisible();
    await expect(sidebar.getByText("Organiser · Naarm", { exact: true })).toBeVisible();

    const nav = sidebar.getByRole("navigation", { name: "Organiser" });
    await expect(nav.getByRole("link")).toHaveText(["Overview", "Events", "Analytics", "Payouts", "Settings"]);
    await expect(nav.getByRole("link", { name: "Events" })).toHaveAttribute("aria-current", "page");
    for (const link of await nav.getByRole("link").all()) {
      expect((await link.boundingBox())?.height).toBe(48);
    }
    // Orange at the sidebar's foot, as the FINAL Org / Sidebar (807:16303) draws it.
    const logOut = sidebar.getByRole("button", { name: "Log out" });
    expect(await logOut.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(255, 72, 0)");
    await noSidewaysScroll(page);
  });

  test("the nav goes between the pages, marking each; a page inside a place marks it with aria-current=true", async ({ page }) => {
    test.slow();
    await signedInOrganiser(page);
    await page.goto("/dashboard");
    const nav = page.getByRole("complementary", { name: "Organiser account" }).getByRole("navigation", { name: "Organiser" });
    await expect(nav).toBeVisible({ timeout: 30_000 });
    await nav.getByRole("link", { name: "Payouts" }).click();
    await expect(page).toHaveURL(/\/dashboard\/payouts$/, { timeout: 30_000 });
    await expect(nav.getByRole("link", { name: "Payouts" })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Events" })).not.toHaveAttribute("aria-current");
    // A page inside Events: an event's Manage page (New event is full screen, outside the frame: FINAL
    // frames 807:11955 and 807:12351).
    await page.goto("/dashboard/evt-1");
    await expect(nav.getByRole("link", { name: "Events" })).toHaveAttribute("aria-current", "true", { timeout: 30_000 });
  });

  test("switching tabs shows the organiser's record at once: \"Loading…\" only on the first page, never after a tab switch", async ({ page }) => {
    test.slow();
    await signedInOrganiser(page);
    await page.goto("/dashboard");
    const nav = page.getByRole("complementary", { name: "Organiser account" }).getByRole("navigation", { name: "Organiser" });
    // A new organiser (no events in the mock): "Welcome to Sheltüh, …" (FINAL Overview Empty 807:11605).
    await expect(page.getByRole("heading", { level: 1, name: /^Welcome/ })).toBeVisible({ timeout: 30_000 });
    // From here on, note any moment the page's "Loading…" (OrganiserGate's, waiting for the record) is drawn.
    await page.evaluate(() => {
      const seen = () => {
        if (document.querySelector('[data-organiser-main] [role="progressbar"][aria-label="Loading"]')) document.documentElement.dataset.gateLoading = "seen";
      };
      new MutationObserver(seen).observe(document.body, { childList: true, subtree: true });
    });
    await nav.getByRole("link", { name: "Events" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Your events" })).toBeVisible({ timeout: 30_000 });
    await nav.getByRole("link", { name: "Payouts" }).click();
    await expect(page).toHaveURL(/\/dashboard\/payouts$/, { timeout: 30_000 });
    await nav.getByRole("link", { name: "Overview" }).click();
    await expect(page.getByRole("heading", { level: 1, name: /^Welcome/ })).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => document.documentElement.dataset.gateLoading ?? "never")).toBe("never");
  });
});

for (const vp of [{ width: 768, height: 1024 }]) {
  test.describe(`${vp.width}`, () => {
    test.use({ viewport: vp });

    test("the 64px rail: each place an icon over its visible label, at least 56px, Events current; no sidebar", async ({ page }) => {
      await signedInOrganiser(page);
      await page.goto("/dashboard/events");
      const rail = page.locator("[data-organiser-rail]");
      await expect(rail).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("[data-organiser-sidebar]")).toBeHidden();
      expect((await rail.boundingBox())?.width).toBe(64);
      // Tablet: the panel 32px in at the sides (the organiser frames), rounded.
      const shell = await page.locator("[data-organiser-shell]").boundingBox();
      expect(shell?.x).toBe(32);
      await expect(page.locator("[data-organiser-tabs]")).toBeHidden();

      const nav = rail.getByRole("navigation", { name: "Organiser" });
      await expect(nav.getByRole("link")).toHaveCount(5);
      for (const name of ["Overview", "Events", "Analytics", "Payouts", "Settings"]) {
        const link = nav.getByRole("link", { name, exact: true });
        await expect(link).toBeVisible();
        // The label is on screen, inside the rail.
        await expect(link.getByText(name, { exact: true })).toBeVisible();
        const box = await link.boundingBox();
        expect(box?.width).toBe(56);
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(56);
        const label = await link.getByText(name, { exact: true }).boundingBox();
        expect((label?.x ?? 0) + (label?.width ?? 0)).toBeLessThanOrEqual((box?.x ?? 0) + (box?.width ?? 0));
      }
      await expect(nav.getByRole("link", { name: "Events" })).toHaveAttribute("aria-current", "page");
      await expect(rail.getByRole("button", { name: "Log out" })).toBeVisible();
      await noSidewaysScroll(page);
    });

    test("» opens the sidebar as a drawer that keeps focus inside, closes on Escape and gives focus back", async ({ page }) => {
      await signedInOrganiser(page);
      await page.goto("/dashboard/payouts");
      const expand = page.getByRole("button", { name: "Show organiser menu" });
      await expect(expand).toBeVisible({ timeout: 30_000 });
      await expand.click();

      const drawer = page.getByRole("dialog", { name: "Organiser menu" });
      await expect(drawer).toBeVisible();
      // Measured once its slide-in has finished.
      await drawer.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
      const box = await drawer.boundingBox();
      expect([box?.x, box?.y, Math.round(box?.width ?? 0), Math.round(box?.height ?? 0)]).toEqual([0, 0, 264, vp.height]);
      await expect(drawer.getByRole("button", { name: "Hide organiser menu" })).toBeFocused();
      await expect(drawer.getByRole("link", { name: "Payouts" })).toHaveAttribute("aria-current", "page");

      // Tab goes round inside it: « , the five places, Log out, and back to «.
      const seen: string[] = [];
      for (let i = 0; i < 8; i += 1) {
        await page.keyboard.press("Tab");
        seen.push(
          await page.evaluate(() => {
            const active = document.activeElement;
            const inside = Boolean(active?.closest("[data-organiser-drawer]"));
            return `${inside ? "" : "OUTSIDE "}${active?.getAttribute("aria-label") ?? active?.textContent ?? ""}`;
          }),
        );
      }
      expect(seen).toEqual(["Overview", "Events", "Analytics", "Payouts", "Settings", "Log out", "Hide organiser menu", "Overview"]);
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(drawer.getByRole("button", { name: "Log out" })).toBeFocused();

      await page.keyboard.press("Escape");
      await expect(drawer).toBeHidden();
      await expect(expand).toBeFocused();
    });

    test("« and choosing a place close the drawer", async ({ page }) => {
      await signedInOrganiser(page);
      await page.goto("/dashboard");
      const expand = page.getByRole("button", { name: "Show organiser menu" });
      await expect(expand).toBeVisible({ timeout: 30_000 });
      await expand.click();
      const drawer = page.getByRole("dialog", { name: "Organiser menu" });
      await drawer.getByRole("button", { name: "Hide organiser menu" }).click();
      await expect(drawer).toBeHidden();

      await expand.click();
      await drawer.getByRole("link", { name: "Settings" }).click();
      await expect(drawer).toBeHidden();
      await expect(page).toHaveURL(/\/dashboard\/profile$/, { timeout: 30_000 });
      // Focus goes to the new page's heading, not back to the rail.
      await expect(page.locator("[data-organiser-main] h1")).toBeFocused({ timeout: 30_000 });
      await expect(
        page.locator("[data-organiser-rail]").getByRole("link", { name: "Settings" }),
      ).toHaveAttribute("aria-current", "page", { timeout: 30_000 });
    });
  });
}

for (const vp of [
  { width: 768, height: 1024 },
  { width: 1440, height: 1024 },
]) {
  test(`${vp.width}: inside the frame the page's own container gives up its gutters (the frame spaces it)`, async ({ page }) => {
    await page.setViewportSize(vp);
    await signedInOrganiser(page);
    await page.goto("/dashboard/payouts");
    const container = page.locator("[data-organiser-main] > [data-page]");
    await expect(container).toBeVisible({ timeout: 30_000 });
    const style = await container.evaluate((el) => {
      const css = getComputedStyle(el);
      return [css.paddingTop, css.paddingRight, css.paddingBottom, css.paddingLeft, css.maxWidth, css.marginLeft];
    });
    expect(style).toEqual(["0px", "0px", "0px", "0px", "none", "0px"]);
    // The page starts where the frame's column does (24px in on a tablet, 48 on a desktop).
    const main = await page.locator("[data-organiser-main]").boundingBox();
    const box = await container.boundingBox();
    expect((box?.x ?? 0) - (main?.x ?? 0)).toBe(vp.width === 768 ? 24 : 48);
  });
}

test("the skip link goes past the sidebar, to the page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1024 });
  await signedInOrganiser(page);
  await page.goto("/dashboard/payouts");
  await expect(page.locator("[data-organiser-sidebar]")).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-organiser-main]")).toBeFocused();
  // The next Tab is in the page, not the sidebar.
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("[data-organiser-main]")))).toBe(true);
});

for (const vp of [
  { width: 390, height: 844 },
  { width: 320, height: 640 },
]) {
  test(`${vp.width}: the row of tabs under the header, Events current; no rail, sidebar or drawer; nothing sideways but the row`, async ({ page }) => {
    await page.setViewportSize(vp);
    await signedInOrganiser(page);
    await page.goto("/dashboard/events");
    const tabs = page.locator("[data-organiser-tabs]");
    await expect(tabs).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-organiser-rail]")).toBeHidden();
    await expect(page.locator("[data-organiser-sidebar]")).toBeHidden();
    await expect(page.getByRole("button", { name: "Show organiser menu" })).toHaveCount(0);
    await expect(tabs).toHaveAttribute("aria-label", "Organiser");
    await expect(tabs.getByRole("link")).toHaveText(["Overview", "Events", "Analytics", "Payouts", "Settings"]);
    await expect(tabs.getByRole("link", { name: "Events" })).toHaveAttribute("aria-current", "page");
    for (const link of await tabs.getByRole("link").all()) {
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    // The row is the screen's width and scrolls inside itself (the 390 frames cut it at the edge).
    const row = await tabs.boundingBox();
    expect([row?.x, row?.width]).toEqual([0, vp.width]);
    await expect(page.getByRole("link", { name: "Create event" }).first()).toBeVisible({ timeout: 30_000 });
    await noSidewaysScroll(page);
    const main = await page.locator("[data-organiser-main]").boundingBox();
    expect((main?.x ?? 0) + (main?.width ?? 0)).toBeLessThanOrEqual(vp.width);
    // Choosing a tab goes there and marks it.
    await tabs.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/dashboard\/profile$/, { timeout: 30_000 });
    await expect(tabs.getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page", { timeout: 30_000 });
  });
}

// On a phone the tab row has no Log out (that's the site header's account menu), so the rail's is checked at 768.
test("768px: the rail's Log out failing is said in the page's flow, above the frame, focused, with every action inside the screen", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await signedInOrganiser(page);
  // Supabase Auth refuses to end every session (a 5xx).
  await page.route("**/supabase-mock/**/logout*", (route) =>
    route.fulfill({ status: 500, json: { code: "unexpected_failure", message: "Internal server error" } }),
  );
  await page.goto("/dashboard/events");
  const rail = page.locator("[data-organiser-rail]");
  const logOut = rail.getByRole("button", { name: "Log out" });
  await expect(logOut).toBeVisible({ timeout: 30_000 });
  await logOut.click();

  const notice = page.getByRole("region", { name: "Sign out" });
  const message = notice.getByRole("alert");
  await expect(message).toHaveText("Couldn’t sign out everywhere. You’re still signed in on this device. Try again in a moment.");
  await expect(message).toBeFocused();
  // In the flow, above the frame: it ends before the rail starts, and covers nothing.
  const [noticeBox, railBox] = await Promise.all([notice.boundingBox(), rail.boundingBox()]);
  expect((noticeBox?.y ?? 0) + (noticeBox?.height ?? 0)).toBeLessThanOrEqual(railBox?.y ?? 0);
  expect(await notice.evaluate((el) => getComputedStyle(el).position)).toBe("static");
  // Both actions whole and inside the 320px screen.
  for (const name of ["Sign out of this device only", "Dismiss"]) {
    const box = await notice.getByRole("button", { name }).boundingBox();
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(768);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await noSidewaysScroll(page);

  // Escape puts it away, and focus goes back to the rail's Log out.
  await page.keyboard.press("Escape");
  await expect(notice).toBeHidden();
  await expect(logOut).toBeFocused();
});
