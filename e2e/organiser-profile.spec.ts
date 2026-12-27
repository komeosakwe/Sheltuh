import { expect, test, type Locator, type Page } from "@playwright/test";
import type { PublicOrganiserProfile } from "@/lib/api/types";

/**
 * The organiser profile's layout in a real browser (live mode, every /api/*
 * request answered here): as the owner drew it (Dec 2026), the cover from
 * edge to edge under the back link, the picture over its bottom edge with the
 * name in Bootzy beside it, the tags, the bio, then Follow and Share on one
 * row; the links in order, the loading layout in the same place, and no
 * sideways scroll at any width (docs/design/organiser-profile.md).
 * Screenshots go to E2E_SCREENSHOT_DIR when it's set.
 */

const SHOTS = process.env.E2E_SCREENSHOT_DIR;
const ORG = "8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11";
// A flat 7:2 picture at the stored size, served as the cover (a 1×1 image under a 1120w srcset descriptor
// has a natural width of 0, which reads as a failed image).
const COVER_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="2240" height="640"><rect width="2240" height="640" fill="#4a6670"/><circle cx="1120" cy="320" r="200" fill="#d9c9a8"/></svg>';
// A 1×1 PNG, served as the logo.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const PROFILE: PublicOrganiserProfile = {
  organiserId: ORG,
  displayName: "Northside Noise & Friends Collective",
  description: "Loud nights in small rooms.\nAll ages where we can.",
  categories: ["live-music"],
  profileTags: ["live-music", "dj-club-nights", "poetry-spoken-word"],
  customTags: ["Late-night warehouse", "Queer joy"],
  websiteUrl: "https://northside.example",
  socialLinks: {
    instagram: "https://www.instagram.com/northside.noise/",
    soundcloud: "https://soundcloud.com/northside-noise",
  },
  memberSince: "2026-03",
  featuredVideo: null,
  followerCount: 1240,
  eventCount: 12,
  logoUrl: `/api/organisers/${ORG}/logo?v=1`,
  coverUrl: `/api/organisers/${ORG}/cover?v=1`,
  coverSmallUrl: `/api/organisers/${ORG}/cover?size=small&v=1`,
  upcomingEvents: [],
  recentEvents: [],
};

async function mockApi(page: Page, profile: PublicOrganiserProfile) {
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === `/api/organisers/${ORG}/profile`) return route.fulfill({ json: profile });
    if (path === `/api/organisers/${ORG}/logo`) return route.fulfill({ contentType: "image/png", body: PNG });
    if (path === `/api/organisers/${ORG}/cover`) return route.fulfill({ contentType: "image/svg+xml", body: COVER_SVG });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/** A locator's box, which must be there. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`no box for ${locator}`);
  return { ...box, right: box.x + box.width, bottom: box.y + box.height };
}

/** The picture's size, and how much of it is over the cover, at each width (docs/design/organiser-profile.md §3). */
const PICTURE: Record<number, { size: number; over: number; margin: number }> = {
  320: { size: 80, over: 28, margin: 16 },
  390: { size: 80, over: 28, margin: 16 },
  768: { size: 128, over: 48, margin: 32 },
  1024: { size: 128, over: 48, margin: 32 },
  1440: { size: 160, over: 64, margin: 64 },
};

