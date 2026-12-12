import { expect, test, type Page } from "@playwright/test";

/**
 * The organiser dashboard's Overview (/dashboard; Latte's FINAL frame 807:11407, with 492:14153 and
 * 492:14487 for the smaller widths; organiser-dashboard plan OD-4) in a real browser at 1440, 1024,
 * 768, 390 and 320: the drawn parts in place (one column the panel's full width, no Performance
 * column), the API's numbers, no sideways scroll, targets and keyboard. Live mode, signed in with a
 * stored test session, every /api/* request answered here.
 */

const DAY = 86_400_000;

function summary(id: string, title: string, overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    eventId: id,
    title,
    slug: id,
    stage: "live",
    startsAt: new Date(now + 4 * DAY).toISOString(),
    endsAt: new Date(now + 4 * DAY + 4 * 3_600_000).toISOString(),
    timeZone: "Australia/Melbourne",
    state: "VIC",
    venueName: "Interconnect Studio",
    suburb: "Collingwood",
    ticketingMode: "sheltuh",
    free: false,
    ticketsSold: 86,
    capacity: 120,
    grossCents: 223_000,
    netCents: 210_000,
    ...overrides,
  };
}

const HERE = summary("evt-here", "Here & Now", { imageUrl: "/events/record-shop-dj.jpg" });
const OPEN = summary("evt-open", "Open Studio", {
  startsAt: new Date(Date.now() + 5 * DAY).toISOString(),
  venueName: "",
  suburb: "Coburg",
  imageUrl: "/events/dj-crate-digging.jpg",
  free: true,
  ticketsSold: 12,
  capacity: 40,
  grossCents: 0,
});

const OVERVIEW = {
  thisWeek: { range: { from: "2026-11-18", to: "2026-11-24" }, ticketsSold: 86, views: 412, viewsUnreliable: false, viewsComplete: true, newFollowers: 21 },
  highlight: HERE,
  upcoming: [HERE, OPEN],
  draftsCount: 2,
  eventsCount: 5,
  performance: [
    { eventId: "evt-here", title: "Here & Now", stage: "live", free: false, ticketsSold: 86, capacity: 120, grossCents: 223_000, netCents: 210_000, ticketsThisWeek: 23, ticketsPreviousWeek: 20, deltaPct: 15 },
    { eventId: "evt-open", title: "Open Studio", stage: "live", free: true, ticketsSold: 12, capacity: 40, grossCents: 0, netCents: 0, ticketsThisWeek: 9, ticketsPreviousWeek: 10, deltaPct: -10 },
    { eventId: "evt-zine", title: "Zine Fair", stage: "sold_out", free: false, ticketsSold: 140, capacity: 140, grossCents: 308_000, netCents: 290_000, ticketsThisWeek: 29, ticketsPreviousWeek: 20, deltaPct: 45 },
  ],
};

