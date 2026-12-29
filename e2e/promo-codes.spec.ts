import { expect, test, type Page } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import type { EventRecord, PromoCode } from "@/lib/api/types";
import { stubStripeJs } from "./stripe-stub";

/**
 * Promo codes in a real browser, live mode, every /api/* request answered here: a buyer applies one in the ticket
 * panel and its code (never a price) goes to the checkout; one refused at checkout comes off with the full total
 * back; and a host makes one and turns it off in the Manage page's Promo codes panel. On a phone and a desktop.
 */

const DAY = 86_400_000;
const ORDER_ID = `ord_${"c1b4".repeat(8)}`;
const start = Date.now() + 14 * DAY;
const startsAt = new Date(start).toISOString();
const endsAt = new Date(start + 4 * 3600_000).toISOString();

const EVENT: PublicEvent = {
  organiserId: "org-demo",
  eventId: "evt-e2e-promo",
  slug: "promo-night",
  title: "Promo Night",
  description: "Live sets.",
  category: "live-music",
  venueName: "The Studio",
  venueAddress: "1 Sydney Rd",
  suburb: "Coburg North",
  startsAt,
  endsAt,
  organiserName: "Northside Noise",
  ticketTypes: [{ id: "ga", name: "General admission", priceCents: 2400, feePolicy: "buyer-pays", quantityAvailable: 200 }],
  ticketingMode: "sheltuh",
  externalFree: false,
  externalProvider: null,
};

