import type { NewsletterSource } from "@/lib/newsletter";
import type { NewsletterProvider, NewsletterProviderResult } from "./beehiiv";
import { PG_UNDEFINED_COLUMN, PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "./db";
import type { Deps } from "./deps";

/**
 * The weekly email's sync worker (docs/architecture.md, "Weekly email
 * (beehiiv)"; supabase/migrations/20261221000200_newsletter.sql). Each
 * subscriber row holds the state the person last asked for and a version;
 * this sends the newest state to the provider (lib/server/beehiiv.ts) and
 * records the outcome under the row's lease
 * (private.claim_newsletter_syncs / private.finish_newsletter_sync).
 *
 * - A subscribe is sent with `reactivate` only on the first attempt for that
 *   action (a retry doesn't re-subscribe someone who unsubscribed at the
 *   provider meanwhile), and `welcome` only on the row's first subscribe
 *   ever (a re-subscribe gets none). Both flags are taken when the row is
 *   claimed (private.claim_newsletter_syncs), not inferred from recorded
 *   outcomes, so a call that succeeded but whose outcome was never recorded
 *   isn't repeated with them; they're given back only when the provider
 *   answered without acting (401/403/404 on a subscribe, 429, 400/422).
 * - An unsubscribe of a row no subscribe was ever claimed for
 *   (provider_contacted false) is recorded as synced without a call: the
 *   provider never had the address. A 404 on an unsubscribe is done only if
 *   the provider never accepted a subscribe of the row
 *   (provider_subscribed false); otherwise it's retried as `not_found`, and
 *   the cron's overdue-unsubscribe alert picks it up after 48 hours.
 * - Network, timeout, 5xx and 429 (after its Retry-After) are retried with
 *   the database's back-off; 401/403 too, logged as a configuration error;
 *   400/422 on a subscribe stops it (rejected). An unsubscribe is retried
 *   for ever: it is never given up on.
 * - With no provider (BEEHIIV_* unset), nothing is claimed: rows stay due
 *   and go once it's configured (logged once per process, naming the
 *   variables).
 * - Bounded as the checkout sweeper (lib/server/handlers/checkout-expiry.ts):
 *   one row leased at a time per worker, `concurrency` workers, at most
 *   `maxRows`, no new row after `budgetMs`, each call capped at 8 seconds,
 *   so a run ends well inside the cron route's 60-second maxDuration.
 * - Logs counts and fixed codes only: never an address, the key or a body.
 */

/** One run's bounds (the cron's; a deferred single-row sync passes its own). */
export const NEWSLETTER_SYNC_RUN = { maxRows: 50, concurrency: 4, budgetMs: 25_000 } as const;

/** An unsubscribe still not at the provider this long after it was asked for is logged as an error by the cron. */
export const NEWSLETTER_OVERDUE_UNSUBSCRIBE = "48 hours";

/** The variables a configured provider needs, as the logs name them. */
const PROVIDER_VARIABLES = "BEEHIIV_API_KEY and BEEHIIV_PUBLICATION_ID";

/** What one run did, counts only. */
export interface NewsletterSyncSummary {
  /** Rows leased. */
  claimed: number;
  /** Sent (or, for a never-contacted unsubscribe, recorded with no call). */
  synced: number;
  /** To be tried again: the provider couldn't be reached or refused for now, or the lease was lost. */
  retrying: number;
  /** Subscribes the provider refused for good (stopped). */
  rejected: number;
  /** Whether a provider is configured; false: nothing was claimed. */
  configured: boolean;
}

interface ClaimedRow {
  id: string;
  email: string;
  status: "subscribed" | "unsubscribed";
  source: NewsletterSource;
  version: number;
  provider_contacted: boolean;
  provider_subscribed: boolean;
  /** Taken by this claim: the first attempt for this version. */
  reactivate: boolean;
  /** Taken by this claim: the row's first subscribe ever. */
  welcome: boolean;
  lease_token: string;
}

type Outcome = { outcome: "synced" } | { outcome: "retry"; code: string; retryAfterSeconds?: number } | { outcome: "rejected"; code: string };

/** One call's result, as recorded. */
interface Sent {
  outcome: Outcome;
  /** The provider refused our key or publication. */
  config: boolean;
  /** A subscribe the provider accepted. */
  providerSubscribed: boolean;
  /** The provider answered without acting on the call: this claim's first-attempt flags are given back. */
  unsent: boolean;
}

let warnedUnconfigured = false;
let warnedSchema = false;

/** Test hook: forget the once-per-process warnings. */
export function resetNewsletterWarnings(): void {
  warnedUnconfigured = false;
  warnedSchema = false;
}

/**
 * Deploy-order tolerance (as lib/server/payout-schema.ts): true when `err` is
 * an undefined function / table / column error AND the catalogue confirms
 * 20261221000200_newsletter.sql isn't applied; logged once per process.
 * When the catalogue can't be read either, false (the original error is the
 * one to throw).
 */
export async function newsletterSchemaMissing(db: Db, err: unknown): Promise<boolean> {
  const code = pgErrorCode(err);
  if (code !== PG_UNDEFINED_FUNCTION && code !== PG_UNDEFINED_TABLE && code !== PG_UNDEFINED_COLUMN) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(
      `select (to_regprocedure('private.purge_newsletter_data()') is null
               or to_regclass('private.newsletter_subscribers') is null) as missing`,
    );
    if (row?.missing !== true) return false;
  } catch {
    return false;
  }
  if (!warnedSchema) {
    warnedSchema = true;
    console.warn("Weekly email: migration 20261221000200_newsletter.sql isn't applied; sign-ups answer 503 until it is.");
  }
  return true;
}

