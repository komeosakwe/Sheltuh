import { expect, test, type Page } from "@playwright/test";
import type { AdminSummary } from "@/lib/api/types";

/**
 * The desktop header (Latte's final 1203 homepage frames, "Header · 64"; black in both themes, an ink section like the
 * footer, the owner's call of 22 Nov 2026) is one 64px row at every desktop width, in Light and Dark (its rule drawn
 * inside it), whoever is signed in: signed out, Sign in and the For organisers button; signed in, For organisers, the
 * outlined Messages button with its count and the round avatar (Latte's 1201 frames; plus Admin and its badge for
 * admins), with the header search between
 * the places and the account area (the compact white bar from 1280px, a 40px button at 1024–1279px) and no sideways
 * scroll. Live mode, with a stored test session (the Supabase URL is a local placeholder) and every /api/* request
 * answered here.
 */

const DAY = 86_400_000;
const now = Date.now();

const SUMMARY: AdminSummary = {
  reportsOpen: { count: 2, oldestAt: new Date(now - 3 * DAY).toISOString() },
  eventsPending: { count: 2, soonestStartsAt: new Date(now + DAY).toISOString(), startingSoon: 1, startingSoonHours: 72 },
  organisersPending: { count: 1, oldestAt: new Date(now - DAY).toISOString() },
  emailsFailed: { count: 0 },
  emailsRetrying: { count: 1 },
  doorEvents: { count: 1, windowHours: 24 },
};

type Who = "signed-out" | "member" | "admin";

/** The account link that shows once the header's auth state has settled (with its badge when signed in). */
const READY: Record<Who, RegExp> = {
  "signed-out": /^Sign in$/,
  member: /^Messages\s*, 12 unread$/,
  admin: /^Admin\s*, 5 waiting$/,
};

