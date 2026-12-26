import { isRecord } from "./json";

/**
 * The app's own client for Sheltüh's API (the web's route handlers), with the web's ApiError semantics
 * (lib/api/client.ts): any HTTP error is an ApiError with the status and the body's `error`; status 0 means
 * the request didn't get an answer (no connection, or the timeout). Differences for a phone: the origin is
 * absolute (EXPO_PUBLIC_API_ORIGIN), the Bearer token is read fresh for every request, a failure to get one
 * is a 401, and a 429's (or 503's) Retry-After is parsed onto the error.
 */

/**
 * A currently valid access token, read right before each request. Rejects with SignedOutError when there's no
 * session, or with an ApiError (status 0) when it couldn't be refreshed for now (no connection): the session
 * may well still be good, so that's never read as signed out.
 */
export type GetToken = () => Promise<string>;

/** No session (and no retryable failure behind that): the person has to sign in again. */
export class SignedOutError extends Error {
  constructor() {
    super("You’ve been signed out. Sign in again.");
    this.name = "SignedOutError";
  }
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fieldErrors?: Record<string, string>,
    /** The whole error body, for routes that send more than `error` and `fieldErrors`. */
    public body?: Record<string, unknown>,
    /** How long the server asked us to wait (429, 503), in milliseconds; null when it didn't say. */
    public retryAfterMs: number | null = null,
    /**
     * An HTTP error without the API's own JSON error body (`{"error": …}`): a gateway's or proxy's error page (a 502,
     * a 504, Cloudflare's 524), or a body cut off. Sheltüh's route may or may not have run.
     */
    public bodyMissing = false,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * The server has no such route: its page for an unknown address (a 404 that isn't the API's JSON), or a route it knows
 * without this method (405). The app can be newer than the server, so each call to a new route has something to show for
 * this. An API's own 404 ("Event not found.") is never one. A proxy's or a Wi-Fi page's 404 looks the same, so what
 * shows for this always has a way to try again.
 */
export function isRouteMissing(error: unknown): boolean {
  return error instanceof ApiError && error.bodyMissing && (error.status === 404 || error.status === 405);
}

/**
 * No answer (status 0) because the signed-in account's token couldn't be had: it had expired, and renewing it failed or
 * took too long. Sheltüh itself was never asked, so "couldn't reach Sheltüh" may be untrue; the session may still be
 * good, so it isn't signed out either. The message is the offline one: a screen that can say more checks the class.
 */
export class SignInNotRenewedError extends ApiError {
  constructor(message = OFFLINE_MESSAGE) {
    super(0, message);
  }
}

/** Thrown when the caller's own signal aborts the request (never an ApiError). */
export class RequestAbortedError extends Error {
  constructor(
    /** It was still waiting for the account's token: the request was never sent. */
    public duringSignIn = false,
  ) {
    super("The request was cancelled.");
    this.name = "AbortError";
  }
}

export const REQUEST_TIMEOUT_MS = 30_000;
export const TIMED_OUT_MESSAGE = "Sheltüh took too long to answer. Try again.";
export const OFFLINE_MESSAGE = "Couldn’t reach Sheltüh. Check your connection, then try again.";
export const SIGNED_OUT_MESSAGE = "You’ve been signed out. Sign in again.";
/** A route this server doesn't have (isRouteMissing). */
export const NOT_AVAILABLE_YET_MESSAGE = "This isn’t available in the app yet.";
/** An error page in place of the API's answer: never its status to a person. */
export const SERVER_FAILED_MESSAGE = "Something went wrong on Sheltüh’s side. Try again in a moment.";
export const BUSY_MESSAGE = "Sheltüh’s busy right now. Wait a minute, then try again.";
/** The words for an HTTP error that came without the API's own. */
function wordsFor(status: number): string {
  if (status === 404 || status === 405) return NOT_AVAILABLE_YET_MESSAGE;
  return status === 429 ? BUSY_MESSAGE : SERVER_FAILED_MESSAGE;
}
/** A success whose body is missing or isn't JSON: a Wi-Fi sign-in page in the way, or a cut-off answer. */
export const INCOMPLETE_MESSAGE = "Sheltüh’s answer didn’t come through in full. Check your connection, then try again.";

/**
 * A Retry-After header in milliseconds from `now`: delta-seconds ("300") or an HTTP date. Null when absent or
 * unreadable; never negative.
 */
export function parseRetryAfter(value: string | null | undefined, now: number): number | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  if (!/[a-z]/i.test(trimmed)) return null;
  const at = Date.parse(trimmed);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

/** The headers the client sets itself (and only itself): RequestOptions.headers can't send these. */
export const OWN_HEADERS: readonly string[] = ["accept", "authorization", "content-type", "user-agent"];

/** The methods the app sends: reads, and a member's changes (PUT and DELETE for saving, unfollowing; PATCH for their profile). */
export type RequestMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface RequestOptions {
  method?: RequestMethod;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as it is, instead of `body`: an image, with its media type. */
  upload?: { bytes: Uint8Array<ArrayBuffer>; type: "image/jpeg" };
  /** Cancels the request: RequestAbortedError, even if the answer had already arrived. */
  signal?: AbortSignal;
  /** Defaults to REQUEST_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Send the Bearer token (default). False for public routes. */
  auth?: boolean;
  /**
   * Where this request's Bearer token comes from instead of the client's own reader (the signed-in account's): the
   * delete screen's re-authenticated session (AuthProvider's Reauthentication). Same failures as the client's.
   */
  getToken?: GetToken;
  /**
   * The one success status the route answers (DELETE /api/me's 204): any other 2xx didn't come from it (a Wi-Fi
   * sign-in page, a proxy), so it's INCOMPLETE_MESSAGE's ApiError 0, never a success.
   */
  successStatus?: number;
  /**
   * The route answers a success with no body (a 204: a beacon, an unfollow): a 2xx without JSON resolves to undefined
   * instead of the INCOMPLETE_MESSAGE error. Errors are still errors.
   */
  noContent?: true;
  /**
   * Extra request headers (an Idempotency-Key), sent with lower-case names. The client's own (OWN_HEADERS: accept,
   * content-type, authorization, user-agent) are the client's alone: one of those here is never sent.
   */
  headers?: Readonly<Record<string, string>>;
}

export interface ApiClient {
  /** The API's origin, e.g. https://sheltuh.com.au. */
  readonly origin: string;
  /** `path` is under /api: "/organisers/me/events/summary". */
  request<T>(path: string, options?: RequestOptions): Promise<T>;
  /** A same-origin path from the API (an event's `imageUrl`) as an absolute URL; anything else is dropped. */
  assetUrl(path: string | undefined): string | undefined;
}

export interface ApiClientConfig {
  /** Already checked (src/config/env.ts parseApiOrigin). */
  origin: string;
  getToken: GetToken;
  fetch?: typeof fetch;
  now?: () => number;
  /**
   * Sent as the user-agent of every request (src/api/user-agent.ts). Android's default (okhttp) reads as a bot to
   * the API's view counter, so the app names itself. Absent: the platform's own.
   */
  userAgent?: string;
  /** Told each HTTP error's status and body before it's thrown (src/app-update: "please update"). */
  onHttpError?: (status: number, body: Record<string, unknown> | undefined) => void;
}

function fieldErrorsOf(data: Record<string, unknown> | undefined): Record<string, string> | undefined {
  const raw = data?.fieldErrors;
  if (!isRecord(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) if (typeof value === "string") out[key] = value;
  return out;
}

/** Rejects once `signal` aborts, so a stuck token refresh can't outlast the timeout. */
function untilAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(new RequestAbortedError());
    else signal.addEventListener("abort", () => reject(new RequestAbortedError()));
  });
}

