import { expect, test, type Page } from "@playwright/test";
import { mockBookedGoing, ORDER_ID, SUCCESS, TICKET_CODE } from "./booked-going-mocks";

/**
 * Who's Going straight after buying (components/whos-going/BookedGoing.tsx), in a real browser with /api and Supabase
 * Auth answered by ./booked-going-mocks: on the ticket page the share prompt leaves, for each kind of buyer.
 */

test.describe.configure({ timeout: 90_000 });

const prompt = (page: Page) => page.getByRole("dialog", { name: "Share that you’re going." });
const OFFER = "Let people know you’ll be there";
const LISTED = "You’re on the list.";
const offers = (page: Page) => page.locator("[data-booked-going]");
const show = (page: Page) => offers(page).getByRole("button", { name: "Show me as going" });
const code = (page: Page) => page.getByRole("img", { name: `QR code for ticket ${TICKET_CODE}` });

async function openPrompt(page: Page) {
  await page.goto(SUCCESS);
  await expect(prompt(page)).toBeVisible({ timeout: 60_000 });
  // It takes no taps as it replaces "You’re in." (SETTLE_MS).
  await page.waitForTimeout(450);
}

async function signIn(page: Page, email: string) {
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("correct horse battery");
  await page.getByRole("main").getByRole("button", { name: "Continue", exact: true }).click();
}

/** Past the prompt, as a buyer in a hurry goes. */
async function openTicket(page: Page) {
  await openPrompt(page);
  await prompt(page).getByRole("button", { name: "View your ticket" }).click();
  await expect(prompt(page)).toHaveCount(0);
}

