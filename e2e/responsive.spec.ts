import { expect, test, type Page } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import { weekendWindow } from "@/lib/home-sections";
import { sampleEvents } from "@/lib/sample-events";

/**
 * The responsive audit (docs/design/mobile-redesign.md §8) in a real
 * browser: no sideways scroll at any width on the home, /events and an event
 * page, with nothing in globals.css hiding it (body has no overflow-x:
 * hidden); nothing on the home hidden at load; the banner's slogan and the
 * header's search; the rails' end gutter; the event page's buy bar settling
 * below the tickets. Live mode, with every /api/* request answered here from
 * the demo samples re-timed to the real clock, so the spec never goes stale.
 */

const HOUR = 3600_000;
const WIDTHS = [320, 375, 390, 430, 768, 1280, 1440];
/** A Sheltüh-ticketed, paid sample event, for the event page. */
const EVENT_SLUG = "fitzroy-poetry-and-noise";

function fixtures(now: number): PublicEvent[] {
  const window = weekendWindow(new Date(now));
  // Two events open this weekend, whatever day it runs (in progress late on a Sunday).
  const roomy = window.end - Math.max(window.start, now) > 4 * HOUR;
  const weekendSlots = roomy
    ? [Math.max(window.start, now) + HOUR, Math.max(window.start, now) + 2 * HOUR].map((s) => [s, s + HOUR])
    : [[now - HOUR, now + 3 * HOUR], [now - 2 * HOUR, now + 3 * HOUR]];
  return sampleEvents.map((event, i) => {
    const [start, end] =
      i < 2 ? weekendSlots[i] : [now + 30 * 60_000 + (i - 2) * 26 * HOUR, now + 30 * 60_000 + (i - 2) * 26 * HOUR + 3 * HOUR];
    return {
      organiserId: "org-demo",
      eventId: event.id,
      slug: event.slug,
      title: event.title,
      description: event.description,
      category: event.category,
      venueName: event.venueName,
      venueAddress: event.venueAddress,
      suburb: event.suburb,
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(end).toISOString(),
      organiserName: event.organiserName,
      imageUrl: event.imageUrl,
      ticketTypes: event.ticketTypes,
      ticketingMode: event.ticketingMode ?? "sheltuh",
      externalTicketUrl: event.externalTicketUrl,
      externalFree: event.externalFree ?? false,
      externalProvider: event.externalProvider ?? null,
    };
  });
}

async function mockApi(page: Page) {
  const events = fixtures(Date.now()).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/events") return route.fulfill({ json: { items: events, nextCursor: undefined } });
    const slug = /^\/api\/events\/slug\/([^/]+)$/.exec(url.pathname)?.[1];
    if (slug) {
      const event = events.find((e) => e.slug === decodeURIComponent(slug));
      return event ? route.fulfill({ json: event }) : route.fulfill({ status: 404, json: { error: "Event not found." } });
    }
    if (/\/view$/.test(url.pathname)) return route.fulfill({ status: 204 });
    if (/\/going(\/|$)/.test(url.pathname)) return route.fulfill({ json: { count: 0, countHidden: true, closed: false } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

const PAGES: { name: string; path: string; ready: (page: Page) => Promise<void> }[] = [
  {
    name: "home",
    path: "/",
    ready: (page) => expect(page.locator("[data-home-section]").first()).toBeVisible({ timeout: 30_000 }),
  },
  {
    name: "/community",
    path: "/community",
    // The events loaded: Local discovery's cards replace its placeholders (the city links show before that).
    ready: async (page) => {
      await expect(page.locator("[data-city='Melbourne']")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("list", { name: "Local discovery" }).locator("[data-event-card]").first()).toBeVisible({ timeout: 30_000 });
    },
  },
  {
    name: "/events",
    path: "/events",
    ready: (page) =>
      expect(page.getByRole("list", { name: "Events" }).getByRole("listitem").first()).toBeVisible({ timeout: 30_000 }),
  },
  {
    name: "an event page",
    path: `/events/${EVENT_SLUG}`,
    ready: (page) => expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 }),
  },
];

async function sidewaysOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

test("globals.css no longer hides sideways overflow on the body", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");
  expect(await page.evaluate(() => getComputedStyle(document.body).overflowX)).toBe("visible");
});

