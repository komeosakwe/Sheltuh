import { analyticsConfig, browserOptedOut, initAnalytics } from "@/lib/analytics";
import { earlyErrors, watchEarlyErrors } from "@/lib/early-errors";
import { whenPageSettled } from "@/lib/page-settled";
import { sentryOptions } from "@/lib/sentry/options";
import { sentryStarts } from "@/lib/sentry/started";

/**
 * Runs in the browser before the app hydrates (Next's instrumentation-client).
 * Usage analytics and error tracking are set up here but neither is downloaded
 * or started until the page has settled (lib/page-settled.ts: loaded and idle,
 * or the visitor's first press, key, touch or turn of the wheel): nobody waits for them, and on a
 * slow phone their script otherwise competes with the page's own first paint
 * and photo. What happens before then isn't lost: analytics calls queue until
 * PostHog is up (lib/analytics.ts), and errors are kept and handed over when
 * each reporter starts (lib/early-errors.ts).
 *
 * Usage analytics does nothing unless NEXT_PUBLIC_POSTHOG_KEY is set, the site
 * is live (not the demo) and the visitor hasn't asked not to be tracked
 * (docs/architecture.md, "Usage analytics (PostHog)").
 */
const settled = whenPageSettled();

/**
 * Browser error tracking (docs/DEPLOYMENT.md, "Error tracking (Sentry)"): only
 * with NEXT_PUBLIC_SENTRY_DSN, which is inlined at build time, so without it
 * the SDK is never downloaded. With it, the SDK loads as a separate chunk once
 * the page has settled; errors only (no tracing, no session replay), every
 * event scrubbed (lib/sentry/scrub.ts).
 */
const sentry = sentryOptions({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NEXT_PUBLIC_VERCEL_ENV,
});

if (sentry || (analyticsConfig() && !browserOptedOut())) watchEarlyErrors();

initAnalytics(settled);

if (sentry) {
  const started = settled
    .then(() => import("@/lib/sentry/client"))
    .then(({ startBrowserSentry, reportEarlyErrors }) => {
      startBrowserSentry(sentry);
      reportEarlyErrors(earlyErrors());
    });
  // An error a page's error boundary catches before then waits for this (lib/sentry/report.ts).
  sentryStarts(started);
  started.catch(() => {
    // Blocked (an ad blocker) or offline: the site works without it.
  });
}
