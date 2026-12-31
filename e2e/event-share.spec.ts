import { expect, test, type Page } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import { sampleEvents } from "@/lib/sample-events";

/**
 * The Instagram share page, /events/{slug}/share (Figma 805:8938 on phones, the 805:11132 dialog's layout from
 * 768), in live mode with /api/* intercepted: the event comes from the public events API. It does NOT post to
 * Instagram (the share sheet is the phone's), and the card image itself isn't drawn here (no database).
 */

const DAY = 86_400_000;
const neon = sampleEvents.find((e) => e.slug === "neon-static");
if (!neon) throw new Error("no Neon Static sample");

function asPublic(): PublicEvent {
  const start = new Date(Date.now() + 7 * DAY);
  start.setUTCHours(8, 0, 0, 0);
  return {
    organiserId: "org-demo",
    eventId: neon!.id,
    slug: neon!.slug,
    title: neon!.title,
    description: neon!.description,
    category: neon!.category,
    venueName: neon!.venueName,
    venueAddress: neon!.venueAddress,
    suburb: neon!.suburb,
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 4 * 3600_000).toISOString(),
    organiserName: neon!.organiserName,
    imageUrl: neon!.imageUrl,
    ticketTypes: neon!.ticketTypes,
    ticketingMode: "sheltuh",
    externalFree: false,
    externalProvider: null,
  };
}

async function mockApi(page: Page) {
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/events/slug/neon-static") return route.fulfill({ json: asPublic() });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  // The card images: not drawn without a database here.
  await page.route("**/events/neon-static/story-card?**", (route) => route.fulfill({ status: 404, body: "" }));
}

const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test("390 phone: Share, the preview, the templates, Share to Instagram, Save image and Copy event link", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  await page.goto("/events/neon-static/share");
  await expect(page.getByRole("heading", { name: "Share" })).toBeVisible();
  const picker = page.getByRole("group", { name: "Choose a template" });
  await expect(picker.getByRole("radio")).toHaveCount(3);
  await expect(picker.getByRole("radio", { name: "Photo", exact: true })).toBeChecked();
  for (const name of ["Share to Instagram", "Save image", "Copy event link"]) {
    const button = page.getByRole("button", { name });
    await expect(button).toBeVisible();
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  // A template is picked by its thumbnail (the radio is visually hidden) and by keyboard.
  await picker.getByText("Statement", { exact: true }).click();
  await expect(picker.getByRole("radio", { name: "Statement", exact: true })).toBeChecked();
  await noSidewaysScroll(page);
  // ✕ goes back to the event.
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/\/events\/neon-static$/);
});

test("320 and 390 phones, at 100% and 200% text: what to pick in the share menu, and nothing off the side", async ({ page }) => {
  await mockApi(page);
  await page.addInitScript(() => Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true }));
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/events/neon-static/share");
  const hint = page.getByText("Choose Instagram, then Story.", { exact: true });
  const dialog = page.getByRole("dialog", { name: "Share" });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 568 });
    for (const scale of ["100%", "200%"]) {
      await page.evaluate((size) => (document.documentElement.style.fontSize = size), scale);
      await hint.scrollIntoViewIfNeeded();
      await expect(hint).toBeInViewport({ ratio: 0.99 });
      expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth), `${width} at ${scale}`).toBeLessThanOrEqual(0);
    }
  }
});

test("1440 desktop: the dialog's layout, Download image for the chosen template, and the phone's QR", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApi(page);
  await page.goto("/events/neon-static/share");
  await expect(page.getByRole("heading", { name: "Tell people you’re going" })).toBeVisible();
  const download = page.getByRole("link", { name: "Download image" });
  await expect(download).toHaveAttribute("href", "/events/neon-static/story-card?format=story&template=photo");
  await page.getByRole("radio", { name: "Statement + photo" }).focus();
  await page.keyboard.press("Space");
  await expect(download).toHaveAttribute("href", "/events/neon-static/story-card?format=story&template=statement-photo");
  await expect(page.getByText("Scan to share straight to your story.")).toBeVisible();
  await noSidewaysScroll(page);
});

test("a page for an event that isn't there is a 404 page", async ({ page }) => {
  await mockApi(page);
  await page.goto("/events/not-an-event/share");
  await expect(page.getByRole("heading", { level: 1, name: "Lost?" })).toBeVisible();
  await expect(page.getByRole("link", { name: "See what’s on" })).toHaveAttribute("href", "/events");
});
