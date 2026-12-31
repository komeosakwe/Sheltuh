import { existsSync } from "node:fs";
import path from "node:path";
import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { assertPostHogHost, assertPostHogKey, resolveAnalyticsConfig } from "./lib/analytics-config";
import { missingOAuthLogos } from "./lib/auth/oauth-providers";

/**
 * NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is inlined into the browser bundle, so a
 * wrong value (a secret `sk_…` or restricted `rk_…` key pasted into the wrong
 * variable above all) would ship to every visitor. When it's set (after
 * trimming, as lib/stripe/config.ts reads it), it must look like a
 * publishable key, `pk_test_…` or `pk_live_…`, or loading this config throws:
 * `next build` (and `next dev`) fail before anything is bundled. Unset is
 * fine (demo mode, CI, a deploy without card payments). The message names the
 * variable, never its value. Whether its mode matches STRIPE_SECRET_KEY is
 * checked at runtime instead (lib/server/stripe-keys.ts: paid checkout is a
 * 503 until they match), since the secret key may not be present at build.
 */
export function assertStripePublishableKey(value: string | undefined): void {
  const key = value?.trim();
  if (key && !/^pk_(test|live)_/.test(key)) {
    throw new Error(
      "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY must be a Stripe publishable key (pk_test_… or pk_live_…), or unset. " +
        "It's built into the browser bundle: never put a secret (sk_…) or restricted (rk_…) key in it.",
    );
  }
}

assertStripePublishableKey(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);

/**
 * Usage analytics (PostHog; lib/analytics.ts) is on only with
 * NEXT_PUBLIC_POSTHOG_KEY, a project key (phc_…) that is shipped in the browser
 * bundle: anything else (a personal phx_… key above all) fails the build. Unset
 * is fine, and then there is no /ingest route at all.
 */
assertPostHogKey(process.env.NEXT_PUBLIC_POSTHOG_KEY);
assertPostHogHost(process.env.NEXT_PUBLIC_POSTHOG_KEY, process.env.NEXT_PUBLIC_POSTHOG_HOST);
const analytics = resolveAnalyticsConfig(process.env.NEXT_PUBLIC_POSTHOG_KEY, process.env.NEXT_PUBLIC_POSTHOG_HOST);

/**
 * "Continue with Apple" and "Continue with Google" show the vendors' own
 * artwork from public/auth/ (lib/auth/oauth-providers.ts OAUTH_LOGO_FILES,
 * docs/auth-logos.md): Google's G is committed, Apple's logos
 * the owner adds, and no stand-in may ship. So a production build with
 * NEXT_PUBLIC_AUTH_PROVIDERS listing a provider whose files aren't there
 * fails, naming them. It runs in the
 * production-build phase only (see the default export), which is `next
 * build` and also `next typegen` (Next loads the config in that phase for
 * it too, so typegen fails the same way). `next dev` runs without them, as
 * the e2e suite does with the flag on (it serves its own Apple test files).
 */
export function assertOAuthLogos(
  providers: string | undefined,
  publicDir: string = path.join(process.cwd(), "public"),
): void {
  const missing = missingOAuthLogos(providers, (file) => existsSync(path.join(publicDir, "auth", file)));
  if (missing.length > 0) {
    throw new Error(
      `NEXT_PUBLIC_AUTH_PROVIDERS lists a provider whose official logo artwork is missing: ` +
        `${missing.map((file) => `public/auth/${file}`).join(", ")}. ` +
        "Add the files described in docs/auth-logos.md, or take the provider out of NEXT_PUBLIC_AUTH_PROVIDERS.",
    );
  }
}

/** The old category pages' addresses (PR 226) and where each now is; /whats-on itself goes to every event. */
const WHATS_ON_MOVES: readonly (readonly [string, string])[] = [
  ["/whats-on", "/events"],
  ["/whats-on/fashion", "/fashion"],
  ["/whats-on/art", "/art"],
  ["/whats-on/music", "/live-music"],
  ["/whats-on/pop-ups", "/pop-ups"],
  ["/whats-on/third-spaces", "/third-spaces"],
];

