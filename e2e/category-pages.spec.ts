import { expect, test, type Page } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import { LISTING_PAGES } from "@/lib/listing-pages";
import { sampleEvents } from "@/lib/sample-events";

/**
 * The Australia pages (/fashion, /art, /live-music, /pop-ups, /third-spaces, /free: lib/listing-pages.ts), the
 * old /whats-on addresses' redirects, and the home chips that open them, in a real browser. The e2e server is live
 * mode with every /api/* request intercepted: the page's server read finds no database, so its listing loads in
 * the browser from GET /api/events, answered here.
 */

const HOUR = 3600_000;
const ENDED_TITLE = "Ended Last Week";

function publicEvent(event: (typeof sampleEvents)[number], start: number): PublicEvent {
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
}

const isFree = (event: PublicEvent) => event.ticketTypes.length > 0 && event.ticketTypes.every((t) => t.priceCents === 0);

interface Asked {
  category: string | null;
  pricing: string | null;
  upcoming: string | null;
  recent: string | null;
}

/**
 * Answers GET /api/events as the API would, filtered by `category` and `pricing`. With `recent=1` it adds, after
 * the upcoming ones, a free event of each category that ended a week ago, as the API's recently ended tail.
 */
async function mockApi(page: Page): Promise<Asked[]> {
  const now = Date.now();
  const upcoming = sampleEvents.map((event, i) => publicEvent(event, now + (i + 2) * 26 * HOUR));
  const base = sampleEvents[0];
  const ended: PublicEvent[] = LISTING_PAGES.flatMap((p) =>
    p.category === "all"
      ? []
      : [
          {
            ...publicEvent(base, now - 7 * 24 * HOUR),
            eventId: `ended-${p.slug}`,
            slug: `ended-${p.slug}`,
            title: ENDED_TITLE,
            category: p.category,
            ticketTypes: [{ ...base.ticketTypes[0], priceCents: 0 }],
          },
        ],
  );
  const asked: Asked[] = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/events") {
      const q = (name: string) => url.searchParams.get(name);
      asked.push({ category: q("category"), pricing: q("pricing"), upcoming: q("upcoming"), recent: q("recent") });
      const items = [...upcoming, ...(q("recent") === "1" ? ended : [])].filter(
        (e) => (!q("category") || e.category === q("category")) && (q("pricing") !== "free" || isFree(e)),
      );
      return route.fulfill({ json: { items, nextCursor: undefined } });
    }
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  return asked;
}

const cardTitles = async (page: Page) => (await page.locator("[data-event-card] h3").allTextContents()).map((t) => t.trim());

