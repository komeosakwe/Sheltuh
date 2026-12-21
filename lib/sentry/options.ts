import type { ExhaustiveDataCollection, init, NodeOptions } from "@sentry/nextjs";
import { blankSpan, scrubBreadcrumb, scrubEvent } from "./scrub";

/**
 * Error tracking's settings, shared by the server, edge and browser SDKs
 * (instrumentation.ts, instrumentation-client.ts; docs/DEPLOYMENT.md, "Error
 * tracking (Sentry)"). Without a DSN there are none and Sentry is never
 * started: demo mode, tests, CI and any build without the variables behave
 * exactly as before.
 */

export interface SentrySettings {
  dsn: string | undefined;
  environment: string | undefined;
}

/**
 * What the SDK may collect on its own (@sentry/nextjs 11's replacement for
 * sendDefaultPii, which no longer exists): nothing about the person or the
 * request. No user (and so no IP address: the browser SDK then also tells
 * Sentry `infer_ip: "never"`, so it doesn't take the address from the
 * connection), no cookies, headers, bodies, query strings, database query
 * data, queue arguments, GraphQL, AI or MCP payloads, and no stack frames'
 * variables. `satisfies ExhaustiveDataCollection` names every key, so an SDK
 * update that adds a new kind of data fails the type check until it's
 * decided here.
 */
export const DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  // Lines of our own source around each stack frame: code, not data (the SDK's default).
  frameContextLines: 5,
} satisfies ExhaustiveDataCollection;

/**
 * The options every runtime starts Sentry with, or undefined (Sentry stays
 * off) without a DSN. Errors only:
 *
 *   - No tracing. There's no tracesSampleRate or tracesSampler, which is what
 *     switches tracing off in the SDK (a rate of 0 isn't enough: an incoming
 *     `sentry-trace` header saying "sampled" would still be followed), so no
 *     span or transaction is recorded or sent. Spans would carry request
 *     headers and URLs with their query strings, which beforeSend never sees.
 *     The server's SENTRY_TRACES_SAMPLE_RATE is ignored (startWithoutTracing).
 *   - tracePropagationTargets is empty: no `sentry-trace` or `baggage` header
 *     is added to any outgoing request (Stripe, Supabase, Google, PostHog).
 *   - Belt and braces, should a span ever be recorded anyway: ignoreSpans
 *     matches every named span, and beforeSendSpan empties whatever is left
 *     (it can't drop a span: the SDK sends a span unchanged when the callback
 *     returns nothing).
 *   - dataCollection: DATA_COLLECTION; includeLocalVariables off too.
 *   - Every event and breadcrumb scrubbed (lib/sentry/scrub.ts); no session
 *     replay.
 */
export function sentryOptions(settings: SentrySettings) {
  const dsn = settings.dsn?.trim();
  if (!dsn) return undefined;
  return {
    dsn,
    environment: settings.environment?.trim() || "production",
    tracePropagationTargets: [],
    ignoreSpans: [/[\s\S]/],
    beforeSendSpan: blankSpan,
    dataCollection: DATA_COLLECTION,
    // Node only (ignored elsewhere): a stack frame's variables can hold anything, a request body above all.
    includeLocalVariables: false,
    maxBreadcrumbs: 50,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  } satisfies NodeOptions;
}

/** The server's and edge runtime's settings: SENTRY_DSN, SENTRY_ENVIRONMENT (else Vercel's VERCEL_ENV). */
export function serverSentrySettings(env: Record<string, string | undefined> = process.env): SentrySettings {
  return {
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT || env.VERCEL_ENV,
  };
}

/**
 * Environment variables the server and edge SDKs read on their own to switch
 * tracing on when the options set no rate (@sentry/node and
 * @sentry/vercel-edge both read SENTRY_TRACES_SAMPLE_RATE).
 */
export const TRACING_ENV_VARS = ["SENTRY_TRACES_SAMPLE_RATE"] as const;

/** A started SDK client (what Sentry.init returns). */
type Client = NonNullable<ReturnType<typeof init>>;

/**
 * Starts the server or edge SDK (instrumentation.ts) with tracing off whatever
 * the environment says: TRACING_ENV_VARS are removed from `env` before the
 * SDK reads them (a warning names the variable, never its value), and the
 * started client's options lose any trace rate or sampler afterwards (the SDK
 * asks its client's options whether to trace each time a span would start).
 * Returns the client, if one was started.
 */
export function startWithoutTracing<O>(
  init: (options: O) => Client | undefined,
  options: O,
  env: Record<string, string | undefined> = process.env,
): Client | undefined {
  for (const name of TRACING_ENV_VARS) {
    if (env[name] === undefined) continue;
    console.warn(`${name} is ignored: error tracking sends errors only, never traces.`);
    try {
      delete env[name];
    } catch {
      // A read-only environment (some edge runtimes): the client's options are stripped below either way.
    }
  }
  const client = init(options);
  if (client) {
    const started = client.getOptions();
    delete started.tracesSampleRate;
    delete started.tracesSampler;
  }
  return client;
}
