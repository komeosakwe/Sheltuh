import type { Breadcrumb, Event } from "@sentry/nextjs";

/**
 * Error tracking's privacy filter (docs/DEPLOYMENT.md, "Error tracking
 * (Sentry)"). Every error event and breadcrumb passes through here before
 * the SDK sends or keeps it (beforeSend and beforeBreadcrumb in
 * lib/sentry/options.ts), on the server and in the browser, so the rule of
 * the server logs holds for Sentry too: no request bodies, no tokens, no
 * email addresses, no cookies. Tracing is off (no spans or transactions are
 * recorded, lib/sentry/options.ts), so nothing else leaves; blankSpan is only
 * the last guard should one ever be.
 *
 *   - The request: its body, cookies, query string and environment are
 *     dropped, and of its headers only a short allowlist is kept (never
 *     Authorization, Cookie, Referer, the client's IP or Vercel's location
 *     headers). Its URL loses its query string and fragment (an emailed
 *     link's `#token=…`, the confirmation page's `?session_id=…`).
 *   - The user: dropped. Sentry is never told who a member is.
 *   - Free text (messages, exception values, breadcrumbs, tags, extra,
 *     contexts): email addresses, bearer tokens, JWTs, API keys and client
 *     secrets, order ids, the values of URL parameters with sensitive names
 *     and long opaque strings are replaced (redactText).
 *   - The trace context keeps its ids only.
 *
 * Stack traces (file names and line numbers) and the SDK's own metadata are
 * left as they are: they hold code locations, not data.
 *
 * The patterns run in linear time (no nested or overlapping quantifiers over
 * the same characters) on text cut to MAX_TEXT first: an error message is
 * whatever the failing code put in it, possibly a client's input.
 */

