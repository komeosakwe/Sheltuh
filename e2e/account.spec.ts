import { expect, test, type Page } from "@playwright/test";

/**
 * /account in a real browser (live mode, every /api/* request answered here):
 * the row to the profile first, then the link rows, Sign-in, and Delete your profile
 * behind a disclosure; and the profile form on /profile; at a 375px phone and a 1280px desktop. Screenshots go to
 * E2E_SCREENSHOT_DIR when it's set.
 */

const DAY = 86_400_000;
const SHOTS = process.env.E2E_SCREENSHOT_DIR;

const PROFILE = {
  displayName: "Mia T.",
  suspended: false,
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
  profileId: "0b6c1f3e-5d0a-4a8e-9b1f-6f2a3c4d5e6f",
  profileVisible: false,
  bio: "Painter and noise fan.",
  instagramHandle: "mia.t",
  hasAvatar: false,
};

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

/** Signed in as mia@example.com (email and Google), an organiser (unless `organiser: false`), with a profile; PATCHes are recorded. */
async function signedIn(page: Page, { organiser = true }: { organiser?: boolean } = {}) {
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
      app_metadata: { provider: "email", providers: ["email", "google"] },
      user_metadata: {},
      created_at: new Date(now - 300 * DAY).toISOString(),
    },
  };
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  const patches: unknown[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/profiles/me" && request.method() === "PATCH") {
      const body = request.postDataJSON() as Record<string, unknown>;
      patches.push(body);
      return route.fulfill({ json: { ...PROFILE, ...body } });
    }
    if (path === "/api/profiles/me") return route.fulfill({ json: PROFILE });
    if (path === "/api/organisers/me" && !organiser) {
      return route.fulfill({ status: 404, json: { error: "No organiser application." } });
    }
    if (path === "/api/organisers/me") {
      return route.fulfill({
        json: {
          organiserId: "8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11",
          displayName: "Northside Noise",
          contactEmail: "mia@example.com",
          description: "Loud nights.",
          categories: ["live-music"],
          status: "approved",
          logoUrl: "/api/organisers/org-1/logo?v=1",
          createdAt: "2026-09-01T00:00:00.000Z",
          updatedAt: "2026-09-01T00:00:00.000Z",
        },
      });
    }
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (path.startsWith("/api/favourites")) return route.fulfill({ json: { items: [], ids: [], eventIds: [] } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  return patches;
}

test.describe("/account for a member who isn't an organiser, at 320px", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("Organise events is the way to apply, in place of Your events", async ({ page }) => {
    await signedIn(page, { organiser: false });
    await page.goto("/account");
    const links = page.getByRole("navigation", { name: "Events" });
    await expect(links.getByRole("link", { name: "Organise events" })).toHaveAttribute("href", "/organisers/apply", {
      timeout: 60_000,
    });
    await expect(links.getByRole("link")).toHaveText(["Organise events", "Organisers you follow"]);
    await noSidewaysScroll(page);
  });
});