async function as(page: Page, who: Who) {
  if (who !== "signed-out") {
    const session = {
      access_token: "e2e.token.x",
      token_type: "bearer",
      expires_in: 31_536_000,
      expires_at: Math.floor(now / 1000) + 31_536_000,
      refresh_token: "r",
      user: {
        id: `u-${who}`,
        aud: "authenticated",
        role: "authenticated",
        email: `${who}@sheltuh.example`,
        email_confirmed_at: new Date(now - 300 * DAY).toISOString(),
        app_metadata: who === "admin" ? { provider: "email", role: "admin" } : { provider: "email" },
        user_metadata: {},
        created_at: new Date(now - 300 * DAY).toISOString(),
      },
    };
    await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  }
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/admin/summary") return route.fulfill({ json: SUMMARY });
    if (path === "/api/events") return route.fulfill({ json: { items: [], nextCursor: undefined } });
    if (path === "/api/events/trending") return route.fulfill({ json: { items: [] } });
    // A two-digit unread count: the widest Messages link a member's row has to fit.
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 12 } });
    if (path === "/api/profiles/me") return route.fulfill({ json: { displayName: "Sam", suspended: false } });
    if (path.startsWith("/api/favourites")) return route.fulfill({ json: { items: [], ids: [] } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

/** The header on /events once its account links (and badges) have settled. */
async function measure(page: Page, who: Who) {
  await page.goto("/events");
  const header = page.locator("header").first();
  await expect(header.getByRole("link", { name: READY[who] }).first()).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
  const box = await header.boundingBox();
  const primary = page.getByRole("navigation", { name: "Primary" });
  // Every visible control in the row, as [top, bottom, right] (one row: they all sit inside the header).
  const controls = await primary.locator("a").evaluateAll((links) =>
    links
      // The search's own (its closed location panel's Privacy link) aren't the row's.
      .filter((link) => !link.closest("[role='search']"))
      .map((link) => link.getBoundingClientRect())
      .filter((r) => r.width > 0)
      .map((r) => ({ top: Math.round(r.top), bottom: Math.round(r.bottom), right: Math.round(r.right), height: Math.round(r.height) })),
  );
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  return { height: Math.round(box?.height ?? 0), controls, overflow };
}

/** The header search: from 1280px the compact white bar (at most 560 × 44, centred); at 1024–1279px a 40px button. */
async function expectHeaderSearch(page: Page, width: number) {
  const search = page.locator("header").getByRole("search", { name: "Search events" });
  await expect(search).toHaveCount(1);
  const bar = search.locator("[data-search-bar]");
  const trigger = search.getByRole("button", { name: "Search events" });
  if (width >= 1280) {
    await expect(bar).toBeVisible();
    await expect(trigger).toBeHidden();
    const box = await bar.boundingBox();
    expect(Math.round(box?.height ?? 0)).toBe(44);
    expect(box?.width ?? Infinity).toBeLessThanOrEqual(560);
    expect(box && box.y >= 0 && box.y + box.height <= 64).toBe(true);
  } else {
    await expect(bar).toBeHidden();
    await expect(trigger).toBeVisible();
    const box = await trigger.boundingBox();
    expect([Math.round(box?.width ?? 0), Math.round(box?.height ?? 0)]).toEqual([40, 40]);
  }
}

for (const width of [1024, 1280, 1440, 1920]) {
  for (const theme of ["light", "dark"] as const) {
    test.describe(`desktop header at ${width}px in ${theme === "light" ? "Light" : "Dark"}`, () => {
      test.use({ viewport: { width, height: 900 } });

      test("is one 64px row, as tall signed in (member, admin with badge) as signed out, with the header search", async ({ page }) => {
        const themed = async (p: Page) => {
          if (theme === "dark") await p.addInitScript(() => localStorage.setItem("sheltuh:theme", "dark"));
        };
        await themed(page);
        await as(page, "signed-out");
        const signedOut = await measure(page, "signed-out");
        // --header-h (app/globals.css) is 64px at every width; in both themes its rule is drawn inside the header.
        expect(signedOut.height).toBe(64);
        expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--header-h").trim())).toBe("4rem");
        expect(signedOut.overflow).toBeLessThanOrEqual(0);
        await expectHeaderSearch(page, width);

        for (const who of ["member", "admin"] as const) {
          const signedInPage = await page.context().newPage();
          await themed(signedInPage);
          await as(signedInPage, who);
          const result = await measure(signedInPage, who);
          expect(result.height, `${who}: ${JSON.stringify(result)}`).toBe(signedOut.height);
          expect(result.overflow, who).toBeLessThanOrEqual(0);
          // One row: every control inside the bar, 32px or taller (Messages and For organisers are 40), and none past the right edge.
          for (const control of result.controls) {
            expect(control.top, `${who}: ${JSON.stringify(control)}`).toBeGreaterThanOrEqual(0);
            expect(control.bottom, `${who}: ${JSON.stringify(control)}`).toBeLessThanOrEqual(64);
            expect(control.height, who).toBeGreaterThanOrEqual(32);
            expect(control.right, who).toBeLessThanOrEqual(width);
          }
          await expectHeaderSearch(signedInPage, width);
          // No heart on the desktop row: Saved is on /account (and in the phone menu).
          await expect(signedInPage.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Saved" })).toHaveCount(0);
          // The avatar (Latte's 1201 frames): a 40px circle with the member's photo (here none: the cream placeholder
          // circle), no initial, no caret and no fill of its own, in both themes.
          const avatar = signedInPage.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "Account" });
          await expect(avatar).toBeVisible();
          const avatarBox = await avatar.boundingBox();
          expect([Math.round(avatarBox?.width ?? 0), Math.round(avatarBox?.height ?? 0)]).toEqual([40, 40]);
          expect(avatarBox && avatarBox.y >= 0 && avatarBox.y + avatarBox.height <= 64, who).toBe(true);
          expect(Math.round((avatarBox?.x ?? 0) + (avatarBox?.width ?? 0)), who).toBeLessThanOrEqual(width);
          // Round (a radius of at least half its 40px), transparent, and holding only the decorative circle.
          expect(
            await avatar.evaluate((el) => [getComputedStyle(el).backgroundColor, parseFloat(getComputedStyle(el).borderTopLeftRadius) >= 20, el.textContent, el.querySelectorAll("svg").length]),
            who,
          ).toEqual(["rgba(0, 0, 0, 0)", true, "", 0]);
          expect(
            await avatar.locator("[data-avatar-placeholder]").evaluate((el) => {
              const style = getComputedStyle(el);
              return [style.backgroundColor, parseFloat(style.borderTopLeftRadius) >= 20, Math.round(el.getBoundingClientRect().width)];
            }),
            who,
          ).toEqual(["rgb(255, 250, 231)", true, 40]);
          await signedInPage.close();
        }
      });
    });
  }
}

// The 1203 frames' 16px Medium nav labels; the header no longer tightens once the page has scrolled: 64px throughout.
for (const width of [1024, 1440]) {
  test.describe(`desktop header at ${width}px, scrolled`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("stays 64px and sticky when scrolled; the nav is 16px Medium", async ({ page }) => {
      await as(page, "signed-out");
      await measure(page, "signed-out");
      const header = page.locator("header").first();
      const discover = page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Discover" });
      expect(await discover.evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).fontWeight])).toEqual(["16px", "500"]);
      // Room to scroll, whatever the mocked page holds.
      await page.evaluate(() => document.querySelector("main")?.style.setProperty("min-height", "300vh"));
      await page.evaluate(() => window.scrollTo(0, 400));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(400);
      await expect(header).not.toHaveAttribute("data-scrolled");
      expect(Math.round((await header.boundingBox())?.height ?? 0)).toBe(64);
      // Still sticky, at the top.
      expect(Math.round((await header.boundingBox())?.y ?? -1)).toBe(0);
    });
  });
}