for (const width of [320, 390, 768, 1024, 1440]) {
  test.describe(`organiser profile at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("full-width cover, the picture over its edge with the name beside it, tags, bio, Follow and Share on one row, links in order", async ({
      page,
    }) => {
      await mockApi(page, PROFILE);
      await page.goto(`/organisers/${ORG}`);
      const heading = page.getByRole("heading", { level: 1, name: PROFILE.displayName });
      await expect(heading).toBeVisible({ timeout: 30_000 });

      // The cover: edge to edge, directly under the back link, 7:2 up to 360px tall, square-cornered, decorative.
      const cover = page.locator("[data-organiser-cover]");
      const coverBox = await boxOf(cover);
      const backBox = await boxOf(page.locator("main").getByRole("link", { name: "All events", exact: true }).first());
      expect(coverBox.x).toBe(0);
      expect(coverBox.width).toBe(width);
      expect(Math.abs(coverBox.height - Math.min(360, width / 3.5))).toBeLessThan(1);
      expect(coverBox.y - backBox.bottom).toBeGreaterThanOrEqual(0);
      expect(coverBox.y - backBox.bottom).toBeLessThanOrEqual(8);
      expect(backBox.height).toBeGreaterThanOrEqual(44);
      await expect(cover).toHaveCSS("border-radius", "0px");
      await expect(cover.locator("img")).toHaveAttribute("alt", "");

      // The picture: at the left margin, over the cover's bottom edge.
      const { size, over, margin } = PICTURE[width];
      const picture = await boxOf(page.locator("[data-organiser-logo]"));
      expect(picture.x).toBe(margin);
      expect(picture.width).toBe(size);
      expect(picture.height).toBe(size);
      expect(Math.abs(coverBox.bottom - picture.y - over)).toBeLessThan(1);

      // Beside it, all below the cover: the strap, the name in Bootzy as typed, the facts.
      const strap = await boxOf(page.locator("main header").getByText("Organiser", { exact: true }));
      const name = await boxOf(heading);
      const facts = await boxOf(page.getByText("Joined Mar 2026"));
      expect(strap.y).toBeGreaterThanOrEqual(coverBox.bottom);
      expect(name.y).toBeGreaterThanOrEqual(strap.bottom);
      expect(facts.y).toBeGreaterThanOrEqual(name.bottom - 1);
      for (const box of [strap, name, facts]) expect(box.x).toBeGreaterThanOrEqual(picture.right + 16);
      expect(name.right).toBeLessThanOrEqual(width - margin);
      const type = await heading.evaluate((h1) => {
        const style = getComputedStyle(h1);
        return {
          face: style.fontFamily.split(",")[0].replace(/["']/g, "").toLowerCase(),
          weight: style.fontWeight,
          transform: style.textTransform,
          tracking: parseFloat(style.letterSpacing) / parseFloat(style.fontSize),
          overflow: h1.scrollWidth - h1.clientWidth,
        };
      });
      expect(type).toMatchObject({ face: "bootzy", weight: "400", transform: "none", overflow: 0 });
      expect(type.tracking).toBeCloseTo(0.02, 3);
      await expect(page.getByText("1,240 followers")).toBeVisible();
      await expect(page.getByText("12 events")).toBeVisible();

      // The tags, back at the left margin and inside the page, then the bio.
      const list = page.getByRole("list", { name: "Categories" });
      const chips = list.getByRole("listitem");
      await expect(chips).toHaveText([
        "Live music",
        "DJ & club nights",
        "Poetry & spoken word",
        "Late-night warehouse",
        "Queer joy",
      ]);
      for (const box of await Promise.all((await chips.all()).map((chip) => boxOf(chip)))) {
        expect(box.x).toBeGreaterThanOrEqual(margin);
        expect(box.right).toBeLessThanOrEqual(width - margin);
      }
      const tags = await boxOf(list);
      expect(tags.x).toBe(margin);
      expect(tags.y).toBeGreaterThanOrEqual(Math.max(picture.bottom, facts.bottom));
      const bio = await boxOf(page.getByText(/Loud nights in small rooms/));
      expect(bio.y).toBeGreaterThanOrEqual(tags.bottom);

      // Signed out: "Sign in to follow", orange, taking what Share leaves of the row (up to 448px), 44px or taller.
      const follow = page.getByRole("link", { name: "Sign in to follow" });
      const share = page.getByRole("button", { name: `Share ${PROFILE.displayName}` });
      await expect(follow).toBeVisible();
      await expect(follow).toHaveCSS("background-color", "rgb(255, 72, 0)");
      const followBox = await boxOf(follow);
      const shareBox = await boxOf(share);
      expect(followBox.y).toBeGreaterThanOrEqual(bio.bottom);
      expect(Math.abs(followBox.y - shareBox.y)).toBeLessThan(1);
      expect(followBox.x).toBe(margin);
      expect(Math.abs(shareBox.x - followBox.right - 8)).toBeLessThan(1);
      expect(Math.abs(shareBox.right - margin - Math.min(448, width - 2 * margin))).toBeLessThan(1);
      for (const box of [followBox, shareBox]) expect(box.height).toBeGreaterThanOrEqual(44);
      expect(Math.abs(followBox.height - shareBox.height)).toBeLessThan(1);

      // Instagram first, the website last.
      const links = page.getByRole("region", { name: "Links" }).getByRole("link");
      await expect(links).toHaveCount(3);
      await expect(links.nth(0)).toHaveAccessibleName(/^Instagram/);
      await expect(links.nth(2)).toHaveAccessibleName(/^Website/);

      await expect(page.getByRole("link", { name: "Report this organiser" })).toHaveAttribute("href", /^mailto:/);
      await noSidewaysScroll(page);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/organiser-profile-${width}.png`, fullPage: true });
    });

    test("a very long name, in many words or one, wraps beside the picture, below the cover", async ({ page }) => {
      for (const displayName of [
        "The Northside Experimental Noise, Sound Art & Community Radio Collective of Greater Melbourne and Surrounding Suburbs Co",
        "W".repeat(120),
      ]) {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await mockApi(page, { ...PROFILE, displayName });
        await page.goto(`/organisers/${ORG}`);
        const heading = page.getByRole("heading", { level: 1, name: displayName });
        await expect(heading).toBeVisible({ timeout: 30_000 });
        const name = await boxOf(heading);
        const cover = await boxOf(page.locator("[data-organiser-cover]"));
        const picture = await boxOf(page.locator("[data-organiser-logo]"));
        const tags = await boxOf(page.getByRole("list", { name: "Categories" }));
        expect(name.y).toBeGreaterThanOrEqual(cover.bottom);
        expect(name.x).toBeGreaterThanOrEqual(picture.right + 16);
        expect(await heading.evaluate((h1) => h1.scrollWidth - h1.clientWidth)).toBeLessThanOrEqual(0);
        expect(tags.y).toBeGreaterThanOrEqual(name.bottom);
        await noSidewaysScroll(page);
      }
    });

    test("nothing in the header moves when the profile replaces its loading layout", async ({ page }) => {
      // One line of each, as the loading layout holds a place for.
      const oneLine: Partial<PublicOrganiserProfile> = { displayName: "RIYAN", profileTags: ["live-music"], customTags: [], description: "Artist", followerCount: null };
      await mockApi(page, { ...PROFILE, ...oneLine });
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(`**/api/organisers/${ORG}/profile`, async (route) => {
        await held;
        await route.fallback();
      });
      await page.goto(`/organisers/${ORG}`);
      const boxes = async () => ({
        cover: await boxOf(page.locator("[data-organiser-cover]")),
        picture: await boxOf(page.locator("[data-organiser-logo-slot]")),
        name: await boxOf(page.locator("main .host-name")),
        strap: await boxOf(page.locator("main header").getByText("Organiser", { exact: true })),
      });
      const placeholder = page.locator("[data-follow-placeholder]");
      await expect(placeholder).toBeVisible({ timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      // A keyboard user already on the back link stays on it.
      const back = page.locator("main").getByRole("link", { name: "All events", exact: true }).first();
      await back.focus();
      const before = await boxes();
      const beforeFollow = await boxOf(placeholder);
      release();
      const follow = page.getByRole("link", { name: "Sign in to follow" });
      await expect(follow).toBeVisible();
      await expect(back).toBeFocused();
      const after = await boxes();
      for (const part of ["cover", "picture", "name", "strap"] as const) {
        for (const edge of ["x", "y", "bottom"] as const) {
          expect(Math.abs(after[part][edge] - before[part][edge]), `${part} ${edge}`).toBeLessThan(1);
        }
      }
      const afterFollow = await boxOf(follow);
      for (const edge of ["x", "y", "right", "bottom"] as const) {
        expect(Math.abs(afterFollow[edge] - beforeFollow[edge]), `follow ${edge}`).toBeLessThan(1);
      }
    });
  });
}

