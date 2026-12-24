import { breadcrumbsIntegration, type getDefaultIntegrations, init } from "@sentry/nextjs";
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
