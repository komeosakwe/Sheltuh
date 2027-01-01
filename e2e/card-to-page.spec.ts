import { expect, test, type Page } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import { sampleEvents } from "@/lib/sample-events";

/**
 * Card to event page (docs/design/motion.md, "Card to page"; the owner's pick, pushed in from the right): an event
 * card's link runs the navigation as a view transition of type `push`, which slides the page; reduced motion cuts.
 * Live mode, with /api/* answered here. Chromium only (Firefox has no view transition types: it cuts there).
 */

const HOUR = 3600_000;

function fixtures(now: number): PublicEvent[] {
  return sampleEvents.map((event, i) => {
    const start = now + 7 * 24 * HOUR + i * 26 * HOUR;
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
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/events") return route.fulfill({ json: { items: events, nextCursor: undefined } });
    const slug = /^\/api\/events\/slug\/([^/]+)$/.exec(path)?.[1];
    const event = events.find((e) => e.slug === slug);
    if (event) return route.fulfill({ json: event });
    if (/\/view$/.test(path)) return route.fulfill({ status: 204 });
    if (/\/going(\/|$)/.test(path)) return route.fulfill({ json: { count: 0, countHidden: true, closed: false } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  await page.route("https://server.arcgisonline.com/**", (route) => route.abort());
}

/** Notes each view transition's types and, once it's ready, the animations on the page's own snapshots. */
async function watchTransitions(page: Page) {
  await page.evaluate(() => {
    const seen: { types: string[]; animations: string[] }[] = [];
    Object.assign(window, { seenTransitions: seen });
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = ((arg?: StartViewTransitionOptions | ViewTransitionUpdateCallback) => {
      const entry = { types: typeof arg === "object" && arg?.types ? [...arg.types] : [], animations: [] as string[] };
      seen.push(entry);
      const transition = start(arg);
      void transition.ready.then(() => {
        entry.animations = document
          .getAnimations()
          .filter((a): a is CSSAnimation => a instanceof CSSAnimation && a.animationName.startsWith("page-push"))
          .map((a) => `${(a.effect as KeyframeEffect).pseudoElement} ${a.animationName}`)
          .sort();
      });
      return transition;
    }) as typeof document.startViewTransition;
  });
}

const seen = (page: Page) => page.evaluate(() => (window as unknown as { seenTransitions: { types: string[]; animations: string[] }[] }).seenTransitions);

async function openFirstCard(page: Page) {
  await mockApi(page);
  await page.goto("/events");
  const link = page.getByRole("list", { name: "Events" }).getByRole("link").first();
  await expect(link).toBeVisible({ timeout: 60_000 });
  await watchTransitions(page);
  await link.click();
  await page.waitForURL(/\/events\/[a-z0-9-]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 60_000 });
}

test.describe("card to event page", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("an event card's link pushes the event page in from the right", async ({ page }) => {
    await openFirstCard(page);
    await expect.poll(async () => (await seen(page))[0]?.animations ?? []).toEqual([
      "::view-transition-new(root) page-push-in",
      "::view-transition-old(root) page-push-out",
    ]);
    expect((await seen(page))[0]?.types).toEqual(["push"]);
  });

  test("with reduced motion it's a cut: nothing slides", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openFirstCard(page);
    await page.waitForTimeout(300);
    for (const entry of await seen(page)) expect(entry.animations).toEqual([]);
  });

  test("other links don't push", async ({ page }) => {
    await mockApi(page);
    await page.goto("/events");
    await expect(page.getByRole("list", { name: "Events" }).getByRole("link").first()).toBeVisible({ timeout: 60_000 });
    await watchTransitions(page);
    await page.getByRole("banner").getByRole("link", { name: /home/i }).first().click();
    await page.waitForURL((url) => url.pathname === "/");
    await page.waitForTimeout(500);
    for (const entry of await seen(page)) expect(entry.animations).toEqual([]);
  });
});
