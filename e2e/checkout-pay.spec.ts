import { expect, test, type Page } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import { sampleEvents } from "@/lib/sample-events";
import { stubStripeJs } from "./stripe-stub";

/**
 * The embedded payment page, /checkout/pay (docs/design/checkout-pay.md), in
 * a real browser: from the event page's Checkout to the order summary beside
 * Stripe's form, its headers, phones, and the return page when a payment
 * wasn't completed. The e2e server runs in live mode with a placeholder
 * publishable key; every /api/* request is answered here and Stripe.js is a
 * stub (e2e/stripe-stub.ts), so nothing reaches Stripe. The real Stripe form
 * (cards, declines, 3DS, wallets) is not exercised.
 */

const DAY = 86_400_000;
const ORDER_ID = `ord_${"c0ffee00".repeat(4)}`;
const SECRET = "cs_test_e2e_secret_ga";

const sample = sampleEvents.find((e) => e.slug === "neon-static");
if (!sample) throw new Error("no sample neon-static");
const ga = sample.ticketTypes.find((t) => t.name === "General admission");
if (!ga) throw new Error("no General admission tier");

function asPublic(): PublicEvent {
  const start = Date.now() + 7 * DAY;
  return {
    organiserId: "org-demo",
    eventId: sample!.id,
    slug: sample!.slug,
    title: sample!.title,
    description: sample!.description,
    category: sample!.category,
    venueName: sample!.venueName,
    venueAddress: sample!.venueAddress,
    suburb: sample!.suburb,
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(start + 4 * 3600_000).toISOString(),
    organiserName: sample!.organiserName,
    imageUrl: sample!.imageUrl,
    ticketTypes: sample!.ticketTypes,
    ticketingMode: "sheltuh",
    externalFree: false,
    externalProvider: null,
  };
}

/** The open answer, with `msLeft` to pay (as the API: the 15-minute deadline, and the server's clock). */
function openPayment(msLeft = 15 * 60_000) {
  const start = Date.now() + 7 * DAY;
  return {
    status: "open",
    clientSecret: SECRET,
    expiresAt: new Date(Date.now() + msLeft).toISOString(),
    serverTime: new Date().toISOString(),
    eventTitle: sample!.title,
    eventSlug: sample!.slug,
    eventStartsAt: new Date(start).toISOString(),
    eventEndsAt: new Date(start + 4 * 3600_000).toISOString(),
    venueName: sample!.venueName,
    suburb: sample!.suburb,
    seated: false,
    ticketsHeld: true,
    lines: [{ ticketTypeName: "General admission", quantity: 1, unitTotalCents: 3230, lineTotalCents: 3230, buyerPaysFee: true }],
    subtotalCents: 3000,
    buyerFeeCents: 230,
    totalCents: 3230,
  };
}

interface Seen {
  checkouts: unknown[];
  /** Every /api request as "METHOD /path". */
  calls: string[];
  /** The cancel route's calls (Back from the payment page releases the held tickets). */
  cancels: string[];
}

interface MockOptions {
  orderPending?: boolean;
  /** The payment GET is answered only once this settles (it's seen at once). */
  paymentGate?: Promise<void>;
  /** The payment GET's answer for its nth call (from 1); the default is open with 15 minutes to pay. */
  payment?: (call: number) => object;
}

