import { expect, test, type Page } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import { sampleEvents } from "@/lib/sample-events";
import { stubStripeJs } from "./stripe-stub";

/**
 * Google Tag Manager (lib/google-tag.ts, components/analytics/GoogleTagManager.tsx). The e2e dev server sets
 * NEXT_PUBLIC_GTM_ID=GTM-E2ETEST (playwright.config.ts), and the test browser can't resolve Google's hosts at
 * all: here gtm.js is answered by a stand-in that only counts its loads, and anything else for Google fails the
 * test. It proves which pages load the tag and what the order page pushes into the data layer; it says nothing
 * about the container's own tags (GA4, Ads), which are set up in GTM.
 */

test.describe.configure({ timeout: 90_000 });

const ORDER_ID = `ord_${"9b3d".repeat(8)}`;
const SUCCESS = `/checkout/success?session_id=${ORDER_ID}`;
const CODE = "7KQM-2HXD";
const GOOGLE = /^https:\/\/([a-z0-9-]+\.)*(googletagmanager\.com|google-analytics\.com|googleadservices\.com|doubleclick\.net|google\.com)\//;

function publicEvent(slug: string): PublicEvent {
  const sample = sampleEvents.find((e) => e.slug === slug);
  if (!sample) throw new Error(`no sample ${slug}`);
  const start = Date.now() + 7 * 86_400_000;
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
  };
}

function paidOrder(event: PublicEvent) {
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
    email: "alex@example.com",
    buyerName: "Alex Doe",
    subtotalCents: 3000,
    buyerFeeCents: 230,
    totalCents: 3230,
    tickets: [{ ticketCode: CODE, ticketTypeName: "General admission", checkedInAt: null }],
  };
}

