import { createHash, randomBytes } from "node:crypto";
import type { MyNewsletter, NewsletterConfirmResult, NewsletterSubscribeResult } from "@/lib/api/types";
import { isFooterConsentVersion, isSignedInConsentVersion, newsletterConsent } from "@/lib/newsletter";
import { requireVerifiedCaller } from "../auth";
import { rateLimitSecret, takeClientLimit, type KeyedLimit } from "../client-limits";
import { requireCronSecret } from "../cron-auth";
import type { Deps } from "../deps";
import { refuseUndeliverableEmail } from "../email-domain";
import { redactForLog } from "../email-address";
import { HttpError, okPrivate, PRIVATE_NO_STORE, readJson, retryAfterHeader, tooManyRequests, windowSeconds, type RateWindow } from "../http";
import {
  countOverdueUnsubscribes,
  NEWSLETTER_OVERDUE_UNSUBSCRIBE,
  newsletterSchemaMissing,
  runNewsletterSync,
  syncNewsletterSoon,
} from "../newsletter";
import { buildNewsletterConfirmationEmail, newsletterConfirmLink } from "../newsletter-email";
import type { Handler } from "../route";
import { fail, requireEmail } from "../validation";

/**
 * The weekly "what's on" email (docs/architecture.md, "Weekly email
 * (beehiiv)"; supabase/migrations/20261221000200_newsletter.sql). Consent is
 * recorded here, in private.newsletter_*, with the exact wording the person
 * saw (lib/newsletter.ts); beehiiv gets a copy through the sync worker
 * (lib/server/newsletter.ts), straight after the response and then hourly.
 *
 * - The footer (anyone): our own double opt-in. An emailed link, its token in
 *   the URL fragment, only its SHA-256 stored, pressed on a page that POSTs
 *   it; the same 202 whatever the address's history.
 * - Signed in with a verified email (sign-up on the web or in the app, and
 *   Settings): PUT /api/me/newsletter, for the caller's own verified address
 *   only. Never from user_metadata or URL parameters.
 * - Before the migration is applied, every route answers 503
 *   `newsletter_unavailable` and the cron returns zeros (warned once).
 */
export const NEWSLETTER_LIMITS = {
  /** How long a footer confirmation link works. */
  linkHours: 72,
  /** Footer sign-ups per client (its keyed IP address) per hour, every attempt counted. */
  clientHourly: { bucket: "newsletter_signups", hits: 10, window: "1 hour" } as const satisfies KeyedLimit,
  /** Signed-in changes per account per hour (take_rate_limit). */
  accountHourly: { bucket: "newsletter_changes", hits: 10, window: "1 hour" as RateWindow },
  /**
   * In SQL (private.request_newsletter_confirmation), mirrored here for
   * documentation and tests only; change both together: links per normalised
   * address per 24 hours, and platform-wide per hour and per 24 hours. The
   * links share the Workspace SMTP quota (about 2,000 a day) with ticket
   * emails, free-ticket links and the waitlist (docs/architecture.md,
   * "Accepted risks (weekly email)").
   */
  addressDaily: 3,
  platformHourly: { hits: 20, window: "1 hour" as RateWindow },
  platformDaily: { hits: 100, window: "24 hours" as RateWindow },
} as const;

/** 32 random bytes, base64url: 43 characters. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const hashToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

const UNAVAILABLE = "The weekly email isn't available right now. Try again later.";
/** Only our own form's JSON fetch: a cross-site HTML form (urlencoded, multipart, text/plain) can't send this type. */
const JSON_CONTENT_TYPE = /^application\/json\s*(;|$)/i;
const LINK_NOT_FOUND = "This link isn't valid. Check it's the whole link from your email.";
const VERSION_REFUSED = "This form is out of date. Reload the page and try again.";

function unavailable(): HttpError {
  return new HttpError(503, UNAVAILABLE, undefined, { code: "newsletter_unavailable" });
}

/** Runs `query`, turning "the migration isn't applied" into the 503 `newsletter_unavailable`. */
async function withSchema<T>(deps: Deps, query: () => Promise<T>): Promise<T> {
  try {
    return await query();
  } catch (err) {
    if (await newsletterSchemaMissing(deps.db, err)) throw unavailable();
    throw err;
  }
}