for (const width of WIDTHS) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: width < 768 ? 800 : 900 } });

    for (const target of PAGES) {
      test(`${target.name}: no horizontal overflow`, async ({ page }) => {
        await mockApi(page);
        await page.goto(target.path);
        await target.ready(page);
        await page.evaluate(() => document.fonts.ready);
        expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
        // And at the very end of the page (the footer, the buy bar settled).
        await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
        expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
      });
    }
  });
}

// The "soon" tag (lib/soon.ts): the fixtures are re-timed to the real clock, so the third sample (SOON_SLUG) starts
// in half an hour (Today, Tonight, or Tomorrow just before midnight) and the first two are on now.
const SOON_SLUG = "southbank-sketch-salon";
const SOON_TAG = /^🔥(On now|Tonight|Today|Tomorrow)$/;

for (const width of [390, 1024]) {
  test.describe(`the soon tag at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("the event page's tag row wraps whole tags and nothing scrolls sideways; the bar's date line stays one line", async ({ page }) => {
      await mockApi(page);
      await page.goto(`/events/${SOON_SLUG}`);
      const row = page.locator("[data-event-tags]");
      await expect(row.locator('[data-tag="soon"]')).toHaveText(SOON_TAG, { timeout: 30_000 });
      await expect(page.locator('[data-tickets-head] [data-tag="soon"]')).toHaveText(SOON_TAG);
      await page.evaluate(() => document.fonts.ready);
      expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
      // Every tag is whole (one 24px line) and inside the screen, wherever the row wraps.
      for (const box of await row.locator("[data-tag]").evaluateAll((tags) =>
        tags.map((tag) => ({ right: tag.getBoundingClientRect().right, height: tag.getBoundingClientRect().height, clipped: tag.scrollWidth > tag.clientWidth })),
      )) {
        expect(box.height).toBe(24);
        expect(box.right).toBeLessThanOrEqual(width);
        expect(box.clipped).toBe(false);
      }
      if (width < 1024) {
        const date = page.locator("[data-buy-bar] [data-bar-date]");
        await expect(date).toHaveText(new RegExp(`^${SOON_TAG.source.slice(1, -1)}\\s·\\s`));
        const line = await date.evaluate((el) => ({
          height: el.getBoundingClientRect().height,
          lineHeight: parseFloat(getComputedStyle(el).lineHeight),
          labelClipped: (() => {
            const label = el.querySelector<HTMLElement>("[data-soon-text]");
            return !label || label.scrollWidth > label.clientWidth;
          })(),
        }));
        expect(line.height).toBeLessThanOrEqual(line.lineHeight + 1);
        expect(line.labelClipped).toBe(false);
      }
    });

    test("the home's cards carry it with no sideways scroll", async ({ page }) => {
      await mockApi(page);
      await page.goto("/");
      await expect(page.locator('[data-card-tags] [data-tag="soon"]').first()).toHaveText(SOON_TAG, { timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
    });
  });
}

// The 1203 frames' slogan on the banner: the badge (64 / 88 / 96 / 112 / 120px), FIND YOÜR / NEXT THING. (the page's
// h1) and the lede, white over the slides; the page's one search is the header's.
for (const { width, badge } of [
  { width: 375, badge: 64 },
  { width: 390, badge: 64 },
  { width: 768, badge: 88 },
  { width: 1024, badge: 96 },
  { width: 1200, badge: 96 },
  { width: 1280, badge: 112 },
  { width: 1440, badge: 120 },
]) {
  test.describe(`home slogan at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test("the badge, the h1 on two lines and the lede, white on the banner, with no links; the page's only search is the header's", async ({ page }) => {
      await mockApi(page);
      await page.goto("/");
      // The events loaded (the carousel in the banner), so nothing under the slogan is still swapping in.
      await expect(page.locator("[data-featured-carousel] [data-slide]").first()).toBeVisible({ timeout: 30_000 });
      const banner = page.locator("[data-home-banner]");
      const slogan = banner.locator("[data-banner-slogan]");
      const h1 = slogan.getByRole("heading", { level: 1 });
      await expect(h1).toHaveAccessibleName("Find your next thing.");
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await page.evaluate(() => document.fonts.ready);
      const lede = slogan.getByText("Curated creative events. See who’s going.");
      await expect(lede).toBeVisible();
      const [h1Box, ledeBox, badgeBox, bannerBox] = await Promise.all([
        h1.boundingBox(),
        lede.boundingBox(),
        slogan.locator("[data-hero-badge]").boundingBox(),
        banner.boundingBox(),
      ]);
      if (!h1Box || !ledeBox || !badgeBox || !bannerBox) throw new Error(`slogan not laid out: ${JSON.stringify({ h1Box, ledeBox, badgeBox, bannerBox })}`);
      expect(ledeBox.y).toBeGreaterThan(h1Box.y + h1Box.height - 1);
      // The badge left of the words, at its size, inside the banner's top-left padding.
      expect([Math.round(badgeBox.width), Math.round(badgeBox.height)]).toEqual([badge, badge]);
      expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(h1Box.x);
      expect(badgeBox.y).toBeGreaterThanOrEqual(bannerBox.y);
      // White in both themes (the banner is the same in Light and Dark).
      for (const el of [h1, lede]) expect(await el.evaluate((node) => getComputedStyle(node).color)).toBe("rgb(255, 255, 255)");
      await expect(slogan.getByRole("link")).toHaveCount(0);
      await expect(slogan.locator("img")).toHaveCount(0);
      // One search on the home, the header's: below lg the phone bar's icon (opening the sheet), from lg the icon that
      // grows into the bar (the owner's call, Dec 2026). No search link either way.
      await expect(page.getByRole("search")).toHaveCount(1);
      await expect(page.locator("header").getByRole("search", { name: "Search events" })).toHaveCount(1);
      await expect(page.locator("header").getByRole("button", { name: "Search events" })).toBeVisible();
      await expect(page.locator("header a[href='/search']")).toHaveCount(0);
      // FIND YOÜR / NEXT THING. is two lines at 100% text size.
      const lines = await h1.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
      expect(lines).toBe(2);
      expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
    });
  });
}

