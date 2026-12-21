import { expect, test, type Page, type Request } from "@playwright/test";

/**
 * Continue with Apple / Continue with Google, end to end in the browser, against the live
 * dev server (playwright.config.ts turns NEXT_PUBLIC_AUTH_PROVIDERS on for
 * it). Supabase Auth is the placeholder at /supabase-mock: its /authorize
 * (where the real one sends the browser on to the provider) is answered
 * here with the redirect back to /auth/callback the provider and Supabase
 * would end in, and its PKCE token exchange with a session. Every /api/*
 * request is answered here too, so nothing leaves the machine.
 *
 * Apple's official logo files aren't committed (docs/auth-logos.md), so
 * /auth/apple-logo-*.svg is answered with a plain test square. Google's G
 * is committed: the dev server serves the real one.
 */

const SUPABASE = "/supabase-mock/auth/v1";
const CODE = "6b1f9c1e-0e1a-4c43-9d3b-e2e0000c0de0";
const HOSTILE = "Your account is locked. Call +61 400 000 000 or visit evil.example to unlock it";

function sessionFor(email: string, provider: "google" | "apple") {
  const now = Date.now();
  return {
    access_token: `e2e.${provider}.token`,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(now / 1000) + 3600,
    refresh_token: "e2e-refresh",
    user: {
      id: `u-${provider}`,
      aud: "authenticated",
      role: "authenticated",
      email,
      email_confirmed_at: new Date(now).toISOString(),
      app_metadata: { provider, providers: [provider] },
      user_metadata: {},
      identities: [],
      created_at: new Date(now).toISOString(),
    },
  };
}

interface Flow {
  /** The /authorize requests the buttons made. */
  authorize: URL[];
  /** The bodies of the PKCE token exchanges. */
  exchanges: { auth_code?: unknown; code_verifier?: unknown }[];
}

/**
 * Answers Supabase Auth and the API. `back` turns the /authorize URL into
 * where the browser comes back to (by default: its redirect_to, plus the code).
 */
async function mockAuth(
  page: Page,
  { email = "mia@example.com", back }: { email?: string; back?: (redirectTo: string) => string } = {},
): Promise<Flow> {
  const flow: Flow = { authorize: [], exchanges: [] };
  await page.route("**/auth/apple-logo-*.svg", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="gray"/></svg>',
    }),
  );
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route(
    (url) => url.pathname.endsWith(`${SUPABASE}/authorize`),
    (route) => {
      const url = new URL(route.request().url());
      flow.authorize.push(url);
      const redirectTo = url.searchParams.get("redirect_to") ?? "";
      const location = back ? back(redirectTo) : `${redirectTo}${redirectTo.includes("?") ? "&" : "?"}code=${CODE}`;
      return route.fulfill({ status: 302, headers: { location } });
    },
  );
  await page.route(
    (url) => url.pathname.endsWith(`${SUPABASE}/token`) && url.searchParams.get("grant_type") === "pkce",
    (route) => {
      const body = route.request().postDataJSON() as Flow["exchanges"][number];
      flow.exchanges.push(body);
      const provider = flow.authorize.at(-1)?.searchParams.get("provider") === "apple" ? "apple" : "google";
      return route.fulfill({ json: sessionFor(email, provider) });
    },
  );
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (path.startsWith("/api/favourites")) return route.fulfill({ json: { items: [], ids: [], eventIds: [] } });
    return route.fulfill({ status: 404, json: { error: "Not found." } });
  });
  return flow;
}

/** This site's origin (the page's): where redirect_to must point. */
const origin = (page: Page) => new URL(page.url()).origin;

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

const appleButton = (page: Page) => page.getByRole("button", { name: "Continue with Apple" });
const googleButton = (page: Page) => page.getByRole("button", { name: "Continue with Google" });

/** Google's G inside the button. */
const googleLogo = (page: Page) => googleButton(page).locator("img");

/** Whether that image has loaded (a broken one has no natural width). */
const googleImageLoaded = (page: Page) =>
  googleLogo(page).evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0);

