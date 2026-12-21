import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * The weekly "what's on" email in a real browser (live mode, every /api/*
 * request answered here; docs/architecture.md, "Weekly email (beehiiv)"):
 * the footer's sign-up worked with the keyboard only (success, refusals and
 * the "Did you mean …?"), the emailed link's confirm page, and Settings'
 * switch. Runs in "chromium" (desktop) and "phone-375". The controls show only
 * with NEXT_PUBLIC_NEWSLETTER=1 (lib/newsletter-flag.ts), which
 * playwright.config.ts's dev server sets.
 */

const DAY = 86_400_000;

interface Recorded {
  subscribes: unknown[];
  confirms: unknown[];
  puts: unknown[];
}

/** Answers /api/*: `subscribe` decides POST /api/newsletter/subscribe's answer for each attempt (0-based). */
async function mockApi(
  page: Page,
  {
    subscribe = () => ({ status: 202, json: { status: "confirmation_sent", expiresInHours: 72 } }),
    confirm = () => ({ status: 200, json: { status: "subscribed" } }),
    me = () => ({ status: 200, json: { subscribed: false } }),
  }: {
    subscribe?: (attempt: number) => { status: number; json: unknown; headers?: Record<string, string> };
    confirm?: () => { status: number; json: unknown };
    me?: () => { status: number; json: unknown };
  } = {},
): Promise<Recorded> {
  const recorded: Recorded = { subscribes: [], confirms: [], puts: [] };
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/newsletter/subscribe" && request.method() === "POST") {
      const answer = subscribe(recorded.subscribes.length);
      recorded.subscribes.push(request.postDataJSON());
      return route.fulfill(answer);
    }
    if (path === "/api/newsletter/confirm" && request.method() === "POST") {
      recorded.confirms.push(request.postDataJSON());
      return route.fulfill(confirm());
    }
    if (path === "/api/me/newsletter" && request.method() === "PUT") {
      const body = request.postDataJSON() as { subscribed: boolean };
      recorded.puts.push(body);
      return route.fulfill({ json: { subscribed: body.subscribed } });
    }
    if (path === "/api/me/newsletter") return route.fulfill(me());
    if (path === "/api/profiles/me") return route.fulfill({ status: 404, json: { error: "No profile." } });
    if (path === "/api/organisers/me") return route.fulfill({ status: 404, json: { error: "No organiser application." } });
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (path.startsWith("/api/favourites")) return route.fulfill({ json: { items: [], ids: [], eventIds: [] } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  return recorded;
}

/** Presses Tab until `target` has focus (keyboard only), failing after `max` presses. */
async function tabTo(page: Page, target: Locator, max = 250) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Never reached the target with Tab");
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

function footerSignup(page: Page) {
  const region = page.getByRole("contentinfo").getByRole("region", { name: "What’s on each week" });
  return {
    region,
    email: region.getByRole("textbox", { name: "Email" }),
    signUp: region.getByRole("button", { name: /^Sign(ing)? up/ }),
    status: region.getByRole("status"),
    alert: region.getByRole("alert"),
  };
}

test.describe("the footer's weekly email sign-up, keyboard only", () => {
  test("Tab to Email, type, Enter: one subscribe with the footer's version and an empty honeypot, then Check your inbox", async ({
    page,
  }) => {
    const recorded = await mockApi(page);
    await page.goto("/about");
    const form = footerSignup(page);
    await expect(form.email).toBeVisible({ timeout: 60_000 });
    // Nothing is fetched until Sign up.
    expect(recorded.subscribes).toEqual([]);
    await tabTo(page, form.email);
    await page.keyboard.type("mia@example.com");
    await page.keyboard.press("Enter");
    await expect(form.status).toHaveText("Check your inbox to confirm.");
    expect(recorded.subscribes).toEqual([{ email: "mia@example.com", consentVersion: "footer-2026-12", nl_hp: "" }]);
    await expect(form.email).toHaveValue("");
    await expect(form.region.getByText("One email a week. Unsubscribe any time.")).toBeVisible();
    await expect(form.region.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
    await noSidewaysScroll(page);
  });

  test("the honeypot is never reached by Tab: Email, then Sign up, then on", async ({ page }) => {
    await mockApi(page);
    await page.goto("/about");
    const form = footerSignup(page);
    await expect(form.email).toBeVisible({ timeout: 60_000 });
    await tabTo(page, form.email);
    await page.keyboard.press("Tab");
    await expect(form.signUp).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator('input[name="nl_hp"]')).not.toBeFocused();
    await expect(form.region.getByRole("link", { name: "Privacy Policy" })).toBeFocused();
  });

  test("an empty address, then a refusal, then a mistyped domain's Use this, all by keyboard", async ({ page }) => {
    const recorded = await mockApi(page, {
      subscribe: (attempt) =>
        attempt === 0
          ? { status: 429, json: { error: "Too many sign-ups.", code: "rate_limited" }, headers: { "retry-after": "3600" } }
          : attempt === 1
            ? {
                status: 400,
                json: {
                  error: "That email address looks mistyped.",
                  fieldErrors: { email: "That email address looks mistyped." },
                  code: "email_typo",
                  suggestion: "mia@gmail.com",
                },
              }
            : { status: 202, json: { status: "confirmation_sent", expiresInHours: 72 } },
    });
    await page.goto("/about");
    const form = footerSignup(page);
    await expect(form.email).toBeVisible({ timeout: 60_000 });
    await tabTo(page, form.email);

    // Empty: checked here, nothing sent, the field marked and described by the error.
    await page.keyboard.press("Enter");
    await expect(form.alert).toHaveText("Enter your email address.");
    await expect(form.email).toHaveAttribute("aria-invalid", "true");
    await expect(form.email).toBeFocused();
    expect(recorded.subscribes).toEqual([]);

    // Too many tries: said, the field isn't blamed.
    await page.keyboard.type("mia@gmial.com");
    await page.keyboard.press("Enter");
    await expect(form.alert).toHaveText("Too many tries. Try again later.");
    await expect(form.email).not.toHaveAttribute("aria-invalid");

    // Mistyped: "Did you mean …?" with Use this, reached by Tab after Sign up. Focus is still in the field.
    await expect(form.email).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(form.alert).toHaveText("That email looks mistyped. Did you mean mia@gmail.com?");
    await expect(form.email).toBeFocused();
    await expect(form.email).toHaveAttribute("aria-invalid", "true");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    const useThis = form.region.getByRole("button", { name: "Use this" });
    await expect(useThis).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(form.email).toHaveValue("mia@gmail.com");
    await expect(form.email).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(form.status).toHaveText("Check your inbox to confirm.");
    expect(recorded.subscribes.map((body) => (body as { email: string }).email)).toEqual([
      "mia@gmial.com",
      "mia@gmial.com",
      "mia@gmail.com",
    ]);
    await noSidewaysScroll(page);
  });

  for (const [code, status, message] of [
    ["newsletter_busy", 503, "Sign-ups are busy right now. Try again later."],
    ["newsletter_unavailable", 503, "Email sign-up isn't available right now. Try again later."],
  ] as const) {
    test(`${code} is said in an alert`, async ({ page }) => {
      await mockApi(page, { subscribe: () => ({ status, json: { error: "x", code } }) });
      await page.goto("/about");
      const form = footerSignup(page);
      await expect(form.email).toBeVisible({ timeout: 60_000 });
      await tabTo(page, form.email);
      await page.keyboard.type("mia@example.com");
      await page.keyboard.press("Enter");
      await expect(form.alert).toHaveText(message);
      // The (empty, hidden) status region says nothing.
      await expect(form.region.getByText("Check your inbox to confirm.")).toHaveCount(0);
    });
  }
});

test.describe("the weekly email's confirm page", () => {
  const token = "Z".repeat(40) + "a_-";

  test("posts nothing until Confirm, drops the token from the URL, and is no-referrer + noindex", async ({ page }) => {
    const recorded = await mockApi(page);
    const response = await page.goto(`/newsletter/confirm#token=${token}`);
    expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
    expect(response?.headers()["x-robots-tag"]).toContain("noindex");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
    const confirm = page.getByRole("button", { name: "Confirm" });
    await expect(confirm).toBeVisible({ timeout: 60_000 });
    expect(page.url()).not.toContain("#token");
    expect(recorded.confirms).toEqual([]);
    await confirm.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "You’re on the list" })).toBeFocused();
    expect(recorded.confirms).toEqual([{ token }]);
    await noSidewaysScroll(page);
  });

  test("an expired link says to sign up again at the bottom of any page", async ({ page }) => {
    await mockApi(page, {
      confirm: () => ({ status: 410, json: { error: "This link has expired.", code: "newsletter_link_expired" } }),
    });
    await page.goto(`/newsletter/confirm#token=${token}`);
    await page.getByRole("button", { name: "Confirm" }).click({ timeout: 60_000 });
    const heading = page.getByRole("heading", { level: 1, name: "This link has expired" });
    await expect(heading).toBeFocused();
    await expect(page.getByText("Sign up again at the bottom of any page.")).toBeVisible();
  });
});

