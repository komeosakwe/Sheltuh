import { expect, test, type Locator, type Page } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import { sampleEvents } from "@/lib/sample-events";
import { stubStripeJs } from "./stripe-stub";

/**
 * The phone's sticky buy bar (owner, 6 Nov 2026), in a real browser on `next dev` with /api intercepted: at
 * 390×844 the bar and the panel's Checkout (shown on phones too, owner request 7 Nov) press one handler, and the bar
 * gives way while that Checkout and the summary's Total are on screen; pressing
 * the bar with no name focuses the field
 * (and says so); the bar never covers the name field when it has focus; and a press posts the checkout with
 * the buyer's name. The event is Cinder Warehouse Sessions with its first release sold out and its second on
 * sale (the third waiting on the second), so the cards' states can be seen too.
 */

const DAY = 86_400_000;
const ORDER_ID = `ord_${"c1b4".repeat(8)}`;

const sample = sampleEvents.find((e) => e.slug === "cinder-warehouse-sessions");
if (!sample) throw new Error("no sample cinder-warehouse-sessions");

function asPublic(): PublicEvent {
  const start = Date.now() + 14 * DAY;
  const [first, second, third] = sample!.ticketTypes;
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
    endsAt: new Date(start + 5 * 3600_000).toISOString(),
    organiserName: sample!.organiserName,
    ticketTypes: [
      { ...first, soldOut: true, remaining: 0 },
      { ...second, opensAfter: undefined, opensAfterPrevious: undefined },
      third,
    ],
    ticketingMode: "sheltuh",
    externalFree: false,
    externalProvider: null,
  };
}

async function mockApi(page: Page) {
  const checkouts: unknown[] = [];
  const pub = asPublic();
  const start = Date.now() + 14 * DAY;
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === `/api/events/slug/${pub.slug}`) return route.fulfill({ json: pub });
    if (url.pathname === `/api/events/${pub.eventId}/checkout` && request.method() === "POST") {
      checkouts.push(request.postDataJSON());
      return route.fulfill({ status: 201, json: { url: `/checkout/pay?order=${ORDER_ID}`, orderId: ORDER_ID } });
    }
    if (url.pathname === `/api/orders/by-session/${ORDER_ID}/payment`) {
      return route.fulfill({
        json: {
          status: "open",
          clientSecret: "cs_test_e2e_secret_bar",
          expiresAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
          eventTitle: pub.title,
          eventSlug: pub.slug,
          eventStartsAt: new Date(start).toISOString(),
          eventEndsAt: new Date(start + 5 * 3600_000).toISOString(),
          venueName: pub.venueName,
          suburb: pub.suburb,
          seated: false,
          lines: [{ ticketTypeName: "Second release", quantity: 1, unitTotalCents: 3760, lineTotalCents: 3760, buyerPaysFee: true }],
          subtotalCents: 3500,
          buyerFeeCents: 260,
          totalCents: 3760,
        },
      });
    }
    if (/\/view$/.test(url.pathname)) return route.fulfill({ status: 204 });
    if (/\/going(\/|$)/.test(url.pathname)) return route.fulfill({ json: { count: 0, countHidden: true, closed: false } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  return { checkouts };
}

const CLEAR = { atRest: true, fieldAboveBar: true, errorAboveBar: true, fieldOnScreen: true };

/**
 * Whether `field` and `error` are on screen above the bar, read in one frame (so never from two points of a
 * scroll), and whether the page is at rest: a focus under the bar scrolls it clear smoothly unless the buyer asks
 * for reduced motion (globals.css), so a frame mid-scroll says nothing about where focus ends up. A read taken
 * as a scroll starts finds the field still under the bar, so it can't pass early.
 */
async function clearOfTheBar(page: Page, bar: Locator, field: Locator, error: Locator) {
  const elements = await Promise.all([bar, field, error].map((locator) => locator.elementHandle()));
  return page.evaluate(
    ([barEl, fieldEl, errorEl]) =>
      new Promise<typeof CLEAR>((resolve) => {
        const y = window.scrollY;
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const barBox = barEl!.getBoundingClientRect();
            const fieldBox = fieldEl!.getBoundingClientRect();
            const errorBox = errorEl!.getBoundingClientRect();
            resolve({
              atRest: window.scrollY === y,
              fieldAboveBar: fieldBox.bottom <= barBox.top,
              errorAboveBar: errorBox.bottom <= barBox.top,
              fieldOnScreen: fieldBox.top >= 0,
            });
          }),
        );
      }),
    elements,
  );
}

