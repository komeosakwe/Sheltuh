import { whenSentryStarted } from "./started";

/**
 * Reports an error a page's error boundary caught (components/ErrorMessage.tsx):
 * React doesn't pass those on to the browser's own error event, so Sentry
 * wouldn't hear of them. Only with NEXT_PUBLIC_SENTRY_DSN; without it the SDK
 * is never downloaded (instrumentation-client.ts), and React has logged the
 * error to the console already. Sentry starts once the page has settled
 * (instrumentation-client.ts), and an error caught before then (a page that
 * fails as it first renders) waits for that start: sent before init, it
 * would be dropped.
 */
export function reportPageError(error: unknown): void {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  (whenSentryStarted() ?? Promise.resolve())
    .then(() => import("./client"))
    .then(({ captureException }) => {
      captureException(error);
    })
    .catch(() => {
      // Blocked (an ad blocker) or offline, as in instrumentation-client.ts.
    });
}
