/**
 * Error type every handler can throw to short-circuit to a specific HTTP
 * response (see lib/server/route.ts), plus JSON response helpers.
 */
export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public fieldErrors?: Record<string, string>,
    /**
     * Extra fields for the error body, beside `error` and `fieldErrors` (e.g.
     * the seat ids a seated checkout couldn't have). May echo the requester's
     * own input back to them (e.g. a refused email's `suggestion`: the address
     * they typed, its domain corrected), never anyone else's personal data.
     * Never logged.
     */
    public details?: Record<string, unknown>,
    /** Extra response headers (e.g. `Retry-After`). Never personal data. */
    public headers?: Record<string, string>,
  ) {
    super(message);
  }

  /**
   * A 429 that no wait lifts (a lifetime cap, e.g. an event's total holder
   * messages): runHandler sends it without the default Retry-After rather
   * than name a time after which trying again still fails. Set by `capReached`.
   */
  noRetryAfter = false;
}

/**
 * The Retry-After a 429 gets when its limit gave none (route.ts runHandler),
 * so no 429 goes without the header: the shortest window any rate limit here
 * has (1 minute), so it never tells a client to come back sooner than a real
 * window could reset. Every rate limit passes its own value (tooManyRequests).
 */
export const DEFAULT_RETRY_AFTER_SECONDS = 60;

/** A Retry-After header (RFC 9110 §10.2.3), in whole seconds, at least 1. */
export function retryAfterHeader(seconds: number): Record<string, string> {
  return { "retry-after": String(Math.max(1, Math.ceil(seconds))) };
}

/**
 * A rate-limit window as the private.take_*_rate_limit functions are given it
 * (an interval like "1 minute", "10 minutes", "24 hours", "1 day").
 */
export type RateWindow = `${number} ${"second" | "seconds" | "minute" | "minutes" | "hour" | "hours" | "day" | "days"}`;

const WINDOW_UNIT_SECONDS: Record<string, number> = { second: 1, minute: 60, hour: 3_600, day: 86_400 };

/**
 * A window's length in seconds. Every limiter here is a fixed window that
 * starts at its first hit and only answers allowed or not, so once it
 * refuses, it resets within this long: the honest Retry-After when the exact
 * reset isn't known. A day is 24 hours (the database's sessions run in UTC,
 * where interval '1 day' never meets a daylight-saving change).
 */
export function windowSeconds(window: RateWindow): number {
  const match = /^(\d+) (second|minute|hour|day)s?$/.exec(window);
  if (!match) throw new Error(`Unsupported rate-limit window: ${window}`);
  return Number(match[1]) * WINDOW_UNIT_SECONDS[match[2]];
}

/** Seconds until the next UTC midnight (at least 1): when an allowance per UTC day starts again. */
export function secondsUntilUtcMidnight(now: Date = new Date()): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

/**
 * A 429 that says when to try again: Retry-After `retryAfterSeconds`, the
 * time until the refusing limit resets or, when that isn't known, the
 * longest it can be (the window's length, `windowSeconds`; the longest of
 * them when one answer covers several limits). Never shorter than the real wait.
 */
export function tooManyRequests(
  message: string,
  retryAfterSeconds: number,
  fieldErrors?: Record<string, string>,
  details?: Record<string, unknown>,
): HttpError {
  return new HttpError(429, message, fieldErrors, details, retryAfterHeader(retryAfterSeconds));
}

/** A 429 no wait lifts (a lifetime cap): sent without any Retry-After (HttpError.noRetryAfter). */
export function capReached(message: string, fieldErrors?: Record<string, string>, details?: Record<string, unknown>): HttpError {
  const err = new HttpError(429, message, fieldErrors, details);
  err.noRetryAfter = true;
  return err;
}

export function json(status: number, body: unknown): Response {
  return Response.json(body, { status });
}

export const ok = (body: unknown) => json(200, body);
export const created = (body: unknown) => json(201, body);

/**
 * For responses about or for the signed-in caller: never stored by a browser,
 * CDN or proxy cache, so one member's data can't be served to another.
 */
export const PRIVATE_NO_STORE = { "cache-control": "private, no-store" } as const;

export const okPrivate = (body: unknown) => Response.json(body, { status: 200, headers: PRIVATE_NO_STORE });

/**
 * A 200 that a CDN may share between callers, under `cacheControl` (e.g.
 * `public, max-age=0, s-maxage=60, …`). Only for a response that's the same
 * for everyone: the handler must never read the caller's token, cookies or
 * anything else about them. Errors stay `private, no-store` (errorJson).
 */
export const okPublic = (body: unknown, cacheControl: string) =>
  Response.json(body, { status: 200, headers: { "cache-control": cacheControl } });
export const createdPrivate = (body: unknown) => Response.json(body, { status: 201, headers: PRIVATE_NO_STORE });
export const noContentPrivate = () => new Response(null, { status: 204, headers: PRIVATE_NO_STORE });

/** An error response: never cached either, since it can be about the caller (e.g. a 404 for their conversation). */
export const errorJson = (status: number, body: unknown, headers?: Record<string, string>) =>
  Response.json(body, { status, headers: { ...headers, ...PRIVATE_NO_STORE } });

/**
 * The largest JSON body the API reads (bytes). Far above any real request (an
 * event with a 4000-character description is a few KB), and small enough that
 * nothing downstream ever sees an unbounded string.
 */
export const MAX_JSON_BODY_BYTES = 256 * 1024;

const TOO_LARGE = "That request is too large.";

/** Reads the body as bytes, refusing (413) as soon as it passes `limit`, whatever Content-Length says. */
async function readCapped(req: Request, limit: number): Promise<string> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) throw new HttpError(413, TOO_LARGE);
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, TOO_LARGE);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * The request's body as text, exactly as sent (UTF-8, as Request.text()), for
 * a body that must be read whole before it's parsed (a signed webhook): 413
 * as soon as it passes `maxBytes`, whatever Content-Length says.
 */
export function readText(req: Request, maxBytes: number): Promise<string> {
  return readCapped(req, maxBytes);
}

/**
 * The request's JSON object, or {} if the body is missing, not JSON or not an
 * object. 413 if it's over `maxBytes` (default MAX_JSON_BODY_BYTES).
 */
export async function readJson<T = Record<string, unknown>>(
  req: Request,
  maxBytes: number = MAX_JSON_BODY_BYTES,
): Promise<Partial<T>> {
  let text: string;
  try {
    text = await readCapped(req, maxBytes);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    return {};
  }
  try {
    const body: unknown = JSON.parse(text);
    return body && typeof body === "object" ? (body as Partial<T>) : {};
  } catch {
    return {};
  }
}