test.describe("the sticky buy bar at 390×844", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the panel's Checkout shows on phones, and the bar gives way to it while it's on screen; the bar's total follows the summary", async ({ page }) => {
    await stubStripeJs(page);
    await mockApi(page);
    await page.goto(`/events/${sample!.slug}`);
    const tickets = page.locator("#tickets");
    const bar = page.locator("[data-buy-bar]");
    await expect(tickets.getByRole("heading", { name: "Choose your tickets" })).toBeVisible({ timeout: 30_000 });
    // Nothing chosen: the bar shows the starting price (one release is on sale) and is the way to the tickets.
    await expect(bar.locator("[data-bar-amount]")).toHaveText("From A$37.60");
    await expect(bar.locator("[data-bar-note]")).toHaveText("incl. booking fee");
    await expect(bar.getByRole("button")).toHaveCount(0);
    await expect(bar.getByRole("link", { name: "Choose tickets" })).toBeVisible();

    const soldOut = tickets.getByRole("listitem").filter({ hasText: "First release" });
    await expect(soldOut).toContainText("Sold out");
    await expect(soldOut.getByRole("button")).toHaveCount(0);

    await tickets.getByRole("button", { name: "Increase quantity for Second release" }).click();
    // Chosen: the order's total, said to be one.
    await expect(bar.locator("[data-bar-amount]")).toHaveText("A$37.60");
    await expect(bar.locator("[data-bar-note]")).toHaveText("Total · incl. booking fee");
    await expect(tickets.getByText("Total").locator("xpath=following-sibling::dd")).toHaveText("A$37.60");

    // One way to check out at a time: the bar's Buy tickets while the panel's Checkout is off screen, and only that
    // Checkout once it and its Total are on.
    const checkout = tickets.getByRole("button", { name: "Checkout" });
    const buy = bar.getByRole("button", { name: "Buy tickets" });
    const toBottom = () => checkout.evaluate((el) => el.scrollIntoView({ block: "end", behavior: "instant" }));
    const totalRow = tickets.getByText("Total", { exact: true }).locator("xpath=..");
    await toBottom();
    await expect(checkout).toBeInViewport({ ratio: 1 });
    await expect(totalRow).toBeInViewport({ ratio: 1 });
    await expect(bar).toBeHidden();
    // Scrolled on until the summary's Total has gone, the bar's is back.
    await checkout.evaluate((el) => window.scrollBy({ top: el.getBoundingClientRect().top - 200, behavior: "instant" }));
    await expect(checkout).toBeInViewport({ ratio: 1 });
    await expect(bar).toBeVisible();
    // Its place is kept, so the page is no shorter.
    expect((await bar.boundingBox())?.height ?? 0).toBeGreaterThan(48);
    const top = () => page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await top();
    await expect(checkout).not.toBeInViewport();
    await expect(bar).toBeVisible();
    // With focus in the bar it stays while Checkout scrolls into view, and goes when focus moves on.
    await buy.focus();
    await toBottom();
    await expect(checkout).toBeInViewport({ ratio: 1 });
    await expect(buy).toBeFocused();
    await expect(bar).toBeVisible();
    await checkout.focus();
    await expect(bar).toBeHidden();
    await top();
    await expect(buy).toBeVisible();
    // 48px thumb target, 44px steppers.
    expect((await bar.getByRole("button", { name: "Buy tickets" }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(48);
    expect((await tickets.getByRole("button", { name: "Increase quantity for Second release" }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("with no name, pressing the bar focuses the name field and says why, without covering it", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/events/${sample!.slug}`);
    const tickets = page.locator("#tickets");
    await tickets.getByRole("button", { name: "Increase quantity for Second release" }).click({ timeout: 30_000 });
    const bar = page.locator("[data-buy-bar]");
    await bar.getByRole("button", { name: "Buy tickets" }).click();

    const name = tickets.getByLabel("Your name");
    const error = tickets.getByRole("alert");
    await expect(name).toBeFocused();
    await expect(error).toHaveText("Enter your name.");
    await expect(name).toHaveAttribute("aria-invalid", "true");
    // The bar is on screen, and the field and its error are above it (WCAG 2.4.11). Here the field lands partly
    // under the bar, so the page scrolls it (then its error) clear, smoothly (globals.css): read where they come
    // to rest, not a frame of the scroll (which failed whenever the boxes were read within its ~150ms).
    await expect.poll(() => clearOfTheBar(page, bar, name, error)).toEqual(CLEAR);
  });

  test.describe("with reduced motion", () => {
    test.use({ reducedMotion: "reduce" });

    test("tapping the bar with the empty name field mostly under it leaves the field and its error clear of it at once", async ({ page }) => {
      await mockApi(page);
      await page.goto(`/events/${sample!.slug}`);
      const tickets = page.locator("#tickets");
      await tickets.getByRole("button", { name: "Increase quantity for Second release" }).click({ timeout: 30_000 });
      const bar = page.locator("[data-buy-bar]");
      const name = tickets.getByLabel("Your name");
      const error = tickets.getByRole("alert");
      // The page where a buyer may have it: the name field's top 12px above the bar, the rest under it. The bar is
      // tapped where it is (a locator's tap or click would scroll the page first), so this is the case focus must
      // be scrolled clear in, whatever the rest of the page's layout.
      const barTop = (await bar.boundingBox())!.y;
      await name.evaluate((field, top) => window.scrollBy(0, field.getBoundingClientRect().top - (top - 12)), barTop);
      const before = (await name.boundingBox())!;
      expect(before.y).toBeLessThan(barTop);
      expect(before.y + before.height).toBeGreaterThan(barTop);
      const buy = (await bar.getByRole("button", { name: "Buy tickets" }).boundingBox())!;
      await page.touchscreen.tap(buy.x + buy.width / 2, buy.y + buy.height / 2);
      await expect(name).toBeFocused();
      await expect(error).toHaveText("Enter your name.");
      // No smooth scroll to wait for: the page is already at rest, with both above the bar.
      expect(await clearOfTheBar(page, bar, name, error)).toEqual(CLEAR);
    });
  });

  test("typing the name and pressing the bar posts the checkout with the buyer's name and goes to payment", async ({ page }) => {
    await stubStripeJs(page);
    const seen = await mockApi(page);
    await page.goto(`/events/${sample!.slug}`);
    const tickets = page.locator("#tickets");
    await tickets.getByRole("button", { name: "Increase quantity for Second release" }).click({ timeout: 30_000 });
    await tickets.getByLabel("Your name").fill("Alex Doe");
    await tickets.getByLabel("Email for your tickets").fill("alex@example.com");
    // Back up at the ticket rows the section's own Checkout is off screen, so the bar is the way to check out
    // (with Checkout and its Total both on screen, the bar gives way to them).
    await tickets.getByRole("heading").first().evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
    await expect(tickets.getByRole("button", { name: "Checkout" })).not.toBeInViewport({ ratio: 0.5 });
    await page.locator("[data-buy-bar]").getByRole("button", { name: "Buy tickets" }).click();
    await expect(page).toHaveURL(`/checkout/pay?order=${ORDER_ID}`);
    expect(seen.checkouts).toEqual([
      { lineItems: [{ ticketTypeId: expect.stringContaining("cinder-warehouse-sessions-1"), quantity: 1 }], buyerEmail: "alex@example.com", buyerName: "Alex Doe" },
    ]);
  });

  test("the name field is never under the bar while the page scrolls to it", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/events/${sample!.slug}`);
    const tickets = page.locator("#tickets");
    await tickets.getByRole("button", { name: "Increase quantity for Second release" }).click({ timeout: 30_000 });
    await tickets.getByLabel("Your name").focus();
    // The page scrolls smoothly to it: wait for it to settle clear of the bar.
    await expect
      .poll(async () => {
        const barBox = (await page.locator("[data-buy-bar]").boundingBox())!;
        const nameBox = (await tickets.getByLabel("Your name").boundingBox())!;
        return barBox.y - (nameBox.y + nameBox.height);
      })
      .toBeGreaterThanOrEqual(0);
  });
});

test.describe("the bar's height and layout (WCAG 1.4.4, 1.4.10, 2.4.11)", () => {
  /** Nothing inside the ticket panel or the bar reaches past the screen's right edge. */
  async function nothingOverflows(page: Page) {
    const overflowing = await page.evaluate(() => {
      const width = window.innerWidth;
      return [...document.querySelectorAll("#tickets *, [data-buy-bar], [data-buy-bar] *")]
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && box.right > width + 1;
        })
        .map((el) => `${el.tagName}.${String((el as HTMLElement).className).slice(0, 60)}`);
    });
    expect(overflowing).toEqual([]);
  }

  test.describe("320px, Support Sheltüh chosen", () => {
    test.use({ viewport: { width: 320, height: 568 }, hasTouch: true });

    test("the note keeps its words, the button stacks under the amount, and the measured height is what the page clears", async ({ page }) => {
      await mockApi(page);
      await page.goto(`/events/${sample!.slug}`);
      const tickets = page.locator("#tickets");
      await tickets.getByRole("button", { name: "Increase quantity for Second release" }).click({ timeout: 30_000 });
      await tickets.getByRole("group", { name: "Support Sheltüh" }).locator("label", { hasText: "A$2" }).click();
      const bar = page.locator("[data-buy-bar]");
      await expect(bar).toContainText("A$39.60");
      await expect(bar).toContainText("incl. booking fee + Support Sheltüh");
      // The full note is the button's description, whatever is clipped on screen.
      await expect(bar.getByRole("button", { name: "Buy tickets" })).toHaveAccessibleDescription(/incl\. booking fee \+ Support Sheltüh/);
      const box = (await bar.boundingBox())!;
      expect(box.height).toBeLessThanOrEqual(568 / 3 + 1);
      // Stacked: the button is full width under the amount, with no divider between.
      const button = (await bar.getByRole("button", { name: "Buy tickets" }).boundingBox())!;
      expect(button.width).toBeGreaterThan(220);
      await nothingOverflows(page);
      // scroll-padding clears the bar as it really is (px, measured), not a fixed 64px.
      const padding = await page.evaluate(() => ({
        measured: parseFloat(document.documentElement.style.getPropertyValue("--buybar-measured")),
        barHeight: document.querySelector("[data-buy-bar]")!.getBoundingClientRect().height,
        scrollPaddingBottom: parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom),
      }));
      expect(Math.abs(padding.measured - padding.barHeight)).toBeLessThanOrEqual(1);
      expect(padding.scrollPaddingBottom).toBeGreaterThanOrEqual(padding.barHeight);
    });
  });

  test.describe("390px at 200% text", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("nothing in the panel or the bar overflows (the stepper wraps), and the bar stays within a third of the screen", async ({ page }) => {
      await mockApi(page);
      await page.goto(`/events/${sample!.slug}`);
      const tickets = page.locator("#tickets");
      await tickets.getByRole("button", { name: "Increase quantity for Second release" }).click({ timeout: 30_000 });
      await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await expect(page.locator("[data-buy-bar]").getByRole("button", { name: "Buy tickets" })).toBeVisible();
      await nothingOverflows(page);
      const box = (await page.locator("[data-buy-bar]").boundingBox())!;
      expect(box.height).toBeLessThanOrEqual(844 / 3 + 1);
    });
  });
});