const SENT: NewsletterSubscribeResult = { status: "confirmation_sent", expiresInHours: NEWSLETTER_LIMITS.linkHours };
const sent = () => Response.json(SENT, { status: 202, headers: PRIVATE_NO_STORE });

/**
 * POST /api/newsletter/subscribe {email, consentVersion, nl_hp?} — public,
 * no token read (the footer form). In order: a Content-Type other than
 * application/json (415 `unsupported_media_type`, nothing counted: a
 * cross-site form can't send JSON without a CORS preflight, which fails);
 * the client's hourly allowance
 * (429 `rate_limited`); the honeypot (filled: the same 202, nothing stored or
 * sent); the address's format and the consent version, a footer one (400
 * `fieldErrors.email` / `fieldErrors.consentVersion`); the typo list and DNS
 * check (400 `email_typo` / `email_no_mail` with `suggestion`); then a link.
 * 202 `{status: "confirmation_sent", expiresInHours: 72}` whether the address
 * is new, already subscribed (it gets the email too), or over its 3 links a
 * day (no email then); the email is sent after the response and a link that
 * can't be sent is dropped. 503 `newsletter_busy` with Retry-After on the
 * platform's caps (the same for every address); 503 `newsletter_unavailable`
 * before the migration.
 */
export const subscribeToNewsletter: Handler = async (req, _params, deps) => {
  if (!JSON_CONTENT_TYPE.test(req.headers.get("content-type") ?? "")) {
    throw new HttpError(415, "Send the sign-up as JSON.", undefined, { code: "unsupported_media_type" });
  }
  const secret = rateLimitSecret(deps, "the weekly email sign-up's per-client limit is skipped");
  if (!(await takeClientLimit(req, deps, secret, NEWSLETTER_LIMITS.clientHourly, "A weekly email sign-up"))) {
    throw tooManyRequests(
      "Too many sign-ups from this connection. Try again in an hour.",
      windowSeconds(NEWSLETTER_LIMITS.clientHourly.window),
      undefined,
      { code: "rate_limited" },
    );
  }
  const body = await readJson(req);
  // A field people never see: only a bot fills it. The same answer as a real sign-up, and nothing kept.
  if (body.nl_hp !== undefined && body.nl_hp !== null && body.nl_hp !== "") return sent();

  const errors: Record<string, string> = {};
  const email = requireEmail(body.email, "email", errors);
  const consent = isFooterConsentVersion(body.consentVersion) ? newsletterConsent(body.consentVersion) : undefined;
  if (!consent) errors.consentVersion = VERSION_REFUSED;
  if (Object.keys(errors).length > 0 || !consent) fail(errors);
  await refuseUndeliverableEmail(req, deps, email, "email");

  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(token);
  const [{ result }] = await withSchema(deps, () =>
    deps.db.query<{ result: string }>(
      `select private.request_newsletter_confirmation($1, $2, $3, $4, $5::interval) as result`,
      [email, tokenHash, body.consentVersion, consent.text, `${NEWSLETTER_LIMITS.linkHours} hours`],
    ),
  );
  switch (result) {
    case "created":
      break;
    // The same answer as a sent link: how many links an address has had is nobody else's business.
    case "capped":
      return sent();
    case "busy":
    case "busy_daily": {
      const window = result === "busy" ? NEWSLETTER_LIMITS.platformHourly.window : NEWSLETTER_LIMITS.platformDaily.window;
      throw new HttpError(
        503,
        "Sign-ups are busy right now. Try again later.",
        undefined,
        { code: "newsletter_busy" },
        retryAfterHeader(windowSeconds(window)),
      );
    }
    default:
      throw new Error(`Unexpected request_newsletter_confirmation result: ${result}`);
  }

  // After the response, so a real link's 202 takes as long as a capped one (no SMTP round trip to time).
  const link = newsletterConfirmLink(deps.siteUrl(), token);
  deps.defer(() => sendConfirmation(deps, email, link, tokenHash));
  return sent();
};

