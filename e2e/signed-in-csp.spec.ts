import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { watchViolations } from "./csp-violations";
import { fixtures } from "./map-network";

/**
 * The Content Security Policy on the signed-in areas (proxy.ts, lib/csp.ts): /admin, /dashboard,
 * /account, /profile and /messages. Their final response headers (the policy enforced, with a fresh
 * nonce that is on every script of the page, beside next.config.ts's site-wide headers), and no
 * violation ("Refused to …") while each page loads, hydrates and shows what it fetched, nor after a
 * client-side navigation from one of them to a public page, where the policy still applies (it stays
 * with its document). Live mode, signed in with a stored test session, every /api/* request answered
 * here. The door scanner's WebAssembly QR reader is checked under the policy too.
 */

// For the door scanner's test: Chromium's stand-in camera, allowed without a prompt, so the page's own
// getUserMedia succeeds. Launch options are a file's, not a group's; the rest are playwright.config.ts's.
const PINNED_CHROMIUM = "/opt/pw-browsers/chromium";
test.use({
  launchOptions: {
    ...(existsSync(PINNED_CHROMIUM) ? { executablePath: PINNED_CHROMIUM } : {}),
    args: ["--font-render-hinting=none", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});

const DAY = 86_400_000;
const now = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();

/** A 16px grey tile, for the map (as e2e/map-network.ts). */
const TILE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGklEQVR42mM4QSJgOHHixCNSwKiGUQ1DRwMAAaucrZWSFIMAAAAASUVORK5CYII=",
  "base64",
);

const EVENT_ID = "00000000-0000-4000-8000-000000000003";

const SUMMARY = {
  reportsOpen: { count: 2, oldestAt: iso(now - 3 * DAY) },
  eventsPending: { count: 2, soonestStartsAt: iso(now + DAY), startingSoon: 1, startingSoonHours: 72 },
  organisersPending: { count: 1, oldestAt: iso(now - DAY) },
  emailsFailed: { count: 0 },
  emailsRetrying: { count: 1 },
  doorEvents: { count: 1, windowHours: 24 },
  eventsPublishedByOrganisers: { count: 2, windowHours: 72 },
};

const DOOR_SUMMARY = {
  event: { eventId: EVENT_ID, title: "Event 3", startsAt: iso(now + DAY), endsAt: iso(now + DAY + 3 * 3_600_000) },
  checkedIn: 0,
  ticketsSold: 10,
  capacity: 100,
  byTicketType: [{ ticketTypeId: "ga", name: "General", checkedIn: 0, ticketsSold: 10, capacity: 100 }],
  recent: [],
};

const CONVERSATION = {
  conversationId: "c1",
  otherDisplayName: "Here & Now Collective",
  status: "active",
  event: { title: "Here & Now", slug: "here-and-now" },
  lastMessage: { preview: "Doors open at 5 pm.", sentAt: iso(now - 3_600_000), fromYou: false },
  unread: true,
};

/** Signs in (an approved organiser who is also an admin) and answers the API and the map's tiles. */
async function signedIn(page: Page) {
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
      email: "hello@hereandnow.example",
      email_confirmed_at: iso(now - 300 * DAY),
      app_metadata: { provider: "email", role: "admin" },
      user_metadata: {},
      created_at: iso(now - 300 * DAY),
    },
  };
  // The storage key supabase-js derives from the placeholder URL (http://127.0.0.1:…/supabase-mock).
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("https://server.arcgisonline.com/**", (route) => route.fulfill({ contentType: "image/png", body: TILE }));
  await page.route("**/api/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/api/organisers/me") {
      return route.fulfill({
        json: {
          ownerUserId: "u1",
          organiserId: "org-demo",
          displayName: "Here & Now Collective",
          contactEmail: "hello@hereandnow.example",
          description: "Warehouse nights.",
          categories: ["live-music"],
          status: "approved",
          logoUrl: "/api/organisers/org-1/logo?v=1",
          createdAt: iso(now - 200 * DAY),
          updatedAt: iso(now - 2 * DAY),
          payoutsEnabled: true,
        },
      });
    }
    // The organiser's picture and the member's photo: an image from this origin's API.
    if (pathname === "/api/organisers/org-1/logo" || pathname === "/api/profiles/p1/avatar") {
      return route.fulfill({ path: "public/home/people/person-1.webp", contentType: "image/webp" });
    }
    if (pathname === "/api/organisers/me/events/summary") {
      return route.fulfill({
        json: {
          items: [],
          counts: {
            all: 0,
            live: 0,
            drafts: 0,
            past: 0,
            byStage: { live: 0, sold_out: 0, ended: 0, in_review: 0, changes_needed: 0, unpublished: 0, draft: 0 },
          },
        },
      });
    }
    if (pathname === "/api/organisers/me/overview") {
      return route.fulfill({
        json: {
          thisWeek: { range: { from: "2026-11-18", to: "2026-11-24" }, ticketsSold: 0, views: 0, viewsUnreliable: false, viewsComplete: true, newFollowers: 0 },
          highlight: null,
          upcoming: [],
          draftsCount: 0,
          performance: [],
        },
      });
    }
    if (pathname === "/api/organisers/me/events") return route.fulfill({ json: { items: [] } });
    if (pathname === `/api/organisers/me/events/${EVENT_ID}/check-ins`) return route.fulfill({ json: DOOR_SUMMARY });
    if (pathname === "/api/admin/summary") return route.fulfill({ json: SUMMARY });
    if (pathname === "/api/admin/events" || pathname === "/api/admin/organisers") return route.fulfill({ json: { items: [] } });
    if (pathname === "/api/profiles/me") {
      return route.fulfill({
        json: {
          displayName: "Latte",
          suspended: false,
          createdAt: iso(now),
          updatedAt: iso(now),
          profileId: "p1",
          profileVisible: true,
          hasAvatar: true,
          avatarThumbUrl: "/api/profiles/p1/avatar?size=thumb&v=1",
        },
      });
    }
    if (pathname === "/api/me") return route.fulfill({ json: { username: "latte", upcomingCount: 0 } });
    if (pathname === "/api/conversations/unread") return route.fulfill({ json: { count: 1 } });
    if (pathname === "/api/conversations") return route.fulfill({ json: { items: [CONVERSATION] } });
    if (pathname === "/api/conversations/c1/messages") {
      return route.fulfill({
        json: { conversation: CONVERSATION, items: [{ messageId: "1", body: "Doors open at 5 pm.", sentAt: iso(now - 3_600_000), fromYou: false }] },
      });
    }
    if (pathname.endsWith("/read")) return route.fulfill({ status: 204, body: "" });
    if (pathname === "/api/favourites/ids") return route.fulfill({ json: { eventIds: [] } });
    if (pathname === "/api/favourites") return route.fulfill({ json: { items: [] } });
    // The public feed and the map's pins: the demo's sample events (e2e/map-network.ts).
    if (pathname === "/api/events") return route.fulfill({ json: { items: fixtures(now), nextCursor: undefined } });
    if (pathname === "/api/events/trending") return route.fulfill({ json: { items: [] } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

/** One page or more of every signed-in area the app has. */
const PAGES = [
  "/admin",
  "/admin/events",
  "/admin/organisers",
  "/admin/emails/send",
  "/dashboard",
  "/dashboard/events",
  "/dashboard/new",
  "/dashboard/settings",
  "/dashboard/payouts",
  `/dashboard/${EVENT_ID}/check-in`,
  "/account",
  "/profile",
  "/messages",
  "/messages/c1",
];

const nonceIn = (policy: string) => /'nonce-([A-Za-z0-9+/=]+)'/.exec(policy)?.[1];

test.describe("the signed-in areas' Content Security Policy: headers", () => {
  for (const pagePath of PAGES) {
    test(`${pagePath}: the policy enforced, its nonce on every script, never cached`, async ({ page }) => {
      const response = await page.request.get(pagePath, { maxRedirects: 0 });
      expect(response.status()).toBe(200);
      const headers = response.headers();
      // Enforced: one policy, and no Report-Only copy.
      const policy = headers["content-security-policy"] ?? "";
      expect(headers["content-security-policy-report-only"]).toBeUndefined();
      const nonce = nonceIn(policy);
      expect(nonce).toBeTruthy();
      for (const part of [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'sha256-`,
        "'wasm-unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https://server.arcgisonline.com https://api.mapbox.com",
        "connect-src 'self' ",
        "media-src 'self' blob:",
        "worker-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        // The site-wide framing rule (next.config.ts) is in this policy too.
        "frame-ancestors 'none'",
      ]) {
        expect(policy).toContain(part);
      }
      expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/);
      // The site-wide headers (next.config.ts, lib/security-headers.ts).
      expect(headers["x-frame-options"]).toBe("DENY");
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(headers["permissions-policy"]).toContain("camera=(self)");
      expect(headers["permissions-policy"]).toContain("geolocation=(self)");
      expect(headers["permissions-policy"]).not.toContain("payment");
      // A page with a nonce is one request's: no shared cache may keep it.
      expect(headers["cache-control"] ?? "").toMatch(/no-store|private/);

      // Next put this request's nonce on every script it wrote (the page renders per request). The one
      // without is the theme script, allowed by its hash.
      const html = await response.text();
      const scripts = html.match(/<script\b[^>]*>/g) ?? [];
      const external = scripts.filter((tag) => /\ssrc=/.test(tag));
      expect(external.length).toBeGreaterThan(0);
      for (const tag of external) expect(tag).toContain(`nonce="${nonce}"`);
      expect(scripts.filter((tag) => !tag.includes(`nonce="${nonce}"`)).length).toBeLessThanOrEqual(1);

      // A new request, a new nonce.
      const again = await page.request.get(pagePath, { maxRedirects: 0 });
      const nextNonce = nonceIn(again.headers()["content-security-policy"] ?? "");
      expect(nextNonce).toBeTruthy();
      expect(nextNonce).not.toBe(nonce);
    });
  }

  for (const missing of ["/admin/no/such/page", "/dashboard/no/such/page/at/all", "/messages/no/such"]) {
    test(`${missing}: a page that isn't there, inside a signed-in area, is a 404 with the policy and its nonce on every script`, async ({ page }) => {
      const response = await page.request.get(missing, { maxRedirects: 0 });
      expect(response.status()).toBe(404);
      const nonce = nonceIn(response.headers()["content-security-policy"] ?? "");
      expect(nonce).toBeTruthy();
      // The not-found page rendered for this request (a prerendered copy would have no nonce, and none of its scripts would run).
      const external = ((await response.text()).match(/<script\b[^>]*>/g) ?? []).filter((tag) => /\ssrc=/.test(tag));
      expect(external.length).toBeGreaterThan(0);
      for (const tag of external) expect(tag).toContain(`nonce="${nonce}"`);
    });
  }

  test("nothing is beneath /account and /profile: an address there is the plain not-found page, without the policy", async ({ page }) => {
    for (const missing of ["/account/no-such", "/profile/no-such"]) {
      const response = await page.request.get(missing, { maxRedirects: 0 });
      expect(response.status(), missing).toBe(404);
      expect(response.headers()["content-security-policy"], missing).toBe("frame-ancestors 'none'");
    }
  });

  test("the site-wide headers are on a public page, a static file and an API answer too", async ({ page }) => {
    for (const target of ["/", "/events/neon-static", "/icon.svg", "/api/health"]) {
      const headers = (await page.request.get(target, { maxRedirects: 0 })).headers();
      expect(headers["x-content-type-options"], target).toBe("nosniff");
      expect(headers["referrer-policy"], target).toBe("strict-origin-when-cross-origin");
      expect(headers["permissions-policy"], target).toContain("camera=(self)");
    }
    // A page whose address carries a credential keeps its own, stricter Referrer-Policy.
    const pay = (await page.request.get("/checkout/pay?order=ord_x", { maxRedirects: 0 })).headers();
    expect(pay["referrer-policy"]).toBe("no-referrer");
    expect(pay["x-content-type-options"]).toBe("nosniff");
    const search = (await page.request.get("/search", { maxRedirects: 0 })).headers();
    expect(search["referrer-policy"]).toBe("strict-origin");
  });
});

/** What shows each page is up and running its scripts: something only drawn once the browser has asked the API. */
async function expectReady(page: Page, pagePath: string) {
  const timeout = 60_000;
  if (pagePath.endsWith("/check-in")) return expect(page.locator("[data-door]")).toBeVisible({ timeout });
  if (pagePath === "/dashboard/new") return expect(page.getByRole("navigation", { name: "Event steps" })).toBeVisible({ timeout });
  if (pagePath.startsWith("/admin")) return expect(page.getByRole("navigation", { name: "Admin" })).toBeVisible({ timeout });
  if (pagePath.startsWith("/dashboard")) {
    return expect(page.getByRole("complementary", { name: "Organiser account" })).toBeVisible({ timeout });
  }
  return expect(page.locator("[data-account-sidebar]").getByText("@latte", { exact: true })).toBeVisible({ timeout });
}

test.describe("the signed-in areas' Content Security Policy: in the browser", () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  for (const pagePath of PAGES) {
    test(`${pagePath}: loads, runs and shows what it fetched, with no violation`, async ({ page }) => {
      test.slow();
      const violations = await watchViolations(page);
      await signedIn(page);
      const response = await page.goto(pagePath);
      expect(response?.headers()["content-security-policy"]).toContain("'strict-dynamic'");
      await expectReady(page, pagePath);
      // Let any late report arrive.
      await page.waitForTimeout(500);
      expect(await violations.events()).toEqual([]);
      expect(violations.logged).toEqual([]);
    });
  }

  test("a page that isn't there, inside a signed-in area: the not-found page shows and runs, with no violation", async ({ page }) => {
    const violations = await watchViolations(page);
    await signedIn(page);
    const response = await page.goto("/admin/no/such/page");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "Lost?" })).toBeVisible({ timeout: 60_000 });
    // The header knows who is signed in: the page's scripts ran.
    await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Admin" })).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(500);
    expect(await violations.events()).toEqual([]);
    expect(violations.logged).toEqual([]);
  });

  test("the policy stays with its document: from the dashboard to the public pages and the map, by the site's own links, with no violation", async ({ page }) => {
    test.slow();
    const violations = await watchViolations(page);
    await signedIn(page);
    await page.goto("/dashboard/events");
    await expectReady(page, "/dashboard/events");
    const documents: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "document" && request.frame() === page.mainFrame()) documents.push(request.url());
    });

    // By the header's own links: client-side navigations, so the same document and its policy.
    const primary = page.getByRole("navigation", { name: "Primary" });
    await primary.getByRole("link", { name: "Nearby", exact: true }).click();
    await expect(page).toHaveURL(/\/map$/, { timeout: 60_000 });
    // The map's tiles come from another origin, named in the policy.
    await expect(page.locator(".leaflet-tile-loaded").first()).toBeVisible({ timeout: 60_000 });
    await primary.getByRole("link", { name: "Discover", exact: true }).click();
    await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/, { timeout: 60_000 });
    await expect(page.locator("main h1, main h2").first()).toBeVisible({ timeout: 60_000 });
    await primary.getByRole("link", { name: "Community", exact: true }).click();
    await expect(page).toHaveURL(/\/community$/, { timeout: 60_000 });
    await expect(page.locator("main h1, main h2").first()).toBeVisible({ timeout: 60_000 });
    expect(documents).toEqual([]);

    await page.waitForTimeout(500);
    expect(await violations.events()).toEqual([]);
    expect(violations.logged).toEqual([]);
  });

  test("what the policy doesn't allow is refused: markup's inline script, and an image from a host it doesn't name", async ({ page }) => {
    const violations = await watchViolations(page);
    await signedIn(page);
    await page.route("https://elsewhere.example/**", (route) => route.fulfill({ contentType: "image/png", body: TILE }));
    await page.goto("/profile");
    await expectReady(page, "/profile");
    // A script written into the page as markup (as injected content would be): no nonce, so it doesn't run.
    await page.evaluate(() => {
      const holder = document.createElement("div");
      holder.innerHTML = '<img src="x" onerror="window.__inline = true">';
      document.body.append(holder);
      document.body.insertAdjacentHTML("beforeend", "<iframe srcdoc=\"<script>parent.__framed = true</script>\"></iframe>");
    });
    // An image from a host the policy doesn't name.
    const blocked = await page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const image = new Image();
          image.onload = () => resolve(false);
          image.onerror = () => resolve(true);
          image.src = "https://elsewhere.example/pixel.png";
        }),
    );
    expect(blocked).toBe(true);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => Reflect.get(window, "__inline") ?? Reflect.get(window, "__framed") ?? null)).toBeNull();
    const events = await violations.events();
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) expect(event.disposition).toBe("enforce");
    expect(events.map((event) => event.directive)).toContain("img-src");
    expect(violations.logged.length).toBeGreaterThan(0);
  });
});

