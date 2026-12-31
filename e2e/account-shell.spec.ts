import { expect, test, type Page } from "@playwright/test";

/**
 * The account area in a real browser (live mode, every /api/* request answered here), as Latte's
 * 1120 frames lay it out: the black sidebar from 1024px, the Account tabs row below it (scrolling
 * sideways on a phone without the page doing so), Saved's grid with "Show 6 more", and Messages'
 * list beside the open conversation, or (on a phone) one at a time. Screenshots go to E2E_SCREENSHOT_DIR when set.
 */

const DAY = 86_400_000;
const SHOTS = process.env.E2E_SCREENSHOT_DIR;
const now = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();

const FAVS = Array.from({ length: 12 }, (_, i) => ({
  organiserId: "org-1",
  eventId: `e${i}`,
  slug: `e${i}`,
  title: `Saved event ${i + 1}`,
  description: "d",
  category: "art",
  venueName: "Open Studio",
  venueAddress: "1 St",
  suburb: "Coburg",
  state: "VIC",
  startsAt: iso(now + (i + 2) * DAY),
  endsAt: iso(now + (i + 2) * DAY + 3_600_000),
  organiserName: "Org",
  ticketTypes: [{ id: "t", name: "GA", priceCents: i % 3 === 0 ? 0 : 2000, feePolicy: "buyer-pays", quantityAvailable: 10 }],
  favouritedAt: iso(now - DAY),
}));

const CONVERSATIONS = ["Here & Now Collective", "High Note", "Open Studio"].map((name, i) => ({
  conversationId: `c${i + 1}`,
  otherDisplayName: name,
  status: "active",
  event: { title: "Here & Now", slug: "here-and-now" },
  lastMessage: { preview: "Doors open at 5 pm.", sentAt: iso(now - (i + 1) * 3_600_000), fromYou: false },
  unread: i === 0,
}));

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

/** The member's photo, when a test gives them one: served for its thumb URL (a 320px stock face, standing in). */
const AVATAR_THUMB = "/api/profiles/p1/avatar?size=thumb&v=1";