export function createApiClient({ origin, getToken, fetch: fetchImpl = globalThis.fetch, now = Date.now, userAgent, onHttpError }: ApiClientConfig): ApiClient {
  async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    // One signal for the request: the caller's, plus the timeout.
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.timeoutMs ?? REQUEST_TIMEOUT_MS);
    const callerSignal = options.signal;
    const forwardAbort = () => controller.abort();
    if (callerSignal?.aborted) forwardAbort();
    else callerSignal?.addEventListener("abort", forwardAbort);
    const stopped = untilAborted(controller.signal);
    // Never an unhandled rejection when nothing awaits it any more.
    stopped.catch(() => undefined);

    /** Why the request stopped, once it has: the caller's cancel, or the timeout. */
    const stopReason = (): Error | null => {
      if (callerSignal?.aborted) return new RequestAbortedError();
      if (timedOut) return new ApiError(0, TIMED_OUT_MESSAGE);
      return null;
    };

    try {
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(options.headers ?? {})) {
        const lower = name.toLowerCase();
        if (!OWN_HEADERS.includes(lower)) headers[lower] = value;
      }
      headers.accept = "application/json";
      if (userAgent) headers["user-agent"] = userAgent;
      if (options.upload) headers["content-type"] = options.upload.type;
      else if (options.body !== undefined) headers["content-type"] = "application/json";
      if (options.auth !== false) {
        let token: string;
        try {
          token = await Promise.race([(options.getToken ?? getToken)(), stopped]);
        } catch (error) {
          const stop = stopReason();
          if (stop instanceof RequestAbortedError) throw new RequestAbortedError(true);
          if (stop) throw new SignInNotRenewedError(TIMED_OUT_MESSAGE);
          if (error instanceof SignedOutError) throw new ApiError(401, SIGNED_OUT_MESSAGE);
          if (error instanceof ApiError) throw error;
          // Anything else (a refresh that threw): no answer for now, not signed out.
          throw new SignInNotRenewedError();
        }
        headers.authorization = `Bearer ${token}`;
      }

      let res: Response;
      try {
        res = await Promise.race([
          fetchImpl(`${origin}/api${path}`, {
            method: options.method ?? "GET",
            headers,
            body: options.upload ? options.upload.bytes : options.body === undefined ? undefined : JSON.stringify(options.body),
            signal: controller.signal,
          }),
          stopped,
        ]);
      } catch {
        throw stopReason() ?? new ApiError(0, OFFLINE_MESSAGE);
      }

      const contentType = res.headers.get("content-type") ?? "";
      // undefined: no JSON body (not JSON, unreadable, or cut off).
      const data: unknown = contentType.includes("application/json")
        ? await Promise.race([res.json() as Promise<unknown>, stopped]).catch(() => undefined)
        : undefined;
      // Stopped while the body was being read: never hand back a missing body as a result. An HTTP error whose
      // body the timeout cut off is still that error (its status and Retry-After); the caller's cancel always wins.
      const interrupted = stopReason();
      if (interrupted && (res.ok || interrupted instanceof RequestAbortedError)) throw interrupted;

      if (res.ok && options.successStatus !== undefined && res.status !== options.successStatus) {
        throw new ApiError(0, INCOMPLETE_MESSAGE);
      }
      if (!res.ok) {
        const body = isRecord(data) ? data : undefined;
        onHttpError?.(res.status, body);
        const apiMessage = typeof body?.error === "string" && body.error !== "" ? body.error : null;
        const retryAfterMs = res.status === 429 || res.status === 503 ? parseRetryAfter(res.headers.get("retry-after"), now()) : null;
        throw new ApiError(res.status, apiMessage ?? wordsFor(res.status), fieldErrorsOf(body), body, retryAfterMs, apiMessage === null);
      }
      // Every route answers JSON (but a 204: a beacon's, an unfollow's): a success without it didn't really reach
      // Sheltüh (or didn't arrive whole). A route that answers 204 says so (noContent); for any other, a 204 is as
      // incomplete as an empty 200.
      if (data === undefined || data === null) {
        if (options.noContent) return undefined as T;
        throw new ApiError(0, INCOMPLETE_MESSAGE);
      }
      return data as T;
    } finally {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", forwardAbort);
    }
  }

  return {
    origin,
    request,
    assetUrl(path) {
      if (!path || !path.startsWith("/") || path.startsWith("//")) return undefined;
      return `${origin}${path}`;
    },
  };
}