test.describe("organiser profile at 390px: what's missing, large text and Following", () => {
  test.use({ viewport: { width: 390, height: 900 } });

  test("without a cover, or with one that fails: a brand pattern in the same strip, everything in the same place", async ({ page }) => {
    const places: number[][] = [];
    for (const state of ["cover", "none", "fails"]) {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await mockApi(page, state === "none" ? { ...PROFILE, coverUrl: undefined, coverSmallUrl: undefined } : PROFILE);
      if (state === "fails") {
        await page.route(`**/api/organisers/${ORG}/cover*`, (route) => route.fulfill({ status: 404, body: "" }));
      }
      await page.goto(`/organisers/${ORG}`);
      const heading = page.getByRole("heading", { level: 1, name: PROFILE.displayName });
      await expect(heading).toBeVisible({ timeout: 30_000 });
      const cover = page.locator("[data-organiser-cover]");
      await expect(cover.locator("img")).toHaveCount(state === "cover" ? 1 : 0);
      await expect(cover.locator("svg")).toHaveCount(state === "cover" ? 0 : 1);
      const [c, h] = [await boxOf(cover), await boxOf(heading)];
      places.push([c.x, c.y, c.width, c.height, h.x, h.y].map(Math.round));
      await noSidewaysScroll(page);
    }
    expect(places[1]).toEqual(places[0]);
    expect(places[2]).toEqual(places[0]);
  });

  test("at 200% text the name goes under the picture, full width, and nothing overflows", async ({ page }) => {
    await mockApi(page, PROFILE);
    await page.goto(`/organisers/${ORG}`);
    const heading = page.getByRole("heading", { level: 1, name: PROFILE.displayName });
    await expect(heading).toBeVisible({ timeout: 30_000 });
    await page.addStyleTag({ content: "html { font-size: 200%; }" });
    const picture = await boxOf(page.locator("[data-organiser-logo]"));
    const name = await boxOf(heading);
    expect(name.y).toBeGreaterThanOrEqual(picture.bottom);
    expect(name.width).toBeGreaterThan(300);
    expect(await heading.evaluate((h1) => h1.scrollWidth - h1.clientWidth)).toBeLessThanOrEqual(0);
    await noSidewaysScroll(page);
  });

  test("an email choice that doesn't save says so inside the open panel, on top of the page, with Sign in to press", async ({ page }) => {
    await signedInAsOwner(page);
    await mockApi(page, PROFILE);
    await page.route(`**/api/organisers/${ORG}/follow`, (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ json: { following: true, notifyNewEvents: false } })
        : route.fulfill({ status: 401, json: { error: "Unauthorized" } }),
    );
    await page.goto(`/organisers/${ORG}`);
    const following = page.getByRole("button", { name: `Following ${PROFILE.displayName}` });
    await following.click({ timeout: 30_000 });
    const panel = page.getByRole("group", { name: `Following ${PROFILE.displayName}` });
    await panel.getByRole("checkbox").click();
    const signIn = panel.getByRole("alert").getByRole("link", { name: "Sign in" });
    await expect(panel).toBeInViewport({ ratio: 1 });
    // A trial click checks it's on top at that point.
    await signIn.click({ trial: true });
    await noSidewaysScroll(page);
    // Closed, it's under the row.
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await page.getByRole("alert").getByRole("link", { name: "Sign in" }).click({ trial: true });
  });

  test("Following: light grey, opens the email choice and Unfollow from the keyboard, inside the screen", async ({ page }) => {
    await signedInAsOwner(page);
    await mockApi(page, PROFILE);
    await page.route(`**/api/organisers/${ORG}/follow`, (route) =>
      route.fulfill({ json: { following: true, notifyNewEvents: false } }),
    );
    await page.goto(`/organisers/${ORG}`);
    const following = page.getByRole("button", { name: `Following ${PROFILE.displayName}` });
    await expect(following).toBeVisible({ timeout: 30_000 });
    await expect(following).toHaveCSS("background-color", "rgb(229, 227, 222)");
    const share = page.getByRole("button", { name: `Share ${PROFILE.displayName}` });
    const [followingBox, shareBox] = [await boxOf(following), await boxOf(share)];
    expect(Math.abs(followingBox.y - shareBox.y)).toBeLessThan(1);
    expect(Math.abs(shareBox.right - 374)).toBeLessThan(1);

    await following.focus();
    await page.keyboard.press("Enter");
    const panel = page.getByRole("group", { name: `Following ${PROFILE.displayName}` });
    await expect(panel).toBeInViewport({ ratio: 1 });
    const panelBox = await boxOf(panel);
    expect(panelBox.x).toBeGreaterThanOrEqual(16);
    expect(panelBox.right).toBeLessThanOrEqual(374.5);
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("checkbox", { name: "Email me when they announce a new event" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("button", { name: "Unfollow" })).toBeFocused();
    expect((await boxOf(panel.getByRole("button", { name: "Unfollow" }))).height).toBeGreaterThanOrEqual(44);
    // Tabbing on closes it and goes to Share.
    await page.keyboard.press("Tab");
    await expect(share).toBeFocused();
    await expect(panel).toHaveCount(0);
    await noSidewaysScroll(page);
  });
});