test.describe("home at 375px, without scrolling", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test("nothing is hidden at load: every section and card is fully opaque, and nothing waits for a scroll", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await expect(page.locator("[data-home-section]").first()).toBeVisible({ timeout: 30_000 });
    expect(await page.locator("main .reveal-pending, main [data-reveal], main [data-reveal-stagger]").count()).toBe(0);
    const opacities = await page
      .locator("main section, main [data-event-card]")
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).opacity));
    // The grids' sections and cards, and the sections below them.
    expect(opacities.length).toBeGreaterThan(2);
    for (const opacity of opacities) expect(opacity).toBe("1");
    // The sections below the fold are there, not blank: For organisers included.
    await expect(page.getByRole("region", { name: "Bring your event to life" })).toBeAttached();
    expect(await page.getByRole("region", { name: "Bring your event to life" }).evaluate((el) => getComputedStyle(el).opacity)).toBe(
      "1",
    );
  });
});

// This weekend (Round 2 §1.2): the one EventCard in a sideways swipe row below 1024px (288px cards on phones,
// two per view from 768px), the grid from 1024px.
for (const width of [375, 640, 768, 1024]) {
  test.describe(`This weekend at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test(width < 1024 ? "a sideways row of cards from the page's edge, the next one peeking in, and a still page" : "a grid of cards, no sideways scrolling", async ({ page }) => {
      await mockApi(page);
      await page.goto("/");
      const list = page.getByRole("list", { name: "This weekend" });
      await expect(list.locator("[data-event-card]").first()).toBeVisible({ timeout: 30_000 });
      const style = await list.evaluate((ul) => ({ display: getComputedStyle(ul).display, overflowX: getComputedStyle(ul).overflowX }));
      if (width < 1024) {
        expect(style).toEqual({ display: "flex", overflowX: "auto" });
        const first = await list.locator("li").first().boundingBox();
        if (!first) throw new Error("not laid out");
        // Phones: 288px. From 768px: two per view in the 704px column, 24px apart.
        expect(first.width).toBe(width < 768 ? 288 : 340);
        expect(first.x).toBe(width < 768 ? 16 : 32);
        // The page itself never moves sideways, even with the row scrolled to its end.
        await list.evaluate((ul) => ul.scrollTo({ left: ul.scrollWidth, behavior: "instant" }));
      } else {
        expect(style.display).toBe("grid");
      }
      expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
    });
  });
}

test.describe("home first screen at 390×844", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // The 1203 frames at 390: the header (with its search button), then the banner's first slide, whole.
  test("shows the header search, then the carousel's first slide with its title and its ticket action", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await expect(page.locator("[data-home-section]").first()).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    const inView = async (locator: ReturnType<Page["locator"]>) => {
      const b = await locator.boundingBox();
      if (!b) throw new Error("not rendered");
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(844);
    };
    await inView(page.getByRole("search", { name: "Search events" }));
    const slide = page.locator("[data-featured-carousel] [data-slide][data-current]");
    await inView(slide);
    await inView(slide.getByRole("heading", { level: 3 }));
    // Round 2 §1.1: the ticket action is the slide's one button (the whole slide opens the event).
    await inView(slide.locator("[data-slide-content] .btn").first());
  });

  test("the category chips scroll inside their own container, 64px tall (the 1203 frames' L chips), and the page doesn't move sideways", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const row = page.getByRole("group", { name: "Browse by category" }).getByRole("list");
    await expect(row).toBeVisible({ timeout: 30_000 });
    const scroller = await row.evaluate((ul) => ({ overflowX: getComputedStyle(ul).overflowX, scrolls: ul.scrollWidth > ul.clientWidth }));
    expect(scroller.overflowX).toBe("auto");
    expect(scroller.scrolls).toBe(true);
    for (const chip of await row.getByRole("button").all()) {
      expect(Math.round((await chip.boundingBox())?.height ?? 0)).toBe(64);
    }
    await row.evaluate((ul) => ul.scrollTo({ left: ul.scrollWidth, behavior: "instant" }));
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
    await expect(row.getByRole("button", { name: "Free" })).toHaveAttribute("aria-pressed", "false");
  });
});

// Round 2 §1.2: the chips scroll below 1280px and are one row of eight from 1280px (equal columns from 1440px), no label cut at any width.
for (const width of [1024, 1200, 1280, 1366, 1440]) {
  test.describe(`the category chips at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test(width < 1280 ? "are a sideways scroller, never wrapping onto a second row" : "are one row of eight, all on screen", async ({ page }) => {
      await mockApi(page);
      await page.goto("/");
      const row = page.getByRole("group", { name: "Browse by category" }).getByRole("list");
      await expect(row).toBeVisible({ timeout: 30_000 });
      const layout = await row.evaluate((ul) => ({
        display: getComputedStyle(ul).display,
        overflowX: getComputedStyle(ul).overflowX,
        tops: new Set(Array.from(ul.children).map((li) => Math.round(li.getBoundingClientRect().top))).size,
      }));
      expect(layout.tops).toBe(1);
      if (width < 1280) expect(layout).toMatchObject({ display: "flex", overflowX: "auto" });
      else expect(layout).toMatchObject({ display: width < 1440 ? "flex" : "grid", overflowX: "visible" });
      // Each label on one line inside its chip, the longest with its selected dots too.
      const workshops = row.getByRole("button", { name: "Workshops" });
      await expect(async () => {
        if ((await workshops.getAttribute("aria-pressed")) !== "true") await workshops.click();
        await expect(workshops).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
      }).toPass({ timeout: 30_000 });
      const spilling = await row.getByRole("button").evaluateAll((chips) =>
        chips
          .filter((chip) => {
            const box = chip.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(chip);
            return Array.from(range.getClientRects()).some((rect) => rect.left < box.left || rect.right > box.right || rect.height > box.height);
          })
          .map((chip) => chip.textContent),
      );
      expect(spilling).toEqual([]);
      if (width >= 1280) {
        // The last chip ends where the row does: nothing is off the edge.
        const past = await row.evaluate((ul) => (ul.lastElementChild as HTMLElement).getBoundingClientRect().right - ul.getBoundingClientRect().right);
        expect(past).toBeLessThanOrEqual(1);
      }
      expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
    });
  });
}