/**
 * What a provider result means for the row. An unsubscribe is never given up
 * on; its 404 is done only when the provider never accepted a subscribe.
 */
function outcomeOf(result: NewsletterProviderResult, row: ClaimedRow): Outcome {
  const isUnsubscribe = row.status === "unsubscribed";
  if (result.ok) return { outcome: "synced" };
  if (result.kind === "missing") return row.provider_subscribed ? { outcome: "retry", code: result.code } : { outcome: "synced" };
  if (result.kind === "rejected" && !isUnsubscribe) return { outcome: "rejected", code: result.code };
  return { outcome: "retry", code: result.code, ...(result.kind === "retry" && result.retryAfterSeconds !== undefined ? { retryAfterSeconds: result.retryAfterSeconds } : {}) };
}

/** The provider answered without acting on the call. */
function unsentOf(result: NewsletterProviderResult): boolean {
  if (result.ok) return false;
  return result.kind === "config" || result.kind === "rejected" || (result.kind === "retry" && result.unsent === true);
}

async function sendOne(provider: NewsletterProvider, row: ClaimedRow): Promise<Sent> {
  if (row.status === "unsubscribed") {
    // The provider never had the address from us: nothing to undo.
    if (!row.provider_contacted) return { outcome: { outcome: "synced" }, config: false, providerSubscribed: false, unsent: false };
    const result = await provider.unsubscribe(row.email);
    return { outcome: outcomeOf(result, row), config: !result.ok && result.kind === "config", providerSubscribed: false, unsent: false };
  }
  const result = await provider.subscribe(row.email, { source: row.source, reactivate: row.reactivate, welcome: row.welcome });
  return {
    outcome: outcomeOf(result, row),
    config: !result.ok && result.kind === "config",
    providerSubscribed: result.ok,
    unsent: unsentOf(result),
  };
}

async function finish(db: Db, row: ClaimedRow, sent: Sent): Promise<string> {
  const { outcome } = sent;
  const [result] = await db.query<{ result: string }>(
    `select private.finish_newsletter_sync($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9) as result`,
    [
      row.id,
      row.lease_token,
      row.version,
      outcome.outcome,
      outcome.outcome === "synced" ? null : outcome.code,
      outcome.outcome === "retry" ? (outcome.retryAfterSeconds ?? null) : null,
      sent.providerSubscribed,
      sent.unsent && row.reactivate,
      sent.unsent && row.welcome,
    ],
  );
  return result.result;
}

/**
 * One run: workers lease one due row at a time until nothing is due, the run
 * has handled `maxRows`, or the time budget is spent. `subscriberId`: only
 * that row (the after-response sync of one person's action). Never throws for
 * one row's failure: its lease lapses (2 minutes) and a later run takes it.
 * Throws if the schema is missing (the caller decides: newsletterSchemaMissing).
 */