async function mockApi(page: Page, event: PublicEvent, orders: object[]) {
  let orderReads = 0;
  await stubStripeJs(page);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === `/api/events/slug/${event.slug}`) return route.fulfill({ json: event });
    if (path === `/api/events/${event.eventId}/checkout` && request.method() === "POST") {
      return route.fulfill({ status: 201, json: { url: `/checkout/pay?order=${ORDER_ID}`, orderId: ORDER_ID } });
    }
    if (path === `/api/orders/by-session/${ORDER_ID}/payment`) {
      return route.fulfill({
        json: {
          status: "open",
          clientSecret: "cs_test_e2e_secret_gtm",
          expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          serverTime: new Date().toISOString(),
          eventTitle: event.title,
          eventSlug: event.slug,
          seated: false,
          lines: [{ ticketTypeName: "General admission", quantity: 1, unitTotalCents: 3230, lineTotalCents: 3230, buyerPaysFee: true }],
          subtotalCents: 3000,
          buyerFeeCents: 230,
          totalCents: 3230,
        },
      });
    }
    if (path === `/api/orders/by-session/${ORDER_ID}`) {
      const answer = orders[Math.min(orderReads, orders.length - 1)];
      orderReads += 1;
      return route.fulfill({ json: answer });
    }
    if (/\/view$/.test(path)) return route.fulfill({ status: 204 });
    if (/\/going(\/|$)/.test(path)) return route.fulfill({ json: { count: 0, countHidden: true, closed: false } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

/** gtm.js, answered by a stand-in that counts its loads; any other request for Google is recorded and refused. */
async function interceptGoogle(page: Page) {
  const seen = { gtm: [] as string[], other: [] as string[] };
  await page.context().route(GOOGLE, (route) => {
    const url = route.request().url();
    if (url.startsWith("https://www.googletagmanager.com/gtm.js?")) {
      seen.gtm.push(`${new URL(page.url()).pathname} ${url}`);
      return route.fulfill({ contentType: "text/javascript", body: "window.__gtmLoads = (window.__gtmLoads || 0) + 1;" });
    }
    seen.other.push(url);
    return route.abort();
  });
  return seen;
}

type Message = Record<string, unknown> & { event?: string };
const dataLayer = (page: Page) => page.evaluate(() => ((window as unknown as { dataLayer?: Message[] }).dataLayer ?? []) as Message[]);
const pushed = async (page: Page, name: string) => (await dataLayer(page)).filter((message) => message.event === name);
const gtmLoads = (page: Page) => page.evaluate(() => (window as unknown as { __gtmLoads?: number }).__gtmLoads ?? 0);

test("a paid order: gtm.js on the event page and the order page, never the payment page; exactly one purchase, with nothing personal", async ({ page }) => {
  const event = publicEvent("neon-static");
  // The webhook is a moment behind: nothing is pushed while the order is still pending.
  await mockApi(page, event, [{ status: "pending" }, paidOrder(event)]);
  const google = await interceptGoogle(page);

  await page.goto(`/events/${event.slug}?utm_source=instagram&near=Fitzroy`);
  await expect.poll(() => gtmLoads(page), { timeout: 30_000 }).toBe(1);
  const pageView = (await pushed(page, "sheltuh_page_view"))[0];
  expect(pageView.page_location).toBe(`http://127.0.0.1:${new URL(page.url()).port}/events/${event.slug}?utm_source=instagram`);

  const tickets = page.locator("#tickets");
  await tickets.getByRole("button", { name: "Increase quantity for General admission" }).click({ timeout: 30_000 });
  await tickets.getByLabel("Your name").fill("Alex Doe");
  await tickets.getByLabel("Email for your tickets").fill("alex@example.com");
  await tickets.locator("button.btn-lg").last().click();

  // The payment page: the tag never loads there.
  await expect(page).toHaveURL(/\/checkout\/pay\?order=/, { timeout: 30_000 });
  await expect(page.getByText("Payment form ready")).toBeAttached({ timeout: 30_000 });
  expect(await gtmLoads(page)).toBe(0);
  expect(await dataLayer(page)).toEqual([]);

  // Stripe's form sends the whole tab to the order's page.
  await page.evaluate((to) => window.location.assign(to), SUCCESS);
  await expect(page.getByRole("heading", { level: 1, name: event.title })).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => gtmLoads(page), { timeout: 30_000 }).toBe(1);
  await expect.poll(async () => (await pushed(page, "purchase")).length).toBe(1);
  const [purchase] = await pushed(page, "purchase");
  expect(purchase).toEqual({
    event: "purchase",
    ecommerce: {
      transaction_id: expect.stringMatching(/^[0-9a-f]{32}$/),
      value: 32.3,
      currency: "AUD",
      items: [{ item_id: event.slug, item_name: event.title, quantity: 1 }],
    },
  });
  const everything = JSON.stringify(await dataLayer(page));
  for (const secret of [ORDER_ID, "9b3d", "7C1F2E0A", CODE, "Alex", "alex@example.com", "a***", "Fitzroy"]) expect(everything).not.toContain(secret);

  // A reload of the order page: never a second purchase.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: event.title })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1000);
  expect(await pushed(page, "purchase")).toEqual([]);

  expect(google.gtm.map((line) => line.split(" ")[0])).toEqual([`/events/${event.slug}`, "/checkout/success", "/checkout/success"]);
  expect(google.gtm.every((line) => line.endsWith("gtm.js?id=GTM-E2ETEST"))).toBe(true);
  expect(google.other).toEqual([]);
});

test("the order page opened from the ticket email loads no tag and pushes nothing", async ({ page }) => {
  const event = publicEvent("neon-static");
  await mockApi(page, event, [paidOrder(event)]);
  const google = await interceptGoogle(page);
  await page.goto(SUCCESS);
  await expect(page.getByRole("heading", { level: 1, name: event.title })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  expect(await gtmLoads(page)).toBe(0);
  expect(await dataLayer(page)).toEqual([]);
  expect(google).toEqual({ gtm: [], other: [] });
});

test("account and sign-in pages load no tag", async ({ page }) => {
  const google = await interceptGoogle(page);
  await page.route("**/api/**", (route) => route.fulfill({ status: 200, json: { items: [] } }));
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ json: {} }));
  for (const path of ["/login", "/account", "/invite"]) {
    await page.goto(path);
    await expect(page.locator("main")).toBeVisible();
  }
  await page.waitForLoadState("networkidle");
  expect(google).toEqual({ gtm: [], other: [] });
});

test("/organisers loads the tag; Create your event pushes organiser_cta_click with where it was, and nothing about who", async ({ page }) => {
  const google = await interceptGoogle(page);
  await page.route("**/api/**", (route) => route.fulfill({ status: 404, json: { error: "not mocked in e2e" } }));
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ json: {} }));
  await page.goto("/organisers");
  await expect.poll(() => gtmLoads(page), { timeout: 30_000 }).toBe(1);
  expect(await pushed(page, "organiser_cta_click")).toEqual([]);
  const hero = page.getByRole("region", { name: "The event ticketing platform that brings people together" });
  await hero.getByRole("link", { name: "Create your event" }).click();
  await expect(page).toHaveURL(/\/organisers\/apply$/, { timeout: 30_000 });
  expect(await pushed(page, "organiser_cta_click")).toEqual([{ event: "organiser_cta_click", cta_location: "hero" }]);
  expect(google.other).toEqual([]);
});
