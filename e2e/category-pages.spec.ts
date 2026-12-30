import { expect, test, type Page } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import { sampleEvents } from "@/lib/sample-events";

/**
 * A category's own page (/whats-on/[category], lib/category-pages.ts) and the home chips that link to them, in a
 * real browser. The e2e server is live mode with every /api/* request intercepted: the page's server read finds no
 * database, so its listing loads in the browser from GET /api/events, answered here.
 */

const HOUR = 3600_000;

function fixtures(now: number): PublicEvent[] {
  return sampleEvents.map((event, i) => {
    const start = now + (i + 2) * 26 * HOUR;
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

/** Answers GET /api/events as the API would, filtered by `category`; records each list request's category. */
async function mockApi(page: Page): Promise<(string | null)[]> {
  const events = fixtures(Date.now());
  const asked: (string | null)[] = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/events") {
      const category = url.searchParams.get("category");
      asked.push(category);
      return route.fulfill({ json: { items: events.filter((e) => !category || e.category === category), nextCursor: undefined } });
    }
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  return asked;
}

test.describe("category pages", () => {
  test("/whats-on/music: its own title, canonical and h1, that category's events, and links to the others", async ({ page }) => {
    const asked = await mockApi(page);
    const response = await page.goto("/whats-on/music");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle("Music events — Sheltüh");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/whats-on\/music$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Music events.");
    const music = sampleEvents.filter((e) => e.category === "live-music").map((e) => e.title);
    const cards = page.locator("[data-event-card] h3");
    await expect(cards.first()).toBeVisible();
    for (const title of await cards.allTextContents()) expect(music).toContain(title.trim());
    expect(asked).toEqual(["live-music"]);
    await expect(page.getByRole("combobox", { name: "Category" })).toHaveCount(0);

    const nav = page.getByRole("navigation", { name: "Event categories" });
    await expect(nav.getByRole("link", { name: "Music" })).toHaveAttribute("aria-current", "page");
    await nav.getByRole("link", { name: "Art" }).click();
    await expect(page).toHaveURL(/\/whats-on\/art$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Art events.");
    await expect(page).toHaveTitle("Art events — Sheltüh");
  });

  test("an unknown or retired category is a 404", async ({ page }) => {
    for (const path of ["/whats-on/workshop", "/whats-on/theatre", "/whats-on/live-music", "/whats-on/nightlife"]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(404);
    }
  });

  test("/events?category= still starts filtered", async ({ page }) => {
    const asked = await mockApi(page);
    await page.goto("/events?category=live-music");
    await expect(page.getByLabel("Category")).toHaveValue("live-music");
    await expect.poll(() => asked).toContain("live-music");
  });
});

test.describe("the home's category chips", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("link to their pages, and a click, Enter or Space still filters the home in place", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const chips = page.getByRole("group", { name: "Browse by category" });
    const music = chips.getByRole("button", { name: "Music" });
    await expect(music).toHaveAttribute("href", "/whats-on/music");
    await expect(chips.getByRole("button", { name: "Third Spaces" })).toHaveAttribute("href", "/whats-on/third-spaces");
    // Hydration can land after the first paint: press until the chip answers.
    await expect(async () => {
      if ((await music.getAttribute("aria-pressed")) !== "true") await music.click();
      await expect(music).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/$/);
    await music.focus();
    await page.keyboard.press("Space");
    await expect(music).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("Enter");
    await expect(music).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/\/$/);
  });
});