/** Signed in as the profile's own organiser (approved, no logo yet), with a stored test session. */
async function signedInAsOwner(page: Page) {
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
      email_confirmed_at: new Date(now - 300 * 86_400_000).toISOString(),
      app_metadata: { provider: "email" },
      user_metadata: {},
      created_at: new Date(now - 300 * 86_400_000).toISOString(),
    },
  };
  // The storage key supabase-js derives from the placeholder URL (http://127.0.0.1:…/supabase-mock).
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
}

for (const width of [1024, 1440]) {
  test.describe(`organiser profile links column at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    const CASES: { name: string; profile: Partial<PublicOrganiserProfile>; owner?: boolean; logoFails?: boolean; picture: "logo" | "initials" | "prompt" }[] = [
      { name: "cover and a logo", profile: {}, picture: "logo" },
      { name: "cover, a logo that fails to load: initials", profile: {}, logoFails: true, picture: "initials" },
      { name: "cover, no logo, the owner sees Add logo", profile: { logoUrl: undefined }, owner: true, picture: "prompt" },
      { name: "cover, no logo, anyone else: initials", profile: { logoUrl: undefined }, picture: "initials" },
      { name: "no cover, a logo", profile: { coverUrl: undefined, coverSmallUrl: undefined }, picture: "logo" },
      {
        name: "no cover, no logo",
        profile: { coverUrl: undefined, coverSmallUrl: undefined, logoUrl: undefined },
        picture: "initials",
      },
    ];

    for (const c of CASES) {
      test(`${c.name}: level with the strap, at the right margin`, async ({ page }) => {
        if (c.owner) await signedInAsOwner(page);
        await mockApi(page, { ...PROFILE, ...c.profile });
        // Registered after mockApi, so these are tried first.
        if (c.logoFails) {
          await page.route(`**/api/organisers/${ORG}/logo*`, (route) => route.fulfill({ status: 404, body: "" }));
        }
        if (c.owner) {
          await page.route("**/api/organisers/me", (route) =>
            route.fulfill({
              json: {
                ownerUserId: "u1",
                organiserId: ORG,
                displayName: PROFILE.displayName,
                contactEmail: "hello@northside.example",
                description: "",
                categories: ["live-music"],
                status: "approved",
                createdAt: "2026-03-01T00:00:00.000Z",
                updatedAt: "2026-03-01T00:00:00.000Z",
              },
            }),
          );
        }
        await page.goto(`/organisers/${ORG}`);
        await expect(page.getByRole("heading", { level: 1, name: PROFILE.displayName })).toBeVisible({ timeout: 30_000 });
        const slot = page.locator("[data-organiser-logo-slot]");
        if (c.picture === "prompt") await expect(slot.getByRole("link", { name: "Add logo" })).toBeVisible();
        if (c.picture === "initials") await expect(slot).toHaveText("NC");
        if (c.picture === "logo") await expect(slot.locator("img")).toHaveCount(1);
        // The same box whatever it holds.
        const size = PICTURE[width].size;
        await expect(slot.locator("> *")).toHaveCount(1);
        const held = await boxOf(slot.locator("> *"));
        expect([held.width, held.height]).toEqual([size, size]);

        const links = await boxOf(page.getByRole("heading", { level: 2, name: "Links" }));
        const strap = await boxOf(page.locator("main header").getByText("Organiser", { exact: true }));
        expect(Math.abs(links.y - strap.y)).toBeLessThan(1.5);
        const column = await boxOf(page.getByRole("region", { name: "Links" }));
        expect(Math.abs(column.right - (width - PICTURE[width].margin))).toBeLessThan(1);
        await noSidewaysScroll(page);
      });
    }
  });
}