test.describe("the panel's Checkout never stands alone without a total (a short screen, large text)", () => {
  for (const { name, viewport, text } of [
    { name: "844×390", viewport: { width: 844, height: 390 }, text: "100%" },
    { name: "390×844 at 200% text", viewport: { width: 390, height: 844 }, text: "200%" },
  ]) {
    test.describe(name, () => {
      test.use({ viewport, hasTouch: true });

      test("Checkout and the summary's Total don't fit together: the bar stays with the total", async ({ page }) => {
        await mockApi(page);
        await page.goto(`/events/${sample!.slug}`);
        const tickets = page.locator("#tickets");
        const bar = page.locator("[data-buy-bar]");
        await expect(bar).toBeVisible({ timeout: 30_000 });
        await page.addStyleTag({ content: `html { font-size: ${text} !important; }` });
        await tickets.getByRole("button", { name: "Increase quantity for Second release" }).click();
        const checkout = tickets.getByRole("button", { name: "Checkout" });
        await checkout.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
        await expect(checkout).toBeInViewport({ ratio: 1 });
        await expect(tickets.getByText("Total", { exact: true })).not.toBeInViewport();
        // Two frames on, once the observers have answered.
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        await expect(bar).toBeVisible();
        await expect(bar.locator("[data-bar-amount]")).toHaveText("A$37.60");
        // It doesn't cover the Checkout it stands beside.
        const [button, over] = [await checkout.boundingBox(), await bar.boundingBox()];
        expect((button?.y ?? 0) + (button?.height ?? 0)).toBeLessThanOrEqual(over?.y ?? 0);
      });
    });
  }
});

