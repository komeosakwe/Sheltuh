/**
 * Uncaught errors and unhandled promise rejections from before error reporting has started. The reporters (Sentry,
 * PostHog) start once the page has settled (lib/page-settled.ts), so they don't slow its first paint; the errors of
 * those first seconds, a failed hydration above all, are kept here and handed to each reporter as it starts. Only
 * the thrown values are kept (what the reporters' own handlers would have been given), in memory, at most
 * EARLY_ERRORS_KEPT; each reporter cleans what it sends as it does any other error (lib/sentry/scrub.ts,
 * lib/analytics-privacy.ts). Nothing is kept unless watchEarlyErrors is called (only when a reporter is on).
 */
export const EARLY_ERRORS_KEPT = 10;

const kept: unknown[] = [];
let watching = false;

function keep(value: unknown): void {
  if (kept.length < EARLY_ERRORS_KEPT && value !== undefined && value !== null) kept.push(value);
}

/** Starts keeping errors, once. Call before anything can fail (instrumentation-client.ts). */
export function watchEarlyErrors(): void {
  if (watching || typeof window === "undefined") return;
  watching = true;
  window.addEventListener("error", (event) => keep(event.error));
  window.addEventListener("unhandledrejection", (event) => keep(event.reason));
}

/**
 * The errors kept so far, for a reporter that is starting now: its own handlers catch everything from here on, so
 * read this once, straight after starting it.
 */
export function earlyErrors(): unknown[] {
  return [...kept];
}