test.describe("the door scanner under the policy", () => {
  test.use({ viewport: { width: 390, height: 844 }, permissions: ["camera"] });

  test("the camera starts (camera=(self)) and the WebAssembly QR reader loads ('wasm-unsafe-eval'), with no violation", async ({ page }) => {
    test.slow();
    const violations = await watchViolations(page);
    await signedIn(page);
    // This Chromium has no QR reader of its own to hand: the page's WebAssembly one is what loads.
    await page.addInitScript(() => Reflect.deleteProperty(globalThis, "BarcodeDetector"));
    const wasm: number[] = [];
    page.on("response", (response) => {
      if (new URL(response.url()).pathname.endsWith("/zxing_reader.wasm")) wasm.push(response.status());
    });
    const response = await page.goto(`/dashboard/${EVENT_ID}/check-in`);
    expect(response?.headers()["content-security-policy"]).toContain("'wasm-unsafe-eval'");
    expect(response?.headers()["permissions-policy"]).toContain("camera=(self)");
    await expect(page.locator("[data-door]")).toBeVisible({ timeout: 60_000 });
    const start = page.getByRole("button", { name: /start camera/i });
    const stop = page.getByRole("button", { name: "Stop camera" });
    await expect(start.or(stop).first()).toBeVisible({ timeout: 60_000 });
    if (await start.isVisible()) await start.click();
    // Live: the camera is on and the reader is loaded (the scanner waits for both).
    await expect(stop).toBeVisible({ timeout: 60_000 });
    expect(wasm.length).toBeGreaterThan(0);
    for (const status of wasm) expect(status).toBe(200);
    await page.waitForTimeout(500);
    expect(await violations.events()).toEqual([]);
    expect(violations.logged).toEqual([]);
  });

  test("the reader's file is the build's own, and WebAssembly compiles under the policy", async ({ page }) => {
    await signedIn(page);
    const folder = path.join(process.cwd(), "public/vendor/zxing-wasm");
    const versions = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory());
    expect(versions.length).toBeGreaterThan(0);
    await page.goto(`/dashboard/${EVENT_ID}/check-in`);
    await expect(page.locator("[data-door]")).toBeVisible({ timeout: 60_000 });
    for (const version of versions) {
      // From a timer, as the page's own code runs: what the test runner evaluates itself is exempt from the policy.
      const compiled = await page.evaluate(
        (url) =>
          new Promise<boolean>((resolve) => {
            setTimeout(() => {
              WebAssembly.compileStreaming(fetch(url)).then(
                (reader) => resolve(reader instanceof WebAssembly.Module),
                () => resolve(false),
              );
            }, 0);
          }),
        `/vendor/zxing-wasm/${version.name}/zxing_reader.wasm`,
      );
      expect(compiled, version.name).toBe(true);
    }
  });
});