/** Everything but the build-time checks; exported for tests/next-config.test.ts. */
export const nextConfig: NextConfig = {
  // Lets the dev server's HMR websocket accept connections from 127.0.0.1
  // (not just localhost) — needed for the Playwright e2e suite, which
  // navigates to http://127.0.0.1:<port>. Ignored outside development.
  allowedDevOrigins: ["127.0.0.1"],

  // Next streams generateMetadata into the body for any user agent outside its
  // built-in bot list (Google, Bing, Twitterbot, Slackbot, ...), so a link-preview
  // fetcher not on it (Telegram, Signal, Viber, in-app browsers,
  // Mastodon, Teams, iMessage variants, ...) would see no title or og: tags in
  // <head>. Block on metadata for every agent: our generateMetadata is one
  // indexed read.
  htmlLimitedBots: /.*/,

  // The image optimizer (/_next/image), for the site's own stock photos only (public/events, public/home: next/image and
  // lib/responsive-image.ts), resized to the box that shows them and served as AVIF or WebP. Only an image file (by its
  // extension) in those folders, with no query string: anything else is a 400, so the optimizer never fetches an app
  // route (an event's /events/{slug}/story-card above all). Organisers' event photos (/api/events/{id}/image) stay out
  // of it on purpose: an optimized copy can't be taken down. Next keeps serving its cached copy after the source starts
  // failing (a failed revalidation keeps the previous entry, and the image cache keeps every entry for at least
  // `minimumCacheTTL`), so an unpublished event's photo would outlive its route's hour (EVENT_IMAGE_CACHE) with no end.
  // Their route serves them as stored, or as the WebP copies made when they're uploaded (`&w=`, lib/event-photo-sizes.ts),
  // under the photo's own access rule and CDN hour. The stock photos change only with a deploy. tests/responsive-image.test.ts.
  images: {
    localPatterns: [
      { pathname: "/events/*.{jpg,jpeg,png,webp}", search: "" },
      { pathname: "/home/**/*.{jpg,jpeg,png,webp}", search: "" },
      // The owner's brand photos (the account pages' backdrop, components/auth/AuthShell.tsx).
      { pathname: "/brand/*.{jpg,jpeg,png,webp}", search: "" },
    ],
    formats: ["image/avif", "image/webp"],
    minimumCacheTTL: 3600,
  },

  // Files a server route reads from disk at a path the build's file tracing can't follow, added
  // to that route's function bundle on Vercel. The story card (lib/server/story-card-render.tsx,
  // lib/server/share-card-data.ts readDemoPhoto) reads its four TTFs and, in demo mode, the
  // sample photo named by the event (a dynamic path). The key is the route path as a picomatch
  // glob (brackets escaped); the files are from the project root. tests/next-config.test.ts pins
  // it; `npm run build` then lists them in the route's .nft.json (docs/architecture.md, "Story card").
  outputFileTracingIncludes: {
    "/events/\\[slug\\]/story-card": ["./app/fonts/og/InstrumentSans-*.ttf", "./public/events/*.{jpg,jpeg,png,webp}"],
  },

  // Usage analytics' first-party proxy: /ingest goes to PostHog (proxy.ts: only the endpoints the
  // browser needs, with cookies and Referer removed), so ad blockers don't skew the numbers. Only
  // with a key. PostHog's endpoints are slash-terminated (/ingest/e/) and Next's trailing-slash
  // redirect would strip the slash before the proxy sees the request, so with analytics on that
  // redirect is off and redirects() below puts it back for every other path.
  ...(analytics ? { skipTrailingSlashRedirect: true } : {}),
  async redirects() {
    // Emails tell organisers to go to sheltuh.com.au/organisers; the page is /organisers/apply.
    // /partners said the same as that page, in fewer words: links to it already out there go there too.
    const moved = [
      ...["/organisers", "/partners"].map((source) => ({ source, destination: "/organisers/apply", permanent: true })),
      // The category pages moved from /whats-on/{slug} to the Australia pages at the root (lib/listing-pages.ts).
      // Only these five: any other /whats-on address was a 404 and stays one.
      ...WHATS_ON_MOVES.map(([source, destination]) => ({ source, destination, permanent: true })),
    ];
    if (!analytics) return moved;
    return [...moved, { source: "/:path((?!ingest(?:/|$)).+)/", destination: "/:path", permanent: true }];
  },

  async headers() {
    return [
      // No page may be framed by another site (clickjacking): the legacy
      // header and the CSP directive that replaces it. Only frame-ancestors, so
      // no other content is restricted. And HTTPS only (HSTS). It comes first: when two rules set the
      // same header key, the later one wins, so /sw.js keeps its own CSP below.
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          // HTTPS only, for two years, once a browser has seen it over HTTPS (browsers ignore it
          // over plain http, so local dev is unaffected). Not includeSubDomains yet: that's only
          // safe once every subdomain serves HTTPS.
          { key: "Strict-Transport-Security", value: "max-age=63072000" },
        ],
      },
      // The service worker must never be served from a stale cache, or the kill
      // switch (docs/pwa.md) could not reach visitors. Matches Next's PWA guide.
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
      // Checkout pages carry a credential in the URL: the order id
      // (/checkout/success?session_id=…) or a confirmation token (in the
      // fragment of /checkout/confirm, which browsers never send, but belt and
      // braces). Never send the URL on as a Referer, and keep the pages out of
      // search indexes.
      {
        source: "/checkout/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // The pages emailed links open (a waitlist confirm or leave link, a
      // follower email's unsubscribe link) carry their token in the fragment:
      // the same headers as /checkout, so the URL is never a Referer and the
      // pages stay out of search indexes.
      {
        source: "/waitlist/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/following/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // The "Stop messages from {organiser}" link in a ticket-holder message
      // (/holder-messages/stop#token=…) carries its token in the fragment: the
      // same headers.
      {
        source: "/holder-messages/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // An account invite's link (/invite#token=…) carries its token in the
      // fragment: the same headers as the other emailed-link pages.
      {
        source: "/invite",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // An organiser link (/organisers/join#token=…) carries its token in the
      // fragment: the same headers.
      {
        source: "/organisers/join",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // A sent ticket's accept link (/tickets/accept#token=…) carries its token in the fragment, and a received
      // ticket's page shows its holder's QR code: the same headers.
      {
        source: "/tickets/accept",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/tickets/received/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // /admin/sales/connected?code=… carries a one-time code from Google (the
      // sales tracker's Gmail link): the same headers.
      {
        source: "/admin/sales/connected",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // /auth/callback?code=… carries a one-time sign-in code from Google or
      // Apple (via Supabase Auth): never send it on as a Referer, and keep the
      // page out of search indexes.
      {
        source: "/auth/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // /search?near=Fitzroy carries the visitor's suburb (lib/location.ts): send
      // only the origin as a Referer, to this site and to any other, so the
      // suburb never leaves in one (docs/architecture.md, "Location"). The API
      // client sets the same policy on its own requests (lib/api/client.ts).
      {
        source: "/search",
        headers: [{ key: "Referrer-Policy", value: "strict-origin" }],
      },
      // The usage analytics proxy relays PostHog's answers from our own origin: never sniffed as
      // anything else, and sandboxed with nothing allowed if one is ever opened as a page.
      ...(analytics
        ? [
            {
              source: "/ingest/:path*",
              headers: [
                { key: "X-Content-Type-Options", value: "nosniff" },
                { key: "Content-Security-Policy", value: "sandbox; default-src 'none'; frame-ancestors 'none'" },
              ],
            },
          ]
        : []),
      // The door scanner's self-hosted QR decoder (public/vendor/zxing-wasm/<version>/,
      // lib/check-in/detector.ts). The version is in the path and a new version gets a
      // new folder, so a file never changes at its URL: cache it for a year.
      {
        source: "/vendor/zxing-wasm/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      // The emails' self-hosted fonts (public/fonts/…, OFL; ticketFontFace in
      // lib/server/email-ticket-layout.ts) are fetched by @font-face, which is
      // always a CORS request. A webmail page, or the admin's email preview (a
      // sandboxed srcdoc iframe, so an opaque "null" origin), is another origin:
      // without this header the fetch fails and the text falls back to Arial.
      // Public files read without credentials, so any origin may read them.
      {
        source: "/fonts/:path*",
        headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
      },
    ];
  },
};

/**
 * Error tracking's build step (docs/DEPLOYMENT.md, "Error tracking (Sentry)"):
 * only with SENTRY_AUTH_TOKEN (a build-time secret, never committed), which
 * uploads the build's source maps to Sentry, so a production stack trace
 * points at our source. The maps are then removed from the build output (the
 * plugin's default for the hidden maps it turns on), so they're never served.
 * Without the token the config is exactly nextConfig: no upload, no plugin.
 * Sentry itself runs (or not) with SENTRY_DSN / NEXT_PUBLIC_SENTRY_DSN at
 * runtime either way (instrumentation.ts, instrumentation-client.ts).
 */
export function withErrorTracking(
  config: NextConfig,
  env: Record<string, string | undefined> = process.env,
): NextConfig {
  const authToken = env.SENTRY_AUTH_TOKEN?.trim();
  if (!authToken) return config;
  return withSentryConfig(config, {
    authToken,
    org: env.SENTRY_ORG?.trim(),
    project: env.SENTRY_PROJECT?.trim(),
    silent: !env.CI,
    telemetry: false,
    widenClientFileUpload: true,
    // Vercel bills an ISR write only when the output changed: keep what Sentry adds to a page identical between regenerations.
    deterministicPrerenders: true,
    // Errors only: no tracing (lib/sentry/options.ts) and no session replay, so leave their code out of the bundle.
    bundleSizeOptimizations: {
      excludeDebugStatements: true,
      excludeTracing: true,
      excludeReplayIframe: true,
      excludeReplayShadowDom: true,
      excludeReplayWorker: true,
    },
  });
}

/**
 * Next calls this with the phase it's loading the config for. The logo check
 * runs in the production-build phase only (`next build`, and `next typegen`,
 * which loads the config in that phase too); the Stripe key check above runs
 * on every load.
 */
export default function config(phase: string): NextConfig {
  if (phase === PHASE_PRODUCTION_BUILD) assertOAuthLogos(process.env.NEXT_PUBLIC_AUTH_PROVIDERS);
  return withErrorTracking(nextConfig);
}