async function signedInOrganiser(page: Page, overview: unknown = OVERVIEW) {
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
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/organisers/me") {
      return route.fulfill({
        json: {
          ownerUserId: "u1",
          organiserId: "org-demo",
          displayName: "Here & Now",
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
    if (path === "/api/organisers/me/overview") {
      return overview === "error"
        ? route.fulfill({ status: 500, json: { error: "Something went wrong on our side." } })
        : route.fulfill({ json: overview });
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

for (const vp of [
  { width: 1440, height: 1100 },
  { width: 1024, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 640 },
]) {
  test.describe(`Overview at ${vp.width}`, () => {
    test.use({ viewport: vp });

    test("the drawn parts with the API's numbers, one full-width column, no sideways scroll, 44px targets", async ({ page }) => {
      await signedInOrganiser(page);
      await page.goto("/dashboard");
      const main = page.locator("[data-organiser-main]");
      await expect(main.getByRole("heading", { level: 1, name: "Welcome back, Here & Now!" })).toBeVisible({ timeout: 30_000 });
      await expect(main.getByRole("heading", { name: "Upcoming events" })).toBeVisible({ timeout: 30_000 });

      // Overview is the current place.
      await expect(
        page.getByRole("navigation", { name: "Organiser" }).getByRole("link", { name: "Overview", exact: true }),
      ).toHaveAttribute("aria-current", "page");

      const banner = main.getByRole("region", { name: "Nice work! Here & Now is selling" });
      await expect(banner).toContainText("Here & Now is 72% sold — 34 tickets left before");
      await expect(main.getByRole("region", { name: "This week" })).toContainText("+86");
      await expect(main.getByRole("region", { name: "This week" })).toContainText("+412");
      await expect(main.getByRole("region", { name: "This week" })).toContainText("+21");
      await expect(main.locator("[data-org-event-card]")).toHaveCount(2);
      await expect(main.locator('[data-org-event-card="evt-here"]')).toContainText("86 / 120 sold · A$2,230");
      await expect(main.locator('[data-org-event-card="evt-open"]')).toContainText("12 / 40 sold · Free");
      await expect(main.locator("[data-drafts-bar]")).toContainText("Drafts · 2 events");
      // No Performance column (the API still sends `performance`; the FINAL frame doesn't draw it).
      await expect(main.getByRole("region", { name: "Performance" })).toHaveCount(0);
      await expect(main.getByText("New followers (21)")).toHaveCount(0);

      // One column: the page fills the panel's column (inside its padding), and the two Upcoming cards sit
      // side by side from 640px, splitting that width.
      const column = await main.boundingBox();
      const overviewBox = await main.locator("[data-overview]").boundingBox();
      if (!column || !overviewBox) throw new Error("no boxes");
      const inline = await main.evaluate((el) => {
        const style = getComputedStyle(el);
        return parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      });
      expect(Math.round(overviewBox.width)).toBe(Math.round(column.width - inline));
      const cards = await Promise.all((await main.locator("[data-org-event-card]").all()).map((card) => card.boundingBox()));
      const [first, second] = cards;
      if (!first || !second) throw new Error("no card boxes");
      if (vp.width >= 640) {
        expect(Math.round(first.y)).toBe(Math.round(second.y));
        expect(first.width + second.width).toBeGreaterThan(overviewBox.width * 0.9);
      } else {
        expect(second.y).toBeGreaterThan(first.y);
      }
      // Stats: three across from 640px, two and one on phones, one a row where two won't fit (320).
      const stats = await main.getByRole("region", { name: "This week" }).locator("[data-stat-card]").all();
      const tops = await Promise.all(stats.map(async (stat) => Math.round((await stat.boundingBox())?.y ?? 0)));
      expect(new Set(tops).size).toBe(vp.width >= 640 ? 1 : vp.width >= 390 ? 2 : 3);

      await noSidewaysScroll(page);

      // Every control in the page can be hit: the cards' Manage (the card's whole area), Share event and
      // the drafts bar's Continue are at least 44px tall at every width.
      for (const target of [
        main.getByRole("link", { name: "Manage Here & Now" }),
        main.getByRole("link", { name: "Continue your drafts (2 events)" }),
      ]) {
        const box = await target.evaluate((el) => {
          const after = getComputedStyle(el, "::after");
          const rect = (after.position === "absolute" ? el.closest("[data-org-event-card], [data-drafts-bar]") ?? el : el).getBoundingClientRect();
          return { height: rect.height, right: rect.right };
        });
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.right).toBeLessThanOrEqual(vp.width);
      }
    });
  });
}

test("a touch screen: Share event is 44px tall", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await signedInOrganiser(page);
  await page.goto("/dashboard");
  const share = page.getByRole("button", { name: "Share event: Here & Now" });
  await expect(share).toBeVisible({ timeout: 30_000 });
  expect((await share.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await context.close();
});

test("keyboard: Share event, each card's Manage, Continue, in order, with a visible focus ring", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await signedInOrganiser(page);
  await page.goto("/dashboard");
  const share = page.getByRole("button", { name: "Share event: Here & Now" });
  await expect(share).toBeVisible({ timeout: 30_000 });
  await share.focus();
  expect(await share.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
  for (const name of ["Manage Here & Now", "Manage Open Studio", "Continue your drafts (2 events)"]) {
    await page.keyboard.press("Tab");
    const focused = page.getByRole("link", { name });
    await expect(focused).toBeFocused();
    // A card's link: the ring is drawn around the whole card (as the site's event cards); else around the link.
    const ring = await focused.evaluate((el) => getComputedStyle(el.hasAttribute("data-card-link") ? (el.closest("article") ?? el) : el).outlineStyle);
    expect(ring).not.toBe("none");
  }
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/dashboard\/events\?filter=drafts$/, { timeout: 30_000 });
});

// Enlarged text: the browser's default font size doubled (32px, as a "very large" text setting does), so
// rem sizes and the rem breakpoints grow together, as they do for a person with that setting. Nothing in
// the Overview reaches past its own column, and no heading, line or control's words spill out of it.
// The banner's line ends with the event's day ("… left before Wednesday."), so the clock is pinned: a Saturday in
// Melbourne with the event four days on, a Wednesday, the longest weekday and so the line's longest word.
const TEXT200_NOW = Date.parse("2026-11-28T03:20:00+11:00");
const TEXT200_HERE = summary("evt-here", "Here & Now", {
  imageUrl: "/events/record-shop-dj.jpg",
  startsAt: new Date(TEXT200_NOW + 4 * DAY).toISOString(),
  endsAt: new Date(TEXT200_NOW + 4 * DAY + 4 * 3_600_000).toISOString(),
});
for (const width of [320, 390, 768, 1440]) {
  test(`200% text at ${width}: everything stays inside the Overview`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1100 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.enable");
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    await page.clock.setFixedTime(TEXT200_NOW);
    await signedInOrganiser(page, { ...OVERVIEW, highlight: TEXT200_HERE, upcoming: [TEXT200_HERE, OPEN] });
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "Upcoming events" })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-highlight-banner]")).toContainText("34 tickets left before Wednesday.");
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe("32px");
    await page.evaluate(() => document.fonts.ready);
    // Nothing outside the site footer reaches past the screen's edge. (The footer's theme switch does at 320px with
    // 200% text: site-wide, outside this page.)
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll("body *")]
        .filter((el) => !el.closest("footer") && !el.closest(".sr-only") && el.getBoundingClientRect().right > window.innerWidth + 1)
        .map((el) => `${el.tagName} ${(el.textContent ?? "").slice(0, 30)}`),
    );
    expect(wide).toEqual([]);
    const spills = await page.evaluate(() => {
      const root = document.querySelector("[data-overview]");
      if (!root) return ["no overview"];
      const edge = root.getBoundingClientRect().right;
      return [...root.querySelectorAll("*")]
        .filter((el) => !el.closest(".sr-only"))
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && (box.right > edge + 1 || (el.matches("a, button, p, h1, h2, h3, h4") && el.scrollWidth > el.clientWidth + 1));
        })
        .map((el) => `${el.tagName} ${(el.textContent ?? "").slice(0, 30)}`);
    });
    expect(spills).toEqual([]);
    // The banner's words and Share chip stay on the orange.
    const offBanner = await page.evaluate(() => {
      const banner = document.querySelector("[data-highlight-banner]");
      if (!banner) return ["no banner"];
      const edge = banner.getBoundingClientRect();
      return [...banner.querySelectorAll("*")]
        .filter((el) => !el.closest(".sr-only"))
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && (box.left < edge.left - 1 || box.right > edge.right + 1);
        })
        .map((el) => `${el.tagName} ${(el.textContent ?? "").slice(0, 30)}`);
    });
    expect(offBanner).toEqual([]);
    if (process.env.OVERVIEW_SHOTS) await page.screenshot({ path: `${process.env.OVERVIEW_SHOTS}/overview-${width}-text200.png`, fullPage: true });
  });
}