export async function runNewsletterSync(
  deps: Deps,
  options: { maxRows?: number; concurrency?: number; budgetMs?: number; subscriberId?: string } = {},
): Promise<NewsletterSyncSummary> {
  const {
    maxRows = NEWSLETTER_SYNC_RUN.maxRows,
    concurrency = NEWSLETTER_SYNC_RUN.concurrency,
    budgetMs = NEWSLETTER_SYNC_RUN.budgetMs,
  } = options;
  const summary: NewsletterSyncSummary = { claimed: 0, synced: 0, retrying: 0, rejected: 0, configured: false };
  const provider = deps.newsletter();
  if (!provider) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      console.warn(`Weekly email: ${PROVIDER_VARIABLES} aren't set; sign-ups are recorded and wait until they are.`);
    }
    return summary;
  }
  summary.configured = true;

  const deadline = Date.now() + budgetMs;
  let reserved = 0;
  let drained = false;
  let configErrors = 0;

  // An arrow function (not a hoisted declaration), so `provider` stays narrowed to the configured one inside it.
  const worker = async (): Promise<void> => {
    while (!drained && reserved < maxRows && Date.now() < deadline) {
      reserved += 1;
      const [row] = await deps.db.query<ClaimedRow>(
        `select id, email, status, source, version, provider_contacted, provider_subscribed, reactivate, welcome, lease_token
           from private.claim_newsletter_syncs(1, $1::uuid)`,
        [options.subscriberId ?? null],
      );
      if (!row) {
        reserved -= 1;
        drained = true;
        return;
      }
      summary.claimed += 1;
      try {
        const sent = await sendOne(provider, row);
        const { outcome } = sent;
        if (sent.config) configErrors += 1;
        const recorded = await finish(deps.db, row, sent);
        if (recorded === "lost") summary.retrying += 1;
        else if (outcome.outcome === "synced") summary.synced += 1;
        else if (outcome.outcome === "rejected") summary.rejected += 1;
        else summary.retrying += 1;
      } catch (err) {
        // Not recorded (the database failed, or the adapter threw): the lease lapses and a later run takes it.
        summary.retrying += 1;
        console.error(`Weekly email: a sync couldn't be recorded (${err instanceof Error ? err.name : "unknown error"}); its lease will lapse.`);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
  if (configErrors > 0) {
    console.error(
      `Weekly email: beehiiv refused our key or publication ${configErrors} time(s) (401/403/404); check ${PROVIDER_VARIABLES}. Retried with back-off.`,
    );
  }
  if (summary.claimed > 0) {
    console.info(
      `Weekly email: ${summary.claimed} claimed, ${summary.synced} synced, ${summary.retrying} retrying, ${summary.rejected} rejected.`,
    );
  }
  return summary;
}

/**
 * How many unsubscribes are still not at the provider NEWSLETTER_OVERDUE_UNSUBSCRIBE
 * after the newest action on their row (the newest consent row). Rows out of
 * sync with a next attempt set (unsubscribes are never stopped) through the
 * due index; each one's newest consent row through its subscriber index.
 */
export async function countOverdueUnsubscribes(db: Db): Promise<number> {
  const [row] = await db.query<{ n: number }>(
    `select count(*)::int as n
       from private.newsletter_subscribers s
      where s.synced_version < s.version and s.next_sync_at is not null and s.status = 'unsubscribed'
        and (select c.created_at from private.newsletter_consents c
              where c.subscriber_id = s.id order by c.created_at desc limit 1) < now() - $1::interval`,
    [NEWSLETTER_OVERDUE_UNSUBSCRIBE],
  );
  return row.n;
}

/**
 * The after-response sync of one person's action (Deps.defer): that row
 * only, one call. Never throws: whatever it doesn't finish, the cron does.
 */
export async function syncNewsletterSoon(deps: Deps, subscriberId: string): Promise<void> {
  try {
    await runNewsletterSync(deps, { subscriberId, maxRows: 1, concurrency: 1, budgetMs: 10_000 });
  } catch (err) {
    console.error(`Weekly email: the after-response sync failed (${err instanceof Error ? err.name : "unknown error"}); the cron will retry.`);
  }
}
