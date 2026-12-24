import { expect, test, type Page } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import { sampleEvents } from "@/lib/sample-events";
import { SAMPLE_SEAT_MAPS } from "@/lib/sample-seat-maps";
import { encodeAvailability } from "@/lib/seating/availability";
import { stubStripeJs } from "./stripe-stub";

/**
 * "You’re in.", then "Share that you’re going.": the share prompt straight after buying (components/share/BookedSharePrompt.tsx), in a real browser
 * on `next dev` with /api intercepted: every way an order is confirmed ends on it, once; and the ticket opened any
 * other way (the email's link, maybe at the door) doesn't. The share sheet is a stand-in that records what it's given
 * and whether the tap still counted: it does NOT prove iOS Safari's or Android's own sheet, or Stripe's redirect.
 */

// Whole journeys (up to three pages each) on a dev server that may still be compiling them.
test.describe.configure({ timeout: 90_000 });

const DAY = 86_400_000;
const ORDER_ID = `ord_${"5a4e".repeat(8)}`;
const SUCCESS = `/checkout/success?session_id=${ORDER_ID}`;
const CODE = "7KQM-2HXD";
const JPEG = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");

const SEATED_ID = "evt-off-kilter";
const seatedSlug = sampleEvents.find((e) => e.id === SEATED_ID)?.slug ?? "";
const seatMap = SAMPLE_SEAT_MAPS[SEATED_ID];

function publicEvent(slug: string): PublicEvent {
  const sample = sampleEvents.find((e) => e.slug === slug);
  if (!sample) throw new Error(`no sample ${slug}`);
  const start = Date.now() + 7 * DAY;
  return {
    organiserId: "org-demo",
    eventId: sample.id,
    slug,
    title: sample.title,
    description: sample.description,
    category: sample.category,
    venueName: sample.venueName,
    venueAddress: sample.venueAddress,
    suburb: sample.suburb,
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(start + 4 * 3600_000).toISOString(),
    organiserName: sample.organiserName,
    imageUrl: "/events/street-market.jpg",
    ticketTypes: sample.ticketTypes,
    soldOut: false,
    ticketingMode: "sheltuh",
    externalFree: false,
    externalProvider: null,
    ...(sample.id === SEATED_ID ? { seating: { version: seatMap.version } } : {}),
  };
}

function order(event: PublicEvent, fields: object = {}) {
  return {
    status: "paid",
    reference: "#7C1F2E0A",
    eventTitle: event.title,
    eventSlug: event.slug,
    eventListed: true,
    eventStartsAt: event.startsAt,
    eventEndsAt: event.endsAt,
    venueName: event.venueName,
    suburb: event.suburb,
    maskedEmail: "a***@example.com",
    buyerName: "Alex Doe",
    subtotalCents: 0,
    buyerFeeCents: 0,
    totalCents: 0,
    tickets: [{ ticketCode: CODE, ticketTypeName: "General admission", checkedInAt: null }],
    ...fields,
  };
}

interface Options {
  /** The order's answers, in turn (the last repeats). */
  orders?: object[];
  /** Where checkout sends the buyer. */
  checkoutUrl?: string;
}

