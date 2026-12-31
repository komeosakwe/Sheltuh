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
          logoUrl: "/api/organisers/org-1/logo?v=1",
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
    // Asked only when the overview shows no event, to tell a new organiser (none in any stage) from one with only
    // drafts or past events. This organiser has none.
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

      // Overview is the current place. From 768 to 1023px the places sit in the side panel's » (shown by its
      // drawer), so there the mark is checked on the panel's nav while it is folded away.
      const folded = vp.width >= 768 && vp.width < 1024;
      const places = folded
        ? page.locator("[data-organiser-sidebar]").getByRole("link", { name: "Overview", exact: true, includeHidden: true })
        : page.getByRole("navigation", { name: "Organiser" }).getByRole("link", { name: "Overview", exact: true });
      await expect(places).toHaveAttribute("aria-current", "page");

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
      // side by side where that width is 672px or more, splitting it.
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
      if (vp.width >= 1280) {
        expect(Math.round(first.y)).toBe(Math.round(second.y));
        expect(first.width + second.width).toBeGreaterThan(overviewBox.width * 0.9);
      } else {
        expect(second.y).toBeGreaterThan(first.y);
      }
      // Stats: three across at every width, as the 390 frame (807:11772) draws them.
      const stats = await main.getByRole("region", { name: "This week" }).locator("[data-stat-card]").all();
      expect(stats).toHaveLength(3);
      const tops = await Promise.all(stats.map(async (stat) => Math.round((await stat.boundingBox())?.y ?? 0)));
      expect(new Set(tops).size).toBe(1);
      // Equal in width and height, though only "Tickets this week" takes two lines on a phone.
      const sizes = await Promise.all(stats.map((stat) => stat.boundingBox()));
      for (const size of sizes) {
        expect(size?.width ?? 0).toBeCloseTo(sizes[0]?.width ?? -1, 0);
        expect(size?.height ?? 0).toBeCloseTo(sizes[0]?.height ?? -1, 0);
      }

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

for (const width of [320, 390, 768]) {
  test(`large numbers at ${width}: the three stats stay equal and nothing spills out of them`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signedInOrganiser(page, { ...OVERVIEW, thisWeek: { ...OVERVIEW.thisWeek, ticketsSold: 3, views: 1_204_512, newFollowers: 12_486 } });
    await page.goto("/dashboard");
    const stats = page.locator("[data-stat-card]");
    await expect(stats).toHaveCount(3, { timeout: 30_000 });
    await expect(stats.nth(1)).toContainText("+1,204,512");
    const found = await stats.evaluateAll((cards) =>
      cards.map((card) => {
        const box = card.getBoundingClientRect();
        const figure = card.querySelector("p");
        const range = document.createRange();
        if (figure) range.selectNodeContents(figure);
        const words = range.getBoundingClientRect();
        return { width: Math.round(box.width), height: Math.round(box.height), inside: words.left >= box.left && words.right <= box.right, size: figure ? getComputedStyle(figure).fontSize : "" };
      }),
    );
    for (const card of found) {
      expect(Math.abs(card.width - found[0].width)).toBeLessThanOrEqual(1);
      expect(Math.abs(card.height - found[0].height)).toBeLessThanOrEqual(1);
      expect(parseFloat(card.size)).toBeCloseTo(parseFloat(found[0].size), 0);
    }
    expect(found.every((card) => card.inside)).toBe(true);
    expect(parseFloat(found[0].size)).toBeGreaterThanOrEqual(11);
    await noSidewaysScroll(page);
  });
}

test("events but none coming up: the compact empty block, its words, and Create event 44px tall", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signedInOrganiser(page, { ...OVERVIEW, highlight: null, upcoming: [], draftsCount: 4, performance: [] });
  await page.goto("/dashboard");
  const empty = page.locator('[data-dash-empty="upcoming"]');
  await expect(empty).toContainText("No upcoming events", { timeout: 30_000 });
  await expect(empty).toContainText("Live events and their sales will appear here.");
  expect((await empty.boundingBox())?.height ?? 999).toBeLessThanOrEqual(210);
  const create = empty.getByRole("link", { name: "Create event" });
  await expect(create).toHaveAttribute("href", "/dashboard/new");
  expect((await create.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  const drafts = await page.locator("[data-drafts-bar]").boundingBox();
  expect(drafts?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(drafts?.height ?? 999).toBeLessThanOrEqual(48);
  // Its focus ring is white (an ink section), so it has to fall inside the black bar.
  const link = page.getByRole("link", { name: "Continue your drafts (4 events)" });
  await create.focus();
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  const ring = await link.evaluate((el) => {
    const style = getComputedStyle(el);
    return { style: style.outlineStyle, outer: parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth) };
  });
  expect(ring.style).not.toBe("none");
  expect(ring.outer).toBeLessThanOrEqual(0);
});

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
    // 200% text: site-wide, outside this page.) The phone's row of tabs scrolls sideways inside itself by design (the
    // 390 frames cut it at the screen's edge), so its tabs may sit past the edge; the row itself may not.
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll("body *")]
        .filter((el) => !el.closest("footer") && !el.closest(".sr-only") && !el.closest("[data-organiser-tabs] ul"))
        .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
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

test("a new organiser: no banner or drafts bar, an invitation to create an event", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signedInOrganiser(page, {
    ...OVERVIEW,
    thisWeek: { ...OVERVIEW.thisWeek, ticketsSold: 0, views: 0, newFollowers: 0 },
    highlight: null,
    upcoming: [],
    draftsCount: 0,
    performance: [],
  });
  await page.goto("/dashboard");
  // FINAL Overview Empty (807:11605): "No events yet" and the get-set-up steps, whose Create event starts one.
  await expect(page.getByText("No events yet")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Create your first event")).toBeVisible();
  await expect(page.getByRole("region", { name: "Performance" })).toHaveCount(0);
  await expect(page.getByText("Nice work!")).toHaveCount(0);
  await expect(page.locator("[data-drafts-bar]")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Create event" })).toHaveAttribute("href", "/dashboard/new");
  await noSidewaysScroll(page);
});

test("an error is shown with Try again", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await signedInOrganiser(page, "error");
  await page.goto("/dashboard");
  await expect(page.locator("[data-overview-error] [role=alert]")).toContainText("We couldn’t load your dashboard.", { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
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