/** Signed in as mia@example.com (email), verified. */
async function signIn(page: Page) {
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
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: {},
      created_at: new Date(now - 300 * DAY).toISOString(),
    },
  };
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
}

test.describe("Settings: the weekly email switch", () => {
  test("off, then on with Space (the Settings version), then off again, each announced", async ({ page }) => {
    await signIn(page);
    const recorded = await mockApi(page);
    await page.goto("/account");
    const card = page.getByRole("region", { name: "Notifications" });
    const toggle = card.getByRole("switch", { name: "Send me what's on each week" });
    await expect(toggle).toHaveAttribute("aria-checked", "false", { timeout: 60_000 });
    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(card.getByRole("status")).toHaveText("Turned on. One email a week.");
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(toggle).toBeFocused();
    await page.keyboard.press("Space");
    await expect(card.getByRole("status")).toHaveText("Turned off. You won’t get the weekly email.");
    expect(recorded.puts).toEqual([{ subscribed: true, consentVersion: "settings-2026-12" }, { subscribed: false }]);
    await noSidewaysScroll(page);
  });

  test("not switched on for this deploy: disabled, with the short line", async ({ page }) => {
    await signIn(page);
    const recorded = await mockApi(page, {
      me: () => ({ status: 503, json: { error: "The weekly email isn't available right now.", code: "newsletter_unavailable" } }),
    });
    await page.goto("/account");
    const card = page.getByRole("region", { name: "Notifications" });
    await expect(card.getByRole("switch", { name: "Send me what's on each week" })).toBeDisabled({ timeout: 60_000 });
    await expect(card.getByText("Not available right now. Try again later.")).toBeVisible();
    expect(recorded.puts).toEqual([]);
  });
});