async function mockApi(page: Page, event: PublicEvent, { orders = [order(event)], checkoutUrl = SUCCESS }: Options = {}) {
  const seen = { cards: [] as string[], orderReads: 0 };
  await stubStripeJs(page);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === `/api/events/slug/${event.slug}`) return route.fulfill({ json: event });
    if (path === `/api/events/${event.eventId}/seat-map`) {
      return route.fulfill({ json: { eventId: event.eventId, version: seatMap.version, seatCount: seatMap.seatCount, template: seatMap.template } });
    }
    if (path === `/api/events/${event.eventId}/seat-availability`) {
      return route.fulfill({
        json: { eventId: event.eventId, version: seatMap.version, seatCount: seatMap.seatCount, unavailable: encodeAvailability(seatMap.seatCount, seatMap.unavailable) },
      });
    }
    if (path === `/api/events/${event.eventId}/checkout` && request.method() === "POST") {
      return route.fulfill({ status: 201, json: { url: checkoutUrl, orderId: ORDER_ID } });
    }
    if (path === "/api/orders/confirm" && request.method() === "POST") {
      return route.fulfill({ json: { url: `${new URL(request.url()).origin}${SUCCESS}` } });
    }
    if (path === `/api/orders/by-session/${ORDER_ID}/payment`) {
      return route.fulfill({
        json: {
          status: "open",
          clientSecret: "cs_test_e2e_secret_share",
          expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          serverTime: new Date().toISOString(),
          eventTitle: event.title,
          eventSlug: event.slug,
          seated: Boolean(event.seating),
          lines: [{ ticketTypeName: "Full price", quantity: 1, unitTotalCents: 3760, lineTotalCents: 3760, buyerPaysFee: true }],
          subtotalCents: 3500,
          buyerFeeCents: 260,
          totalCents: 3760,
        },
      });
    }
    if (path === `/api/orders/by-session/${ORDER_ID}`) {
      const answer = orders[Math.min(seen.orderReads, orders.length - 1)];
      seen.orderReads += 1;
      return route.fulfill({ json: answer });
    }
    if (/\/view$/.test(path)) return route.fulfill({ status: 204 });
    if (/\/going(\/|$)/.test(path)) return route.fulfill({ json: { count: 0, countHidden: true, closed: false } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  await page.route("**/story-card?**", (route) => {
    seen.cards.push(new URL(route.request().url()).pathname + new URL(route.request().url()).search);
    return route.fulfill({ contentType: "image/jpeg", body: JPEG });
  });
  return seen;
}

interface Shared {
  names: string[];
  keys: string[];
  /** Whether the tap still counted (transient activation) as the sheet was asked for. */
  active: boolean;
}

/** A phone's share sheet, recording what it's handed. */
async function stubShareSheet(page: Page) {
  await page.addInitScript(() => {
    const shared: unknown[] = [];
    Object.assign(window, { __shared: shared });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data: ShareData) => {
        shared.push({ names: (data.files ?? []).map((f) => f.name), keys: Object.keys(data), active: navigator.userActivation.isActive });
      },
    });
  });
  return () => page.evaluate(() => (window as unknown as { __shared: Shared[] }).__shared);
}

async function signIn(page: Page) {
  const at = Math.floor(Date.now() / 1000);
  await page.addInitScript((session) => localStorage.setItem("sb-127-auth-token", JSON.stringify(session)), {
    access_token: "e2e.token.x",
    token_type: "bearer",
    expires_in: 31_536_000,
    expires_at: at + 31_536_000,
    refresh_token: "r",
    user: {
      id: "u1",
      aud: "authenticated",
      role: "authenticated",
      email: "alex@example.com",
      email_confirmed_at: new Date((at - 86_400) * 1000).toISOString(),
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: {},
      created_at: new Date((at - 86_400) * 1000).toISOString(),
    },
  });
}

const youreIn = (page: Page) => page.getByRole("dialog", { name: "You’re in." });
const prompt = (page: Page) => page.getByRole("dialog", { name: "Share that you’re going." });
/** What to pick in the share menu, under the button that opens it. */
const menuHint = (page: Page) => prompt(page).getByText("Choose Instagram, then Story.", { exact: true });
/** The share takes no taps as it replaces "You’re in." (SETTLE_MS). */
const settled = (page: Page) => page.waitForTimeout(450);
/** Neither moment of it. */
async function noPrompt(page: Page) {
  await expect(page.locator("[data-booked-share]")).toHaveCount(0);
}
const tickets = (page: Page) => page.getByRole("region", { name: "Your tickets" });

async function noSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(() => {
      const dialog = document.querySelector("dialog[open]");
      return {
        page: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        dialog: !dialog || dialog.scrollWidth <= dialog.clientWidth,
      };
    }),
  ).toEqual({ page: true, dialog: true });
}