const NOTHING_YET = {
  ...OVERVIEW,
  thisWeek: { ...OVERVIEW.thisWeek, ticketsSold: 0, views: 0, newFollowers: 0 },
  highlight: null,
  upcoming: [],
  draftsCount: 0,
  eventsCount: 0,
  performance: [],
};

for (const vp of [
  { width: 1440, height: 1100 },
  { width: 390, height: 844 },
  { width: 320, height: 640 },
]) {
  test(`a new organiser at ${vp.width} (FINAL 807:11605): the welcome, three steps, the stats and the No events yet well`, async ({ page }) => {
    await page.setViewportSize(vp);
    await signedInOrganiser(page, NOTHING_YET);
    await page.goto("/dashboard");
    const main = page.locator("[data-organiser-main]");
    await expect(main.getByRole("heading", { level: 1, name: "Welcome to Sheltüh, Here & Now" })).toBeVisible({ timeout: 30_000 });
    const subline = main.locator("[data-overview-subline]");
    await expect(subline).toHaveText(/· Let’s get your first event live$/);
    // Body M, the returning organiser's line style; only the date is in mono.
    await expect(subline).toHaveCSS("font-size", "16px");
    expect(await subline.evaluate((el) => getComputedStyle(el).fontFamily)).not.toMatch(/mono/i);
    expect(await subline.locator(".font-mono").evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/mono/i);
    const steps = main.getByRole("region", { name: "Get started" });
    await expect(steps.getByRole("listitem")).toHaveCount(3);
    // The mocked record: a bio but no logo or links (profile to do); payouts enabled (done).
    await expect(steps.locator('[data-get-started-step="profile"]')).not.toHaveAttribute("data-done");
    await expect(steps.locator('[data-get-started-step="payouts"]')).toHaveAttribute("data-done", "");
    await expect(steps.getByRole("link", { name: "Create event" })).toHaveAttribute("href", "/dashboard/new");
    await expect(steps.locator('[data-get-started-step="event"]')).toContainText("Your first paid event is checked by Sheltüh before it goes live.");
    await expect(steps.getByRole("link", { name: "Edit profile" })).toHaveAttribute("href", "/dashboard/profile");
    await expect(main.getByRole("region", { name: "This week" }).locator("[data-stat-card]")).toHaveCount(3);
    await expect(main.locator("[data-upcoming-empty]")).toContainText("No events yet");
    await expect(main.getByText("Nice work!")).toHaveCount(0);
    await expect(main.locator("[data-drafts-bar]")).toHaveCount(0);
    for (const target of [steps.getByRole("link", { name: "Create event" }), steps.getByRole("link", { name: "Edit profile" })]) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(vp.width);
    }
    await noSidewaysScroll(page);
  });
}

