import type { Instrumentation } from "next";

/**
 * Server-side error tracking (Next's instrumentation file; docs/DEPLOYMENT.md,
 * "Error tracking (Sentry)"). Only with SENTRY_DSN: without it Sentry is never
 * loaded and nothing is reported, so demo mode, tests and builds without the
 * variable are unchanged. The SDK is imported lazily for the same reason.
 * Errors only: tracing stays off whatever the environment says
 * (startWithoutTracing, lib/sentry/options.ts).
 *
 * onRequestError reports what Next itself catches (a page or layout that
 * throws while rendering). The API's own route handlers catch everything
 * (lib/server/route.ts) and report their 500s there.
 */
export async function register() {
  if (!process.env.SENTRY_DSN?.trim()) return;
  const [Sentry, { sentryOptions, serverSentrySettings, startWithoutTracing }] = await Promise.all([
    import("@sentry/nextjs"),
    import("./lib/sentry/options"),
  ]);
  const options = sentryOptions(serverSentrySettings());
  if (options) startWithoutTracing(Sentry.init, options);
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (!process.env.SENTRY_DSN?.trim()) return;
  const Sentry = await import("@sentry/nextjs");
  Sentry.captureRequestError(error, request, context);
};
