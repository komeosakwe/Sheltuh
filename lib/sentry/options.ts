import { scrubBreadcrumb, scrubEvent } from "./scrub";

/**
 * Error tracking's settings, shared by the server, edge and browser SDKs
 * (instrumentation.ts, instrumentation-client.ts; docs/DEPLOYMENT.md, "Error
 * tracking (Sentry)"). Without a DSN there are none and Sentry is never
 * started: demo mode, tests, CI and any build without the variables behave
 * exactly as before.
 */

/** Share of requests traced when SENTRY_TRACES_SAMPLE_RATE (or its NEXT_PUBLIC_ twin) isn't set. */
export const DEFAULT_TRACES_SAMPLE_RATE = 0.05;

/** A sample rate from the environment: a number from 0 to 1, else `fallback`. */
export function parseSampleRate(raw: string | undefined, fallback = DEFAULT_TRACES_SAMPLE_RATE): number {
  const text = raw?.trim();
  if (!text) return fallback;
  const rate = Number(text);
  return Number.isFinite(rate) && rate >= 0 && rate <= 1 ? rate : fallback;
}

export interface SentrySettings {
  dsn: string | undefined;
  environment: string | undefined;
  tracesSampleRate: string | undefined;
}

/**
 * The options every runtime starts Sentry with, or undefined (Sentry stays
 * off) without a DSN. Privacy first: no default PII (no IP address, cookies
 * or user), every event, transaction and breadcrumb scrubbed
 * (lib/sentry/scrub.ts), no session replay, local variables never captured,
 * and only a small share of requests traced.
 */
export function sentryOptions(settings: SentrySettings) {
  const dsn = settings.dsn?.trim();
  if (!dsn) return undefined;
  return {
    dsn,
    environment: settings.environment?.trim() || "production",
    tracesSampleRate: parseSampleRate(settings.tracesSampleRate),
    sendDefaultPii: false,
    // Node only (ignored elsewhere): a stack frame's variables can hold anything, a request body above all.
    includeLocalVariables: false,
    maxBreadcrumbs: 50,
    beforeSend: scrubEvent,
    beforeSendTransaction: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  };
}

/** The server's and edge runtime's settings: SENTRY_DSN, SENTRY_ENVIRONMENT (else Vercel's VERCEL_ENV), SENTRY_TRACES_SAMPLE_RATE. */
export function serverSentrySettings(env: Record<string, string | undefined> = process.env): SentrySettings {
  return {
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT || env.VERCEL_ENV,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
  };
}