/** `refuseAtCheckout`: the code is used up between Apply and Checkout. */
async function mockBuyer(page: Page, { refuseAtCheckout = false } = {}) {
  const sent = { lookups: [] as unknown[], checkouts: [] as Record<string, unknown>[], urls: [] as string[] };
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    sent.urls.push(request.url());
    if (path === `/api/events/slug/${EVENT.slug}`) return route.fulfill({ json: EVENT });
    if (path === `/api/events/${EVENT.eventId}/promo-code` && request.method() === "POST") {
      sent.lookups.push(request.postDataJSON());
      return route.fulfill({ json: { code: "EARLY20", prices: [{ ticketTypeId: "ga", priceCents: 1920 }] } });
    }
    if (path === `/api/events/${EVENT.eventId}/checkout` && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      sent.checkouts.push(body);
      if (refuseAtCheckout && body.promoCode) {
        const words = "This code isn't valid.";
        return route.fulfill({ status: 409, json: { error: words, code: "promo_code_invalid", fieldErrors: { promoCode: words } } });
      }
      return route.fulfill({ status: 201, json: { url: `/checkout/pay?order=${ORDER_ID}`, orderId: ORDER_ID } });
    }
    if (path === `/api/orders/by-session/${ORDER_ID}/payment`) {
      return route.fulfill({
        json: {
          status: "open",
          clientSecret: "cs_test_e2e_secret_promo",
          expiresAt: new Date(Date.now() + 1800_000).toISOString(),
          eventTitle: EVENT.title,
          eventSlug: EVENT.slug,
          eventStartsAt: startsAt,
          eventEndsAt: endsAt,
          venueName: EVENT.venueName,
          suburb: EVENT.suburb,
          seated: false,
          lines: [{ ticketTypeName: "General admission", quantity: 2, unitTotalCents: 2085, lineTotalCents: 4170, buyerPaysFee: true }],
          subtotalCents: 3840,
          buyerFeeCents: 330,
          totalCents: 4170,
          promoCode: "EARLY20",
        },
      });
    }
    if (/\/view$/.test(path)) return route.fulfill({ status: 204 });
    if (/\/going(\/|$)/.test(path)) return route.fulfill({ json: { count: 0, countHidden: true, closed: false } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  return sent;
}

const MANAGED: EventRecord = {
  organiserId: "org-demo",
  eventId: EVENT.eventId,
  slug: EVENT.slug,
  title: EVENT.title,
  description: EVENT.description,
  category: "live-music",
  venueName: EVENT.venueName,
  venueAddress: EVENT.venueAddress,
  suburb: EVENT.suburb,
  startsAt,
  endsAt,
  organiserName: EVENT.organiserName,
  ticketingMode: "sheltuh",
  ticketTypes: [{ id: "ga", name: "General admission", priceCents: 2400, feePolicy: "buyer-pays", quantityAvailable: 200 }],
  status: "published",
  moderationLog: [],
  createdAt: new Date(start - 30 * DAY).toISOString(),
  updatedAt: new Date(start - 15 * DAY).toISOString(),
};

/** Signed in with a stored test session, as e2e/dashboard-editor.spec.ts; the codes are kept here. */
async function mockHost(page: Page) {
  const now = Date.now();
  const session = {
    access_token: "e2e.token.x",
    token_type: "bearer",
    expires_in: 31_536_000,
    expires_at: Math.floor(now / 1000) + 31_536_000,
    refresh_token: "r",
    user: {
      id: "u1",
      aud: "authenticated",
      role: "authenticated",
      email: "mia@example.com",
      email_confirmed_at: new Date(now - 300 * DAY).toISOString(),
      app_metadata: { provider: "email" },
      user_metadata: {},
      created_at: new Date(now - 300 * DAY).toISOString(),
    },
  };
  const sent: { method: string; body: unknown }[] = [];
  let codes: PromoCode[] = [];
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname;
    if (path.includes(`/events/${EVENT.eventId}/promo-codes`)) {
      if (method === "GET") return route.fulfill({ json: { items: codes } });
      const body = request.postDataJSON() as Record<string, unknown>;
      sent.push({ method, body });
      if (method === "POST") {
        const made: PromoCode = {
          promoCodeId: "11111111-1111-4111-8111-111111111111",
          code: String(body.code),
          percentOff: Number(body.percentOff),
          amountOffCents: null,
          ticketTypeIds: null,
          maxUses: Number(body.maxUses),
          endsOn: null,
          status: "active",
          uses: 0,
          orders: 0,
          grossCents: 0,
          createdAt: new Date().toISOString(),
        };
        codes = [made];
        return route.fulfill({ status: 201, json: made });
      }
      codes = codes.map((code) => ({ ...code, status: body.active ? "active" : "off" }));
      return route.fulfill({ json: codes[0] });
    }
    if (path === "/api/organisers/me") {
      return route.fulfill({
        json: {
          ownerUserId: "u1",
          organiserId: "org-demo",
          displayName: "Northside Noise",
          contactEmail: "hello@northside.example",
          description: "Warehouse nights.",
          categories: ["live-music"],
          status: "approved",
          logoUrl: "/api/organisers/org-1/logo?v=1",
          createdAt: new Date(now - 200 * DAY).toISOString(),
          updatedAt: new Date(now - 2 * DAY).toISOString(),
          payoutsEnabled: true,
        },
      });
    }
    if (path === `/api/organisers/me/events/${EVENT.eventId}`) return route.fulfill({ json: MANAGED });
    if (path === "/api/profiles/me") return route.fulfill({ json: { displayName: "Mia T.", suspended: false } });
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (path.startsWith("/api/favourites")) return route.fulfill({ json: { items: [], ids: [] } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  return sent;
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const size of [
  { name: "phone", viewport: { width: 390, height: 844 }, hasTouch: true },
  { name: "desktop", viewport: { width: 1280, height: 900 }, hasTouch: false },
]) {
  test.describe(`promo codes on a ${size.name}`, () => {
    test.use({ viewport: size.viewport, hasTouch: size.hasTouch });

    /** Two tickets, then the code applied by keyboard: typed, then Enter. */
    async function applyToTwo(page: Page) {
      await page.goto(`/events/${EVENT.slug}`);
      const tickets = page.locator("#tickets");
      await expect(tickets.getByRole("heading", { name: "Choose your tickets" })).toBeVisible({ timeout: 30_000 });
      const more = tickets.getByRole("button", { name: "Increase quantity for General admission" });
      await more.click();
      await more.click();
      await tickets.getByLabel("Promo code").fill("early20");
      await page.keyboard.press("Enter");
      await expect(tickets.getByRole("button", { name: "Remove promo code EARLY20" })).toBeFocused();
      return tickets;
    }

    test("a buyer applies one: the new total, and the code in the checkout", async ({ page }) => {
      await stubStripeJs(page);
      const sent = await mockBuyer(page);
      const tickets = await applyToTwo(page);
      await expect(tickets.locator("[data-promo-line]")).toContainText("−A$9.60");
      await expect(tickets.getByRole("button", { name: "Checkout" })).toHaveAccessibleDescription("Total A$41.70");
      if (size.name === "phone") await expect(page.locator("[data-buy-bar] [data-bar-amount]")).toContainText("A$41.70");
      expect(await overflow(page)).toBeLessThanOrEqual(0);

      await tickets.getByLabel("Your name").fill("Mia Tran");
      await tickets.getByLabel("Email for your tickets").fill("mia@example.com");
      await tickets.getByRole("button", { name: "Checkout" }).click();
      await expect(page).toHaveURL(/\/checkout\/pay\?order=ord_/, { timeout: 30_000 });
      await expect(page.locator("[data-promo-line]")).toContainText("Promo code EARLY20 applied");
      expect(sent.lookups).toEqual([{ code: "early20" }]);
      expect(sent.checkouts).toHaveLength(1);
      expect(sent.checkouts[0]).toMatchObject({ promoCode: "EARLY20", lineItems: [{ ticketTypeId: "ga", quantity: 2 }] });
      expect(JSON.stringify(sent.checkouts[0])).not.toMatch(/price|cents/i);
      // Never in an address, which gets logged.
      expect(sent.urls.filter((url) => /early20/i.test(url))).toEqual([]);
    });

    test("one refused at checkout comes off, with the full total back", async ({ page }) => {
      await stubStripeJs(page);
      const sent = await mockBuyer(page, { refuseAtCheckout: true });
      const tickets = await applyToTwo(page);
      await tickets.getByLabel("Your name").fill("Mia Tran");
      await tickets.getByLabel("Email for your tickets").fill("mia@example.com");
      await tickets.getByRole("button", { name: "Checkout" }).click();
      await expect(tickets.getByRole("alert")).toHaveText(
        "This code can’t be used any more, so it’s been removed. Check the new total, then try again.",
      );
      await expect(tickets.getByLabel("Promo code")).toBeFocused();
      await expect(tickets.locator("[data-promo-line]")).toHaveCount(0);
      const checkout = tickets.getByRole("button", { name: "Checkout" });
      await expect(checkout).toHaveAccessibleDescription("Total A$51.88");
      await expect(page).toHaveURL(new RegExp(`/events/${EVENT.slug}`));

      await checkout.click();
      await expect(page).toHaveURL(/\/checkout\/pay\?order=ord_/, { timeout: 30_000 });
      expect(sent.checkouts).toHaveLength(2);
      expect(sent.checkouts[1]).not.toHaveProperty("promoCode");
    });

    test("a host makes one and turns it off", async ({ page }) => {
      const sent = await mockHost(page);
      await page.goto(`/dashboard/${EVENT.eventId}`);
      const row = page.getByRole("button", { name: "Promo codes Manage" });
      await expect(row).toBeVisible({ timeout: 30_000 });
      await row.click();
      const panel = page.getByRole("dialog", { name: "Promo codes" });
      await expect(panel.getByText("No promo codes yet.")).toBeVisible();
      await panel.getByLabel("Code", { exact: true }).fill("early20");
      await panel.getByLabel("Percent off each ticket").fill("20");
      await panel.getByLabel("Order limit (optional)").fill("50");
      await page.keyboard.press("Enter");

      await expect(panel.getByRole("heading", { name: "EARLY20" })).toBeVisible();
      await expect(panel.getByText("0 of 50 used")).toBeVisible();
      await expect(panel.getByRole("button", { name: "New code" })).toBeFocused();
      expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

      const onOff = panel.getByRole("switch", { name: "Promo code EARLY20" });
      await expect(onOff).toBeChecked();
      await onOff.click();
      await expect(onOff).not.toBeChecked();
      await expect(onOff).toBeFocused();
      await expect(panel.getByText("Checkouts already open can still be paid.", { exact: true })).toBeVisible();
      expect(sent).toEqual([
        { method: "POST", body: { code: "EARLY20", percentOff: 20, maxUses: 50 } },
        { method: "PATCH", body: { active: false } },
      ]);

      // The row's menu, by keyboard: Escape closes it and not the panel around it.
      await page.keyboard.press("Tab");
      const more = panel.getByRole("button", { name: "More for EARLY20" });
      await expect(more).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(panel.getByRole("menuitem", { name: "Edit" })).toBeFocused();
      await expect(panel.getByRole("menuitem")).toHaveText(["Edit", "Copy code", "Delete"]);
      expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      await page.keyboard.press("Escape");
      await expect(panel.getByRole("menu")).toHaveCount(0);
      await expect(more).toBeFocused();

      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(row).toBeFocused();
    });
  });
}
