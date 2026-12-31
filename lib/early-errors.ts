/**
 * Uncaught errors and unhandled promise rejections from before error reporting has started. The reporters (Sentry,
 * PostHog) start once the page has settled (lib/page-settled.ts), so they don't slow its first paint; the errors of
 * those first seconds, a failed hydration above all, are kept here and handed to each reporter as it starts. Each is
 * kept as the reporters' own handlers would have seen it: the thrown value (or, for an error event with nothing
 * thrown, such as another origin's "Script error.", its message), which handler caught it, and when; so it's
 * reported as unhandled, at its own time, not as something the page caught later. In memory, at most
 * EARLY_ERRORS_KEPT; each reporter cleans what it sends as it does any other error (lib/sentry/scrub.ts,
 * lib/analytics-privacy.ts). Nothing is kept unless watchEarlyErrors is called (only when a reporter is on).
 */
export const EARLY_ERRORS_KEPT = 10;

export interface EarlyError {
  /** Which of the browser's handlers caught it. */
  source: "onerror" | "onunhandledrejection";
  /** What was thrown, or rejected with. Undefined when the error event carried no error object: then `message`. */
  value?: unknown;
  /** The error event's message, only when it carried no error object. */
  message?: string;
  /** When it happened (ms since the epoch). */
  at: number;
}

const kept: EarlyError[] = [];
let watching = false;

function keep(error: EarlyError): void {
  if (kept.length < EARLY_ERRORS_KEPT) kept.push(error);
}

/** Starts keeping errors, once. Call before anything can fail (instrumentation-client.ts). */
export function watchEarlyErrors(): void {
  if (watching || typeof window === "undefined") return;
  watching = true;
  window.addEventListener("error", (event) => {
    if (event.error !== undefined && event.error !== null) keep({ source: "onerror", value: event.error, at: Date.now() });
    // No error object (a script from another origin): its message is all there is. A failed image or script
    // load is an error event too, on the element, with no message: nothing to report.
    else if (typeof event.message === "string" && event.message) keep({ source: "onerror", message: event.message, at: Date.now() });
  });
  window.addEventListener("unhandledrejection", (event) => {
    if (event.reason !== undefined && event.reason !== null) keep({ source: "onunhandledrejection", value: event.reason, at: Date.now() });
  });
}

/**
 * The errors kept so far, for a reporter that is starting now: its own handlers catch everything from here on, so
 * read this once, straight after starting it.
 */
export function earlyErrors(): EarlyError[] {
  return [...kept];
}