/** The footer's confirmation email, after the response. Never throws: a failure drops the link, logged without the address. */
async function sendConfirmation(deps: Deps, email: string, link: string, tokenHash: string): Promise<void> {
  try {
    await deps.sendEmail(buildNewsletterConfirmationEmail(email, link, NEWSLETTER_LIMITS.linkHours, deps.siteUrl()));
  } catch (err) {
    console.error("Weekly email confirmation failed:", redactForLog(err instanceof Error ? err.message : "unknown error"));
    try {
      await deps.db.query(`delete from private.newsletter_confirmations where token_hash = $1`, [tokenHash]);
    } catch {
      console.error("Weekly email confirmation link could not be dropped after a failed send.");
    }
  }
}

/**
 * POST /api/newsletter/confirm {token} — public (the emailed token is the
 * credential). Subscribes the address the link was sent to, with the wording
 * it recorded, and syncs it after the response. 200 `{status: "subscribed"}`;
 * 400 `fieldErrors.token` (malformed); 404 unknown; 409
 * `newsletter_link_used`; 410 `newsletter_link_expired`; 503
 * `newsletter_unavailable` before the migration.
 */
export const confirmNewsletter: Handler = async (req, _params, deps) => {
  const body = await readJson(req);
  const token = typeof body.token === "string" ? body.token : "";
  if (!TOKEN_PATTERN.test(token)) fail({ token: "This link is incomplete. Open it from your email again." });
  const [row] = await withSchema(deps, () =>
    deps.db.query<{ result: string; subscriber_id: string | null }>(
      `select result, subscriber_id from private.confirm_newsletter_subscription($1)`,
      [hashToken(token)],
    ),
  );
  switch (row.result) {
    case "confirmed":
      break;
    case "unknown":
      throw new HttpError(404, LINK_NOT_FOUND);
    case "expired":
      throw new HttpError(410, "This link has expired. Sign up again from the bottom of any page.", undefined, {
        code: "newsletter_link_expired",
      });
    case "used":
      throw new HttpError(409, "This link has already been used.", undefined, { code: "newsletter_link_used" });
    default:
      throw new Error(`Unexpected confirm_newsletter_subscription result: ${row.result}`);
  }
  const subscriberId = row.subscriber_id;
  if (subscriberId) deps.defer(() => syncNewsletterSoon(deps, subscriberId));
  const result: NewsletterConfirmResult = { status: "subscribed" };
  return okPrivate(result);
};

/**
 * GET /api/me/newsletter — verified email (401 / 403). Whether the caller's
 * verified address (ignoring case) gets the weekly email, however it
 * subscribed. A subscribe beehiiv refused (the row stopped with
 * `last_sync_error` 'invalid_request') reads as not subscribed: they get
 * nothing, so Settings shows off, and turning it on is a real change that is
 * sent again (set_newsletter_subscription doesn't skip it as unchanged). 200
 * `{subscribed}`, `private, no-store`; 503 `newsletter_unavailable` before the
 * migration.
 */
export const getMyNewsletter: Handler = async (req, _params, deps) => {
  const caller = await requireVerifiedCaller(req, deps.verifyAccessToken);
  const [row] = await withSchema(deps, () =>
    deps.db.query<{ subscribed: boolean }>(
      `select s.status = 'subscribed'
              and not (s.next_sync_at is null and s.last_sync_error is not distinct from 'invalid_request') as subscribed
         from private.newsletter_subscribers s where lower(s.email) = lower($1)`,
      [caller.email],
    ),
  );
  const result: MyNewsletter = { subscribed: row?.subscribed === true };
  return okPrivate(result);
};

/**
 * PUT /api/me/newsletter {subscribed, consentVersion?} — verified email (401
 * / 403), for the caller's own verified address only. Subscribing needs a
 * web sign-up, app sign-up or Settings consent version (the footer's is
 * refused: it is confirmed by email); unsubscribing needs none (source
 * `settings`). Records the action and its consent row, then syncs after the
 * response. 200 `{subscribed}` (unsubscribing an address that never
 * subscribed, or subscribing one already subscribed, is a 200 that changes
 * and syncs nothing); 400 `fieldErrors.subscribed` /
 * `fieldErrors.consentVersion`; 429 `rate_limited` over 10 calls an hour;
 * 503 `newsletter_unavailable` before the migration.
 */
