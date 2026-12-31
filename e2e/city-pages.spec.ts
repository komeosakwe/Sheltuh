import { expect, test, type Page } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import { CITIES, cityAt } from "@/lib/cities";
import { cityPages } from "@/lib/city-pages";
import { sampleEvents } from "@/lib/sample-events";

/**
 * The city pages (/melbourne, /melbourne/live-music: lib/city-pages.ts) in a real browser: their words, the city's
 * upcoming events only (the API's `city` filter), the links to the city's other pages, to Australia and to the other
 * cities, and the "By city" row on /events and the Australia pages. The e2e server is live mode with every /api/*
 * request intercepted: the page's server read finds no database, so its listing loads in the browser from
 * GET /api/events, answered here with each sample event in the city its pin is in.
 */

const HOUR = 3600_000;
/** A click to a page the dev server may be compiling for the first time. */
const NAVIGATION = { timeout: 20_000 };

function publicEvent(event: (typeof sampleEvents)[number], start: number): PublicEvent {
  const city = cityAt(event.coordinates?.lat, event.coordinates?.lng)?.slug;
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
    ...(city ? { city } : {}),
  };
}

interface Asked {
  category: string | null;
  city: string | null;
  upcoming: string | null;
  recent: string | null;
}

/** Answers GET /api/events as the API would, filtered by `category`, `pricing` and `city`. */
async function mockApi(page: Page): Promise<{ asked: Asked[]; events: PublicEvent[] }> {
  const now = Date.now();
  const events = sampleEvents.map((event, i) => publicEvent(event, now + (i + 2) * 26 * HOUR));
  const asked: Asked[] = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/events") {
      const q = (name: string) => url.searchParams.get(name);
      asked.push({ category: q("category"), city: q("city"), upcoming: q("upcoming"), recent: q("recent") });
      const items = events.filter(
        (e) =>
          (!q("category") || e.category === q("category")) &&
          (!q("city") || e.city === q("city")) &&
          (q("pricing") !== "free" || (e.ticketTypes.length > 0 && e.ticketTypes.every((t) => t.priceCents === 0))),
      );
      return route.fulfill({ json: { items, nextCursor: undefined } });
    }
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  return { asked, events };
}

const cardTitles = async (page: Page) => (await page.locator("[data-event-card] h3").allTextContents()).map((t) => t.trim());

test.describe("the city pages", () => {
  test("/melbourne/live-music: the city's words, canonical, and Melbourne's music only", async ({ page }) => {
    const { asked, events } = await mockApi(page);
    const response = await page.goto("/melbourne/live-music");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle("Live Music in Melbourne: Events & Tickets | Sheltüh");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/melbourne\/live-music$/);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      "Find live music in Melbourne, from intimate rooms to big nights out. See who’s going and get tickets on Sheltüh.",
    );
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Live music in Melbourne");
    await expect(page.getByText("From Brunswick band rooms to Fitzroy galleries and basements in the CBD.", { exact: false })).toBeVisible();
    await expect(page.locator("[data-event-card]").first()).toBeVisible();
    const expected = events.filter((e) => e.city === "melbourne" && e.category === "live-music").map((e) => e.title);
    expect((await cardTitles(page)).toSorted()).toEqual(expected.toSorted());
    expect(asked).toEqual([{ category: "live-music", city: "melbourne", upcoming: "1", recent: null }]);
    await expect(page.getByRole("combobox", { name: "Category" })).toHaveCount(0);
  });

  test("the rows of links: the city's pages, then the same page for Australia and the other cities", async ({ page }) => {
    await mockApi(page);
    await page.goto("/melbourne/live-music");
    const categories = page.getByRole("navigation", { name: "Event categories" });
    await expect(categories.getByRole("link", { name: "Music" })).toHaveAttribute("aria-current", "page");
    await expect(categories.getByRole("link", { name: "All events" })).toHaveAttribute("href", "/melbourne");
    const cities = page.getByRole("navigation", { name: "By city" });
    await expect(cities.getByRole("link", { name: "Melbourne" })).toHaveAttribute("aria-current", "page");

    await cities.getByRole("link", { name: "Sydney" }).click();
    await expect(page).toHaveURL(/\/sydney\/live-music$/, NAVIGATION);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Live music in Sydney");

    await page.getByRole("navigation", { name: "Event categories" }).getByRole("link", { name: "All events" }).click();
    await expect(page).toHaveURL(/\/sydney$/, NAVIGATION);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Events in Sydney");
    await expect(page).toHaveTitle("Events in Sydney: What’s On & Tickets | Sheltüh");

    await page.getByRole("navigation", { name: "By city" }).getByRole("link", { name: "Australia" }).click();
    await expect(page).toHaveURL(/\/events$/, NAVIGATION);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Events in Australia");
  });

  test("/events and the Australia pages link to every city's version", async ({ page }) => {
    await mockApi(page);
    await page.goto("/events");
    const fromEvents = page.getByRole("navigation", { name: "By city" });
    for (const city of CITIES) await expect(fromEvents.getByRole("link", { name: city.label })).toHaveAttribute("href", `/${city.slug}`);
    await page.goto("/free");
    const fromFree = page.getByRole("navigation", { name: "By city" });
    await expect(fromFree.getByRole("link", { name: "Australia" })).toHaveAttribute("aria-current", "page");
    await fromFree.getByRole("link", { name: "Perth" }).click();
    await expect(page).toHaveURL(/\/perth\/free$/, NAVIGATION);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Free events in Perth");
  });

  test("every city page answers 200; anything else under a city, or another city, is a 404", async ({ page }) => {
    for (const p of cityPages().filter((c) => c.city.slug === "brisbane")) {
      const response = await page.request.get(p.path);
      expect(response.status(), p.path).toBe(200);
    }
    for (const path of ["/melbourne/workshop", "/melbourne/music", "/melbourne/Art", "/melbourne/art/extra", "/adelaide", "/adelaide/art"]) {
      const response = await page.request.get(path);
      expect(response.status(), path).toBe(404);
    }
  });

  test("no horizontal scroll at 320px", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await mockApi(page);
    await page.goto("/melbourne/third-spaces");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });
});