test.describe("/account: signing out everywhere fails, at 320px", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("Sign out says so and stays signed in; Sign out of this device only then signs this browser out", async ({ page }) => {
    await signedIn(page, { organiser: false });
    // Supabase Auth refuses to end every session (a 5xx); this browser's own /logout still works.
    const logouts: string[] = [];
    await page.route("**/supabase-mock/**/logout*", (route) => {
      const scope = new URL(route.request().url()).searchParams.get("scope") ?? "";
      logouts.push(scope);
      return scope === "global"
        ? route.fulfill({ status: 500, json: { code: "unexpected_failure", message: "Internal server error" } })
        : route.fulfill({ status: 204, body: "" });
    });
    await page.goto("/account");
    const signIn = page.getByRole("region", { name: "Sign-in" });
    await signIn.getByRole("button", { name: "Sign out" }).click({ timeout: 60_000 });

    await expect(signIn.getByRole("alert")).toHaveText(
      "Couldn’t sign out everywhere. You’re still signed in on this device. Try again in a moment.",
    );
    // Still signed in, here and on reload's storage; nothing else asked of Supabase.
    await expect(page).toHaveURL(/\/account$/);
    await expect(signIn.getByText("mia@example.com")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("sb-127-auth-token"))).not.toBeNull();
    expect(logouts).toEqual(["global"]);
    const thisDevice = signIn.getByRole("button", { name: "Sign out of this device only" });
    expect(await height(page, thisDevice)).toBeGreaterThanOrEqual(44);
    await noSidewaysScroll(page);

    await thisDevice.click();
    await expect(page).toHaveURL(/\/$/, { timeout: 30_000 });
    await expect.poll(() => page.evaluate(() => localStorage.getItem("sb-127-auth-token"))).toBeNull();
    expect(logouts).toEqual(["global", "local"]);
  });

  test("already signed out on this device (session_not_found): a notice above the page says so, with Sign in and Dismiss inside the screen", async ({ page }) => {
    await signedIn(page, { organiser: false });
    await page.route("**/supabase-mock/**/logout*", (route) =>
      new URL(route.request().url()).searchParams.get("scope") === "global"
        ? route.fulfill({
            status: 403,
            headers: { "X-Supabase-Api-Version": "2024-01-01" },
            json: { code: "session_not_found", message: "Session from session_id claim in JWT does not exist" },
          })
        : route.fulfill({ status: 204, body: "" }),
    );
    await page.goto("/account");
    await page.getByRole("region", { name: "Sign-in" }).getByRole("button", { name: "Sign out" }).click({ timeout: 60_000 });

    const notice = page.getByRole("region", { name: "Sign out" });
    const message = notice.getByRole("alert");
    await expect(message).toHaveText(
      "You were already signed out on this device, so we couldn’t sign out your other devices. Sign in again, then sign out to end them.",
    );
    await expect(message).toBeFocused();
    // Signed out here: the page says so, under the notice, and the stored session is gone.
    await expect(page.getByText("Sign in to manage your account")).toBeVisible();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("sb-127-auth-token"))).toBeNull();
    await expect(notice.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Faccount");
    expect(await notice.evaluate((el) => getComputedStyle(el).position)).toBe("static");
    for (const action of [notice.getByRole("link", { name: "Sign in" }), notice.getByRole("button", { name: "Dismiss" })]) {
      const box = await action.boundingBox();
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(320);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await noSidewaysScroll(page);
    await notice.getByRole("button", { name: "Dismiss" }).click();
    await expect(notice).toBeHidden();
  });
});

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function height(page: Page, locator: ReturnType<Page["locator"]>) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("not rendered");
  return box.height;
}