test.describe("on a 390 phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("with a profile: in view under the QR code as the prompt closes; one tap, then Undo", async ({ page }) => {
    const world = await mockBookedGoing(page);
    await openPrompt(page);
    await expect(prompt(page).locator("[data-booked-going]")).toHaveCount(0);
    await expect(show(page)).toBeAttached();
    await prompt(page).getByRole("button", { name: "View your ticket" }).tap();
    await expect(page.getByRole("region", { name: "Your tickets" })).toBeFocused();
    await expect(code(page)).toBeInViewport({ ratio: 1 });
    await expect(show(page)).toBeInViewport({ ratio: 1 });
    // Closing the prompt added nobody.
    expect(world.changes).toEqual([]);

    const offer = offers(page);
    await expect(offer).toHaveCount(1);
    await expect(offer).toContainText("3 going");
    await expect(offer).toContainText("Signed-in members will see Alex D on the event page.");
    expect((await show(page).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await show(page).tap();
    await expect(offer.getByRole("heading", { name: LISTED })).toBeFocused();
    await expect(offer).toContainText("4 going");
    await expect(offer.getByRole("status")).toHaveText("You're now shown as going as Alex D.");
    await offer.getByRole("button", { name: "Undo" }).tap();
    await expect(offer.getByRole("heading", { name: OFFER })).toBeFocused();
    await expect(offer.getByRole("status")).toHaveText("You're no longer shown as going.");
    expect(world.changes).toEqual(["PUT going", "DELETE going"]);

    await show(page).tap();
    await expect(offer.getByRole("heading", { name: LISTED })).toBeVisible();
    // On a later visit there's nothing left to offer.
    await page.reload();
    await expect(code(page)).toBeVisible({ timeout: 30_000 });
    await expect(offer).toHaveCount(0);
  });

  test("without a profile: the order's name, 18+ never ticked, then the one button", async ({ page }) => {
    const world = await mockBookedGoing(page, { profile: null });
    await openTicket(page);
    const offer = offers(page);
    await expect(offer.getByLabel("Display name")).toHaveValue("Alex Doe");
    const adult = offer.getByRole("checkbox", { name: "I’m 18 or older" });
    await expect(adult).not.toBeChecked();
    // What adding themselves means is there in full, before the button.
    await expect(offer).toContainText("People signed in to Sheltüh will see your display name and initials");
    await expect(offer.getByRole("link", { name: "How we handle your information" })).toBeVisible();
    await show(page).tap();
    await expect(adult).toBeFocused();
    await expect(adult).toHaveAccessibleDescription("Confirm you're 18 or older to be shown.");
    expect(world.changes).toEqual([]);
    await offer.getByLabel("Display name").fill("Lex");
    await adult.check();
    await show(page).tap();
    await expect(offer.getByText("Signed-in members see you as Lex.")).toBeVisible();
    expect(world.changes).toEqual(['PUT profile {"displayName":"Lex","adultConfirmed":true}', "PUT going"]);
  });

  test("signed out: sign in and back to the same order, the order never in the address on the way", async ({ page }) => {
    const world = await mockBookedGoing(page, { signedIn: false });
    await openTicket(page);
    await expect(offers(page)).toContainText("Signed-in members can see who’s going.");
    // No ticket is needed, so any account will do.
    await expect(offers(page)).not.toContainText("Use an account with");
    await offers(page).getByRole("link", { name: "Sign in to show you’re going" }).tap();
    await expect(page).toHaveURL(/\/login\?next=%2Fcheckout%2Fsuccess%3Fgoing%3D1$/, { timeout: 30_000 });
    await signIn(page, "alex@example.com");
    await expect(page).toHaveURL(new RegExp(`session_id=${ORDER_ID}$`), { timeout: 30_000 });
    await expect(offers(page)).toBeFocused({ timeout: 30_000 });
    await expect(show(page)).toBeInViewport({ ratio: 1 });
    await expect(prompt(page)).toHaveCount(0);
    // Signing in added nobody.
    expect(world.changes).toEqual([]);
    await show(page).tap();
    await expect(offers(page).getByRole("heading", { name: LISTED })).toBeVisible();
  });

  test("while a ticket is needed, signed in with the wrong account: says which it needs, switches, and comes back to add them", async ({ page }) => {
    const world = await mockBookedGoing(page, { signedIn: false, eligible: false, needsTicket: true });
    await openTicket(page);
    await expect(offers(page)).toContainText("Use an account with a***@example.com");
    await offers(page).getByRole("link", { name: "Sign in to show you’re going" }).tap();
    await signIn(page, "sam@work.example");
    const wrong = page.getByRole("region", { name: "You’re signed in with another email" });
    await expect(wrong).toBeFocused({ timeout: 30_000 });
    await expect(wrong).toContainText("Who’s going needs the account with a***@example.com, where your ticket was sent.");
    const change = wrong.getByRole("button", { name: "Switch account" });
    await expect(change).toBeInViewport({ ratio: 1 });
    expect((await change.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    world.eligible = true;
    await change.tap();
    await expect(page).toHaveURL(/\/login\?next=%2Fcheckout%2Fsuccess%3Fgoing%3D1$/, { timeout: 30_000 });
    await signIn(page, "alex@example.com");
    await expect(page).toHaveURL(new RegExp(`session_id=${ORDER_ID}$`), { timeout: 30_000 });
    await expect(show(page)).toBeInViewport({ ratio: 1, timeout: 30_000 });
    expect(world.changes).toEqual([]);
  });

  test("with the wrong account, a reload is an ordinary visit: nothing is said", async ({ page }) => {
    const world = await mockBookedGoing(page, { signedIn: false, eligible: false, needsTicket: true });
    await openTicket(page);
    await offers(page).getByRole("link", { name: "Sign in to show you’re going" }).tap();
    await signIn(page, "sam@work.example");
    await expect(page.locator('[data-booked-going="wrong-account"]')).toBeFocused({ timeout: 30_000 });
    const asked = page.waitForResponse(/\/going\/me/);
    await page.reload();
    await asked;
    await expect(code(page)).toBeVisible({ timeout: 30_000 });
    await expect(offers(page)).toHaveCount(0);
    expect(world.changes).toEqual([]);
  });

  test("a slow answer leaves someone at their QR code there, and turning the phone keeps Undo", async ({ page }) => {
    await mockBookedGoing(page, { justBought: false });
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/going/me", async (route) => {
      if (route.request().method() === "PUT") await held;
      await route.fallback();
    });
    await page.goto(SUCCESS);
    await show(page).tap({ timeout: 60_000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(code(page)).toBeInViewport({ ratio: 1 });
    release();
    await expect(offers(page).getByRole("heading", { name: LISTED })).toBeVisible();
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(offers(page).getByRole("button", { name: "Undo" })).toBeVisible();
    // Beside the ticket now, under the event's name.
    const title = await page.getByRole("heading", { level: 1 }).boundingBox();
    const box = await offers(page).boundingBox();
    expect(box?.y ?? 0).toBeGreaterThan(title?.y ?? Infinity);
  });

  test("turning the phone keeps a half-filled form, and where the typing was", async ({ page }) => {
    await mockBookedGoing(page, { profile: null, justBought: false });
    await page.goto(SUCCESS);
    const name = offers(page).getByLabel("Display name");
    await offers(page).getByRole("checkbox").check({ timeout: 60_000 });
    await name.fill("Lex");
    for (const size of [{ width: 844, height: 390 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size);
      await expect(name).toHaveValue("Lex");
      await expect(offers(page).getByRole("checkbox")).toBeChecked();
      await expect(name).toBeFocused();
    }
  });

  test("Enter held on Undo doesn't add them back", async ({ page }) => {
    const world = await mockBookedGoing(page, { justBought: false });
    await page.goto(SUCCESS);
    await show(page).tap({ timeout: 60_000 });
    await offers(page).getByRole("button", { name: "Undo" }).focus();
    await page.keyboard.down("Enter");
    await expect(show(page)).toBeVisible();
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.down("Enter");
      await page.waitForTimeout(40);
    }
    await page.keyboard.up("Enter");
    await page.waitForTimeout(300);
    expect(world.changes).toEqual(["PUT going", "DELETE going"]);
  });

  test("an ordinary visit with nothing to offer: no room is kept, so nothing jumps", async ({ page }) => {
    await mockBookedGoing(page, { justBought: false, going: true });
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/going/me", async (route) => {
      await held;
      await route.fallback();
    });
    const asked = page.waitForRequest("**/going/me");
    await page.goto(SUCCESS);
    await asked;
    const title = page.getByRole("heading", { level: 1 });
    const before = await title.boundingBox();
    const answered = page.waitForResponse("**/going/me");
    release();
    await answered;
    await page.waitForTimeout(300);
    await expect(offers(page)).toHaveCount(0);
    expect((await title.boundingBox())?.y).toBe(before?.y);
  });

  test("the sign-in link opened in a new tab: says where to open the ticket", async ({ page }) => {
    await mockBookedGoing(page, { justBought: false });
    await page.goto("/checkout/success?going=1");
    await expect(page.getByRole("heading", { level: 1, name: "Open your ticket to show you’re going" })).toBeFocused({ timeout: 60_000 });
    await expect(page.getByText("You’ll find it in your ticket email or in My tickets.")).toBeVisible();
    await expect(page.getByText("No order reference was given.")).toHaveCount(0);
  });

  test("a failed tap says so and can be tried again", async ({ page }) => {
    const world = await mockBookedGoing(page, { failChange: 500 });
    await openTicket(page);
    await show(page).tap();
    await expect(offers(page).getByRole("alert")).toHaveText("Couldn't update that. Try again.");
    world.failChange = null;
    await show(page).tap();
    await expect(offers(page).getByRole("heading", { name: LISTED })).toBeVisible();
    await expect(offers(page).getByRole("alert")).toHaveCount(0);
    world.failChange = 500;
    await offers(page).getByRole("button", { name: "Undo" }).tap();
    await expect(offers(page).getByRole("alert")).toBeVisible();
    await expect(offers(page).getByRole("heading", { name: LISTED })).toBeVisible();
  });

  for (const [why, options] of [
    ["a ticket is needed and this account has none", { eligible: false, needsTicket: true }],
    ["it's off for the event", { closed: true }],
    ["the lookup fails", { failLookup: 500 }],
  ] as const) {
    test(`nothing offered when ${why}`, async ({ page }) => {
      await mockBookedGoing(page, options);
      await openPrompt(page);
      await prompt(page).getByRole("button", { name: "View your ticket" }).tap();
      await expect(code(page)).toBeInViewport();
      await expect(page.locator("[data-booked-going]")).toHaveCount(0);
    });
  }
});