/** Stripe's form, done: it sends the whole tab to the order's page. */
async function stripeReturns(page: Page) {
  await expect(page.getByText("Payment form ready")).toBeAttached({ timeout: 30_000 });
  await page.evaluate((to) => window.location.assign(to), SUCCESS);
}

test.describe("on a 390 phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("paid, back from Stripe: You’re in, then the share, where one tap opens the share sheet with the card; then the ticket, and a reload doesn't ask again", async ({ page }) => {
    const event = publicEvent("neon-static");
    // The webhook is a moment behind: nothing is asked while the order is still pending.
    const seen = await mockApi(page, event, { orders: [{ status: "pending" }, order(event)] });
    const shared = await stubShareSheet(page);
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    await stripeReturns(page);
    await expect(page.getByRole("progressbar", { name: "Confirming your order" })).toBeVisible({ timeout: 30_000 });
    await noPrompt(page);

    await expect(youreIn(page)).toBeVisible({ timeout: 30_000 });
    await expect(youreIn(page)).toHaveAccessibleDescription(/^Neon Static, \w{3} \d{1,2} \w{3} Ticket sent to a\*\*\*@example\.com\.$/);
    // It moves on by itself.
    const dialog = prompt(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleDescription("Ticket sent to a***@example.com.");
    await expect(dialog.getByRole("heading", { name: "Share that you’re going." })).toBeFocused();
    // Everything's on the screen without scrolling, at touch size.
    for (const name of ["Share to story", "Save image", "Copy event link", "View your ticket", "Close"]) {
      const button = dialog.getByRole("button", { name });
      await expect(button).toBeInViewport({ ratio: 1 });
      expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await expect(menuHint(page)).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("button", { name: "Share to story" })).toHaveAccessibleDescription("Choose Instagram, then Story.");
    await noSidewaysScroll(page);

    // The card is here before the tap, so the tap still counts when the share sheet is asked for.
    await expect.poll(() => seen.cards).toEqual(["/events/neon-static/story-card?format=story&template=photo"]);
    await settled(page);
    await dialog.getByRole("button", { name: "Share to story" }).tap();
    await expect.poll(shared).toEqual([{ names: ["sheltuh-neon-static-story.jpg"], keys: ["files"], active: true }]);
    expect(seen.cards).toHaveLength(1);
    // Nothing of the order in what's shown or shared.
    await expect(dialog).not.toContainText(CODE);
    await expect(dialog).not.toContainText("7C1F2E0A");
    expect(await dialog.innerHTML()).not.toContain(ORDER_ID);

    await dialog.getByRole("button", { name: "View your ticket" }).tap();
    await expect(dialog).toHaveCount(0);
    await expect(tickets(page)).toBeFocused();
    await expect(page.getByRole("img", { name: `QR code for ticket ${CODE}` })).toBeInViewport();

    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Neon Static" })).toBeVisible({ timeout: 30_000 });
    await noPrompt(page);
    // The ticket page still offers it.
    await expect(page.getByRole("button", { name: "Share to story" })).toBeVisible();
  });

  test("a free guest order: confirming from the email's link ends on it", async ({ page }) => {
    await mockApi(page, publicEvent("southbank-sketch-salon"));
    await page.goto(`/checkout/confirm#token=${"a".repeat(43)}`);
    await page.getByRole("button", { name: "Confirm" }).tap();
    await expect(youreIn(page)).toHaveAccessibleDescription(/^Southbank Sketch Salon, /, { timeout: 30_000 });
    await expect(prompt(page)).toBeVisible();
  });

  test("a free order, signed in: straight from the event page", async ({ page }) => {
    const event = publicEvent("southbank-sketch-salon");
    await signIn(page);
    await mockApi(page, event);
    await page.goto(`/events/${event.slug}`);
    const panel = page.locator("#tickets");
    await panel.getByRole("button", { name: /^Increase quantity/ }).first().click({ timeout: 30_000 });
    await panel.getByLabel("Your name").fill("Alex Doe");
    await panel.getByLabel("Email for your tickets").fill("alex@example.com");
    await panel.locator("button.btn-lg").last().click();
    await expect(page).toHaveURL(new RegExp(ORDER_ID), { timeout: 30_000 });
    await expect(prompt(page)).toBeVisible({ timeout: 30_000 });
    // Escape leaves the ticket too.
    await page.keyboard.press("Escape");
    await expect(prompt(page)).toHaveCount(0);
    await expect(tickets(page)).toBeFocused();
  });

  test("a seated order, two seats: from the seat page through payment", async ({ page }) => {
    const event = publicEvent(seatedSlug);
    const seats = ["1", "2"].map((seat, i) => ({
      ticketCode: i ? "A2B3-C4D5" : CODE,
      ticketTypeName: "Full price",
      checkedInAt: null,
      seat: { section: "North", row: "A", seat, kind: "standard" },
    }));
    await mockApi(page, event, { checkoutUrl: `/checkout/pay?order=${ORDER_ID}`, orders: [order(event, { tickets: seats })] });
    await page.goto(`/events/${event.slug}/seats`);
    await page.getByRole("tab", { name: "List" }).click({ timeout: 30_000 });
    const rowA = page.getByRole("group", { name: "North, Row A" });
    await rowA.getByRole("checkbox", { name: /^Seat 1,/ }).check();
    await rowA.getByRole("checkbox", { name: /^Seat 2,/ }).check();
    const bar = page.locator("[data-seat-bar]");
    await bar.getByRole("button", { name: /2 seats/ }).click();
    await bar.getByLabel("Your name").fill("Alex Doe");
    await bar.getByLabel("Email for your tickets").fill("alex@example.com");
    await bar.getByRole("button", { name: "Checkout" }).click();
    await stripeReturns(page);
    await expect(prompt(page)).toBeVisible({ timeout: 30_000 });
    await expect(prompt(page)).toHaveAccessibleDescription("Tickets sent to a***@example.com.");
    await expect(prompt(page).getByRole("button", { name: "View your tickets" })).toBeVisible();
  });

  test("no prompt for a ticket opened from its email, a refunded order, or an event no longer listed", async ({ page }) => {
    const event = publicEvent("neon-static");
    // Straight to the order's page: this tab didn't buy it.
    await mockApi(page, event);
    await page.goto(SUCCESS);
    await expect(page.getByRole("img", { name: `QR code for ticket ${CODE}` })).toBeVisible({ timeout: 30_000 });
    await noPrompt(page);

    await page.unrouteAll();
    await mockApi(page, event, { orders: [order(event, { status: "refunded", refundReason: "refunded", tickets: [] })] });
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    await stripeReturns(page);
    await expect(page.getByRole("heading", { level: 1, name: "This order has been refunded" })).toBeVisible({ timeout: 30_000 });
    await noPrompt(page);

    await page.unrouteAll();
    await mockApi(page, event, { orders: [order(event, { eventListed: false, eventStartsAt: undefined, eventEndsAt: undefined })] });
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    await stripeReturns(page);
    await expect(page.getByRole("img", { name: `QR code for ticket ${CODE}` })).toBeVisible({ timeout: 30_000 });
    await noPrompt(page);
  });

  test("where the browser can't share a file, the tap saves the image and copies the link", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await mockApi(page, publicEvent("neon-static"));
    await page.addInitScript(() => Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined }));
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    await stripeReturns(page);
    await expect(prompt(page)).toBeVisible({ timeout: 30_000 });
    // No share menu to pick anything in.
    await expect(menuHint(page)).toHaveCount(0);
    await settled(page);
    const download = page.waitForEvent("download");
    await prompt(page).getByRole("button", { name: "Share to story" }).tap();
    expect((await download).suggestedFilename()).toBe("sheltuh-neon-static-story.jpg");
    await expect(prompt(page).getByRole("status")).toHaveText("Image saved and event link copied. Post it from Instagram.");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${new URL(page.url()).origin}/events/neon-static`);
  });
});

test.describe("small and enlarged", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 568 } });

  // 640 and 768 tall: where the card's next size starts, the tightest fits.
  test("with the share menu's line, everything is on the screen without scrolling", async ({ page }) => {
    await mockApi(page, publicEvent("neon-static"));
    await stubShareSheet(page);
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    await stripeReturns(page);
    await expect(prompt(page)).toBeVisible({ timeout: 30_000 });
    for (const [width, height] of [
      [320, 568],
      [320, 640],
      [390, 640],
      [390, 664],
      [390, 768],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(menuHint(page)).toBeInViewport({ ratio: 1 });
      await expect.poll(() => prompt(page).evaluate((el) => el.scrollHeight - el.clientHeight), `${width} × ${height}`).toBe(0);
      await noSidewaysScroll(page);
    }
  });

  for (const scale of ["100%", "200%"]) {
    test(`320 wide at ${scale} text: no sideways scroll, and every button can be reached`, async ({ page }) => {
      await mockApi(page, publicEvent("neon-static"));
      await stubShareSheet(page);
      await page.goto(`/checkout/pay?order=${ORDER_ID}`);
      await stripeReturns(page);
      await expect(prompt(page)).toBeVisible({ timeout: 30_000 });
      await page.evaluate((size) => (document.documentElement.style.fontSize = size), scale);
      expect(await prompt(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      for (const name of ["Share to story", "Save image", "Copy event link", "View your ticket"]) {
        const button = prompt(page).getByRole("button", { name });
        await button.scrollIntoViewIfNeeded();
        // All of it, but for the fraction of a pixel a scroll position is rounded by.
        await expect(button).toBeInViewport({ ratio: 0.99 });
      }
      await menuHint(page).scrollIntoViewIfNeeded();
      await expect(menuHint(page)).toBeInViewport({ ratio: 0.99 });
    });
  }
});

test("1280 desktop, by keyboard: Download image, Copy event link, the phone's QR, and Tab stays inside", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const seen = await mockApi(page, publicEvent("neon-static"));
  // Some computers can share files too: Download image still isn't the share menu.
  await stubShareSheet(page);
  await page.goto(`/checkout/pay?order=${ORDER_ID}`);
  await stripeReturns(page);
  const dialog = prompt(page);
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByRole("link", { name: "Download image" })).toHaveAttribute("href", "/events/neon-static/story-card?format=story&template=photo");
  await expect(dialog.getByRole("img", { name: "QR code to open this on your phone" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Share to story" })).toHaveCount(0);
  await expect(menuHint(page)).toHaveCount(0);
  await noSidewaysScroll(page);
  // Nothing to share from here, so no card is drawn ahead of being asked for.
  expect(seen.cards).toEqual([]);
  const stops: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press("Tab");
    stops.push(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? ""));
  }
  // From the heading: on through the controls, and round to the ✕ above it.
  expect(stops).toEqual(["Download image", "Copy event link", "View your ticket", "Close"]);
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(tickets(page)).toBeFocused();
});

test.describe("You’re in.", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  async function justPaid(page: Page) {
    await mockApi(page, publicEvent("neon-static"));
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    // Held still, so the time it stays is ours to count.
    await page.clock.install();
    await stripeReturns(page);
    await expect(youreIn(page)).toBeVisible({ timeout: 30_000 });
  }
  const focused = (page: Page) => page.evaluate(() => document.activeElement?.textContent);

  test("stays about 1.8 seconds, then the share; focus goes from one heading to the next", async ({ page }) => {
    await justPaid(page);
    await expect(youreIn(page).getByRole("heading")).toBeFocused();
    await page.clock.runFor(2_500);
    await expect(prompt(page)).toBeVisible();
    expect(await focused(page)).toBe("Share that you’re going.");
  });

  for (const how of ["a tap", "Enter", "Escape"] as const) {
    test(`${how} moves on at once, and leaves the share open`, async ({ page }) => {
      await justPaid(page);
      if (how === "a tap") await page.touchscreen.tap(195, 700);
      else await page.keyboard.press(how);
      await expect(prompt(page)).toBeVisible();
      expect(await focused(page)).toBe("Share that you’re going.");
      // The timer it left behind changes nothing.
      await page.clock.runFor(5_000);
      await expect(prompt(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await noPrompt(page);
      await expect(tickets(page)).toBeFocused();
    });
  }

  test("a double tap, or a finger held across the change, presses nothing on the share; a tap after does", async ({ page }) => {
    await mockApi(page, publicEvent("neon-static"));
    const shared = await stubShareSheet(page);
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    await stripeReturns(page);
    const button = prompt(page).getByRole("button", { name: "Share to story" });
    await expect(button).toBeVisible({ timeout: 30_000 });
    const box = await button.boundingBox();
    if (!box) throw new Error("no Share to story");
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const again = async () => {
      // As if just bought again: this tab's note says the order hasn't asked yet.
      await page.evaluate(() => {
        const key = "sheltuh:share-prompt:v1";
        sessionStorage.setItem(key, (sessionStorage.getItem(key) ?? "").replace('"asked":true', '"asked":false'));
      });
      await page.reload();
      await expect(youreIn(page)).toBeVisible({ timeout: 30_000 });
    };

    await again();
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(80);
    await page.touchscreen.tap(x, y);
    await expect(prompt(page)).toBeVisible();
    await page.waitForTimeout(500);
    expect(await shared()).toEqual([]);

    await again();
    const cdp = await page.context().newCDPSession(page);
    await page.waitForTimeout(1_300);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await expect(prompt(page)).toBeVisible();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(500);
    expect(await shared()).toEqual([]);
    await expect(prompt(page)).toBeVisible();

    await page.touchscreen.tap(x, y);
    await expect.poll(async () => (await shared()).length).toBe(1);
  });

  test("with reduced motion nothing moves, and it still goes on by itself", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await justPaid(page);
    expect(await page.evaluate(() => document.querySelector("[data-booked-share]")?.getAnimations({ subtree: true }).length)).toBe(0);
    await page.clock.runFor(2_500);
    await expect(prompt(page)).toBeVisible();
    expect(await page.evaluate(() => document.querySelector("[data-booked-share]")?.getAnimations({ subtree: true }).length)).toBe(0);
  });

  const LONG = "An Extremely Long Night of Neon Static and Friends, With Every Label in Town";
  const LONG_WORDS = "Internationally Acclaimed Contemporary Choreographers Perform Extraordinary Works";
  for (const [kind, title, imageUrl] of [
    ["with a photo", LONG, "/events/street-market.jpg"],
    ["with a photo and long words", LONG_WORDS, "/events/street-market.jpg"],
    ["without one", LONG, undefined],
  ] as const) {
    test(`the story round the card covers none of its words, ${kind}`, async ({ page }) => {
      await mockApi(page, { ...publicEvent("neon-static"), title, imageUrl });
      await page.goto(`/checkout/pay?order=${ORDER_ID}`);
      await stripeReturns(page);
      await expect(prompt(page).locator("[data-story-frame]")).toBeVisible({ timeout: 30_000 });
      const clear = await prompt(page).evaluate((dialog) => {
        const edge = (name: string) => dialog.querySelector(`[data-story-frame-${name}]`)?.getBoundingClientRect();
        const top = edge("top")?.bottom ?? 0;
        const bottom = edge("bottom")?.top ?? 0;
        const words = [...dialog.querySelectorAll("[data-story-preview] div")].filter((el) => el.children.length === 0 && el.textContent?.trim());
        return { words: words.length, covered: words.filter((el) => el.getBoundingClientRect().top < top || el.getBoundingClientRect().bottom > bottom).map((el) => el.textContent) };
      });
      expect(clear.words).toBeGreaterThan(3);
      expect(clear.covered).toEqual([]);
    });
  }
});
