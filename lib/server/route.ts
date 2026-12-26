import { refuseOldApp } from "./app-min-version";
import { getDeps, type Deps } from "./deps";
import { redactForLog } from "./email-address";
import { DEFAULT_RETRY_AFTER_SECONDS, errorJson, HttpError, retryAfterHeader } from "./http";
import { reportServerError, summariseRequest } from "./monitoring";

type Params = Record<string, string>;

export type Handler<P extends Params = Params> = (req: Request, params: P, deps: Deps) => Promise<Response>;

/**
 * An unexpected error's message as it may be logged (redactForLog): email
 * addresses and order ids redacted (a Stripe error can quote our idempotency
 * key, e.g. `checkout-session-ord_…`), control characters dropped, length
 * bounded.
 */
export function errorMessageForLog(err: unknown): string {
  return redactForLog(err instanceof Error ? err.message : "unknown error");
}

/**
 * An HttpError's response headers. A 429 always says when to try again: one
 * whose limit gave no Retry-After gets DEFAULT_RETRY_AFTER_SECONDS, unless no
 * wait lifts it (HttpError.noRetryAfter, `capReached`).
 */
function errorHeaders(err: HttpError): Record<string, string> | undefined {
  if (err.statusCode !== 429 || err.noRetryAfter) return err.headers;
  if (err.headers && Object.keys(err.headers).some((name) => name.toLowerCase() === "retry-after")) return err.headers;
  return { ...err.headers, ...retryAfterHeader(DEFAULT_RETRY_AFTER_SECONDS) };
}

/**
 * Whether an HttpError is worth reporting to error tracking: a 500 or 502 (a
 * fault of ours or a provider's). Never a 4xx (the caller's mistake, or a
 * refusal by design), and never a 503: that's the API's designed "switched
 * off" or "busy, try again" answer (a paused feature, a full queue).
 */
export function isReportedHttpError(err: HttpError): boolean {
  return err.statusCode >= 500 && err.statusCode !== 503;
}

/**
 * Runs a handler, turning a thrown HttpError into its response and anything
 * else into a bare 500. Error responses are `private, no-store`: many are
 * about the caller (their conversation, their block), and none is worth caching.
 * Every 429 carries Retry-After, except a lifetime cap (errorHeaders).
 * An app version below APP_MIN_VERSION is refused first (app-min-version.ts).
 * Unexpected errors, and the HttpErrors isReportedHttpError picks, go to
 * error tracking (lib/server/monitoring.ts; nothing without SENTRY_DSN),
 * with the method, path and status only, never the request's body or headers.
 */
export async function runHandler<P extends Params>(
  handler: Handler<P>,
  req: Request,
  params: P,
  deps: Deps,
): Promise<Response> {
  const refused = refuseOldApp(req);
  if (refused) return refused;
  try {
    return await handler(req, params, deps);
  } catch (err) {
    if (err instanceof HttpError) {
      if (isReportedHttpError(err)) await reportServerError(err, summariseRequest(req), err.statusCode, deps.defer);
      return errorJson(err.statusCode, { ...err.details, error: err.message, fieldErrors: err.fieldErrors }, errorHeaders(err));
    }
    // Never log request bodies or tokens — they carry personal data.
    console.error("Unhandled API error:", errorMessageForLog(err));
    await reportServerError(err, summariseRequest(req), 500, deps.defer);
    return errorJson(500, { error: "Something went wrong." });
  }
}

/** Adapts a handler to a Next.js route export: `export const POST = route(applyAsOrganiser);` */
export function route<P extends Params>(handler: Handler<P>) {
  return async (req: Request, ctx: { params: Promise<P> }) => {
    let deps: Deps;
    try {
      deps = getDeps();
    } catch (err) {
      console.error("API misconfigured:", errorMessageForLog(err));
      await reportServerError(err, summariseRequest(req), 500);
      return errorJson(500, { error: "Something went wrong." });
    }
    return runHandler(handler, req, await ctx.params, deps);
  };
}