for (const vp of [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 800 },
]) {
  test.describe(`/account at ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test("one flat column of sections: the row to the profile, Privacy, Sign-in and Events", async ({
      page,
    }) => {
      await signedIn(page);
      await page.goto("/account");
      const profileRow = page.getByRole("navigation", { name: "Profile" }).getByRole("link", { name: "Your profile" });
      await expect(profileRow).toHaveAttribute("href", "/profile", { timeout: 60_000 });
      // The row's section, which has the line above it.
      const card = page.locator("div", { has: profileRow }).last();
      await expect(page.locator("#main").getByRole("textbox")).toHaveCount(0);
      const links = page.getByRole("navigation", { name: "Events" });
      await expect(links.getByRole("link", { name: "Your events" })).toHaveAttribute("href", "/dashboard");
      const privacy = page.getByRole("region", { name: "Privacy" });
      const signIn = page.getByRole("region", { name: "Sign-in" });

      // One column at every width: each section under the last, at the same left edge, with a 1px line above it
      // and no box; on a phone, 16px in from the screen's sides.
      const box = async (l: ReturnType<Page["locator"]>) => {
        const b = await l.boundingBox();
        if (!b) throw new Error("not rendered");
        return b;
      };
      const [cardBox, privacyBox, signInBox, linksBox] = await Promise.all([card, privacy, signIn, links].map(box));
      expect(cardBox.y).toBeGreaterThan(0);
      expect(privacyBox.y).toBeGreaterThan(cardBox.y);
      expect(signInBox.y).toBeGreaterThan(privacyBox.y);
      expect(linksBox.y).toBeGreaterThan(signInBox.y);
      for (const section of [cardBox, privacyBox, signInBox]) {
        expect(section.x).toBe(cardBox.x);
        expect(section.width).toBe(vp.width < 768 ? vp.width - 32 : 672);
      }
      if (vp.width < 768) expect(cardBox.x).toBe(16);
      for (const section of [card, privacy, signIn]) {
        const borders = await section.evaluate((el) => {
          const s = getComputedStyle(el);
          return [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth, s.borderTopLeftRadius];
        });
        expect(borders).toEqual(["1px", "0px", "0px", "0px", "0px"]);
      }
      // 44px+ link rows, in order, and controls.
      const rows = links.getByRole("link");
      await expect(rows).toHaveText(["Your events", "Organisers you follow"]);
      const privacyRows = privacy.getByRole("navigation", { name: "Privacy" }).getByRole("link");
      await expect(privacyRows).toHaveCount(2);
      for (const row of [rows.nth(0), rows.nth(1), profileRow, privacyRows.nth(0), privacyRows.nth(1)]) {
        expect(await height(page, row)).toBeGreaterThanOrEqual(44);
      }
      expect(await height(page, page.getByRole("button", { name: "Sign out" }))).toBeGreaterThanOrEqual(44);
      // The email on one line, how it signs in on the next.
      const emailBox = await box(signIn.getByText(/^Signed in as mia@example\.com$/));
      const methodsBox = await box(signIn.getByText("Email and password · Google", { exact: true }));
      expect(methodsBox.y).toBeGreaterThanOrEqual(emailBox.y + emailBox.height);
      expect(methodsBox.x).toBe(emailBox.x);

      // Delete is collapsed until asked for.
      const disclosure = page.getByRole("button", { name: "Delete your profile" });
      await expect(disclosure).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByRole("button", { name: "Delete profile", exact: true })).toBeHidden();
      expect(await height(page, disclosure)).toBeGreaterThanOrEqual(44);
      await noSidewaysScroll(page);
      await shot(page, `account-${vp.name}`);

      await disclosure.click();
      await expect(disclosure).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByRole("button", { name: "Delete profile", exact: true })).toBeVisible();
      await noSidewaysScroll(page);
      await shot(page, `account-${vp.name}-delete-open`);
    });

    test("the profile form on /profile, reached from Settings: photo, name, bio, Instagram, switch, one Save", async ({ page }) => {
      const patches = await signedIn(page);
      await page.goto("/account");
      await page.getByRole("navigation", { name: "Profile" }).getByRole("link", { name: "Your profile" }).click({ timeout: 60_000 });
      await expect(page).toHaveURL(/\/profile$/, { timeout: 30_000 });
      const card = page.getByRole("region", { name: "Your profile" });
      await expect(card.getByLabel("Display name")).toHaveValue("Mia T.", { timeout: 30_000 });
      // The page's title is its one heading.
      await expect(page.locator("#main").getByRole("heading")).toHaveText(["Your profile"]);
      const cardBox = await card.boundingBox();
      if (!cardBox) throw new Error("not rendered");
      // The fields' own edge is 1px, at the same 44px at least.
      for (const label of ["Display name", "Bio (optional)", "Instagram username (optional)"]) {
        const field = card.getByLabel(label);
        expect(await field.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("1px");
        expect(await height(page, field)).toBeGreaterThanOrEqual(44);
      }
      await expect(card.getByText("6/40", { exact: true })).toBeVisible();
      await expect(card.getByText("22/200", { exact: true })).toBeVisible();
      // Save: the column's width on a phone, its own on a desktop; off until something changes.
      const save = card.getByRole("button", { name: "Save changes" });
      const saveBox = await save.boundingBox();
      if (!saveBox) throw new Error("not rendered");
      expect(saveBox.height).toBeGreaterThanOrEqual(44);
      if (vp.width < 640) expect(saveBox.width).toBe(cardBox.width);
      else expect(saveBox.width).toBeLessThan(240);
      await expect(save).toHaveAttribute("aria-disabled", "true");

      // The profile's photo control and its name field are on the first screen.
      await expect(card.getByText("Change photo")).toBeInViewport();
      await expect(card.getByLabel("Display name")).toBeInViewport();
      expect(await height(page, card.locator("label", { hasText: "Change photo" }))).toBeGreaterThanOrEqual(44);
      expect(await height(page, card.getByRole("checkbox", { name: "Show my profile to other members" }).locator(".."))).toBeGreaterThanOrEqual(44);
      await noSidewaysScroll(page);
      await shot(page, `profile-${vp.name}`);

      // One Save sends the name and the rest together.
      await card.getByLabel("Display name").fill("Mia Thompson");
      await card.getByLabel("Bio (optional)").fill("Riso and noise.");
      await expect(save).not.toHaveAttribute("aria-disabled");
      await save.click();
      await expect(card.getByRole("status").filter({ hasText: "Saved." })).toContainText(
        "Events you’ve joined now show Mia Thompson.",
      );
      expect(patches).toEqual([{ displayName: "Mia Thompson", bio: "Riso and noise." }]);
      await expect(save).toHaveAttribute("aria-disabled", "true");
      await expect(save).toBeFocused();
      // Enter in an unchanged form sends nothing.
      await card.getByLabel("Display name").press("Enter");
      expect(patches).toHaveLength(1);
      // The @ is drawn: a pasted @name is tidied when the field is left, and sent without it.
      const handle = card.getByLabel("Instagram username (optional)");
      await handle.fill("@mia.osei");
      await handle.press("Tab");
      await expect(handle).toHaveValue("mia.osei");
      await save.click();
      await expect.poll(() => patches.at(-1)).toEqual({ instagramHandle: "mia.osei" });
    });
  });
}