test.describe("desktop header at 1440px, signed in", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  // Latte's FINAL header (912:58917): every item's "Selected dots" is the same pair, two 6px squares 14px apart (20px
  // across), so Discover, Nearby and Community draw the avatar's, For organisers' and Messages' size, on their row.
  test("every header item's dots are one size (20 × 6) on one row, centred over the item", async ({ page }) => {
    await as(page, "admin");
    await measure(page, "admin");
    const primary = page.getByRole("navigation", { name: "Primary" });
    const items = [
      primary.getByRole("link", { name: "Discover" }),
      primary.getByRole("link", { name: "Nearby" }),
      primary.getByRole("link", { name: "Community" }),
      primary.getByRole("link", { name: READY.admin }),
      primary.getByRole("link", { name: "For organisers" }),
      primary.getByRole("link", { name: READY.member }),
      primary.getByRole("button", { name: "Account" }),
    ];
    // Each pair's box in the page (the ::before is placed from the item's padding box), whether or not it shows.
    const dots = await Promise.all(
      items.map((item) =>
        item.evaluate((el) => {
          const before = getComputedStyle(el, "::before");
          const box = el.getBoundingClientRect();
          return {
            size: [before.width, before.height],
            mask: before.maskImage,
            top: box.top + el.clientTop + parseFloat(before.top),
            // left is 50% with a -50% translate: the pair's centre.
            offCentre: box.left + el.clientLeft + parseFloat(before.left) - (box.left + box.width / 2),
          };
        }),
      ),
    );
    for (const d of dots) {
      expect(d.size).toEqual(["20px", "6px"]);
      expect(d.mask).toBe(dots[0].mask);
      // One row, 2px under the header's top (Chrome draws the buttons' 1.5px stroke as 1px at 1x: half a pixel off).
      expect(Math.abs(d.top - 2)).toBeLessThanOrEqual(1);
      expect(Math.abs(d.offCentre)).toBeLessThanOrEqual(1);
    }
    expect(dots[0].mask).toContain("viewBox='0 0 20 6'");
    // Discover is current on /events: its dots show, orange.
    expect(await items[0].evaluate((el) => [getComputedStyle(el, "::before").opacity, getComputedStyle(el, "::before").backgroundColor])).toEqual([
      "1",
      "rgb(255, 72, 0)",
    ]);
  });

  // The owner's call of 22 Nov 2026: the whole header is black in Light and Dark, like the footer (it replaces Q1's
  // white / #0a0a0a desktop row).
  test("is black in Light and Dark (ink, as the footer), with the board's controls in white, and the Messages count an orange pill", async ({ page }) => {
    for (const theme of ["light", "dark"] as const) {
      const themed = await page.context().newPage();
      if (theme === "dark") await themed.addInitScript(() => localStorage.setItem("sheltuh:theme", "dark"));
      await as(themed, "member");
      await measure(themed, "member");
      const header = themed.locator("header").first();
      // The footer's black: ink's --background, #000 in both themes (not the Dark page's other blacks).
      expect(await header.evaluate((el) => getComputedStyle(el).backgroundColor), theme).toBe("rgb(0, 0, 0)");
      expect(await header.evaluate((el) => getComputedStyle(el).backgroundColor), theme).toBe(
        await themed.locator("footer").evaluate((el) => getComputedStyle(el).backgroundColor),
      );
      // The 1px rule under it only where the black bar meets the black page (Dark), in ink's divider (grey-700 #353330,
      // brand-supplement.md §2.1); none in Light.
      expect(await header.evaluate((el) => [getComputedStyle(el, "::after").display, getComputedStyle(el, "::after").backgroundColor]), theme).toEqual(
        theme === "light" ? ["none", "rgb(53, 51, 48)"] : ["block", "rgb(53, 51, 48)"],
      );
      const primary = themed.getByRole("navigation", { name: "Primary" });
      // The wordmark 64px in, white (currentColor, ink's text colour); the places 16px, white, Discover's current
      // dots orange.
      const wordmarkSvg = themed.locator("header [data-header-row]").getByRole("link", { name: "Sheltuh home" }).locator("svg");
      const wordmark = await wordmarkSvg.boundingBox();
      expect(Math.round(wordmark?.x ?? 0)).toBe(64);
      expect(await wordmarkSvg.evaluate((el) => getComputedStyle(el).color), theme).toBe("rgb(255, 255, 255)");
      const discover = primary.getByRole("link", { name: "Discover" });
      expect(
        await discover.evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).textDecorationLine, getComputedStyle(el, "::before").backgroundColor, getComputedStyle(el, "::before").opacity]),
        theme,
      ).toEqual(["rgb(255, 255, 255)", "none", "rgb(255, 72, 0)", "1"]);
      for (const name of ["Nearby", "Community"]) {
        expect(await primary.getByRole("link", { name }).evaluate((el) => getComputedStyle(el).color), `${theme} ${name}`).toBe("rgb(255, 255, 255)");
      }
      // The signed-in For organisers is the outlined nav button (the 1203 frames' "Nav button"): a 16px Medium label,
      // 8px above and below it and 16px sides inside the 1.5px stroke, 40px tall (Chrome draws the stroke 1px on a 1x
      // screen, so the inside is 38px there).
      const organisers = primary.getByRole("link", { name: "For organisers" });
      expect(
        await organisers.evaluate((el) => {
          const style = getComputedStyle(el);
          return [el.clientHeight, style.paddingTop, style.paddingLeft, style.borderTopStyle, style.fontSize, style.fontWeight];
        }),
        theme,
      ).toEqual([38, "8px", "16px", "solid", "16px", "500"]);
      // Outlined in white on the black bar: a white stroke and label, no fill.
      expect(
        await organisers.evaluate((el) => [getComputedStyle(el).borderTopColor, getComputedStyle(el).color, getComputedStyle(el).backgroundColor]),
        theme,
      ).toEqual(["rgb(255, 255, 255)", "rgb(255, 255, 255)", "rgba(0, 0, 0, 0)"]);
      // Messages (Latte's 1201 frames): outlined, not filled. 40px and a 16px Medium label like For organisers, 24px sides
      // inside the 1.5px stroke in text/secondary grey (#a3a09a), radius 8, a white label, in both themes.
      const chip = primary.getByRole("link", { name: READY.member });
      expect(
        await chip.evaluate((el) => {
          const style = getComputedStyle(el);
          return [
            Math.round(el.getBoundingClientRect().height),
            style.fontSize,
            style.fontWeight,
            style.paddingLeft,
            style.paddingRight,
            style.borderTopStyle,
            style.borderTopColor,
            style.borderTopLeftRadius,
            style.backgroundColor,
            style.color,
          ];
        }),
        theme,
      ).toEqual([40, "16px", "500", "24px", "24px", "solid", "rgb(163, 160, 154)", "8px", "rgba(0, 0, 0, 0)", "rgb(255, 255, 255)"]);
      // The same height and label as For organisers beside it, on the same line.
      const [chipBox, organisersBox] = await Promise.all([chip.boundingBox(), organisers.boundingBox()]);
      expect([Math.round(chipBox?.height ?? 0), Math.round(chipBox?.y ?? 0)], theme).toEqual([Math.round(organisersBox?.height ?? 0), Math.round(organisersBox?.y ?? 0)]);
      // Its own count (the avatar menu's Messages row has one too, in its closed popover): the frames' orange pill, 16px
      // tall, radius 8, 8px sides, the number in black 12px Medium, centred on the label (no nudge).
      const badge = chip.locator("[data-unread-badge]");
      expect(
        await badge.evaluate((el) => {
          const style = getComputedStyle(el);
          return [style.backgroundColor, style.color, style.fontSize, style.fontWeight, style.paddingLeft, style.borderTopLeftRadius, Math.round(el.getBoundingClientRect().height)];
        }),
        theme,
      ).toEqual(["rgb(255, 72, 0)", "rgb(0, 0, 0)", "12px", "500", "8px", "8px", 16]);
      const [badgeBox, labelBox] = await Promise.all([badge.boundingBox(), chip.boundingBox()]);
      expect(
        Math.abs((badgeBox?.y ?? 0) + (badgeBox?.height ?? 0) / 2 - ((labelBox?.y ?? 0) + (labelBox?.height ?? 0) / 2)),
        theme,
      ).toBeLessThanOrEqual(1);
      // The avatar: 40px tall, its right edge 64px from the screen's (the row's padding).
      const avatarBox = await primary.getByRole("button", { name: "Account" }).boundingBox();
      expect([Math.round(avatarBox?.height ?? 0), Math.round(1440 - (avatarBox?.x ?? 0) - (avatarBox?.width ?? 0))]).toEqual([40, 64]);
      // The header search stays Light in both themes: a white bar.
      expect(await themed.locator("header [data-search-bar]").evaluate((el) => getComputedStyle(el).backgroundColor), theme).toBe("rgb(255, 255, 255)");
      await themed.close();
    }
  });

  test("keyboard: the wordmark, Discover, Nearby, Community, the search (field, Where, Search), For organisers, Messages, then the avatar, each with a visible ring", async ({ page }) => {
    await as(page, "member");
    await measure(page, "member");
    await page.locator("header").getByRole("link", { name: "Sheltuh home" }).focus();
    const primary = page.getByRole("navigation", { name: "Primary" });
    const search = primary.getByRole("search", { name: "Search events" });
    const steps = [
      { control: primary.getByRole("link", { name: "Discover" }), ring: "rgb(255, 255, 255)" },
      { control: primary.getByRole("link", { name: "Nearby" }), ring: "rgb(255, 255, 255)" },
      { control: primary.getByRole("link", { name: "Community" }), ring: "rgb(255, 255, 255)" },
      // The search is Light-pinned (a white bar): its rings are black on it.
      { control: search.getByRole("combobox", { name: "Search events" }), ring: "rgb(0, 0, 0)" },
      { control: search.getByRole("button", { name: /^Where: / }), ring: "rgb(0, 0, 0)" },
      { control: search.getByRole("button", { name: "Search", exact: true }), ring: "rgb(0, 0, 0)" },
      { control: primary.getByRole("link", { name: "For organisers" }), ring: "rgb(255, 255, 255)" },
      { control: primary.getByRole("link", { name: READY.member }), ring: "rgb(255, 255, 255)" },
      { control: primary.getByRole("button", { name: "Account" }), ring: "rgb(255, 255, 255)" },
    ];
    for (const { control, ring } of steps) {
      await page.keyboard.press("Tab");
      await expect(control).toBeFocused();
      // The global ring: 2px, white on the black header (never orange), black on the white search bar.
      expect(await control.evaluate((el) => [getComputedStyle(el).outlineStyle, getComputedStyle(el).outlineColor])).toEqual(["solid", ring]);
    }
  });
});
