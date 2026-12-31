import { breadcrumbsIntegration, captureException, captureMessage, type getDefaultIntegrations, init, withScope } from "@sentry/nextjs";
import type { EarlyError } from "@/lib/early-errors";
import type { sentryOptions } from "./options";
import { maskBreadcrumbAttribute } from "./scrub";

// For errors a page caught itself (./report.ts).
export { captureException } from "@sentry/nextjs";

type Integration = ReturnType<typeof getDefaultIntegrations>[number];

/**
 * The browser's integrations: the SDK's defaults without BrowserTracing (the
 * page-load and navigation spans, and the `sentry-trace` / `baggage` headers
 * it adds to fetches: tracing is off, lib/sentry/options.ts), and with click
 * and key-press breadcrumbs that mask every element attribute that could
 * name a member (maskBreadcrumbAttribute). Exported for its test.
 */
export function browserIntegrations(defaults: Integration[]): Integration[] {
  return defaults
    .filter((integration) => integration.name !== "BrowserTracing")
    .map((integration) =>
      integration.name === "Breadcrumbs"
        ? breadcrumbsIntegration({ dom: { maskAttribute: maskBreadcrumbAttribute } })
        : integration,
    );
}

/**
 * The browser's Sentry start (instrumentation-client.ts loads this module
 * only with NEXT_PUBLIC_SENTRY_DSN). Named imports only, so the bundle keeps
 * just the SDK's core and what init's defaults use: no session replay or
 * feedback widget code is shipped.
 */
export function startBrowserSentry(options: NonNullable<ReturnType<typeof sentryOptions>>) {
  init({ ...options, integrations: browserIntegrations });
}

/**
 * The SDK's own names for what its global handlers catch (its GlobalHandlers integration), so an early error is
 * grouped and shown as any other uncaught one.
 */
const EARLY_MECHANISM = {
  onerror: "auto.browser.global_handlers.onerror",
  onunhandledrejection: "auto.browser.global_handlers.onunhandledrejection",
} as const;

/**
 * Hands over the errors from before the SDK was started (lib/early-errors.ts; instrumentation-client.ts calls this
 * straight after startBrowserSentry): each as unhandled, by the handler that caught it and at the time it happened,
 * not as something the page caught and reported now. One with no error object (another origin's "Script error.")
 * goes as a message.
 */
export function reportEarlyErrors(errors: readonly EarlyError[]): void {
  for (const error of errors) {
    withScope((scope) => {
      scope.addEventProcessor((event) => ({ ...event, timestamp: error.at / 1000 }));
      if (error.value !== undefined) {
        captureException(error.value, { mechanism: { type: EARLY_MECHANISM[error.source], handled: false } });
      } else if (error.message) {
        captureMessage(error.message, "error");
      }
    });
  }
}
