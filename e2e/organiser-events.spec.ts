import { expect, test, type Page } from "@playwright/test";

/**
 * The organiser dashboard's Events tab (/dashboard/events; docs/design/organiser-dashboard.md) in a real
 * browser at 1440, 1024, 768, 390 and 320: the chips in one row and their counts, the compact cards (two
 * across where the page's column has room, one below), the filters, no sideways scroll, targets, keyboard
 * (nothing focused under the sticky header) and enlarged text. Live mode, signed in
 * with a stored test session, every /api/* request answered here.
 */

const DAY = 86_400_000;

function summary(id: string, title: string, stage: string, overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    eventId: id,
    title,
    slug: id,
    stage,
    startsAt: new Date(now + 4 * DAY).toISOString(),
    endsAt: new Date(now + 4 * DAY + 4 * 3_600_000).toISOString(),
    timeZone: "Australia/Melbourne",
    state: "VIC",
    venueName: "",
    suburb: "Brunswick",
    ticketingMode: "sheltuh",
    free: false,
    ticketsSold: 0,
    capacity: 80,
    grossCents: 0,
    netCents: 0,
    ...overrides,
  };
}

/** Latte's six. */
const EVENTS = [
  summary("evt-here", "Here & Now", "live", { venueName: "Interconnect Studio", ticketsSold: 86, capacity: 120, grossCents: 223_000, imageUrl: "/events/record-shop-dj.jpg" }),
  summary("evt-open", "Open Studio", "live", { startsAt: new Date(Date.now() + 5 * DAY).toISOString(), suburb: "Coburg", free: true, ticketsSold: 12, capacity: 40, imageUrl: "/events/dj-crate-digging.jpg" }),
  summary("evt-zine", "Zine Fair", "sold_out", { startsAt: new Date(Date.now() + 18 * DAY).toISOString(), ticketsSold: 140, capacity: 140, grossCents: 308_000, imageUrl: "/events/street-market.jpg" }),
  summary("evt-late", "Late Night Listening", "draft", { startsAt: new Date(Date.now() + 25 * DAY).toISOString(), suburb: "Northcote" }),
  summary("evt-print", "Print Club", "draft", { startsAt: new Date(Date.now() + 33 * DAY).toISOString(), suburb: "Fitzroy", capacity: 30 }),
  summary("evt-summer", "Summer Sessions", "ended", { startsAt: new Date(Date.now() - 30 * DAY).toISOString(), endsAt: new Date(Date.now() - 30 * DAY + 4 * 3_600_000).toISOString(), suburb: "Coburg", ticketsSold: 96, capacity: 100, grossCents: 192_000, imageUrl: "/events/gallery-opening.jpg" }),
];
const IN_FILTER: Record<string, string[]> = {
  all: ["live", "sold_out", "draft", "ended", "in_review", "changes_needed", "unpublished"],
  live: ["live", "sold_out"],
  drafts: ["draft", "in_review", "changes_needed", "unpublished"],
  past: ["ended"],
};

