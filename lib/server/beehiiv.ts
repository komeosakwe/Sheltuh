/**
 * beehiiv, server side only (docs/architecture.md, "Weekly email
 * (beehiiv)"): the weekly email's subscriber list. Our database holds the
 * record of consent (private.newsletter_*); beehiiv gets a copy through the
 * two calls here, made by the sync worker (lib/server/newsletter.ts) with
 * BEEHIIV_API_KEY in a header. Nothing else in the app talks to beehiiv, so
 * whatever turns out to differ in beehiiv's API is fixed in this file only.
 *
 * Never log an address, the key, a URL (an unsubscribe's URL holds the
 * address) or a response body: results carry a fixed code only
 * (^[a-z_]{1,40}$, stored as last_sync_error).
 *
 * Assumptions, unverified: developers.beehiiv.com couldn't be read when this
 * was written (the build proxy blocks it), so the shape below is from
 * beehiiv's v2 API as documented publicly before then. Check each one on the
 * owner's own address before go-live (docs/DEPLOYMENT.md, "Weekly email"):
 *   1. Subscribe: POST {API}/publications/{publicationId}/subscriptions with
 *      a JSON body {email, reactivate_existing, send_welcome_email,
 *      utm_source, utm_medium, double_opt_override}; any 2xx is success
 *      (200 or 201, including an address beehiiv already has).
 *   2. `double_opt_override: "off"` skips beehiiv's own double opt-in (we
 *      confirm addresses ourselves: the footer's link, or a verified
 *      account), and `reactivate_existing: true` re-subscribes an address
 *      that had unsubscribed (false leaves it as it is).
 *   3. `send_welcome_email` decides whether beehiiv sends the publication's
 *      welcome email for this subscribe.
 *   4. Unsubscribe: PUT {API}/publications/{publicationId}/subscriptions/
 *      by_email/{encodeURIComponent(email)} with {unsubscribe: true}; 404
 *      means beehiiv has no such subscriber. That is "nothing to undo" only
 *      if beehiiv never accepted a subscribe of the row (the worker decides,
 *      from provider_subscribed); otherwise it's retried and alerted on.
 *      Addresses are sent lower-cased in both calls, so beehiiv's lookup by
 *      email finds what the subscribe created whatever its case.
 *   5. Auth is `Authorization: Bearer <API key>`; a bad or revoked key, or
 *      a key without access to the publication, is 401 or 403.
 *   6. 429 may carry Retry-After (seconds or an HTTP date); 400 or 422 on a
 *      subscribe means beehiiv refuses the address itself (invalid, or
 *      blocked), and retrying won't change that.
 *   7. A publication id is `pub_` and a UUID.
 */
import type { NewsletterSource } from "@/lib/newsletter";

export const BEEHIIV_API_ORIGIN = "https://api.beehiiv.com";

/** One call's limit. No retries inside the adapter: the worker's back-off is the retry. */
export const BEEHIIV_TIMEOUT_MS = 8_000;

/**
 * The longest a Retry-After is honoured for: a subscribe 7 days, an
 * unsubscribe 24 hours (an opt-out shouldn't wait days on the provider's
 * say-so; the worker's own back-off still applies on top).
 */
export const BEEHIIV_MAX_RETRY_AFTER_SECONDS = { subscribe: 7 * 24 * 3600, unsubscribe: 24 * 3600 } as const;

/** `pub_` and a UUID, as beehiiv shows it in Settings → API (lower or upper case hex). */
export const BEEHIIV_PUBLICATION_ID_PATTERN = /^pub_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a call came to. `code` matches ^[a-z_]{1,40}$ and is safe to log and store. */
export type NewsletterProviderResult =
  | { ok: true }
  /**
   * Network, timeout, 5xx, 429 (with `retryAfterSeconds` when the provider said, capped), anything unexpected: try
   * again later. `unsent`: the provider answered without acting on the call (429).
   */
  | { ok: false; kind: "retry"; code: string; retryAfterSeconds?: number; unsent?: true }
  /** An unsubscribe of an address the provider doesn't have (404): done only if it never accepted a subscribe of it. */
  | { ok: false; kind: "missing"; code: "not_found" }
  /** The provider refuses this subscribe for good (400 / 422): the address itself. Never acted on. */
  | { ok: false; kind: "rejected"; code: string }
  /** Our key or publication is wrong (401 / 403, or 404 on a subscribe): retried after the back-off, and logged as a configuration error. Never acted on. */
  | { ok: false; kind: "config"; code: string };