export const putMyNewsletter: Handler = async (req, _params, deps) => {
  const caller = await requireVerifiedCaller(req, deps.verifyAccessToken);
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  if (typeof body.subscribed !== "boolean") errors.subscribed = "Choose whether to get the weekly email.";
  const subscribing = body.subscribed === true;
  const consent = subscribing && isSignedInConsentVersion(body.consentVersion) ? newsletterConsent(body.consentVersion) : undefined;
  if (subscribing && !consent) errors.consentVersion = VERSION_REFUSED;
  if (Object.keys(errors).length > 0) fail(errors);

  const limit = NEWSLETTER_LIMITS.accountHourly;
  const [{ allowed }] = await deps.db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, $2, $3, $4::interval) as allowed`,
    [caller.userId, limit.bucket, limit.hits, limit.window],
  );
  if (!allowed) {
    throw tooManyRequests("Too many changes. Try again in an hour.", windowSeconds(limit.window), undefined, { code: "rate_limited" });
  }

  const [row] = await withSchema(deps, () =>
    deps.db.query<{ result: string; subscriber_id: string | null }>(
      `select result, subscriber_id from private.set_newsletter_subscription($1, $2, $3, $4, $5, $6, now(), true)`,
      [
        caller.email,
        caller.userId,
        subscribing,
        consent ? consent.source : "settings",
        consent ? body.consentVersion : null,
        consent ? consent.text : null,
      ],
    ),
  );
  // Already subscribed: nothing written, nothing to sync.
  if (row.result === "unchanged") {
    const unchanged: MyNewsletter = { subscribed: true };
    return okPrivate(unchanged);
  }
  if (row.subscriber_id) {
    const subscriberId = row.subscriber_id;
    deps.defer(() => syncNewsletterSoon(deps, subscriberId));
  }
  const result: MyNewsletter = { subscribed: row.result === "subscribed" };
  return okPrivate(result);
};

/** What the cron answers: counts only. */
export interface NewsletterCronSummary {
  claimed: number;
  synced: number;
  retrying: number;
  rejected: number;
  overdueUnsubscribes: number;
  configured: boolean;
}

/**
 * GET /api/cron/newsletter — Bearer CRON_SECRET (lib/server/cron-auth.ts).
 * Vercel Cron, hourly at :15 (vercel.json). Purges what retention allows
 * (private.purge_newsletter_data), then sends due rows to beehiiv
 * (runNewsletterSync), and logs an error, counts only, for any unsubscribe
 * still not at beehiiv NEWSLETTER_OVERDUE_UNSUBSCRIBE after it was asked
 * for. Returns counts only, `private, no-store`. Before the migration: zeros
 * (warned once).
 */
export const runNewsletterCron: Handler = async (req, _params, deps) => {
  requireCronSecret(req, deps.cronSecret());
  const zeros: NewsletterCronSummary = {
    claimed: 0,
    synced: 0,
    retrying: 0,
    rejected: 0,
    overdueUnsubscribes: 0,
    configured: deps.newsletter() !== undefined,
  };
  try {
    await deps.db.query(`select * from private.purge_newsletter_data()`);
  } catch (err) {
    if (await newsletterSchemaMissing(deps.db, err)) return okPrivate(zeros);
    throw err;
  }
  const sync = await runNewsletterSync(deps);
  const overdueUnsubscribes = await countOverdueUnsubscribes(deps.db);
  if (overdueUnsubscribes > 0) {
    console.error(
      `Weekly email: ${overdueUnsubscribes} unsubscribe(s) not at beehiiv ${NEWSLETTER_OVERDUE_UNSUBSCRIBE} after they were asked for; ` +
        "check BEEHIIV_API_KEY, BEEHIIV_PUBLICATION_ID and beehiiv's status (docs/supabase-setup.md, \"Weekly email\").",
    );
  }
  const summary: NewsletterCronSummary = { ...sync, overdueUnsubscribes };
  return okPrivate(summary);
};
