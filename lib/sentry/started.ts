/**
 * When the browser's Sentry has started. It starts late (instrumentation-client.ts: once the page has settled), and
 * an error a page's error boundary caught in the meantime (./report.ts) must wait for it: captureException before
 * init goes nowhere. Kept apart from ./client.ts so that knowing this never downloads the SDK.
 */
let started: Promise<void> | null = null;

/** instrumentation-client.ts: `when` resolves once init has run, and rejects if the SDK couldn't be loaded. */
export function sentryStarts(when: Promise<void>): void {
  started = when;
}

/** Null when nothing has said Sentry will start (no DSN, or outside the browser's start-up). */
export function whenSentryStarted(): Promise<void> | null {
  return started;
}
