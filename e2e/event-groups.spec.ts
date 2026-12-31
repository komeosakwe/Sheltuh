import { expect, test, type Page, type Route } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import type { EventGroupDate } from "@/lib/types";

/**
 * One card for the same event (docs/architecture.md, "Dates of the same event") in a real browser, on a phone and a
 * desktop: the list shows one card for an event's dates, its page offers the others, and choosing one opens that
 * date's own page with no ticket choice carried over. Live mode, with every /api/* request answered here.
 */

const DAY = 86_400_000;
const GROUP = "0b8f7f0e-1111-4222-8333-444455556666";

/** Two cities named in the titles: one card under the name they share. */
const THRIFT = { id: "auto-thrift", moreDates: 1, title: "Thrift Society", cities: 2 };

/** A date `days` from now at 09:00 UTC (8:00 pm in Melbourne and Sydney in daylight time). */
function event(slug: string, days: number, place: Pick<PublicEvent, "venueName" | "suburb" | "state" | "timeZone">, title = "JME"): PublicEvent {
  const start = new Date(Date.now() + days * DAY);
  start.setUTCHours(9, 0, 0, 0);
  return {
    organiserId: "org-demo",
    eventId: `evt-${slug}`,
    slug,
    title,
    description: "One night in each city.",
    category: "live-music",
    venueAddress: "1 Example St",
    ...place,
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 4 * 3600_000).toISOString(),
    organiserName: "Northside Noise",
    ticketTypes: [{ id: `${slug}-ga`, name: "General admission", priceCents: 4500, feePolicy: "buyer-pays", quantityAvailable: 200 }],
    ticketingMode: "sheltuh",
  };
}

const MELBOURNE = event("jme-melbourne", 20, { venueName: "The Tote", suburb: "Collingwood", state: "VIC", timeZone: "Australia/Melbourne" });
const SYDNEY = event("jme-sydney", 27, { venueName: "Oxford Art Factory", suburb: "Darlinghurst", state: "NSW", timeZone: "Australia/Sydney" });
const PERTH: PublicEvent = {
  ...event("jme-perth", 34, { venueName: "The Bird", suburb: "Northbridge", state: "WA", timeZone: "Australia/Perth" }),
  soldOut: true,
};
const OTHER = event("night-market", 22, { venueName: "Abbotsford Convent", suburb: "Abbotsford", state: "VIC", timeZone: "Australia/Melbourne" }, "Night Market");
const THRIFT_DATES: PublicEvent[] = [
  { ...event("thrift-melbourne", 40, { venueName: "MSAC", suburb: "Albert Park", state: "VIC", timeZone: "Australia/Melbourne" }, "Thrift Society Melbourne"), group: THRIFT },
  { ...event("thrift-perth", 41, { venueName: "Showground", suburb: "Claremont", state: "WA", timeZone: "Australia/Perth" }, "Thrift Society Perth"), group: THRIFT },
];
const DATES = [MELBOURNE, SYDNEY, PERTH];

const dates: EventGroupDate[] = DATES.map((date) => ({
  eventId: date.eventId,
  slug: date.slug,
  title: date.title,
  startsAt: date.startsAt,
  endsAt: date.endsAt,
  timeZone: date.timeZone ?? "Australia/Melbourne",
  state: date.state ?? "VIC",
  venueName: date.venueName,
  suburb: date.suburb,
  soldOut: date.soldOut === true,
}));

async function mockApi(page: Page) {
  const listed = (date: PublicEvent): PublicEvent => ({ ...date, group: { id: GROUP, moreDates: 2, cities: 3 } });
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/events") return route.fulfill({ json: { items: [listed(MELBOURNE), OTHER, listed(SYDNEY), listed(PERTH), ...THRIFT_DATES] } });
    const slug = /^\/api\/events\/slug\/([^/]+)$/.exec(path)?.[1];
    const found = DATES.find((date) => date.slug === slug);
    if (found) return route.fulfill({ json: { ...found, group: { id: GROUP, moreDates: 2, cities: 3, dates } } });
    if (/\/view$/.test(path)) return route.fulfill({ status: 204 });
    if (/\/going(\/|$)/.test(path)) return route.fulfill({ json: { count: 0, countHidden: true, closed: false } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
]) {
  test.describe(`at ${viewport.width}`, () => {
    test.use({ viewport });
    // Three pages opened in turn: a cold dev server compiles each.
    test.setTimeout(90_000);

    test("one card for the event's dates; its page offers the others, and choosing one starts afresh", async ({ page }) => {
      await mockApi(page);
      await page.goto("/events");
      const cards = page.locator("[data-event-card]");
      await expect(cards).toHaveCount(3, { timeout: 30_000 });
      const card = cards.filter({ hasText: "JME" });
      await expect(card).toHaveCount(1);
      await expect(card).toContainText("3 cities");
      await expect(card).toContainText("The Tote");
      await expect(page.locator("p.meta", { hasText: "Showing 3 events" })).toBeVisible();
      const thrift = cards.filter({ hasText: "2 cities" });
      await expect(thrift.getByRole("link", { name: "Thrift Society", exact: true })).toHaveAttribute("href", "/events/thrift-melbourne");
      await noSidewaysScroll(page);

      await card.getByRole("link", { name: "JME", exact: true }).click();
      await expect(page).toHaveURL(/\/events\/jme-melbourne$/, { timeout: 30_000 });
      const picker = page.getByRole("navigation", { name: "Choose a date" });
      const current = picker.locator("[aria-current=page]");
      await expect(current).toContainText("The Tote Collingwood, VIC");
      await expect(current).toContainText("3 dates");
      expect((await current.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      // Closed at first; the keyboard opens it, and Escape closes it with focus back on the date on screen.
      await expect(picker.getByRole("link")).toHaveCount(0);
      await current.focus();
      await page.keyboard.press("Enter");
      await expect(picker.getByRole("link")).toHaveCount(2);
      await page.keyboard.press("Tab");
      await expect(picker.getByRole("link", { name: /Oxford Art Factory Darlinghurst, NSW/ })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(picker.getByRole("link")).toHaveCount(0);
      await expect(current).toBeFocused();
      await current.click();
      await expect(picker.getByRole("link", { name: /The Bird Northbridge, WA/ })).toContainText("Sold out");
      for (const link of await picker.getByRole("link").all()) {
        expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await noSidewaysScroll(page);

      // A ticket chosen for Melbourne…
      const quantity = page.getByRole("group", { name: "Quantity for General admission" });
      const none = await quantity.textContent();
      await page.getByRole("button", { name: "Increase quantity for General admission" }).click();
      await expect(quantity).not.toHaveText(none ?? "");

      // …isn't one for Sydney.
      await picker.getByRole("link", { name: /Oxford Art Factory/ }).click();
      await expect(page).toHaveURL(/\/events\/jme-sydney$/);
      await expect(current).toContainText("Oxford Art Factory");
      await expect(picker.getByRole("link")).toHaveCount(0);
      await expect(page.locator("[data-event-where]")).toContainText("Oxford Art Factory");
      await expect(quantity).toHaveText(none ?? "");
      await noSidewaysScroll(page);

      // Back is the date before.
      await page.goBack();
      await expect(page).toHaveURL(/\/events\/jme-melbourne$/, { timeout: 30_000 });
      await expect(current).toContainText("The Tote");
    });
  });
}