test.describe("the Australia pages", () => {
  test("/live-music: the spec's title, canonical, heading and intro, that category's upcoming events only", async ({ page }) => {
    const asked = await mockApi(page);
    const response = await page.goto("/live-music");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle("Live Music in Australia: Events & Tickets | Sheltüh");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/live-music$/);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /get tickets on Sheltüh\.$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Live music in Australia");
    await expect(page.getByText("Small rooms, big nights and artists worth hearing first.", { exact: false })).toBeVisible();
    const music = sampleEvents.filter((e) => e.category === "live-music").map((e) => e.title);
    await expect(page.locator("[data-event-card]").first()).toBeVisible();
    for (const title of await cardTitles(page)) expect(music).toContain(title);
    expect(asked).toEqual([{ category: "live-music", pricing: null, upcoming: "1", recent: null }]);
    await expect(page.getByRole("combobox", { name: "Category" })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Event categories" }).getByRole("link", { name: "Music" })).toHaveAttribute("aria-current", "page");
  });

  test("every tab, clicked through: its own page and heading, and upcoming events only", async ({ page }) => {
    const asked = await mockApi(page);
    await page.goto("/fashion");
    const nav = page.getByRole("navigation", { name: "Event categories" });
    for (const listing of LISTING_PAGES) {
      await nav.getByRole("link", { name: listing.label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${listing.path}$`));
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(listing.heading);
      await expect(page).toHaveTitle(listing.title);
      await expect(nav.getByRole("link", { name: listing.label, exact: true })).toHaveAttribute("aria-current", "page");
      // The sample events have none of some categories: that page then says so (and lists nothing that ended).
      const expected = sampleEvents.filter(
        (e) => (listing.category === "all" || e.category === listing.category) && (listing.pricing !== "free" || isFree(publicEvent(e, 0))),
      );
      if (expected.length > 0) await expect(page.locator("[data-event-card]").first()).toBeVisible();
      else await expect(page.getByText("No events yet")).toBeVisible();
      const titles = await cardTitles(page);
      expect(titles.toSorted(), listing.path).toEqual(expected.map((e) => e.title).toSorted());
      expect(titles, listing.path).not.toContain(ENDED_TITLE);
    }
    // Every request the pages made asked for upcoming events only.
    expect(asked.length).toBeGreaterThan(0);
    for (const request of asked) expect(request).toMatchObject({ upcoming: "1", recent: null });
    // /free is the Free filter, with the Category field and no Price.
    expect(asked).toContainEqual({ category: null, pricing: "free", upcoming: "1", recent: null });
    await expect(page.getByRole("combobox", { name: "Category" })).toBeVisible();
    await expect(page.getByRole("radio")).toHaveCount(0);

    // All events is /events, which keeps its recently ended events after the upcoming ones.
    await nav.getByRole("link", { name: "All events" }).click();
    await expect(page).toHaveURL(/\/events$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Events in Australia");
    await expect(page).toHaveTitle("Events in Australia: What’s On & Tickets | Sheltüh");
    await expect.poll(() => asked.at(-1)).toMatchObject({ category: null, upcoming: "1", recent: "1" });
    await expect(page.locator("[data-event-card] h3", { hasText: ENDED_TITLE }).first()).toBeVisible();
  });

  test("the old /whats-on addresses redirect for good (308) to the new pages", async ({ page }) => {
    const moves: [string, string][] = [
      ["/whats-on", "/events"],
      ["/whats-on/fashion", "/fashion"],
      ["/whats-on/art", "/art"],
      ["/whats-on/music", "/live-music"],
      ["/whats-on/pop-ups", "/pop-ups"],
      ["/whats-on/third-spaces", "/third-spaces"],
    ];
    for (const [from, to] of moves) {
      const response = await page.request.get(from, { maxRedirects: 0 });
      expect(response.status(), from).toBe(308);
      expect(new URL(response.headers()["location"] ?? "", "http://x").pathname, from).toBe(to);
    }
    await mockApi(page);
    await page.goto("/whats-on/art");
    await expect(page).toHaveURL(/\/art$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Art events in Australia");
  });

  test("any other /whats-on address, a retired category's included, is a 404", async ({ page }) => {
    for (const path of ["/whats-on/workshop", "/whats-on/theatre", "/whats-on/live-music", "/whats-on/nightlife"]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(404);
    }
  });

  test("/events?category= still starts filtered", async ({ page }) => {
    const asked = await mockApi(page);
    await page.goto("/events?category=live-music");
    await expect(page.getByLabel("Category")).toHaveValue("live-music");
    await expect.poll(() => asked.map((a) => a.category)).toContain("live-music");
  });
});

test.describe("the home's category chips", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("are plain links that open their own pages", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const chips = page.getByRole("navigation", { name: "Browse by category" });
    await expect(chips.getByRole("link", { name: "All events" })).toHaveAttribute("href", "/events");
    for (const listing of LISTING_PAGES) {
      await expect(chips.getByRole("link", { name: listing.label, exact: true })).toHaveAttribute("href", listing.path);
    }
    await expect(chips.getByRole("button")).toHaveCount(0);
    await chips.getByRole("link", { name: "Music", exact: true }).click();
    await expect(page).toHaveURL(/\/live-music$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Live music in Australia");
    await page.goBack();
    await page.getByRole("navigation", { name: "Browse by category" }).getByRole("link", { name: "Free", exact: true }).click();
    await expect(page).toHaveURL(/\/free$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Free events in Australia");
  });
});
