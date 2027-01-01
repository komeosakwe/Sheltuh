import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

const PINNED_CHROMIUM = "/opt/pw-browsers/chromium";

const LAUNCH_OPTIONS = {
  // Claude Code's cloud environment pins a pre-installed Chromium
  // that doesn't always match the revision @playwright/test expects,
  // so launch it directly when it's there. Elsewhere (CI, laptops),
  // use the browser `npx playwright install chromium` fetched.
  ...(existsSync(PINNED_CHROMIUM) ? { executablePath: PINNED_CHROMIUM } : {}),
  // Letters take their real widths, as on phones. A Linux runner's font hinting rounds each one to a whole pixel,
  // which draws a row of tabs up to 10px wider than any phone does.
  args: ["--font-render-hinting=none"],
};

const PORT = 3177;
/** The demo build (no Supabase env, sample data only), for e2e/demo.spec.ts. */
const DEMO_PORT = 3178;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      // The demo spec runs against the demo build (the "demo" project below).
      testIgnore: /demo\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: LAUNCH_OPTIONS,
      },
    },
    {
      // A 375px touch phone in Chromium, for the specs written for it. It is
      // not Safari or a real device: see docs/pwa.md.
      name: "phone-375",
      testMatch: /pwa\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 375, height: 667 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        launchOptions: LAUNCH_OPTIONS,
      },
    },
    {
      // The site as the Vercel preview runs it: a production build with no
      // Supabase env (demo mode), so every page uses the sample data and
      // nothing may call the API.
      name: "demo",
      testMatch: /demo\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        baseURL: `http://127.0.0.1:${DEMO_PORT}`,
        launchOptions: LAUNCH_OPTIONS,
      },
    },
  ],
  webServer: [
    {
      // Placeholder Supabase settings switch the app into live mode; every
      // request to the app's own /api/* routes is then intercepted by each
      // test's page.route(), so nothing here ever reaches a real Supabase
      // project or database. A placeholder Stripe publishable key turns on
      // the payment page's form; Stripe.js itself is stubbed per test
      // (e2e/stripe-stub.ts), so nothing reaches Stripe either.
      command:
        `NEXT_PUBLIC_MAPBOX_TOKEN= ` +
        `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:${PORT}/supabase-mock ` +
        `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=e2e-placeholder ` +
        `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_e2e_placeholder ` +
        // Event clips' uploads on (e2e/event-clips.spec.ts): the editor's clip field and the admin queue's clip row.
        `NEXT_PUBLIC_EVENT_CLIPS=1 ` +
        // Event chat on (off by default, lib/event-chat-flag.ts): e2e/event-chat.spec.ts. Elsewhere its ways in stay
        // hidden, as the specs don't answer the chat's endpoints.
        `NEXT_PUBLIC_EVENT_CHAT=1 ` +
        // The event album on, viewing and adding (both off by default, lib/event-album-flag.ts): e2e/event-album.spec.ts.
        `NEXT_PUBLIC_EVENT_ALBUM_VIEWING=1 NEXT_PUBLIC_EVENT_ALBUM=1 ` +
        // Support Sheltüh on (paused by default, lib/support.ts isSupportSheltuhEnabled): e2e/support-sheltuh.spec.ts tests the
        // chooser; tests/SupportSheltuh.test.tsx checks it's hidden while the flag is off.
        `NEXT_PUBLIC_SUPPORT_SHELTUH=1 ` +
        // Deleting an account on (off by default, lib/server/account-deletion-flag.ts): e2e/account-delete.spec.ts.
        `ACCOUNT_DELETION=1 ` +
        // Continue with Apple / Sign in with Google on (e2e/oauth.spec.ts). Only for this dev server:
        // `next build` refuses the flag without Apple's official logo files (next.config.ts), which
        // aren't committed; the spec answers /auth/*.svg itself (Google's images are committed).
        `NEXT_PUBLIC_AUTH_PROVIDERS=google,apple npx next dev -p ${PORT}`,
      url: `http://127.0.0.1:${PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      // Empty values win over any .env.local, so this is always the demo.
      // A build of its own (next build writes .next, next dev .next/dev, so
      // it can run beside the dev server above), served by next start.
      // A placeholder public Mapbox token, so every map uses Mapbox Streets
      // (docs/maps.md): e2e/mapbox-streets.demo.spec.ts answers every tile
      // request itself. The live server above has none, so the rest of the
      // suite sees the Esri fallback.
      command: `npx next build && npx next start -p ${DEMO_PORT}`,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: "",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
        NEXT_PUBLIC_MAPBOX_TOKEN: "pk.e2e-placeholder",
        // Even with a key, the demo never loads Stripe.js (e2e/demo.spec.ts).
        NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_e2e_placeholder",
        // As the Vercel previews: no Apple / Google sign-in (e2e/demo.spec.ts checks there are no buttons).
        NEXT_PUBLIC_AUTH_PROVIDERS: "",
        // Off, as by default: the demo's delete page sends people to support (e2e/demo.spec.ts).
        ACCOUNT_DELETION: "",
      },
      url: `http://127.0.0.1:${DEMO_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 600_000,
    },
  ],
});
