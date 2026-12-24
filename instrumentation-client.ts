import { initAnalytics } from "@/lib/analytics";
import { sentryOptions } from "@/lib/sentry/options";

/**
 * Runs in the browser before the app hydrates (Next's instrumentation-client).
 * Starts usage analytics, which does nothing unless NEXT_PUBLIC_POSTHOG_KEY is
 * set, the site is live (not the demo) and the visitor hasn't asked not to be
 * tracked (docs/architecture.md, "Usage analytics (PostHog)").
 */
initAnalytics();

/**
 * Browser error tracking (docs/DEPLOYMENT.md, "Error tracking (Sentry)"): only
 * with NEXT_PUBLIC_SENTRY_DSN, which is inlined at build time, so without it
 * the SDK is never downloaded. With it, the SDK loads as a separate chunk
 * straight away; errors only (no tracing, no session replay), every event
 * scrubbed (lib/sentry/scrub.ts).
 */
const sentry = sentryOptions({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NEXT_PUBLIC_VERCEL_ENV,
});

if (sentry) {
  import("@/lib/sentry/client")
    .then(({ startBrowserSentry }) => startBrowserSentry(sentry))
    .catch(() => {
      // Blocked (an ad blocker) or offline: the site works without it.
    });
}