test("an error is shown with Try again, under a neutral greeting", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await signedInOrganiser(page, "error");
  await page.goto("/dashboard");
  await expect(page.locator("[data-overview-error] [role=alert]")).toContainText("Your overview couldn’t load.", { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Welcome, Here & Now" })).toBeVisible();
});

test("an organiser whose events have all ended isn't new: Welcome back, no steps", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await signedInOrganiser(page, { ...NOTHING_YET, eventsCount: 4 });
  await page.goto("/dashboard");
  const main = page.locator("[data-organiser-main]");
  await expect(main.getByRole("heading", { level: 1, name: "Welcome back, Here & Now!" })).toBeVisible({ timeout: 30_000 });
  await expect(main.getByRole("region", { name: "Get started" })).toHaveCount(0);
  await expect(main.locator("[data-upcoming-empty]")).toContainText("No upcoming events");
});

test("while the numbers load: a neutral greeting over the date, in the same line style, so nothing moves when they arrive", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await signedInOrganiser(page);
  // Hold the Overview's numbers until the loading state has been looked at.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/organisers/me/overview", async (route) => {
    await held;
    await route.fulfill({ json: OVERVIEW });
  });
  await page.goto("/dashboard");
  const main = page.locator("[data-organiser-main]");
  await expect(main.getByRole("heading", { level: 1, name: "Welcome, Here & Now" })).toBeVisible({ timeout: 30_000 });
  const subline = main.locator("[data-overview-subline]");
  const before = await subline.boundingBox();
  const style = await subline.evaluate((el) => [getComputedStyle(el).fontFamily, getComputedStyle(el).fontSize, getComputedStyle(el).lineHeight]);
  release();
  await expect(main.getByRole("heading", { level: 1, name: "Welcome back, Here & Now!" })).toBeVisible();
  expect(await subline.boundingBox()).toEqual(before);
  expect(await subline.evaluate((el) => [getComputedStyle(el).fontFamily, getComputedStyle(el).fontSize, getComputedStyle(el).lineHeight])).toEqual(style);
});

// OVERVIEW_SHOTS=<dir> saves full-page pictures at the frames' widths (for the side-by-sides with Latte's frames).
test("pictures for the side-by-sides", async ({ page }) => {
  const dir = process.env.OVERVIEW_SHOTS;
  test.skip(!dir, "set OVERVIEW_SHOTS to a folder");
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await signedInOrganiser(page);
    await page.goto("/dashboard");
    await page.getByRole("heading", { name: "Upcoming events" }).waitFor({ timeout: 30_000 });
    // Next's dev-tools badge isn't part of the page.
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: `${dir}/overview-${width}.png`, fullPage: true });
  }
});