test("Continue with Google: PKCE out to the provider and back, signed in on /account", async ({ page }) => {
  const flow = await mockAuth(page);
  await page.goto("/login?next=/account");
  await expect(googleButton(page)).toBeVisible({ timeout: 60_000 });

  await googleButton(page).click();
  await expect(page).toHaveURL(/\/account$/, { timeout: 30_000 });
  // Settings' Sign-in card (Latte's frames: "Signed in as … · Google"). Scoped to the card: with no
  // profile yet, the account sidebar shows the email as the name too.
  const signIn = page.locator("#main").getByRole("region", { name: "Sign-in" });
  await expect(signIn.getByText(/^Signed in as mia@example\.com · Google$/)).toBeVisible();

  expect(flow.authorize).toHaveLength(1);
  const authorize = flow.authorize[0];
  expect(authorize.searchParams.get("provider")).toBe("google");
  expect(authorize.searchParams.get("code_challenge_method")).toBe("s256");
  expect(authorize.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
  // A shared device: Google asks which account rather than reusing the last one.
  expect(authorize.searchParams.get("prompt")).toBe("select_account");
  expect(authorize.searchParams.get("redirect_to")).toBe(`${origin(page)}/auth/callback?next=%2Faccount`);

  expect(flow.exchanges).toHaveLength(1);
  expect(flow.exchanges[0].auth_code).toBe(CODE);
  expect(typeof flow.exchanges[0].code_verifier).toBe("string");
  expect(String(flow.exchanges[0].code_verifier).length).toBeGreaterThan(40);
});

test("Continue with Apple keeps a next with a fragment (/events/x#whos-going) through the round trip", async ({ page }) => {
  const flow = await mockAuth(page);
  await page.goto(`/login?next=${encodeURIComponent("/events/x#whos-going")}`);
  await expect(appleButton(page)).toBeVisible({ timeout: 60_000 });

  await appleButton(page).click();
  await expect(page).toHaveURL(/\/events\/x#whos-going$/, { timeout: 30_000 });

  const authorize = flow.authorize[0];
  expect(authorize.searchParams.get("provider")).toBe("apple");
  expect(authorize.searchParams.get("prompt")).toBeNull();
  expect(authorize.searchParams.get("redirect_to")).toBe(`${origin(page)}/auth/callback?next=%2Fevents%2Fx%23whos-going`);
  expect(flow.exchanges).toHaveLength(1);
});

test("cancelling at the provider shows our own words, never the URL's description, and Back to sign in keeps next", async ({ page }) => {
  const description = encodeURIComponent(HOSTILE);
  const flow = await mockAuth(page, {
    back: (redirectTo) =>
      `${redirectTo}&error=access_denied&error_description=${description}#error=access_denied&error_description=${description}`,
  });
  const exchanges: Request[] = [];
  page.on("request", (request) => {
    if (request.url().includes(`${SUPABASE}/token`)) exchanges.push(request);
  });
  await page.goto("/login?next=/account");
  await expect(googleButton(page)).toBeVisible({ timeout: 60_000 });
  await googleButton(page).click();

  const heading = page.getByRole("heading", { level: 1, name: "Sign-in cancelled" });
  await expect(heading).toBeVisible({ timeout: 30_000 });
  await expect(heading).toBeFocused();
  await expect(page.getByText("Nothing has changed. Try again, or sign in with your email.")).toBeVisible();
  await expect(page.getByText(/evil\.example|account is locked/)).toHaveCount(0);
  // The error (and anything else) is gone from the address bar.
  await expect(page).toHaveURL(/\/auth\/callback$/);
  await expect(page.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/login?next=%2Faccount");
  await expect(page.getByRole("link", { name: "Use email instead" })).toHaveAttribute("href", "/login?next=%2Faccount#email-sign-in");
  expect(flow.exchanges).toHaveLength(0);
  expect(exchanges).toHaveLength(0);
});

test("an unsafe next never leaves the site: dropped on the way out, and refused again on the way back", async ({ page }) => {
  // Dropped before the redirect: no next at all in redirect_to.
  const flow = await mockAuth(page);
  await page.goto(`/login?next=${encodeURIComponent("//evil.example/phish")}`);
  await expect(googleButton(page)).toBeVisible({ timeout: 60_000 });
  await googleButton(page).click();
  await expect(page).toHaveURL(/\/events$/, { timeout: 30_000 });
  expect(flow.authorize[0].searchParams.get("redirect_to")).toBe(`${origin(page)}/auth/callback`);
});

test("a callback URL whose next was tampered with lands on /events, not the other site", async ({ page, baseURL }) => {
  await mockAuth(page, {
    back: (redirectTo) => `${new URL(redirectTo).origin}/auth/callback?next=${encodeURIComponent("https://evil.example/")}&code=${CODE}`,
  });
  await page.goto("/login");
  await expect(appleButton(page)).toBeVisible({ timeout: 60_000 });
  await appleButton(page).click();
  await expect(page).toHaveURL(/\/events$/, { timeout: 30_000 });
  expect(origin(page)).toBe(new URL(baseURL ?? "").origin);
});

// Round 2 (the owner's iPhone screenshots): at the viewport an iPhone with Safari's bars leaves (390×664), /login's
// Continue with Apple and Google are whole in the first screen with nothing scrolled, under the email form and
// Continue (the same order); /signup's Sign up is too, with the page's one privacy line under it. The geometry at
// that viewport, in the suite's Chromium (not Safari itself: CI installs Chromium only).
test.describe("at 390×664 (phone viewport)", () => {
  test.use({ viewport: { width: 390, height: 664 } });

  test("/login: the email form, Continue, then Apple and Google, all in the first screen", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/login");
    await expect(googleButton(page)).toBeVisible({ timeout: 60_000 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const submit = await page.getByRole("button", { name: "Continue", exact: true }).boundingBox();
    const apple = await appleButton(page).boundingBox();
    const google = await googleButton(page).boundingBox();
    if (!submit || !apple || !google) throw new Error("not laid out");
    // Whole: Continue's top edge in the first screen too, not only below its top.
    expect(submit.y).toBeGreaterThanOrEqual(0);
    expect(apple.y).toBeGreaterThan(submit.y + submit.height);
    expect(google.y).toBeGreaterThan(apple.y + apple.height);
    expect(google.y + google.height).toBeLessThanOrEqual(664);
    // The inputs and buttons stay 48px; no hint under the password before a sign-in fails; no wordmark in the card.
    expect(google.height).toBe(48);
    expect((await page.locator("#main").getByLabel("Email").boundingBox())?.height).toBe(48);
    await expect(page.getByText(/Signed up with/)).toHaveCount(0);
    await expect(page.locator("[data-auth-card] > svg")).toBeHidden();
    await noSidewaysScroll(page);
  });

  test("/signup: Apple, Google, the email form and Sign up in the first screen, the privacy line once", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/signup");
    await expect(googleButton(page)).toBeVisible({ timeout: 60_000 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    // The form's (the footer's weekly email sign-up has a Sign up of its own).
    const signUp = await page.locator("#main").getByRole("button", { name: "Sign up", exact: true }).boundingBox();
    const apple = await appleButton(page).boundingBox();
    const google = await googleButton(page).boundingBox();
    if (!signUp || !apple || !google) throw new Error("not laid out");
    // Whole: neither edge of Apple, Google or Sign up outside the first screen.
    for (const box of [apple, google, signUp]) {
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(664);
    }
    await expect(page.locator("#main").getByRole("link", { name: "Privacy Policy" })).toHaveCount(1);
    await expect(page.locator("#main").getByRole("link", { name: "Terms of Use" })).toHaveCount(1);
    await noSidewaysScroll(page);
  });
});

test.describe("at 375×667", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  // /signup keeps the pair above the email form, in the first screen. /login follows the redesign's
  // sign-in mock (plan PR 6): the email form and Continue first, then "Or continue with" and the pair.
  for (const path of ["/login", "/signup"]) {
    test(`${path}: Apple and Google the same: as wide as the email field, 48px, no sideways scroll`, async ({ page }) => {
      await mockAuth(page);
      await page.goto(path);
      await expect(appleButton(page)).toBeVisible({ timeout: 60_000 });
      if (path === "/login") {
        // Sign-in's main action is in the first screen, before any scroll: the whole email field
        // and Continue (phones get no photo band, components/auth/AuthShell.tsx).
        await expect(page.locator("#main").getByLabel("Email")).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
        // The pair is under Continue, scrolled to (the hit-area probe below needs it on screen).
        const submit = await page.getByRole("button", { name: "Continue", exact: true }).boundingBox();
        const before = await appleButton(page).boundingBox();
        if (!submit || !before) throw new Error("not laid out");
        expect(before.y).toBeGreaterThan(submit.y + submit.height);
        await googleButton(page).scrollIntoViewIfNeeded();
      }
      const apple = await appleButton(page).boundingBox();
      const google = await googleButton(page).boundingBox();
      const field = await page.locator("#main").getByLabel("Email").boundingBox();
      if (!apple || !google || !field) throw new Error("buttons not laid out");
      // The full width of the card's column: 343px at 375 (16px page margins).
      expect(apple.width).toBe(343);
      expect(apple.width).toBe(field.width);
      expect(apple.height).toBe(48);
      // Google's matches Apple's (owner, 13 Nov): the same width and height, directly under it. Each centres its logo and title.
      expect(google.width).toBe(apple.width);
      expect(google.height).toBe(48);
      expect(google.x).toBe(apple.x);
      expect(google.y).toBeGreaterThan(apple.y + apple.height);
      expect(google.y + google.height).toBeLessThanOrEqual(667);
      // The real image loaded, not a broken one.
      await expect.poll(() => googleImageLoaded(page)).toBe(true);
      // The divider (scoped to the page, away from the header and the search bar).
      await expect(page.locator("#main").getByText(path === "/login" ? "Or continue with" : "or", { exact: true })).toBeVisible();
      await noSidewaysScroll(page);
    });
  }

  test("/login#email-sign-in (the callback's Use email instead): the email form, label and all, is in view below the sticky header", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/login#email-sign-in");
    const form = page.locator("#email-sign-in");
    await expect(form.getByLabel("Email")).toBeVisible({ timeout: 60_000 });
    await expect(async () => {
      const header = await page.getByRole("banner").boundingBox();
      const label = await form.locator('label[for="email"]').boundingBox();
      if (!header || !label) throw new Error("not laid out");
      expect(label.y).toBeGreaterThanOrEqual(header.y + header.height);
      expect(label.y + label.height).toBeLessThanOrEqual(667);
    }).toPass({ timeout: 10_000 });
  });

  test("the pair follows the theme: black Apple and Google's Light button on White, white Apple and Google's Dark button on Dark", async ({ page }) => {
    await mockAuth(page);
    const fill = async () =>
      appleButton(page).evaluate((el) => {
        const style = getComputedStyle(el);
        return { background: style.backgroundColor, color: style.color };
      });
    const googleStyle = () =>
      googleButton(page).evaluate((el) => {
        const style = getComputedStyle(el);
        return {
          background: style.backgroundColor,
          color: style.color,
          border: style.borderTopColor,
          borderWidth: style.borderTopWidth,
          radius: style.borderTopLeftRadius,
          fontSize: style.fontSize,
          lineHeight: style.lineHeight,
          fontWeight: style.fontWeight,
        };
      });
    await page.goto("/login");
    await expect(appleButton(page)).toBeVisible({ timeout: 60_000 });
    expect(await fill()).toEqual({ background: "rgb(0, 0, 0)", color: "rgb(255, 255, 255)" });
    expect(await googleStyle()).toEqual({
      background: "rgb(255, 255, 255)",
      color: "rgb(31, 31, 31)",
      border: "rgb(116, 119, 117)",
      borderWidth: "1px",
      // Apple's shape and title size (owner, 13 Nov): the control radius, 43% of 48px.
      radius: "8px",
      fontSize: "20.64px",
      lineHeight: "20.64px",
      fontWeight: "500",
    });
    await expect(appleButton(page).locator('img[src="/auth/apple-logo-white.svg"]')).toBeVisible();
    await expect(appleButton(page).locator('img[src="/auth/apple-logo-black.svg"]')).toBeHidden();

    await page.evaluate(() => localStorage.setItem("sheltuh:theme", "dark"));
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(appleButton(page)).toBeVisible({ timeout: 60_000 });
    expect(await fill()).toEqual({ background: "rgb(255, 255, 255)", color: "rgb(0, 0, 0)" });
    expect(await googleStyle()).toMatchObject({
      background: "rgb(19, 19, 20)",
      color: "rgb(227, 227, 227)",
      border: "rgb(142, 145, 143)",
    });
    await expect(appleButton(page).locator('img[src="/auth/apple-logo-black.svg"]')).toBeVisible();
    await expect(appleButton(page).locator('img[src="/auth/apple-logo-white.svg"]')).toBeHidden();
    await expect.poll(() => googleImageLoaded(page)).toBe(true);
  });
});