/**
 * The footer's link groups (Figma 1201, the mobile footer 769:12591): below 1024px, Fan support, Explore and Our company
 * sit side by side in one row spread across the width (Fan support flush left, Our company flush right), their links
 * 14/1.3 with 8px between labels (rows about 26 apart), each a target at least 24px tall (WCAG 2.5.8), long labels wrapping inside their
 * column rather than clipping; Contact Sheltüh's icons on their own row below. From 1024px, one row: the brand block,
 * then four columns as wide as their words, 64 apart, the socials last at the right edge. At every width the footer
 * ends with the "© {year} Sheltüh" line on its own, 48 below everything, at the content's left, in Mono/S grey.
 */

/** The © line: this year's, alone at the foot of the footer, 48 below the lowest block above it, at the content's left. */
async function expectCopyrightLine(page: Page, contentLeft: number) {
  const footer = page.locator("footer");
  const line = footer.getByText(`© ${new Date().getFullYear()} Sheltüh`, { exact: true });
  await expect(line).toBeVisible();
  const box = await line.boundingBox();
  if (!box) throw new Error("© line not laid out");
  const above = await footer.locator("nav").evaluateAll((navs) => Math.max(...navs.map((nav) => nav.getBoundingClientRect().bottom)));
  // 48 below the lowest nav; its 24px row centres the 16px line.
  expect(Math.round(box.y - above)).toBe(48);
  expect(Math.round(box.x)).toBe(contentLeft);
  expect(
    await line.evaluate((el) => {
      const css = getComputedStyle(el);
      return [/^"IBM Plex Mono", /.test(css.fontFamily), css.fontSize, css.color, el.closest("nav") === null, el.parentElement?.lastElementChild === el];
    }),
  ).toEqual([true, "12px", "rgb(163, 160, 154)", true, true]);
}
for (const width of [320, 375, 768]) {
  test.describe(`footer at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } });

    test("three link groups in one row, Contact Sheltüh below, 14/1.3 rows 26 apart with 24px targets, nothing clipped, no sideways scroll", async ({ page }) => {
      await mockApi(page);
      await page.goto("/");
      await expect(page.locator("[data-home-section]").first()).toBeVisible({ timeout: 30_000 });
      const footer = page.locator("footer");
      // No disclosures any more (redesign PR 2, the proposal's footer): everything shows.
      await expect(footer.getByRole("button", { name: "Explore" })).toHaveCount(0);
      for (const name of ["Help & FAQs", "Request a refund", "Contact support", "All events", "Nearby", "For organisers", "About Sheltüh"]) {
        const link = footer.getByRole("link", { name, exact: true });
        await expect(link).toBeVisible();
        const target = await link.boundingBox();
        expect(Math.round(target?.height ?? 0), name).toBeGreaterThanOrEqual(24);
        expect(Math.round(target?.width ?? 0), name).toBeGreaterThanOrEqual(24);
        const style = await link.evaluate((el) => {
          const css = getComputedStyle(el);
          // Wrapped, never cut: the text fits the link's box, and the link fits its group.
          const nav = el.closest("nav") as HTMLElement;
          const box = el.getBoundingClientRect();
          const navBox = nav.getBoundingClientRect();
          return {
            fontSize: css.fontSize,
            lineHeight: css.lineHeight,
            overflowing: el.scrollWidth > el.clientWidth,
            inside: box.left >= navBox.left - 0.5 && box.right <= navBox.right + 0.5,
          };
        });
        expect(style, name).toEqual({ fontSize: "14px", lineHeight: "18.2px", overflowing: false, inside: true });
      }
      // One way to email support: the worded link, no envelope icon too (minimalism audit, fan #48).
      await expect(footer.getByRole("link", { name: "Contact support", exact: true })).toBeVisible();
      await expect(footer.getByRole("link", { name: "Email support@sheltuh.com.au" })).toHaveCount(0);
      // No legal row in the 1201 footer: the legal pages sit under Our company.
      await expect(footer.getByRole("navigation", { name: "Legal" })).toHaveCount(0);
      for (const name of ["Privacy Policy", "Terms of Use", "Purchase Terms"]) {
        await expect(footer.getByRole("navigation", { name: "Our company" }).getByRole("link", { name, exact: true })).toBeVisible();
      }
      // Figma 1201: 8px between one label's last line and the next label (rows 26 apart where a label is one line).
      // Each link's target overhangs its 18.2px line by 3px top and bottom (24.2px), so the boxes sit about 2px apart; a label
      // that wraps (fonts vary by system, so not at a fixed width) only adds its own line.
      for (const group of [["Help & FAQs", "Request a refund", "Contact support"], ["All events", "Nearby", "For organisers"]]) {
        const boxes = await Promise.all(group.map(async (name) => await footer.getByRole("link", { name, exact: true }).boundingBox()));
        for (let i = 1; i < boxes.length; i++) {
          const [prev, next] = [boxes[i - 1], boxes[i]];
          expect(Math.round((next?.y ?? NaN) - ((prev?.y ?? NaN) + (prev?.height ?? NaN))), `${group[i - 1]} → ${group[i]}`).toBe(2);
        }
      }
      // Where every label fits one line (390 and up), that's 26px rows.
      if (width >= 390) {
        const ys = await Promise.all(["All events", "Nearby", "For organisers"].map(async (name) => (await footer.getByRole("link", { name, exact: true }).boundingBox())?.y ?? NaN));
        expect(Math.round(ys[1] - ys[0])).toBe(26);
        expect(Math.round(ys[2] - ys[1])).toBe(26);
      }
      // Every contact icon and company (legal included) link is a target at least 24px each way.
      for (const name of ["Contact Sheltüh", "Our company"]) {
        for (const link of await footer.getByRole("navigation", { name }).getByRole("link").all()) {
          const b = await link.boundingBox();
          expect(Math.min(b?.width ?? 0, b?.height ?? 0)).toBeGreaterThanOrEqual(24);
        }
      }

      const box = async (name: string) => {
        const b = await footer.getByRole("navigation", { name }).boundingBox();
        if (!b) throw new Error(`${name} not laid out`);
        return b;
      };
      const [support, explore, company, contact] = [await box("Fan support"), await box("Explore"), await box("Our company"), await box("Contact Sheltüh")];
      // One row: the same top, left to right, not overlapping.
      expect(Math.round(explore.y)).toBe(Math.round(support.y));
      expect(Math.round(company.y)).toBe(Math.round(support.y));
      expect(explore.x).toBeGreaterThanOrEqual(support.x + support.width);
      expect(company.x).toBeGreaterThanOrEqual(explore.x + explore.width);
      // Spread across the width: Contact's row is the full width; Fan support starts at its left, Our company ends at its right.
      expect(Math.round(support.x)).toBe(Math.round(contact.x));
      expect(Math.abs(company.x + company.width - (contact.x + contact.width))).toBeLessThanOrEqual(1);
      // Contact Sheltüh on its own row, below the tallest group.
      expect(contact.y).toBeGreaterThanOrEqual(Math.max(...[support, explore, company].map((b) => b.y + b.height)));
      await expectCopyrightLine(page, 16);
      // A visible focus ring on a footer link.
      const help = footer.getByRole("link", { name: "Help & FAQs" });
      await help.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(help).toBeFocused();
      expect(await help.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    });
  });
}

test.describe("footer at 1280px", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("four columns in one row as wide as their words, 64 apart, Contact Sheltüh last at the right edge, the links 14/1.3, then the © line", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await expect(page.locator("[data-home-section]").first()).toBeVisible({ timeout: 30_000 });
    const footer = page.locator("footer");
    const boxes: { x: number; y: number; width: number; height: number }[] = [];
    for (const name of ["Fan support", "Explore", "Our company", "Contact Sheltüh"]) {
      const b = await footer.getByRole("navigation", { name }).boundingBox();
      if (!b) throw new Error(`${name} not laid out`);
      boxes.push(b);
    }
    for (let i = 1; i < boxes.length; i++) {
      expect(Math.round(boxes[i].y)).toBe(Math.round(boxes[0].y));
      expect(Math.round(boxes[i].x - (boxes[i - 1].x + boxes[i - 1].width))).toBe(64);
    }
    // Contact Sheltüh's two 44px icons (brand-supplement.md §1.4; no envelope, as Fan support's "Contact support" is
    // the same email: minimalism audit, fan #48), 8 apart; the column ends at the content's right edge (64 in from
    // 1280px).
    const last = boxes[boxes.length - 1];
    const icons = await footer.getByRole("navigation", { name: "Contact Sheltüh" }).getByRole("link").all();
    expect(icons).toHaveLength(2);
    const [first, second] = await Promise.all(icons.map((icon) => icon.boundingBox()));
    expect([Math.round(first?.width ?? NaN), Math.round(second?.width ?? NaN)]).toEqual([44, 44]);
    expect(Math.round((second?.x ?? NaN) - ((first?.x ?? NaN) + (first?.width ?? NaN)))).toBe(8);
    expect(Math.round(last.x + last.width)).toBe(1280 - 64);
    const help = footer.getByRole("link", { name: "Help & FAQs" });
    expect(await help.evaluate((el) => getComputedStyle(el).fontSize)).toBe("14px");
    // A 24px target (18.2px line plus 3px each way) on rows 26 apart (Figma 1201).
    expect(Math.round((await help.boundingBox())?.height ?? 0)).toBe(24);
    const refund = await footer.getByRole("link", { name: "Request a refund" }).boundingBox();
    expect(Math.round((refund?.y ?? NaN) - ((await help.boundingBox())?.y ?? NaN))).toBe(26);
    await expectCopyrightLine(page, 64);
  });
});

test.describe("event page at 390px", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // WCAG 2.4.11 (focus not obscured): the sticky buy bar never covers what has keyboard focus.
  test("the sticky buy bar never covers a control focused by keyboard", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/events/${EVENT_SLUG}`);
    const bar = page.locator("[data-buy-bar]");
    await expect(bar).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Loading who’s going…")).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    let checked = 0;
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      // The page scrolls smoothly to the focused control: measure once it has settled.
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            let last = -1;
            let still = 0;
            const tick = () => {
              const y = window.scrollY;
              if (y === last) still += 1;
              else {
                still = 0;
                last = y;
              }
              if (still >= 5) resolve();
              else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }),
      );
      const result = await page.evaluate(() => {
        const el = document.activeElement;
        const barEl = document.querySelector("[data-buy-bar]");
        if (!(el instanceof HTMLElement) || !barEl || barEl.contains(el) || !el.closest("main")) return null;
        const box = el.getBoundingClientRect();
        if (box.height === 0) return null;
        return { name: el.textContent?.trim().slice(0, 40) ?? el.tagName, bottom: box.bottom, barTop: barEl.getBoundingClientRect().top };
      });
      if (!result) continue;
      checked += 1;
      expect(result.bottom, `"${result.name}" is under the buy bar`).toBeLessThanOrEqual(result.barTop + 0.5);
    }
    expect(checked).toBeGreaterThan(5);
  });

  test("the buy bar settles below the Tickets panel at the end of the page", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/events/${EVENT_SLUG}`);
    const bar = page.locator("[data-buy-bar]");
    await expect(bar).toBeVisible({ timeout: 30_000 });
    // Who's Going settles first, so the page's height is final.
    await expect(page.getByText("Loading who’s going…")).toHaveCount(0);
    await expect
      .poll(async () => {
        // Instant: html is smooth-scrolling, which would leave a measurement mid-way.
        await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
        const tickets = await page.locator("#tickets").boundingBox();
        const barBox = await bar.boundingBox();
        if (!tickets || !barBox) return "not rendered";
        return barBox.y >= tickets.y + tickets.height - 0.5 ? "below the tickets" : `bar ${barBox.y}, tickets end ${tickets.y + tickets.height}`;
      })
      .toBe("below the tickets");
  });
});

// Community is its own page (redesign PR 3): the nav goes there from the desktop row and from the
// phone menu once it has closed, and marks it as the current page.
for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test.describe(`Community in the nav at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("opens /community, its h1 in view, with Community marked as the current page", async ({ page }) => {
      await mockApi(page);
      await page.goto("/");
      await expect(page.locator("[data-home-section]").first()).toBeVisible({ timeout: 30_000 });
      if (viewport.width < 1024) {
        const menu = page.locator("#site-menu");
        await expect(async () => {
          if (!(await menu.isVisible())) await page.getByRole("button", { name: "Menu" }).click();
          await expect(menu).toBeVisible({ timeout: 1_000 });
        }).toPass({ timeout: 30_000 });
        await page.getByRole("navigation", { name: "Site menu" }).getByRole("link", { name: "Community" }).click();
        await expect(menu).toBeHidden();
      } else {
        await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Community" }).click();
      }
      await expect(page).toHaveURL(/\/community$/, { timeout: 30_000 });
      await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName("Find your people.", { timeout: 30_000 });
      await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
      if (viewport.width >= 1024) {
        await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Community" })).toHaveAttribute("aria-current", "page");
      }
    });
  });
}