for (const size of [
  { width: 320, height: 568 },
  { width: 667, height: 375 },
]) {
  test.describe(`a short phone, ${size.width}×${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true });
    test("View your ticket can be reached, the QR code stays in view, and the longest form fits", async ({ page }) => {
      await mockBookedGoing(page, { profile: null });
      await openPrompt(page);
      expect(await prompt(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      const view = prompt(page).getByRole("button", { name: "View your ticket" });
      await view.scrollIntoViewIfNeeded();
      await expect(view).toBeInViewport({ ratio: 0.99 });
      await expect(show(page)).toBeAttached();
      await view.tap();
      if (size.height > 500) await expect(code(page)).toBeInViewport({ ratio: 1 });
      await expect(offers(page)).toContainText("We never show your email or ticket details.");
      expect((await show(page).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      // The box is far shorter once they're on the list: what it says is still on the screen, under the header.
      // Without the site's smooth scrolling, the page is still as the button is pressed, as it is under a finger.
      await page.emulateMedia({ reducedMotion: "reduce" });
      await offers(page).getByRole("checkbox").check();
      await show(page).tap();
      const listed = offers(page).getByRole("heading", { name: LISTED });
      await expect(listed).toBeFocused();
      await expect
        .poll(async () => {
          const header = await page.evaluate(() => document.querySelector("header")?.getBoundingClientRect().bottom ?? 0);
          const box = await listed.boundingBox();
          return box !== null && box.y >= header && box.y + box.height <= size.height;
        })
        .toBe(true);
    });
  });
}

test("1280 desktop, by keyboard: beside the ticket, in view, added with Enter", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockBookedGoing(page);
  await openTicket(page);
  await expect(show(page)).toBeInViewport({ ratio: 1 });
  await show(page).focus();
  await page.keyboard.press("Tab");
  await expect(offers(page).getByRole("button", { name: "What people see" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(offers(page).getByRole("heading", { name: LISTED })).toBeFocused();
});

test("1280 desktop: More ways fits inside the share box", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockBookedGoing(page);
  await openTicket(page);
  const box = page.locator("[data-share-box]");
  await box.scrollIntoViewIfNeeded();
  const [outer, more] = await Promise.all([box.boundingBox(), box.getByRole("button", { name: "More ways" }).boundingBox()]);
  if (!outer || !more) throw new Error("Share box not shown");
  expect(more.x + more.width, "right edge").toBeLessThanOrEqual(outer.x + outer.width);
});