async function signedIn(page: Page, profile: { profileVisible?: boolean; avatar?: boolean } = {}) {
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
      email: "latte@example.com",
      email_confirmed_at: iso(now - 300 * DAY),
      app_metadata: { provider: "google", providers: ["google"] },
      user_metadata: {},
      created_at: iso(now - 300 * DAY),
    },
  };
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/profiles/me") {
      return route.fulfill({
        json: {
          displayName: "Latte",
          suspended: false,
          createdAt: iso(now),
          updatedAt: iso(now),
          profileId: "p1",
          profileVisible: profile.profileVisible ?? false,
          ...(profile.avatar ? { hasAvatar: true, avatarThumbUrl: AVATAR_THUMB } : {}),
        },
      });
    }
    if (profile.avatar && path === "/api/profiles/p1/avatar") {
      return route.fulfill({ path: "public/home/people/person-1.webp", contentType: "image/webp" });
    }
    if (path === "/api/me") return route.fulfill({ json: { username: "latte", upcomingCount: 2 } });
    if (path === "/api/organisers/me") return route.fulfill({ status: 404, json: { error: "none" } });
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 3 } });
    if (path === "/api/conversations") return route.fulfill({ json: { items: CONVERSATIONS } });
    if (/^\/api\/conversations\/c\d\/messages$/.test(path)) {
      const id = path.split("/")[3];
      const conversation = CONVERSATIONS.find((c) => c.conversationId === id) ?? CONVERSATIONS[0];
      return route.fulfill({
        json: {
          conversation,
          items: [{ messageId: "1", body: "Doors open at 5 pm.", sentAt: iso(now - 3_600_000), fromYou: false }],
        },
      });
    }
    if (path.endsWith("/read")) return route.fulfill({ status: 204, body: "" });
    if (path === "/api/favourites/ids") return route.fulfill({ json: { eventIds: FAVS.map((f) => f.eventId) } });
    if (path === "/api/favourites") return route.fulfill({ json: { items: FAVS } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe("account area at 1440px", () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  test("the sidebar: who's signed in, the five places with counts, the current one marked; three cards a row, six at a time", async ({
    page,
  }) => {
    await signedIn(page);
    await page.goto("/saved");
    const sidebar = page.locator("[data-account-sidebar]");
    await expect(sidebar.getByText("@latte", { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("[data-account-tabs]")).toBeHidden();
    const nav = sidebar.getByRole("navigation", { name: "Account" });
    // Chromium reads the count's words with a space before the comma (as the header's counts, nav-account.spec.ts).
    await expect(nav.locator("[data-account-count]")).toHaveText(["2", "12", "3"]);
    await expect(nav.getByRole("link", { name: /^Saved\s*, 12 events$/ })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: /^Messages\s*, 3 unread$/ })).toHaveAttribute("href", "/messages");
    await expect(nav.getByRole("link", { name: /^My tickets\s*, 2 upcoming events$/ })).toHaveAttribute("href", "/tickets");
    await expect(nav.getByRole("link", { name: "Profile" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/account");
    const box = await sidebar.boundingBox();
    expect(box?.width).toBe(264);

    const cards = page.locator("[data-saved-card]");
    await expect(cards).toHaveCount(6);
    const tops = await Promise.all([0, 1, 2, 3].map(async (i) => (await cards.nth(i).boundingBox())?.y));
    expect(tops[0]).toBe(tops[1]);
    expect(tops[1]).toBe(tops[2]);
    expect(tops[3]).toBeGreaterThan(tops[0] ?? 0);
    await page.getByRole("button", { name: "Show 6 more" }).click();
    await expect(cards).toHaveCount(12);
    await expect(page.getByRole("link", { name: "Saved event 7" })).toBeFocused();
    await noSidewaysScroll(page);
    await shot(page, "account-shell-saved-1440");

    await sidebar.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/$/, { timeout: 30_000 });
  });

  test("the sidebar collapses to a single 48px » and opens again (« / »; FINAL 771:15140), and this browser remembers it", async ({ page }) => {
    await signedIn(page);
    await page.goto("/saved");
    const sidebar = page.locator("[data-account-sidebar]");
    await expect(sidebar.getByText("@latte", { exact: true })).toBeVisible({ timeout: 60_000 });
    const toggle = sidebar.getByRole("button", { name: "Account sidebar" });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect((await toggle.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toBeFocused();
    const button = await toggle.boundingBox();
    expect([button?.width, button?.height]).toEqual([48, 48]);
    await expect(sidebar.getByRole("navigation", { name: "Account" })).toBeHidden();
    await noSidewaysScroll(page);
    await shot(page, "account-shell-sidebar-collapsed-1440");

    await page.reload();
    await expect(sidebar.getByRole("button", { name: "Account sidebar" })).toHaveAttribute("aria-expanded", "false", { timeout: 60_000 });
    await sidebar.getByRole("button", { name: "Account sidebar" }).click();
    await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(264);
    expect(await page.evaluate(() => localStorage.getItem("sheltuh:account-sidebar"))).toBe("expanded");
  });

  test("the sidebar's avatar is the member's photo, as the header's: a 48px rounded square (radius 8)", async ({ page }) => {
    await signedIn(page, { avatar: true });
    await page.goto("/saved");
    const sidebar = page.locator("[data-account-sidebar]");
    await expect(sidebar.getByText("@latte", { exact: true })).toBeVisible({ timeout: 60_000 });
    const photo = sidebar.locator("[data-account-avatar] img[data-member-photo]");
    const loaded = () => photo.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0);
    const looks = () =>
      photo.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return [Math.round(box.width), Math.round(box.height), getComputedStyle(el).borderRadius, getComputedStyle(el).objectFit];
      });
    await expect.poll(loaded).toBe(true);
    expect(await looks()).toEqual([48, 48, "8px", "cover"]);
    await expect(sidebar.locator("[data-account-avatar]")).toHaveText("");
    // The header's avatar shows the same photo.
    await expect(page.locator("header img[data-member-photo]").first()).toBeVisible();
    await expect(sidebar.getByText("Latte", { exact: true })).toBeVisible();
  });

  test("Profile: its own page in the frame, the current place; the public profile once members can open it", async ({ page }) => {
    await signedIn(page, { profileVisible: true });
    await page.goto("/profile");
    const nav = page.locator("[data-account-sidebar]").getByRole("navigation", { name: "Account" });
    const profile = nav.getByRole("link", { name: "Profile" });
    // The link goes to the member page, so /profile is its location, not its page.
    await expect(profile).toHaveAttribute("aria-current", "location", { timeout: 60_000 });
    await expect(profile).toHaveAttribute("href", "/members/p1");
    await expect(page.getByRole("heading", { level: 1, name: "Your profile" })).toBeVisible();
    await expect(page.getByRole("form", { name: "Your profile" }).getByLabel("Display name")).toHaveValue("Latte");
    await expect(page.getByRole("link", { name: "See your public profile" })).toHaveAttribute("href", "/members/p1");
    // The head keeps to the card's column, so the link sits over the card's right edge.
    const linkBox = await page.getByRole("link", { name: "See your public profile" }).boundingBox();
    const cardBox = await page.getByRole("region", { name: "Your profile" }).boundingBox();
    expect(Math.round((linkBox?.x ?? 0) + (linkBox?.width ?? 0))).toBe(Math.round((cardBox?.x ?? 0) + (cardBox?.width ?? 0)));
    await noSidewaysScroll(page);
    await shot(page, "account-shell-profile-1440");
  });
});

test.describe("account area at 768px", () => {
  test.use({ viewport: { width: 768, height: 1024 } });

  test("the tabs row instead of the sidebar; Messages' list beside the thread, which scrolls inside its panel", async ({ page }) => {
    await signedIn(page);
    await page.goto("/messages/c1");
    const tabs = page.locator("[data-account-tabs]");
    const current = tabs.getByRole("link", { name: /^Messages\s*, 3 unread$/ });
    await expect(current).toHaveAttribute("aria-current", "page", { timeout: 60_000 });
    await expect(page.locator("[data-account-sidebar]")).toBeHidden();
    expect(await current.evaluate((el) => getComputedStyle(el).borderBottomWidth)).toBe("2px");

    const list = page.getByRole("list", { name: "Conversations" });
    await expect(list.getByRole("link", { name: /Here & Now Collective/ })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { level: 1, name: "Here & Now Collective" })).toBeVisible();
    const listBox = await list.boundingBox();
    const threadBox = await page.getByRole("list", { name: "Messages with Here & Now Collective" }).boundingBox();
    expect(threadBox?.x).toBeGreaterThan((listBox?.x ?? 0) + (listBox?.width ?? 0));

    await list.getByRole("link", { name: /High Note/ }).click();
    await expect(page).toHaveURL(/\/messages\/c2$/);
    await expect(page.getByRole("heading", { level: 1, name: "High Note" })).toBeVisible();
    await expect(list.getByRole("link", { name: /High Note/ })).toHaveAttribute("aria-current", "page");
    // Side by side, the list is the way back.
    await expect(page.locator("#main").getByRole("link", { name: "All messages" })).toBeHidden();
    await noSidewaysScroll(page);
    await shot(page, "account-shell-messages-768");
  });
});

test.describe("account area at 390px", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("all five tabs fit (44px tall), and scroll sideways when narrower, the page never does; Settings is one column", async ({ page }) => {
    await signedIn(page);
    await page.goto("/account");
    const tabs = page.locator("[data-account-tabs]");
    await expect(tabs.getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page", { timeout: 60_000 });
    const row = tabs.locator("ul");
    const widths = () => row.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    // With all three counts showing.
    await expect(tabs.locator("[data-account-count]")).toHaveCount(3);
    const phone = await widths();
    expect(phone.scroll).toBe(phone.client);
    // With room to spare: other browsers draw the same words a few pixels wider.
    const gaps = await tabs.getByRole("link").evaluateAll((links) => {
      const boxes = links.map((link) => link.getBoundingClientRect());
      return boxes.slice(1).map((box, i) => box.left - boxes[i].right);
    });
    expect(Math.min(...gaps)).toBeGreaterThan(7);
    await page.setViewportSize({ width: 320, height: 844 });
    const narrow = await widths();
    expect(narrow.scroll).toBeGreaterThan(narrow.client);
    for (const link of await tabs.getByRole("link").all()) {
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    // Narrower, the row starts with the current tab in view.
    await page.reload();
    await expect(tabs.locator("[data-account-count]")).toHaveCount(3);
    await expect(tabs.getByRole("link", { name: "Settings" })).toBeInViewport({ ratio: 1 });
    await noSidewaysScroll(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("region", { name: "Sign-in" }).getByRole("button", { name: "Sign out" })).toBeVisible();
    await noSidewaysScroll(page);
    await shot(page, "account-shell-settings-390");
  });

  test("Profile in the tabs goes to /profile (not back to Settings), where it's the current tab", async ({ page }) => {
    await signedIn(page);
    await page.goto("/account");
    const tabs = page.locator("[data-account-tabs]");
    await expect(tabs.getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page", { timeout: 60_000 });
    await tabs.getByRole("link", { name: "Profile" }).tap();
    await expect(page).toHaveURL(/\/profile$/);
    await expect(page.getByRole("heading", { level: 1, name: "Your profile" })).toBeVisible();
    await expect(tabs.getByRole("link", { name: "Profile" })).toHaveAttribute("aria-current", "page");
    await expect(tabs.locator("[aria-current]")).toHaveCount(1);
    await expect(page.getByRole("form", { name: "Your profile" }).getByLabel("Display name")).toHaveValue("Latte");
    // Hidden from members: nothing public to see yet, and Settings' other cards stay on Settings.
    await expect(page.getByRole("link", { name: "See your public profile" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Sign-in" })).toHaveCount(0);
    await noSidewaysScroll(page);
    await shot(page, "account-shell-profile-390");
  });

  test("a visible profile on /profile: Profile is the location (it links to the member page), one public-profile link", async ({
    page,
  }) => {
    await signedIn(page, { profileVisible: true });
    await page.goto("/profile");
    const tabs = page.locator("[data-account-tabs]");
    const profile = tabs.getByRole("link", { name: "Profile" });
    await expect(profile).toHaveAttribute("aria-current", "location", { timeout: 60_000 });
    await expect(profile).toHaveAttribute("href", "/members/p1");
    const publicLink = page.getByRole("link", { name: "See your public profile" });
    await expect(publicLink).toHaveAttribute("href", "/members/p1");
    expect((await publicLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await noSidewaysScroll(page);
    await shot(page, "account-shell-profile-visible-390");
  });
});

for (const width of [390, 320]) {
  test.describe(`a conversation at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: true });

    test("one at a time: the list, then only the conversation, and All messages back to its row", async ({ page }) => {
      await signedIn(page);
      await page.goto("/messages");
      const list = page.getByRole("list", { name: "Conversations" });
      const back = page.locator("#main").getByRole("link", { name: "All messages" });
      const title = page.getByRole("heading", { level: 1, name: "Messages" });
      const row = list.getByRole("link", { name: /High Note/ });
      await expect(row).toBeVisible({ timeout: 60_000 });
      await expect(back).toHaveCount(0);

      // By keyboard: focus goes with the person, both ways.
      await row.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/messages\/c2$/, { timeout: 30_000 });
      const name = page.getByRole("heading", { level: 1, name: "High Note" });
      await expect(name).toBeVisible();
      await expect(list).toBeHidden();
      await expect(page.getByText("Chat with people going to the same events.")).toBeHidden();
      await expect(page.locator("#main h1:visible")).toHaveCount(1);
      await expect(back).toBeFocused();
      expect((await back.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      // The conversation starts right under it, on the first screen, with the composer.
      await expect(name).toBeInViewport();
      await expect(page.getByRole("button", { name: "Send" })).toBeInViewport();
      // The tabs' unread count is still there.
      await expect(page.locator("[data-account-tabs]").getByRole("link", { name: /^Messages\s*, 3 unread$/ })).toBeVisible();
      await noSidewaysScroll(page);

      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/messages$/, { timeout: 30_000 });
      await expect(title).toBeVisible();
      await expect(row).toBeFocused();
      await expect(back).toHaveCount(0);
      await noSidewaysScroll(page);

      // The browser's own Back and Forward too.
      await page.goBack();
      await expect(name).toBeVisible();
      await expect(list).toBeHidden();
      await page.goForward();
      await expect(row).toBeVisible();
      await shot(page, `account-shell-messages-${width}`);
    });

    test("opened from a link: only the conversation, focus left alone, and All messages shows the list", async ({ page }) => {
      await signedIn(page);
      await page.goto("/messages/c1");
      await expect(page.getByRole("heading", { level: 1, name: "Here & Now Collective" })).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole("list", { name: "Conversations" })).toBeHidden();
      const back = page.locator("#main").getByRole("link", { name: "All messages" });
      await expect(back).not.toBeFocused();
      await noSidewaysScroll(page);
      await back.tap();
      await expect(page.getByRole("heading", { level: 1, name: "Messages" })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("list", { name: "Conversations" }).getByRole("link")).toHaveCount(3);
    });
  });
}