async function mockApi(page: Page, { orderPending = false, paymentGate, payment }: MockOptions = {}): Promise<Seen> {
  let paymentCalls = 0;
  const seen: Seen = { checkouts: [], calls: [], cancels: [] };
  const pub = asPublic();
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    seen.calls.push(`${request.method()} ${url.pathname}`);
    if (url.pathname === `/api/events/slug/${pub.slug}`) return route.fulfill({ json: pub });
    if (url.pathname === `/api/events/${pub.eventId}/checkout` && request.method() === "POST") {
      seen.checkouts.push(request.postDataJSON());
      // As the API answers now: our own payment page, not Stripe's.
      return route.fulfill({ status: 201, json: { url: `/checkout/pay?order=${ORDER_ID}`, orderId: ORDER_ID, ticketsHeld: true } });
    }
    if (url.pathname === `/api/orders/by-session/${ORDER_ID}/payment` && request.method() === "GET") {
      if (paymentGate) await paymentGate;
      paymentCalls += 1;
      return route.fulfill({ json: payment ? payment(paymentCalls) : openPayment(), headers: { "cache-control": "private, no-store" } });
    }
    if (url.pathname === `/api/orders/by-session/${ORDER_ID}/cancel` && request.method() === "POST") {
      seen.cancels.push(url.pathname);
      return route.fulfill({ json: { status: "released" } });
    }
    if (url.pathname === `/api/orders/by-session/${ORDER_ID}` && request.method() === "GET" && orderPending) {
      return route.fulfill({ json: { status: "pending" } });
    }
    if (/\/view$/.test(url.pathname)) return route.fulfill({ status: 204 });
    if (/\/going(\/|$)/.test(url.pathname)) return route.fulfill({ json: { count: 0, countHidden: true, closed: false } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  return seen;
}

/** The ticket selector's visible note that the held tickets were released (the panel's status says it too). */
function releasedNote(page: Page) {
  return page.locator('#tickets p:not([role="status"])', { hasText: "You left the payment page, so the tickets held for you have been released." });
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe("general admission at 1280×900", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("Checkout → our payment page: the summary beside Stripe's form, given the order's client secret", async ({ page }) => {
    const stripe = await stubStripeJs(page);
    const seen = await mockApi(page);
    await page.goto(`/events/${sample!.slug}`);
    const tickets = page.locator("#tickets");
    await tickets.getByRole("button", { name: "Increase quantity for General admission" }).click({ timeout: 30_000 });
    await expect(tickets).toContainText("You’ll pay on the next page, via Stripe.");
    await expect(tickets.getByRole("list", { name: "How booking works" })).toHaveCount(0);
    // The event page never loads Stripe.js.
    expect(stripe.requests).toEqual([]);

    // The name is asked for first; who sees it is said once, after the ticket email.
    const name = tickets.getByLabel("Your name");
    await name.fill("Alex Doe");
    // Every checkout asks for the ticket email too (Stripe's form is prefilled with it).
    const email = tickets.getByLabel("Email for your tickets");
    await expect(email).toHaveAccessibleDescription(
      "Tickets are sent here. Your name and email are shared with the organiser of this event.",
    );
    await email.fill("alex@example.com");
    await tickets.getByRole("button", { name: "Checkout" }).click();
    await expect(page).toHaveURL(`/checkout/pay?order=${ORDER_ID}`);
    expect(seen.checkouts).toEqual([{ lineItems: [{ ticketTypeId: ga!.id, quantity: 1 }], buyerEmail: "alex@example.com", buyerName: "Alex Doe" }]);

    await expect(page.getByRole("heading", { level: 1, name: "Pay for your tickets" })).toBeVisible({ timeout: 30_000 });
    const summary = page.getByRole("region", { name: sample!.title });
    await expect(summary).toContainText("1 × A$32.30 incl. fee");
    await expect(summary.locator("[data-order-total]")).toHaveText("A$32.30");
    await expect(summary).toContainText("Includes A$2.30 in booking fees.");
    await expect(page.getByRole("link", { name: "Back to the event" })).toHaveAttribute("href", `/events/${sample!.slug}`);
    await expect(page.getByText(/^Your tickets are held until .+ Melbourne time\. Going back releases them\.$/)).toBeVisible();
    // Under the form (the footer has its own links too).
    const legal = page.getByText(/^By paying you agree to the Purchase Terms/);
    await expect(legal.getByRole("link", { name: "Purchase Terms" })).toHaveAttribute("href", "/purchase-terms");
    await expect(legal.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");

    // Stripe's form (the stub) is mounted with this order's secret and the platform's key.
    await expect(page.locator('iframe[title="Secure payment form (e2e stub)"]')).toBeVisible();
    await expect(page.getByText("Payment form ready")).toBeAttached();
    expect(await stripe.seen()).toEqual({ keys: ["pk_test_e2e_placeholder"], secrets: [SECRET], destroyed: 0 });
    expect(stripe.requests.length).toBeGreaterThanOrEqual(1);
    // Summary and form side by side from lg.
    const summaryBox = await summary.boundingBox();
    const formBox = await page.locator("[data-payment-slot]").boundingBox();
    expect(summaryBox && formBox && summaryBox.x + summaryBox.width <= formBox.x).toBe(true);
    // The page only read: POST was the event page's Checkout, nothing else.
    expect(seen.calls.filter((call) => !call.startsWith("GET ")).filter((call) => !call.endsWith("/view"))).toEqual([
      `POST /api/events/${sample!.id}/checkout`,
    ]);

    // The browser's Back: the event page's Checkout works again (not stuck on "Opening checkout…"), and the
    // tickets this checkout held are released at once (the cancel route), not left held for 20 minutes.
    expect(seen.cancels).toEqual([]);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/events/${sample!.slug}$`));
    await expect(page.locator("#tickets").getByRole("button", { name: "Opening checkout…" })).toHaveCount(0, { timeout: 30_000 });
    await expect(releasedNote(page)).toBeVisible({
      timeout: 30_000,
    });
    expect(seen.cancels).toEqual([`/api/orders/by-session/${ORDER_ID}/cancel`]);
  });

  test("the payment page's Back to the event releases the held tickets", async ({ page }) => {
    await stubStripeJs(page);
    const seen = await mockApi(page);
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    await expect(page.getByRole("heading", { level: 1, name: "Pay for your tickets" })).toBeVisible({ timeout: 30_000 });
    expect(seen.cancels).toEqual([]);
    await page.getByRole("link", { name: "Back to the event" }).click();
    await expect(page).toHaveURL(new RegExp(`/events/${sample!.slug}$`));
    await expect(releasedNote(page)).toBeVisible({
      timeout: 30_000,
    });
    expect(seen.cancels).toEqual([`/api/orders/by-session/${ORDER_ID}/cancel`]);
  });

  test("the page is sent with no-referrer and noindex (the order id is a credential)", async ({ page }) => {
    await stubStripeJs(page);
    await mockApi(page);
    const response = await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    const headers = response?.headers() ?? {};
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["x-robots-tag"]).toBe("noindex, nofollow");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
    await expect(page).toHaveTitle("Checkout — Sheltüh");
  });

  test("Stripe.js is asked for while the order is still loading, not after it answers", async ({ page }) => {
    const stripe = await stubStripeJs(page);
    let release: () => void = () => undefined;
    const paymentGate = new Promise<void>((resolve) => (release = resolve));
    const seen = await mockApi(page, { paymentGate });
    const response = await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    // The first HTML's head already preconnects to Stripe.js (live mode with a key).
    expect((await response?.text()) ?? "").toMatch(/<link rel="preconnect" href="https:\/\/js\.stripe\.com"\/?>/);
    await expect(page.locator('head link[rel="preconnect"][href="https://js.stripe.com"]')).toHaveCount(1);

    // The GET has been asked and is held: Stripe.js is requested meanwhile.
    await expect.poll(() => seen.calls.includes(`GET /api/orders/by-session/${ORDER_ID}/payment`), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => stripe.requests.length, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
    await expect(page.getByText("Loading checkout…")).toBeVisible();
    await expect(page.getByRole("region", { name: sample!.title })).toHaveCount(0);
    expect((await stripe.seen()).secrets).toEqual([]);

    release();
    await expect(page.locator('iframe[title="Secure payment form (e2e stub)"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Payment form ready")).toBeAttached();
    // The form used the script already loaded: one Stripe instance, one form, this order's secret.
    expect(await stripe.seen()).toEqual({ keys: ["pk_test_e2e_placeholder"], secrets: [SECRET], destroyed: 0 });
    expect(new Set(stripe.requests).size).toBe(1);
  });
});

for (const vp of [
  { width: 320, height: 640 },
  { width: 375, height: 812 },
]) {
  test.describe(`payment page on a ${vp.width}px phone`, () => {
    test.use({ viewport: vp });

    test("no sideways scroll; the total shows without opening anything; the lines fold away", async ({ page }) => {
      const stripe = await stubStripeJs(page);
      await mockApi(page);
      await page.goto(`/checkout/pay?order=${ORDER_ID}`);
      await expect(page.locator('iframe[title="Secure payment form (e2e stub)"]')).toBeVisible({ timeout: 30_000 });
      await noSidewaysScroll(page);
      const summary = page.getByRole("region", { name: sample!.title });
      await expect(summary.locator("[data-order-total]")).toBeVisible();
      await expect(summary.getByText("General admission")).toBeHidden();
      const toggle = summary.getByRole("button", { name: "Show 1 ticket" });
      expect((await toggle.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await toggle.click();
      await expect(summary.getByText("General admission")).toBeVisible();
      await expect(summary.getByRole("button", { name: "Hide tickets" })).toHaveAttribute("aria-expanded", "true");
      // Summary before the form on phones.
      const summaryBox = await summary.boundingBox();
      const formBox = await page.locator("[data-payment-slot]").boundingBox();
      expect(summaryBox && formBox && summaryBox.y + summaryBox.height <= formBox.y).toBe(true);
      await noSidewaysScroll(page);
      expect((await stripe.seen()).secrets).toEqual([SECRET]);
    });
  });
}

test.describe("when Stripe's form doesn't come", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  const STUB_FRAME = 'iframe[title="Secure payment form (e2e stub)"]';
  const PAYMENT_GET = `GET /api/orders/by-session/${ORDER_ID}/payment`;
  // The slot's own alert (Next's route announcer is a role="alert" too).
  const formAlert = (page: Page) => page.locator("[data-payment-slot]").getByRole("alert");

  test("Stripe can't set the form up: our alert (not an endless loader), and Try again mounts a new one", async ({ page }) => {
    const stripe = await stubStripeJs(page, { modes: ["reject", "mount"] });
    const seen = await mockApi(page);
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    const alert = formAlert(page);
    await expect(alert).toContainText("The payment form didn’t load.", { timeout: 30_000 });
    await expect(alert).toContainText("You haven’t been charged.");
    await expect(page.getByText("Loading the payment form…")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "Pay for your tickets" })).toBeFocused();
    // The summary stays.
    await expect(page.getByRole("region", { name: sample!.title }).locator("[data-order-total]")).toHaveText("A$32.30");
    expect(seen.calls.filter((call) => call === PAYMENT_GET)).toHaveLength(1);

    const again = page.getByRole("button", { name: "Try again" });
    expect((await again.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await again.click();
    await expect(page.locator(STUB_FRAME)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Payment form ready")).toBeAttached();
    await expect(formAlert(page)).toHaveCount(0);
    // The checkout was asked for again, and the form created again with the same secret.
    expect(seen.calls.filter((call) => call === PAYMENT_GET)).toHaveLength(2);
    expect((await stripe.seen()).secrets).toEqual([SECRET, SECRET]);
  });

  test("a form that hasn't appeared after 20 s: the same alert, and Try again", async ({ page }) => {
    await page.clock.install();
    const stripe = await stubStripeJs(page, { modes: ["hang", "mount"] });
    await mockApi(page);
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    await expect(page.getByText("Loading the payment form…")).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await stripe.seen()).secrets).toEqual([SECRET]);
    // A keyboard user (so focus moved by script would show :focus-visible).
    await page.keyboard.press("Tab");
    // The page's clock also runs on by itself: checked at once, not retried.
    await page.clock.fastForward(19_000);
    expect(await formAlert(page).count()).toBe(0);
    await expect(page.getByText("Loading the payment form…")).toBeVisible();
    await page.clock.fastForward(1_500);
    await expect(formAlert(page)).toContainText("The payment form didn’t load.");
    await expect(page.getByText("Loading the payment form…")).toHaveCount(0);
    // Focus goes to the h1, which isn't a control: no ring, even though the global :focus-visible applies.
    const h1 = page.getByRole("heading", { level: 1, name: "Pay for your tickets" });
    await expect(h1).toBeFocused();
    expect(await h1.evaluate((el) => [el.matches(":focus-visible"), getComputedStyle(el).outlineStyle])).toEqual([true, "none"]);

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator(STUB_FRAME)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Payment form ready")).toBeAttached();
    expect((await stripe.seen()).secrets).toEqual([SECRET, SECRET]);
  });

  test("Stripe's iframe is in place before it's drawn: still loading until it has a height", async ({ page }) => {
    await stubStripeJs(page, { modes: ["delayed-size"], sizeDelayMs: 2_000 });
    await mockApi(page);
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    await expect(page.locator(STUB_FRAME)).toBeAttached({ timeout: 30_000 });
    // Inserted, 0 high: the loader stays, the slot keeps its height, nothing announced yet.
    await expect(page.getByText("Loading the payment form…")).toBeVisible();
    await expect(page.getByText("Payment form ready")).toHaveCount(0);
    expect((await page.locator("[data-payment-slot]").boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(500);

    await expect(page.getByText("Payment form ready")).toBeAttached({ timeout: 10_000 });
    await expect(page.getByText("Loading the payment form…")).toHaveCount(0);
    await expect(page.locator(STUB_FRAME)).toBeVisible();
  });
});

test.describe("return page", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("back from Stripe without paying: payment not completed, and Return to payment loads the payment page afresh", async ({ page }) => {
    const stripe = await stubStripeJs(page);
    const seen = await mockApi(page, { orderPending: true });
    await page.goto(`/checkout/success?session_id=${ORDER_ID}`);
    await expect(page.getByRole("heading", { level: 1, name: "Payment not completed" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("You haven’t been charged.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to the event" })).toHaveAttribute("href", `/events/${sample!.slug}`);
    await noSidewaysScroll(page);
    // The return page doesn't load Stripe.js.
    expect(stripe.requests).toEqual([]);

    // A full page load (not a client-side navigation): the payment page arrives as its own document,
    // with its Report-Only Content Security Policy and a nonce.
    const [payDocument] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().resourceType() === "document" && new URL(response.url()).pathname === "/checkout/pay",
      ),
      page.getByRole("link", { name: "Return to payment" }).click(),
    ]);
    expect(payDocument.status()).toBe(200);
    expect(payDocument.headers()["content-security-policy-report-only"]).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
    await expect(page).toHaveURL(`/checkout/pay?order=${ORDER_ID}`);
    expect(await page.evaluate(() => new URL(performance.getEntriesByType("navigation")[0]?.name ?? "").pathname)).toBe(
      "/checkout/pay",
    );
    await expect(page).toHaveTitle("Checkout — Sheltüh");
    await expect(page.locator('iframe[title="Secure payment form (e2e stub)"]')).toBeVisible({ timeout: 30_000 });
    expect((await stripe.seen()).secrets).toEqual([SECRET]);
    // Both pages only read.
    expect(seen.calls.filter((call) => !call.startsWith("GET "))).toEqual([]);
  });
});

test.describe("15 minutes to pay, on a 375px phone", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  const STUB_FRAME = 'iframe[title="Secure payment form (e2e stub)"]';
  const PAYMENT_GET = `GET /api/orders/by-session/${ORDER_ID}/payment`;
  const timeUp = (seated: boolean) => ({
    status: "closed",
    reason: "time_up",
    eventTitle: sample!.title,
    eventSlug: sample!.slug,
    seated,
  });

  test("the countdown stays in view while scrolling through Stripe's form", async ({ page }) => {
    await stubStripeJs(page);
    await mockApi(page);
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    await expect(page.locator(STUB_FRAME)).toBeVisible({ timeout: 30_000 });
    const clock = page.locator("[data-countdown]");
    await expect(clock).toHaveText(/^Complete your order in 1[45]:\d\d$/);
    // Scrolled well into Stripe's form: the countdown has stuck just under the header (not hidden by
    // it), with the form scrolling on beneath it.
    await page.mouse.move(180, 400);
    await page.mouse.wheel(0, 600);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(500);
    await expect
      .poll(async () => {
        const [box, headerBottom] = await Promise.all([
          clock.boundingBox(),
          page.locator("header").first().evaluate((header) => header.getBoundingClientRect().bottom),
        ]);
        return box ? Math.round(box.y - headerBottom) : null;
      })
      .toBe(8);
    const [box, frame, viewport] = await Promise.all([
      clock.boundingBox(),
      page.locator(STUB_FRAME).boundingBox(),
      page.evaluate(() => window.innerHeight),
    ]);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(frame!.y).toBeLessThan(box!.y);
    await noSidewaysScroll(page);
  });

  test("time runs out on the page: Stripe's form goes, Time's up with Start again, focus on the h1", async ({ page }) => {
    const stripe = await stubStripeJs(page);
    const seen = await mockApi(page, { payment: (call) => (call === 1 ? openPayment(3_000) : timeUp(false)) });
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    await expect(page.locator(STUB_FRAME)).toBeVisible({ timeout: 30_000 });
    // The last two minutes: the orange emphasis, with its icon.
    const clock = page.locator("[data-countdown]");
    await expect(clock).toHaveAttribute("data-urgent", "true");
    await expect(clock.locator("svg")).toHaveCount(1);

    const h1 = page.getByRole("heading", { level: 1, name: "Time’s up" });
    await expect(h1).toBeVisible({ timeout: 10_000 });
    await expect(h1).toBeFocused();
    await expect(page.getByText("Your order wasn’t placed and you haven’t been charged.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Start again" })).toHaveAttribute("href", `/events/${sample!.slug}#tickets`);
    await expect(page.locator(STUB_FRAME)).toHaveCount(0);
    await expect(page.locator("[data-countdown]")).toHaveCount(0);
    await expect(page.locator("[data-countdown-announcer]")).toHaveText("Time’s up. You haven’t been charged.");
    expect((await stripe.seen()).destroyed).toBe(1);
    // The page asked the server again just after the deadline, by GET only.
    await expect.poll(() => seen.calls.filter((call) => call === PAYMENT_GET).length).toBe(2);
    expect(seen.calls.filter((call) => !call.startsWith("GET "))).toEqual([]);
    await noSidewaysScroll(page);

    // Start again: the event page's tickets.
    await page.getByRole("link", { name: "Start again" }).click();
    await expect(page).toHaveURL(new RegExp(`/events/${sample!.slug}#tickets$`));
  });

  test("time runs out but the server couldn't ask Stripe: we couldn't confirm your payment, never 'not charged'", async ({ page }) => {
    await stubStripeJs(page);
    await mockApi(page, {
      payment: (call) => (call === 1 ? openPayment(3_000) : { ...timeUp(true), reason: "unconfirmed" }),
    });
    await page.goto(`/checkout/pay?order=${ORDER_ID}`);
    await expect(page.locator(STUB_FRAME)).toBeVisible({ timeout: 30_000 });
    const h1 = page.getByRole("heading", { level: 1, name: "We couldn’t confirm your payment" });
    await expect(h1).toBeVisible({ timeout: 10_000 });
    await expect(h1).toBeFocused();
    await expect(page.getByText("Check your email for tickets before trying again.", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to the event" })).toHaveAttribute("href", `/events/${sample!.slug}`);
    await expect(page.getByText(/haven’t been charged/)).toHaveCount(0);
    await expect(page.locator(STUB_FRAME)).toHaveCount(0);
    await noSidewaysScroll(page);
  });

  for (const seated of [false, true]) {
    test(`closed with time's up on arrival (${seated ? "seated" : "general admission"}): the panel, and Stripe's form never made`, async ({ page }) => {
      const stripe = await stubStripeJs(page);
      await mockApi(page, { payment: () => timeUp(seated) });
      await page.goto(`/checkout/pay?order=${ORDER_ID}`);
      const h1 = page.getByRole("heading", { level: 1, name: "Time’s up" });
      await expect(h1).toBeVisible({ timeout: 30_000 });
      await expect(h1).toBeFocused();
      await expect(
        page.getByText(
          seated
            ? "Your order wasn’t placed and you haven’t been charged. Your seats have been released."
            : "Your order wasn’t placed and you haven’t been charged.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: "Start again" })).toHaveAttribute("href", `/events/${sample!.slug}#tickets`);
      await expect(page.locator(STUB_FRAME)).toHaveCount(0);
      expect((await stripe.seen()).secrets).toEqual([]);
      await noSidewaysScroll(page);
    });
  }
});
