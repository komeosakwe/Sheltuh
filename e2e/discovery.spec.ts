import { expect, test, type Page } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import { sampleEvents } from "@/lib/sample-events";

/**
 * /events and /map in a real browser (docs/design/brand-direction-one.md §7;
 * owner decisions 1 and 6, and the owner's requests of 21 Oct 2026): the
 * brand h1, image-first cards and Nearby's list rows (the orange "Buy
 * tickets" from 1024px), the list first on phones, and no sideways scrolling. Live mode, with every
 * /api/* request answered here from the demo sample events, re-timed to the
 * real clock so the spec never goes stale. Map tiles are refused (no network
 * in CI either); the page must still work without them.
 */

const HOUR = 3600_000;

function fixtures(now: number): PublicEvent[] {
  return sampleEvents.map((event, i) => {
    const start = now + HOUR + i * 26 * HOUR;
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
      endsAt: new Date(start + 3 * HOUR).toISOString(),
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
  const events = fixtures(Date.now());
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/events") return route.fulfill({ json: { items: events, nextCursor: undefined } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  await page.route("https://server.arcgisonline.com/**", (route) => route.abort());
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

const VIEWPORTS = [
  { name: "phone 390×844", width: 390, height: 844, phone: true },
  { name: "desktop 1440×900", width: 1440, height: 900, phone: false },
];

for (const vp of VIEWPORTS) {
  test.describe(`discovery at ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    // The redesign's card (the rules' Cards board): one link to the event, its all-inclusive price an
    // orange label inside it (never its own control). Ticket buttons stay on the event page and /map.
    test("/events: the brand h1, a grid of image-first cards, each one link with an orange price label", async ({ page }) => {
      await mockApi(page);
      await page.goto("/events");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("What’s on.");
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);

      const grid = page.getByRole("list", { name: "Events" });
      await expect(grid.getByRole("listitem")).toHaveCount(sampleEvents.length);
      // Two columns on phones, four on desktop.
      const columns = await grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
      expect(columns).toBe(vp.phone ? 2 : 4);

      // One link per card, to its event, beside Save (signed out: "Sign in to save …"); no ticket buttons.
      await expect(grid.getByRole("link", { name: /^(?:Buy tickets|Free tickets|Choose seats|Join waitlist) for / })).toHaveCount(0);
      const first = grid.locator("[data-event-card]").first();
      const title = (await first.locator("h3").textContent())?.trim() ?? "";
      await expect(first.getByRole("link")).toHaveCount(2);
      await expect(first.getByRole("link").nth(0)).toHaveAccessibleName(title);
      await expect(first.getByRole("link").nth(0)).toHaveAttribute("href", /^\/events\/[^/#]+$/);
      await expect(first.getByRole("link").nth(1)).toHaveAccessibleName(`Sign in to save ${title}`);
      const prices = grid.locator("[data-price-tag='signal']");
      expect(await prices.count()).toBeGreaterThanOrEqual(sampleEvents.length - 2);
      // Signal Orange with a black label, radius 8, and not a tab stop.
      const style = await prices.first().evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, color: s.color, radius: s.borderTopLeftRadius, tab: (el as HTMLElement).tabIndex };
      });
      expect(style).toEqual({ bg: "rgb(255, 72, 0)", color: "rgb(0, 0, 0)", radius: "8px", tab: -1 });

      await noSidewaysScroll(page);
    });

    test("/map: Nearby, the brand h1, the list first on phones, list rows with their price (and Buy tickets from 1024px)", async ({ page }) => {
      await mockApi(page);
      await page.goto("/map");
      await expect(page).toHaveTitle("Nearby — Sheltüh");
      const h1 = page.getByRole("heading", { level: 1 });
      await expect(h1).toHaveAccessibleName("Sheltüh near you.");
      await expect(h1).toContainText("near you.", { ignoreCase: true });

      const group = page.getByRole("group", { name: "Show events as" });
      const rowBuy = page.getByRole("link", { name: /^(?:Buy tickets|Free tickets) for / }).first();
      await expect(page.locator("[data-row-price]").first()).toHaveText(/^(From A\$[\d.,]+|Free|Free \+ paid|Sold out)$/);
      if (vp.phone) {
        await expect(group.getByRole("button").first()).toHaveAccessibleName("List");
        await expect(group.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");
        // The phone mock's row: no ticket button (the row opens the event).
        await expect(rowBuy).toBeHidden();
        await group.getByRole("button", { name: "Map" }).click();
        await expect(page).toHaveURL(/[?&]view=map\b/);
        // The map leaves page to scroll by: at most 60% of the screen's height.
        const mapBox = await page.locator(".leaflet-container").first().boundingBox();
        expect(mapBox?.height ?? 0).toBeLessThanOrEqual(vp.height * 0.6 + 1);
      } else {
        await expect(group).toBeHidden();
        await expect(rowBuy).toBeVisible();
        await expect(rowBuy).toHaveAttribute("href", /#tickets$/);
      }
      await noSidewaysScroll(page);
    });

    test("/map?view=map opens the map", async ({ page }) => {
      test.skip(!vp.phone, "the view switch is for phones; both show from 1024px");
      await mockApi(page);
      await page.goto("/map?view=map");
      await expect(page.getByRole("group", { name: "Show events as" }).getByRole("button", { name: "Map" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });
  });
}

test.describe("discovery at 320×640", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  for (const path of ["/events", "/map", "/login", "/no-such-page"]) {
    test(`${path}: no sideways scrolling`, async ({ page }) => {
      await mockApi(page);
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      if (path === "/events") await expect(page.getByRole("list", { name: "Events" }).getByRole("listitem").first()).toBeVisible();
      await noSidewaysScroll(page);
    });
  }
});

// The phone's selected-event sheet is fixed over the end of the page (WCAG 2.4.11, 2.4.3).
test.describe("/map sheet and focus at 320×640", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("a marker opens the sheet; a focused footer link scrolls clear of it; Dismiss returns focus", async ({ page }) => {
    await mockApi(page);
    await page.goto("/map?view=map");
    // A phone's rows have no Locate (the owner's mocks): the map's own markers select (by keyboard,
    // since with no tiles the map's notice lies over it).
    const marker = page.locator(".leaflet-marker-pane button[data-event-id]").first();
    await marker.focus();
    await page.keyboard.press("Enter");

    const sheet = page.locator("[data-map-sheet]");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("button", { name: "List" })).toBeVisible();
    const sheetTop = (await sheet.boundingBox())?.y ?? 0;
    expect(sheetTop).toBeGreaterThan(0);

    // Keyboard focus on to the footer's last nav link (Contact Sheltüh's email; the weekly email's field follows it):
    // it must end up above the sheet, not under it.
    const footerLinks = page.locator("footer nav a");
    const count = await footerLinks.count();
    await footerLinks.nth(count - 2).focus();
    await page.keyboard.press("Tab");
    const focused = page.locator(":focus");
    await expect(focused).toHaveAttribute("href", /.+/);
    expect(await focused.evaluate((el) => el.closest("footer") !== null)).toBe(true);
    // The page scrolls smoothly (data-scroll-behavior="smooth"): wait for it to settle.
    await expect
      .poll(
        async () => {
          const box = await focused.boundingBox();
          const top = (await sheet.boundingBox())?.y ?? 0;
          return (box?.y ?? 0) + (box?.height ?? Infinity) - top;
        },
        { timeout: 5_000 },
      )
      .toBeLessThanOrEqual(0);

    // Dismiss: focus goes back into the map (the row that opened it is hidden on the map view).
    await sheet.getByRole("button", { name: "Dismiss selected event" }).click();
    await expect(sheet).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.closest(".leaflet-container") !== null)).toBe(true);
  });

  test("with no map tiles, 'Show the list' switches to the list and focuses it", async ({ page }) => {
    await mockApi(page);
    await page.goto("/map?view=map");
    await expect(page.getByText(/Map couldn.t load/)).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Show the list", exact: true }).click();
    await expect(page.getByRole("region", { name: "Events list" })).toBeFocused();
    await expect(page.getByRole("group", { name: "Show events as" }).getByRole("button", { name: "List" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("'Show the list of N events' focuses the list, which doesn't scroll inside the page", async ({ page }) => {
    await mockApi(page);
    await page.goto("/map?view=map");
    await page.getByRole("button", { name: /^Show the list of \d+ events?$/ }).click();
    const list = page.getByRole("region", { name: "Events list" });
    await expect(list).toBeFocused();
    const scroll = await list.evaluate((el) => ({ overflow: getComputedStyle(el).overflowY, client: el.clientHeight, scroll: el.scrollHeight }));
    expect(scroll.overflow).toBe("visible");
    expect(scroll.scroll).toBeLessThanOrEqual(scroll.client + 1);
  });
});

test.describe("/map at 1440×900", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the page ends at the footer: nothing in the list's scroller stretches it", async ({ page }) => {
    await mockApi(page);
    await page.goto("/map");
    await expect(page.getByRole("region", { name: "Events list" })).toBeVisible();
    const { docHeight, footerBottom } = await page.evaluate(() => {
      const footer = document.querySelector("footer") as HTMLElement;
      return {
        docHeight: document.documentElement.scrollHeight,
        footerBottom: footer.getBoundingClientRect().bottom + window.scrollY,
      };
    });
    expect(Math.abs(docHeight - footerBottom)).toBeLessThanOrEqual(2);
  });
});
