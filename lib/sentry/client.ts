import { captureRouterTransitionStart, init } from "@sentry/nextjs";
import type { sentryOptions } from "./options";

/**
 * The browser's Sentry start (instrumentation-client.ts loads this module
 * only with NEXT_PUBLIC_SENTRY_DSN). Named imports only, so the bundle keeps
 * just the SDK's core and what init's defaults use: no session replay or
 * feedback widget code is shipped.
 */
export function startBrowserSentry(options: NonNullable<ReturnType<typeof sentryOptions>>) {
  init(options);
  return captureRouterTransitionStart;
}