test.describe("the bar before anything is chosen, at 390×844", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("its link focuses the first ticket's + (and focus lands clear of the bar)", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/events/${sample!.slug}`);
    const tickets = page.locator("#tickets");
    await expect(tickets.getByRole("heading", { name: "Choose your tickets" })).toBeVisible({ timeout: 30_000 });
    await page.locator("[data-buy-bar]").getByRole("link", { name: "Choose tickets" }).click();
    await expect(tickets.getByRole("button", { name: "Increase quantity for Second release" })).toBeFocused();
    // Focus did not land under the bar.
    const bar = (await page.locator("[data-buy-bar]").boundingBox())!;
    await expect
      .poll(async () => {
        const plus = (await tickets.getByRole("button", { name: "Increase quantity for Second release" }).boundingBox())!;
        return bar.y - (plus.y + plus.height);
      })
      .toBeGreaterThanOrEqual(0);
  });
});

test.describe("nothing chosen, then a ticket, then nothing again", () => {
  for (const viewport of [
    { width: 320, height: 640 },
    { width: 1280, height: 800 },
  ]) {
    test.describe(`at ${viewport.width}px`, () => {
      test.use({ viewport });

      test("the order's summary, fields and Checkout come with the first ticket and go with the last; what's typed is kept", async ({ page }) => {
        await mockApi(page);
        await page.goto(`/events/${sample!.slug}`);
        const tickets = page.locator("#tickets");
        const plus = tickets.getByRole("button", { name: "Increase quantity for Second release" });
        const minus = tickets.getByRole("button", { name: "Decrease quantity for Second release" });
        const checkout = tickets.getByRole("button", { name: "Checkout" });
        await expect(plus).toBeVisible({ timeout: 30_000 });
        await expect(tickets).not.toContainText("A$0");
        await expect(tickets.getByText("Order summary")).toHaveCount(0);
        await expect(tickets.getByLabel("Your name")).toHaveCount(0);
        await expect(checkout).toHaveCount(0);
        // The promo code can still be entered first.
        await expect(tickets.getByLabel("Promo code")).toBeVisible();

        // In the middle of the screen, at rest, so a move can only be the page's own.
        await plus.evaluate((el) => {
          el.scrollIntoView({ block: "center", behavior: "instant" });
          el.focus({ preventScroll: true });
        });
        const y = (await plus.boundingBox())!.y;
        await page.keyboard.press("Enter");
        await expect(checkout).toBeEnabled();
        // Nothing jumps: focus and the pressed + stay where they were.
        await expect(plus).toBeFocused();
        expect(Math.abs((await plus.boundingBox())!.y - y)).toBeLessThanOrEqual(1);
        await tickets.getByLabel("Your name").fill("Mia Tran");
        await tickets.getByLabel("Email for your tickets").fill("mia@example.com");

        await minus.click();
        await expect(checkout).toHaveCount(0);
        await expect(minus).toBeFocused();
        await plus.click();
        await expect(tickets.getByLabel("Your name")).toHaveValue("Mia Tran");
        await expect(tickets.getByLabel("Email for your tickets")).toHaveValue("mia@example.com");
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
      });
    });
  }
});

test.describe("desktop keeps the panel's Checkout and has no buy bar", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the ticket panel never checks out: Buy tickets → focuses the tickets heading, then Review order the name, the email, then Checkout", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/events/${sample!.slug}`);
    const panel = page.locator("[data-buy-panel]");
    const buy = panel.getByRole("link", { name: "Buy tickets" });
    await expect(buy).toBeVisible({ timeout: 30_000 });
    // Before a choice: the all-inclusive From price and the one orange action.
    await expect(panel).toContainText("incl. booking fee");
    await buy.click();
    const heading = page.locator("#tickets").getByRole("heading", { level: 2, name: "Choose your tickets" });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    // Scrolled to the top, under the header, and no ring (owner, 25 Nov 2026: the heading isn't a control).
    await expect
      .poll(() => heading.evaluate((el) => el.getBoundingClientRect().top - document.querySelector("header")!.getBoundingClientRect().bottom))
      .toBeGreaterThanOrEqual(0);
    await expect
      .poll(() => heading.evaluate((el) => el.getBoundingClientRect().top - document.querySelector("header")!.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(24);
    expect(await heading.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
    // One ticket type on sale (the first sold out, the third waiting for the second): no choice to explain.
    await expect(panel.getByRole("status")).toBeEmpty();

    // A choice: the panel says the total and the count, and offers Review order (outline), not a checkout.
    const tickets = page.locator("#tickets");
    await tickets.getByRole("button", { name: "Increase quantity for Second release" }).click();
    await tickets.getByRole("button", { name: "Increase quantity for Second release" }).click();
    await expect(panel).toContainText(/Total A\$[\d.]+ · 2 tickets/);
    await expect(panel.locator(".btn-signal")).toHaveCount(0);
    const review = panel.getByRole("button", { name: "Review order" });
    // Sticky: still in view after the jump down to the tickets.
    await expect(review).toBeInViewport();
    await review.click();
    await expect(tickets.getByLabel("Your name")).toBeFocused();
    await tickets.getByLabel("Your name").fill("Mia Tran");
    // Then the ticket email (every checkout asks for it).
    await review.click();
    await expect(tickets.getByLabel("Email for your tickets")).toBeFocused();
    await tickets.getByLabel("Email for your tickets").fill("mia@example.com");
    await review.click();
    const checkout = tickets.getByRole("button", { name: "Checkout" });
    await expect(checkout).toBeFocused();
    await expect(checkout).toBeInViewport();
  });

  test("one Checkout, in the panel, enabled once a ticket is chosen", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/events/${sample!.slug}`);
    const tickets = page.locator("#tickets");
    await tickets.getByRole("button", { name: "Increase quantity for Second release" }).click({ timeout: 30_000 });
    await expect(page.locator("[data-buy-bar]")).toBeHidden();
    await expect(tickets.getByRole("button", { name: "Checkout" })).toBeVisible();
    await expect(tickets.getByRole("button", { name: "Checkout" })).toBeEnabled();
  });
});