// As redactForLog's (lib/server/email-address.ts): the domain may be empty, so an address cut short is still caught.
// The local part is bounded (64, as RFC 5321), so a long run without an @ costs at most 64 steps per position;
// `%40` is an @ escaped in a URL.
const EMAIL_LIKE = /[^\s<>"'(),;:@/=&?#]{1,64}(?:@|%40)[^\s<>"'(),;:@/?#&%]{0,255}/g;
const AUTH_SCHEME = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT_LIKE = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.?[A-Za-z0-9_-]*/g;
// Stripe and Supabase keys (sk_, rk_, pk_, whsec_, sb_secret_, sb_publishable_) and Stripe client secrets (pi_…_secret_…).
const API_KEY_LIKE = /\b(?:sk|rk|pk|whsec|sb_secret|sb_publishable)_[A-Za-z0-9_]{6,}/g;
const CLIENT_SECRET_LIKE = /\b[A-Za-z0-9_]+_secret_[A-Za-z0-9]+/g;
// The confirmation page's credential, as lib/server/email-address.ts redactForLog.
const ORDER_ID_LIKE = /ord_[0-9a-f]+/gi;
// A URL parameter (query, fragment or `;` parameter): its separator, a bounded name and its value. Whether the
// name says it's a credential or personal (SENSITIVE_NAME) is decided in the replacer, not by the pattern. The value
// stops at `?` and `;` too, so a URL inside a value (`?next=/verify?token=…`) has its own parameters matched.
const URL_PARAM = /([?&#;])([^=&#\s;?]{1,100})=([^&#\s;?]*)/g;
const SENSITIVE_NAME = /token|secret|key|code|session|password|passwd|email|signature|sig|auth|jwt|otp|order|access/i;
// Anything 32 characters or longer of token-ish characters (access and refresh tokens, link tokens, hashes).
const LONG_OPAQUE = /\b[A-Za-z0-9_-]{32,}\b/g;

/** Longest string scrubbed; anything longer is cut first, so the patterns never run over an unbounded string. */
const MAX_TEXT = 8_192;

/** Text with anything that looks like a credential or personal data replaced. */
export function redactText(text: string): string {
  return text
    .slice(0, MAX_TEXT)
    .replace(URL_PARAM, (param, separator: string, name: string) =>
      SENSITIVE_NAME.test(name) ? `${separator}${name}=[redacted]` : param,
    )
    .replace(AUTH_SCHEME, "$1 [redacted]")
    .replace(JWT_LIKE, "[jwt]")
    .replace(API_KEY_LIKE, "[key]")
    .replace(CLIENT_SECRET_LIKE, "[secret]")
    .replace(EMAIL_LIKE, "[email]")
    .replace(ORDER_ID_LIKE, "ord_[redacted]")
    .replace(LONG_OPAQUE, "[redacted]");
}

/** A URL without its query string or fragment (and redacted, for a path that carries an id). Not a URL: redacted text. */
export function stripUrl(url: string): string {
  const cut = url.search(/[?#]/);
  return redactText(cut === -1 ? url : url.slice(0, cut));
}

/** Request headers worth keeping: none of them carries a credential, a cookie, the client's address or location. */
const KEPT_HEADERS = new Set(["user-agent", "content-type", "content-length", "accept", "accept-language"]);

/** Walks a value (objects and arrays, to a bounded depth), redacting every string. */
function scrubValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return redactText(value);
  if (depth > 6 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) out[key] = scrubValue(inner, depth + 1);
  return out;
}

function scrubRecord<T extends Record<string, unknown>>(record: T | undefined): T | undefined {
  return record === undefined ? undefined : (scrubValue(record) as T);
}

/** A breadcrumb with its URLs cut to the path and its text redacted; console arguments dropped. */
export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb {
  const out: Breadcrumb = { ...crumb };
  if (typeof out.message === "string") out.message = redactText(out.message);
  if (out.data) {
    const data: Record<string, unknown> = { ...out.data };
    // A console call's raw arguments can be anything (an object with an email in it): the message is enough.
    delete data.arguments;
    for (const key of ["url", "from", "to"]) {
      if (typeof data[key] === "string") data[key] = stripUrl(data[key] as string);
    }
    out.data = scrubValue(data) as Record<string, unknown>;
  }
  return out;
}

/**
 * An error event as it may leave for Sentry (beforeSend). Never drops the
 * event itself: an error is still worth knowing about without its data.
 */
export function scrubEvent<T extends Event>(event: T): T {
  const out: T = { ...event };
  delete out.user;
  if (typeof out.message === "string") out.message = redactText(out.message);
  if (out.logentry) {
    out.logentry = {
      ...out.logentry,
      ...(typeof out.logentry.message === "string" ? { message: redactText(out.logentry.message) } : {}),
      ...(out.logentry.params ? { params: scrubValue(out.logentry.params) as unknown[] } : {}),
    };
  }
  if (typeof out.transaction === "string") out.transaction = stripUrl(out.transaction);
  if (out.request) {
    const { url, headers, method } = out.request;
    const kept: Record<string, string> = {};
    for (const [name, value] of Object.entries(headers ?? {})) {
      if (KEPT_HEADERS.has(name.toLowerCase())) kept[name] = redactText(String(value));
    }
    // Body (data), cookies, query string and env are left out entirely.
    out.request = {
      ...(method ? { method } : {}),
      ...(typeof url === "string" ? { url: stripUrl(url) } : {}),
      headers: kept,
    };
  }
  if (out.exception?.values) {
    out.exception = {
      ...out.exception,
      values: out.exception.values.map((value) => ({
        ...value,
        ...(typeof value.value === "string" ? { value: redactText(value.value) } : {}),
      })),
    };
  }
  if (out.breadcrumbs) out.breadcrumbs = out.breadcrumbs.map(scrubBreadcrumb);
  out.tags = scrubRecord(out.tags);
  out.extra = scrubRecord(out.extra);
  if (out.contexts) {
    // The trace context: its ids only (anything else in it, span data above all, is dropped). The rest is walked.
    const { trace, ...rest } = out.contexts;
    out.contexts = { ...(scrubValue(rest) as typeof rest), ...(trace ? { trace: traceIds(trace) } : {}) };
  }
  return out;
}

/** A trace context's ids, and nothing else. */
function traceIds<T extends { trace_id?: string; span_id?: string; parent_span_id?: string }>(trace: T): T {
  const ids: Record<string, string> = {};
  for (const key of ["trace_id", "span_id", "parent_span_id"] as const) {
    const value = trace[key];
    if (typeof value === "string") ids[key] = value;
  }
  return ids as T;
}

/**
 * beforeSendSpan: a span emptied of everything but its ids and timing. Never
 * called while tracing is off (lib/sentry/options.ts); should a span ever be
 * recorded, nothing in it (its name, a URL, headers, attributes, links)
 * leaves. The SDK can't drop a span here: it sends the original when the
 * callback returns nothing.
 */
export function blankSpan<T extends { name: string; attributes: object; links?: unknown }>(span: T): T {
  const out: T = { ...span, name: "span", attributes: {} };
  delete out.links;
  return out;
}

/** Attributes a click breadcrumb may show: the element's type and classes, and the component's name (code, not data). */
const SHOWN_ATTRIBUTES = new Set(["type", "class", "data-sentry-component", "data-sentry-element"]);

/**
 * The browser's click and key-press breadcrumbs (breadcrumbsIntegration's
 * `dom.maskAttribute`, lib/sentry/client.ts) describe the element as a CSS
 * selector with its id, classes and its aria-label, name, title and alt.
 * Those labels can name a member ("Remove Mia Rose", "Message Mia"), so every
 * attribute but SHOWN_ATTRIBUTES is masked.
 */
export function maskBreadcrumbAttribute(key: string, value: string): string {
  return SHOWN_ATTRIBUTES.has(key) ? value : "[masked]";
}
