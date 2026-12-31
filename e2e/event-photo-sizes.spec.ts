import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { PublicEvent } from "@/lib/api/public-events";
import { encodeEventImageUpload, type EncodedEventImageUpload } from "@/lib/server/event-image";
import { sampleEvents } from "@/lib/sample-events";

/**
 * Event photo sizes in a real browser (docs/architecture.md, "Event photo sizes"): the home's cards and the event
 * page ask for an organiser photo's sized copies (`&w=`) at the width their box needs, never the photo as stored.
 * Live mode with every /api/* request answered here; each photo is a typical upload (a 1600 px JPEG with a
 * phone's grain, as the browser's prepareEventImage sends it) put through the server's own encoder, so the
 * bytes logged are the ones production would serve.
 */

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const VERSION = "1761000000";
const photoId = (i: number) => `5b0e1c8a-3f7d-4e2b-9a61-${String(i + 1).padStart(12, "0")}`;

let encoded: EncodedEventImageUpload;

test.beforeAll(async () => {
  const source = readFileSync(path.join(process.cwd(), "public/events/dj-crate-digging.jpg"));
  const upload = await sharp(source).resize({ width: 1600, height: 1600, fit: "inside" }).jpeg({ quality: 85 }).toBuffer();
  const { width = 1600, height = 1068 } = await sharp(upload).metadata();
  const grain = await sharp({ create: { width, height, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 18 } } })
    .png()
    .toBuffer();
  encoded = await encodeEventImageUpload(await sharp(upload).composite([{ input: grain, blend: "overlay" }]).jpeg({ quality: 85 }).toBuffer());
});

function fixtures(): PublicEvent[] {
  const now = Date.now();
  return sampleEvents.map((event, i) => ({
    organiserId: "org-demo",
    eventId: photoId(i),
    slug: event.slug,
    title: event.title,
    description: event.description,
    category: event.category,
    venueName: event.venueName,
    venueAddress: event.venueAddress,
    suburb: event.suburb,
    startsAt: new Date(now + 8 * DAY + i * 26 * HOUR).toISOString(),
    endsAt: new Date(now + 8 * DAY + i * 26 * HOUR + 3 * HOUR).toISOString(),
    organiserName: event.organiserName,
    imageUrl: `/api/events/${photoId(i)}/image?v=${VERSION}`,
    ticketTypes: event.ticketTypes,
    ticketingMode: event.ticketingMode ?? "sheltuh",
    externalTicketUrl: event.externalTicketUrl,
    externalFree: event.externalFree ?? false,
    externalProvider: event.externalProvider ?? null,
  }));
}

/** Answers the public API and the photos; returns every photo request's `w` (null: the photo as stored) and bytes. */
async function mockApi(page: Page) {
  const events = fixtures();
  const photos: { w: string | null; bytes: number }[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (/^\/api\/events\/[^/]+\/image$/.test(url.pathname)) {
      const w = url.searchParams.get("w");
      const copy = w === null ? undefined : encoded.sizes.find((s) => String(s.width) === w);
      const body = copy ? copy.bytes : encoded.bytes;
      photos.push({ w, bytes: body.length });
      return route.fulfill({ status: 200, body, contentType: copy ? "image/webp" : encoded.contentType });
    }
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
  return { events, photos };
}

/** Logs what the photos cost against the photo as stored, and checks none was the photo as stored. */
function report(label: string, photos: { w: string | null; bytes: number }[]) {
  expect(photos.length).toBeGreaterThan(0);
  expect(photos.filter((p) => p.w === null)).toEqual([]);
  const after = photos.reduce((sum, p) => sum + p.bytes, 0);
  const before = photos.length * encoded.bytes.length;
  const widths = [...new Set(photos.map((p) => p.w))].join(", ");
  console.log(
    `${label}: ${photos.length} photo(s) at w=${widths}: ${Math.round(after / 1024)} KB (as stored: ${Math.round(before / 1024)} KB, ` +
      `${Math.round(encoded.bytes.length / 1024)} KB each)`,
  );
  expect(after).toBeLessThan(before);
}

for (const device of [
  { name: "desktop 1280×800 at 1x", viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
  { name: "phone 390×844 at 3x", viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 },
]) {
  test.describe(device.name, () => {
    test.use({ viewport: device.viewport, deviceScaleFactor: device.deviceScaleFactor });

    test("the home's cards ask for sized copies, never the photo as stored", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      const { photos } = await mockApi(page);
      await page.goto("/");
      const grid = page.getByRole("region", { name: "All events" }).getByRole("list", { name: "All events", exact: true });
      await expect(grid).toBeVisible({ timeout: 30_000 });
      await grid.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
      const card = grid.locator(":scope > li").first().locator("img").first();
      await expect(card).toHaveAttribute("srcset", /&w=320 320w/);
      await expect.poll(() => card.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { timeout: 15_000 }).toBe(true);
      expect(await card.evaluate((img: HTMLImageElement) => new URL(img.currentSrc).searchParams.get("w"))).not.toBeNull();
      await page.waitForLoadState("networkidle");
      report(`home, ${device.name}`, photos);
    });

    test("the event page's photo is a sized copy", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      const { events, photos } = await mockApi(page);
      await page.goto(`/events/${events[0].slug}`);
      await expect(page.getByRole("heading", { level: 1, name: events[0].title })).toBeVisible({ timeout: 30_000 });
      await page.waitForLoadState("networkidle");
      const hero = photos.filter((p) => p.w !== null);
      expect(hero.length).toBeGreaterThan(0);
      report(`event page, ${device.name}`, photos);
    });
  });
}