export interface NewsletterSubscribeOptions {
  /** Where the latest action came from: sent as utm_medium. */
  source: NewsletterSource;
  /** Re-subscribe an address the provider has as unsubscribed (only on the first attempt for an action). */
  reactivate: boolean;
  /** Let the provider send its welcome email (only the first subscribe it ever gets from us). */
  welcome: boolean;
}

/** The weekly email's provider: the sync worker's only way to it. */
export interface NewsletterProvider {
  subscribe(email: string, options: NewsletterSubscribeOptions): Promise<NewsletterProviderResult>;
  unsubscribe(email: string): Promise<NewsletterProviderResult>;
}

type Fetch = typeof fetch;

/** Retry-After (RFC 9110 §10.2.3) in whole seconds: delay-seconds or an HTTP date; undefined if absent or unreadable. */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  // IMF-fixdate only ("Sun, 06 Nov 1994 08:49:37 GMT", what senders must use): Date.parse alone takes "-5" as a year.
  if (!/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(trimmed)) return undefined;
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, Math.ceil((at - now) / 1000));
}

/**
 * The provider for BEEHIIV_API_KEY and BEEHIIV_PUBLICATION_ID (both
 * trimmed), or null when either is unset or the publication id isn't `pub_`
 * and a UUID (logged once by the caller, naming the variables only).
 */
export function createBeehiiv(
  apiKey: string | undefined,
  publicationId: string | undefined,
  fetchImpl: Fetch = fetch,
): NewsletterProvider | null {
  const key = apiKey?.trim();
  const publication = publicationId?.trim();
  if (!key || !publication || !BEEHIIV_PUBLICATION_ID_PATTERN.test(publication)) return null;
  const base = `${BEEHIIV_API_ORIGIN}/v2/publications/${encodeURIComponent(publication)}/subscriptions`;

  async function call(url: string, method: "POST" | "PUT", body: unknown): Promise<Response | NewsletterProviderResult> {
    try {
      return await fetchImpl(url, {
        method,
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(BEEHIIV_TIMEOUT_MS),
        cache: "no-store",
        // A redirect would carry the key somewhere else: refused.
        redirect: "error",
      });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      return { ok: false, kind: "retry", code: timedOut ? "timeout" : "network" };
    }
  }

  /** The body is never read for an error (never logged); released either way. */
  async function discard(res: Response): Promise<void> {
    await res.body?.cancel().catch(() => {});
  }

  /** What a non-2xx answer means, the same for both calls apart from 400/422/404 (decided by the caller). */
  function common(res: Response, maxRetryAfterSeconds: number): NewsletterProviderResult | undefined {
    if (res.status === 401 || res.status === 403) return { ok: false, kind: "config", code: "provider_auth" };
    if (res.status === 429) {
      const said = parseRetryAfter(res.headers.get("retry-after"));
      const retryAfterSeconds = said === undefined ? undefined : Math.min(said, maxRetryAfterSeconds);
      return { ok: false, kind: "retry", code: "rate_limited", unsent: true, ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) };
    }
    if (res.status >= 500) return { ok: false, kind: "retry", code: "server_error" };
    return undefined;
  }

  return {
    async subscribe(email, options) {
      const res = await call(base, "POST", {
        email: email.toLowerCase(),
        reactivate_existing: options.reactivate,
        send_welcome_email: options.welcome,
        utm_source: "sheltuh",
        utm_medium: options.source,
        double_opt_override: "off",
      });
      if (!(res instanceof Response)) return res;
      await discard(res);
      if (res.ok) return { ok: true };
      const known = common(res, BEEHIIV_MAX_RETRY_AFTER_SECONDS.subscribe);
      if (known) return known;
      if (res.status === 400 || res.status === 422) return { ok: false, kind: "rejected", code: "invalid_request" };
      // The publication isn't there (or not for this key).
      if (res.status === 404) return { ok: false, kind: "config", code: "not_found" };
      return { ok: false, kind: "retry", code: "unexpected_status" };
    },

    async unsubscribe(email) {
      const res = await call(`${base}/by_email/${encodeURIComponent(email.toLowerCase())}`, "PUT", { unsubscribe: true });
      if (!(res instanceof Response)) return res;
      await discard(res);
      if (res.ok) return { ok: true };
      // Not there: the worker decides whether that's done (provider_subscribed).
      if (res.status === 404) return { ok: false, kind: "missing", code: "not_found" };
      const known = common(res, BEEHIIV_MAX_RETRY_AFTER_SECONDS.unsubscribe);
      if (known) return known;
      // An unsubscribe is never given up on: every other answer is retried.
      return { ok: false, kind: "retry", code: res.status === 400 || res.status === 422 ? "invalid_request" : "unexpected_status" };
    },
  };
}
