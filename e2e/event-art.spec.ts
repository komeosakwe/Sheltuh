import { expect, test, type Locator, type Page } from "@playwright/test";
import sharp from "sharp";
import type { PublicEvent } from "@/lib/api/public-events";

/**
 * When an event card shows its photo and when the generated poster art (components/EventArt.tsx), in a real browser:
 * the poster art is for a photo that failed, never for one that is slow, cached, already there when React takes over
 * the page, or loaded while the page was next to no width. That last one is real browser arithmetic jsdom doesn't do:
 * with `srcset`, `naturalWidth` is divided by the copy's density, so a loaded photo can read 0 px wide.
 * Live mode, every /api/* request answered here.
 */

const DAY = 24 * 3600_000;
const photoId = (i: number) => `5b0e1c8a-3f7d-4e2b-9a61-${String(i + 1).padStart(12, "0")}`;

/** A small upload: its copies are never wider than the photo itself, so its `w=320` copy is 300 px wide. */
let photo: Buffer;
test.beforeAll(async () => {
  photo = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#2f6f5e" } }).webp().toBuffer();
});

/** An event card's poster art, in place of a photo: its scene word, or a pattern. */
const POSTER_ART = "svg[data-art-scene], svg[viewBox='0 0 100 100']";

function fixtures(): PublicEvent[] {
  return Array.from({ length: 6 }, (_, i) => ({
    organiserId: "org-demo",
    eventId: photoId(i),
    slug: `photo-night-${i + 1}`,
    title: `Photo Night ${i + 1}`,
    description: "A night of live music.",
    category: "live-music" as const,
    venueName: "Northcote Theatre",
    venueAddress: "216 High St",
    suburb: "Northcote",
    startsAt: new Date(Date.now() + (9 + i) * DAY).toISOString(),
    endsAt: new Date(Date.now() + (9 + i) * DAY + DAY / 8).toISOString(),
    organiserName: "MONTE",
    // One photo for every event, as when an organiser reuses it.
    imageUrl: `/api/events/${photoId(0)}/image?v=1761000000`,
    ticketTypes: [{ id: `ga-${i}`, name: "General admission", priceCents: 1500, feePolicy: "buyer-pays" as const, quantityAvailable: 100 }],
    ticketingMode: "sheltuh" as const,
    externalFree: false,
    externalProvider: null,
  }));
}

/** Answers the public API; `status` is the photos' answer, given once `ready` has resolved. */
async function mockApi(page: Page, { status = 200, ready }: { status?: number; ready?: Promise<void> } = {}) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (/^\/api\/events\/[^/]+\/image$/.test(pathname)) {
      await ready;
      return status === 200 ? route.fulfill({ body: photo, contentType: "image/webp" }) : route.fulfill({ status });
    }
    if (pathname === "/api/events") return route.fulfill({ json: { items: fixtures() } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

const allEvents = (page: Page) => page.getByRole("region", { name: "All events" });
const firstCard = (page: Page) => allEvents(page).locator("[data-event-card]").first().locator("[data-card-media]");
/** Renders every card again, with the same events in it (they're all Music: live-music). */
// A filter every fixture passes (A$15, all-inclusive under A$25): the cards render again without being replaced.
const rerenderCards = (page: Page) => allEvents(page).getByLabel("Price").selectOption("under25");
const photoState = (img: Locator) => img.evaluate((el: HTMLImageElement) => ({ complete: el.complete, width: el.naturalWidth }));

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test.describe(`event card photos at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("a photo that loaded while the page was 1px wide is still shown", async ({ page }) => {
      await mockApi(page);
      // As in a full-page screenshot (Chromium shrinks the page to 1×1 first) or a page opened before it has a size.
      await page.setViewportSize({ width: 1, height: 800 });
      await page.goto("/");
      const media = firstCard(page);
      const img = media.locator("img");
      await img.evaluate((el) => el.scrollIntoView({ behavior: "instant" }), undefined, { timeout: 30_000 });
      // Loaded, and 0 px wide: 300 px ÷ (320w ÷ 1 px).
      await expect.poll(() => photoState(img), { timeout: 15_000 }).toEqual({ complete: true, width: 0 });
      await rerenderCards(page);
      await page.setViewportSize(viewport);

      await expect(media).toBeVisible();
      await expect(media.locator(POSTER_ART)).toHaveCount(0);
      await expect.poll(async () => (await photoState(img)).width, { timeout: 15_000 }).toBeGreaterThan(0);
      await expect(img).toBeVisible();
    });

    test("a slow photo is waited for, not replaced", async ({ page }) => {
      let arrive = () => {};
      await mockApi(page, { ready: new Promise<void>((resolve) => (arrive = resolve)) });
      await page.goto("/");
      const media = firstCard(page);
      const img = media.locator("img");
      await img.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }), undefined, { timeout: 30_000 });
      await rerenderCards(page);
      expect((await photoState(img)).width).toBe(0);
      arrive();
      await expect.poll(async () => (await photoState(img)).width, { timeout: 15_000 }).toBeGreaterThan(0);
      await expect(media.locator(POSTER_ART)).toHaveCount(0);
    });

    test("a photo that fails falls back to the poster art", async ({ page }) => {
      await mockApi(page, { status: 404 });
      await page.goto("/");
      const media = firstCard(page);
      await media.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }), undefined, { timeout: 30_000 });
      // An event card's poster art is its scene word (docs/design/motion.md, "Poster fallback").
      await expect(media.locator("svg[data-art-scene]")).toBeVisible({ timeout: 15_000 });
      await expect(media.locator("img")).toHaveCount(0);
    });

    // The home's For organisers photo is in the server's HTML, so it can finish or fail before React is running.
    for (const outcome of ["loaded", "failed"] as const) {
      test(`a photo that ${outcome} before React took over ${outcome === "loaded" ? "is still shown" : "falls back to the poster art"}`, async ({ page }) => {
        await mockApi(page);
        let startReact = () => {};
        const react = new Promise<void>((resolve) => (startReact = resolve));
        await page.route(/\/_next\/static\/.*\.js/, async (route) => {
          await react;
          await route.continue();
        });
        await page.route("**/_next/image?**", (route) =>
          outcome === "loaded" ? route.fulfill({ body: photo, contentType: "image/webp" }) : route.fulfill({ status: 404 }),
        );
        await page.goto("/", { waitUntil: "commit" });
        const art = page.getByRole("region", { name: "Bring your event to life" });
        const img = art.locator("img");
        await img.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }), undefined, { timeout: 30_000 });
        await expect.poll(async () => (await photoState(img)).complete, { timeout: 15_000 }).toBe(true);
        expect((await photoState(img)).width > 0).toBe(outcome === "loaded");

        startReact();
        await expect(allEvents(page)).toBeVisible({ timeout: 30_000 });
        if (outcome === "loaded") await expect(img).toBeVisible();
        await expect(art.locator("svg[viewBox='0 0 100 100']")).toHaveCount(outcome === "loaded" ? 0 : 1);
      });
    }
  });
}