async function signedInOrganiser(page: Page, events: ReturnType<typeof summary>[] = EVENTS, organiser: Record<string, unknown> = {}) {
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
    const url = new URL(route.request().url());
    const path = url.pathname;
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
          logoUrl: "/events/record-shop-dj.jpg",
          createdAt: new Date(now - 200 * DAY).toISOString(),
          updatedAt: new Date(now - 2 * DAY).toISOString(),
          payoutsEnabled: true,
          ...organiser,
        },
      });
    }
    if (path === "/api/organisers/me/events/summary") {
      const filter = url.searchParams.get("filter") ?? "all";
      const count = (f: string) => events.filter((e) => IN_FILTER[f].includes(e.stage)).length;
      return route.fulfill({
        json: {
          items: events.filter((e) => IN_FILTER[filter].includes(e.stage)),
          counts: {
            all: events.length,
            live: count("live"),
            drafts: count("drafts"),
            past: count("past"),
            byStage: Object.fromEntries(
              ["live", "sold_out", "ended", "in_review", "changes_needed", "unpublished", "draft"].map((s) => [s, events.filter((e) => e.stage === s).length]),
            ),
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
  test.describe(`Events at ${vp.width}`, () => {
    test.use({ viewport: vp });

    test("chips with counts, the cards in the grid for the width, Events current, no sideways scroll", async ({ page }) => {
      await signedInOrganiser(page);
      await page.goto("/dashboard/events");
      const main = page.locator("[data-organiser-main]");
      await expect(main.getByRole("heading", { level: 1, name: "Your events" })).toBeVisible({ timeout: 30_000 });
      await expect(main.locator("[data-org-event-card]")).toHaveCount(6, { timeout: 30_000 });
      // Events is the current place. From 768 to 1023px the places sit in the side panel's » (shown by its
      // drawer), so there the mark is checked on the panel's nav while it is folded away.
      const folded = vp.width >= 768 && vp.width < 1024;
      const places = folded
        ? page.locator("[data-organiser-sidebar]").getByRole("link", { name: "Events", exact: true, includeHidden: true })
        : page.getByRole("navigation", { name: "Organiser" }).getByRole("link", { name: "Events", exact: true });
      await expect(places).toHaveAttribute("aria-current", "page");
      await expect(main.getByRole("group", { name: "Filter events" }).getByRole("button")).toHaveText(["All · 6", "Needs action · 0", "Live · 3", "Drafts · 2", "Past · 1"]);
      await expect(main.getByRole("link", { name: "Create event" })).toHaveAttribute("href", "/dashboard/new");
      await expect(main.locator('[data-org-event-card="evt-zine"]')).toContainText("Sold out");
      await expect(main.locator('[data-org-event-card="evt-zine"]')).toContainText("140 / 140 sold · A$3,080");
      await expect(main.locator('[data-org-event-card="evt-late"]')).toContainText("0 / 80 sold · —");
      await expect(main.getByRole("link", { name: "Continue Late Night Listening" })).toHaveAttribute("href", "/dashboard/evt-late");
      // FINAL 807:11451's card: its foot and nothing more (no menu, no extra lines).
      const here = main.locator('[data-org-event-card="evt-here"]');
      await expect(here.getByRole("link", { name: "Manage Here & Now" })).toHaveAttribute("href", "/dashboard/evt-here");
      await expect(here.getByRole("button")).toHaveCount(0);

      // Columns: two where the page's own column is 672px or more, one below.
      const lefts = new Set<number>();
      for (const c of await main.locator("[data-org-event-card]").all()) lefts.add(Math.round((await c.boundingBox())?.x ?? 0));
      expect(lefts.size).toBe(vp.width >= 1280 ? 2 : 1);

      await noSidewaysScroll(page);
      // Compact and horizontal: the photo a 72 to 80px square, the words beside it.
      for (const c of await main.locator("[data-org-event-card]").all()) {
        const box = await c.boundingBox();
        const image = await c.locator("> div").first().boundingBox();
        const title = await c.getByRole("heading", { level: 2 }).boundingBox();
        expect([image?.width, image?.height]).toEqual(vp.width >= 768 ? [80, 80] : [72, 72]);
        expect(title?.x ?? 0).toBeGreaterThan((image?.x ?? 0) + (image?.width ?? 0));
        // At 320 the place and the sales take a second line each.
        expect(box?.height ?? 999).toBeLessThanOrEqual(vp.width === 320 ? 160 : 115);
        // Its link is the card's size: the whole card takes a press.
        const link = await c.locator("a[data-card-link]").boundingBox();
        expect(link?.height ?? 0).toBeGreaterThanOrEqual((box?.height ?? 999) - 2);
        expect(link?.width ?? 0).toBeGreaterThanOrEqual((box?.width ?? 999) - 2);
      }
      // 16px from the phone's edges.
      if (vp.width < 768) expect((await main.locator("[data-org-event-card]").first().boundingBox())?.x).toBe(16);
      // Every card is a target the size of the card; the filters are one row, 44px tall, inside the screen (the
      // row scrolls inside itself where they don't fit).
      for (const c of await main.locator("[data-org-event-card]").all()) {
        const box = await c.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(vp.width);
      }
      const row = await main.getByRole("group", { name: "Filter events" }).boundingBox();
      expect(row?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((row?.x ?? 0) + (row?.width ?? 0)).toBeLessThanOrEqual(vp.width);
      const tops = new Set<number>();
      for (const control of await main.locator("[data-events-filter]").all()) {
        const box = await control.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        tops.add(Math.round(box?.y ?? 0));
      }
      expect(tops.size).toBe(1);
    });
  });
}

test("a chip shows its events and keeps the filter in the address; the Overview's drafts link opens on Drafts", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await signedInOrganiser(page);
  await page.goto("/dashboard/events");
  const main = page.locator("[data-organiser-main]");
  await expect(main.locator("[data-org-event-card]")).toHaveCount(6, { timeout: 30_000 });
  await main.getByRole("button", { name: "Live 3" }).click();
  await expect(main.locator("[data-org-event-card]")).toHaveCount(3);
  await expect(page).toHaveURL(/\/dashboard\/events\?filter=live$/);
  await expect(main.getByRole("status")).toHaveText("Showing 3 live events.");
  await page.reload();
  await expect(main.getByRole("button", { name: "Live 3" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await page.goto("/dashboard/events?filter=drafts");
  await expect(main.getByRole("button", { name: "Drafts 2" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(main.locator("[data-org-event-card]")).toHaveCount(2);
  await expect(main.locator("[data-org-event-card]").first()).toContainText("Continue");
  // The nav's Events link (no filter) is All again, without a reload.
  await page.getByRole("navigation", { name: "Organiser" }).getByRole("link", { name: "Events", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/events$/, { timeout: 30_000 });
  await expect(main.getByRole("button", { name: "All 6" })).toHaveAttribute("aria-pressed", "true");
  await expect(main.locator("[data-org-event-card]")).toHaveCount(6);
});

test("390: all five filters fit in the one row", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signedInOrganiser(page);
  await page.goto("/dashboard/events");
  const row = page.getByRole("group", { name: "Filter events" });
  await expect(row.getByRole("button", { name: "Past 1" })).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
  const boxes = await row.getByRole("button").evaluateAll((all) =>
    all.map((el) => {
      const box = el.getBoundingClientRect();
      return { top: box.top, left: box.left, right: box.right, width: box.width, height: box.height };
    }),
  );
  expect(boxes).toHaveLength(5);
  for (const box of boxes) {
    expect(box.top).toBe(boxes[0].top);
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  expect(boxes[0].left).toBeCloseTo(16, 0);
  expect(boxes[4].right).toBeLessThanOrEqual(375);
});

test("320: the filter row scrolls sideways, fades where there's more, and brings the chosen filter into view", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await signedInOrganiser(page);
  await page.goto("/dashboard/events?filter=past");
  const main = page.locator("[data-organiser-main]");
  await expect(main.locator("[data-org-event-card]")).toHaveCount(1, { timeout: 30_000 });
  const inView = (name: string) =>
    main.getByRole("button", { name }).evaluate((el) => {
      const box = el.getBoundingClientRect();
      return box.left >= 0 && box.right <= window.innerWidth;
    });
  expect(await inView("Past 1")).toBe(true);
  await expect(main.locator('[data-scroll-fade="start"]')).toHaveCount(1);
  await expect(main.locator("[data-scroll-arrow]")).toHaveCount(0);
  // Back to the start from the keyboard: the focused chip is brought into view, and the page doesn't move.
  await main.getByRole("button", { name: "Past 1" }).focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+Tab");
  await expect(main.getByRole("button", { name: "All 6" })).toBeFocused();
  await expect.poll(() => inView("All 6")).toBe(true);
  await page.keyboard.press("Enter");
  await expect(main.locator("[data-org-event-card]")).toHaveCount(6);
  await expect(main.locator('[data-scroll-fade="end"]')).toHaveCount(1);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("360: the filters and the places both fade where there's more, from the first look", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await signedInOrganiser(page);
  await page.goto("/dashboard/events");
  await expect(page.getByRole("button", { name: "Past 1" })).toBeAttached({ timeout: 30_000 });
  await expect(page.locator('[data-organiser-main] [data-scroll-fade="end"]')).toHaveCount(1);
  await expect(page.locator('[data-organiser-tabs] [data-scroll-fade="end"]')).toHaveCount(1);
});

// The browser scrolls to the focused link, not to its card: a link as big as its card keeps the card (and its focus
// ring) out from under the sticky header (WCAG 2.4.11).
for (const vp of [
  { width: 390, height: 600 },
  { width: 1440, height: 420 },
]) {
  test(`${vp.width}: tabbing back up the cards, none stops under the sticky header`, async ({ page }) => {
    await page.setViewportSize(vp);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signedInOrganiser(page);
    await page.goto("/dashboard/events");
    const links = page.locator("[data-organiser-main] a[data-card-link]");
    await expect(links).toHaveCount(6, { timeout: 30_000 });
    await links.last().focus();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    for (let i = 4; i >= 0; i--) {
      await page.keyboard.press("Shift+Tab");
      await expect(links.nth(i)).toBeFocused();
      const gap = () =>
        links.nth(i).evaluate((el) => {
          const card = el.closest("article") ?? el;
          return card.getBoundingClientRect().top - (document.querySelector("header")?.getBoundingClientRect().bottom ?? 0);
        });
      // 5px: the ring's own offset and width.
      await expect.poll(gap).toBeGreaterThanOrEqual(5);
    }
  });
}

test("a touch screen: chips and Create event are 44px tall", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await signedInOrganiser(page);
  await page.goto("/dashboard/events");
  const main = page.locator("[data-organiser-main]");
  await expect(main.locator("[data-org-event-card]")).toHaveCount(6, { timeout: 30_000 });
  for (const control of [
    ...(await main.locator("[data-events-filter]").all()),
    main.getByRole("link", { name: "Create event" }),
  ]) {
    expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await noSidewaysScroll(page);
  await context.close();
});

test("keyboard: Create event, the chips, then each card's link, which rings the whole card", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await signedInOrganiser(page);
  await page.goto("/dashboard/events");
  const main = page.locator("[data-organiser-main]");
  await expect(main.locator("[data-org-event-card]")).toHaveCount(6, { timeout: 30_000 });
  const create = main.getByRole("link", { name: "Create event" });
  await create.focus();
  for (const name of ["All 6", "Needs action 0", "Live 3", "Drafts 2", "Past 1"]) {
    await page.keyboard.press("Tab");
    await expect(main.getByRole("button", { name })).toBeFocused();
  }
  await page.keyboard.press("Tab");
  const manage = main.getByRole("link", { name: "Manage Here & Now" });
  await expect(manage).toBeFocused();
  expect(await manage.evaluate((el) => getComputedStyle(el.closest("article") ?? el).outlineStyle)).not.toBe("none");
  await page.keyboard.press("Tab");
  await expect(main.getByRole("link", { name: "Manage Open Studio" })).toBeFocused();
});

test("the undrawn states keep their words on the card, and Sheltüh's note", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signedInOrganiser(
    page,
    [
      summary("evt-review", "Late Bloom Markets", "in_review"),
      summary("evt-back", "Tape Swap", "changes_needed", { rejectionReason: "Add the venue's accessibility details." }),
      summary("evt-dad", "dad", "draft"),
    ],
    { payoutsEnabled: false },
  );
  await page.goto("/dashboard/events");
  const main = page.locator("[data-organiser-main]");
  await expect(main.locator("[data-org-event-card]")).toHaveCount(3, { timeout: 30_000 });
  await expect(main.locator('[data-org-event-card="evt-review"]')).toContainText("In review");
  // Sheltüh's note is the card's foot line, with Fix and resubmit (FINAL 807:11451).
  const back = main.locator('[data-org-event-card="evt-back"]');
  await expect(back).toContainText("Add the venue's accessibility details.");
  await expect(back.getByRole("link", { name: "Fix and resubmit Tape Swap" })).toHaveAttribute("href", "/dashboard/evt-back");
  const dad = main.locator('[data-org-event-card="evt-dad"]');
  await expect(dad).toContainText("Paid tickets: set up payouts before you publish it.");
  if (process.env.EVENTS_SHOTS) {
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    await page.screenshot({ path: `${process.env.EVENTS_SHOTS}/events-undrawn-390.png`, fullPage: true });
  }
  // The line's link sits above the card's own link.
  await dad.getByRole("link", { name: "set up payouts" }).click();
  await expect(page).toHaveURL(/\/dashboard\/payouts$/, { timeout: 30_000 });
});

test("no events yet (FINAL 807:11661): Create your first event, with Create event in the head and the block", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await signedInOrganiser(page, []);
  await page.goto("/dashboard/events");
  await expect(page.getByRole("heading", { level: 2, name: "Create your first event" })).toBeVisible({ timeout: 30_000 });
  const creates = page.getByRole("main").getByRole("link", { name: "Create event" });
  await expect(creates).toHaveCount(2);
  for (const link of await creates.all()) await expect(link).toHaveAttribute("href", "/dashboard/new");
  await expect(page.getByRole("group", { name: "Filter events" })).toHaveCount(0);
  await noSidewaysScroll(page);
});

// Enlarged text: the browser's default font size doubled (32px), so rem sizes and breakpoints grow together.
for (const width of [320, 390, 768, 1440]) {
  test(`200% text at ${width}: everything stays inside the Events tab`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1100 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.enable");
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    await signedInOrganiser(page);
    await page.goto("/dashboard/events");
    await expect(page.locator("[data-org-event-card]")).toHaveCount(6, { timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    // Nothing outside the site footer reaches past the screen's edge. (The footer's theme switch does at 320px with
    // 200% text: site-wide, outside this page.) The phone's row of tabs scrolls sideways inside itself by design (the
    // 390 frames cut it at the screen's edge), so its tabs may sit past the edge; the row itself may not.
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll("body *")]
        .filter((el) => !el.closest("footer") && !el.closest(".sr-only") && !el.closest("[data-organiser-tabs] ul") && !el.closest("[data-events-filter]"))
        .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
        .map((el) => `${el.tagName} ${(el.textContent ?? "").slice(0, 30)}`),
    );
    expect(wide).toEqual([]);
    const spills = await page.evaluate(() => {
      const root = document.querySelector("[data-events-tab]");
      if (!root) return ["no events tab"];
      const edge = root.getBoundingClientRect().right;
      return [...root.querySelectorAll("*")]
        // The filters scroll sideways inside their own row; the row itself may bleed 16px to a phone's edges.
        .filter((el) => !el.closest(".sr-only") && !el.closest("[data-events-filter]") && !el.querySelector("[data-events-filter]") && !el.matches("[data-scroll-fade]"))
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && (box.right > edge + 1 || (el.matches("a, button, p, h1, h2") && el.scrollWidth > el.clientWidth + 1));
        })
        .map((el) => `${el.tagName} ${(el.textContent ?? "").slice(0, 30)}`);
    });
    expect(spills).toEqual([]);
  });
}

// EVENTS_SHOTS=<dir> saves full-page pictures at the frames' widths (for the side-by-sides with Latte's frames).
test("pictures for the side-by-sides", async ({ page }) => {
  const dir = process.env.EVENTS_SHOTS;
  test.skip(!dir, "set EVENTS_SHOTS to a folder");
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await signedInOrganiser(page);
    await page.goto("/dashboard/events");
    await page.locator("[data-org-event-card]").first().waitFor({ timeout: 30_000 });
    // Next's dev-tools badge isn't part of the page.
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: `${dir}/events-${width}.png`, fullPage: true });
  }
});
