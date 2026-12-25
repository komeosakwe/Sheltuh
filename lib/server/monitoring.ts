import { after } from "next/server";
import type { Deps } from "./deps";

/**
 * The API's reports to error tracking (Sentry; docs/DEPLOYMENT.md, "Error
 * tracking (Sentry)"). Every function here does nothing unless SENTRY_DSN is
 * set and Sentry was started (instrumentation.ts), so demo mode, tests and
 * deployments without it are unchanged: without the DSN the SDK isn't even
 * loaded (a cold start of any API route doesn't pay for it). What leaves is
 * scrubbed by lib/sentry/scrub.ts first; callers add counts and fixed labels
 * only.
 *
 * A serverless function can be frozen as soon as its response is sent, so a
 * report is followed by a flush after the response (Deps.defer, Next's
 * after()) when there is one to schedule it on.
 */

type SentrySdk = typeof import("@sentry/nextjs");

/** How long a flush after the response may take. */
const FLUSH_TIMEOUT_MS = 2_000;

let sdk: Promise<SentrySdk> | undefined;

/** The started SDK, or null: no SENTRY_DSN (never loaded), or loaded but not started. */
async function startedSentry(): Promise<SentrySdk | null> {
  if (!process.env.SENTRY_DSN?.trim()) return null;
  try {
    sdk ??= import("@sentry/nextjs");
    const Sentry = await sdk;
    return Sentry.isInitialized() ? Sentry : null;
  } catch {
    return null;
  }
}

/** Flushes after the response: on `defer` (Deps.defer), else on Next's after() if this runs inside a request. */
function flushSoon(Sentry: SentrySdk, defer: Deps["defer"] | undefined): void {
  const flush = async () => {
    await Sentry.flush(FLUSH_TIMEOUT_MS);
  };
  if (defer) {
    defer(flush);
    return;
  }
  try {
    after(flush);
  } catch {
    // Outside a request: the SDK sends in the background on its own.
  }
}

/** Where a reported error happened: the method and path only (scrubbed again before sending). */
export interface RequestSummary {
  method: string;
  path: string;
}

/** The method and path of a request, never its query string, headers or body. */
export function summariseRequest(req: Request): RequestSummary {
  let path = "unknown";
  try {
    path = new URL(req.url).pathname;
  } catch {
    // Keeps "unknown".
  }
  return { method: req.method, path };
}

/**
 * Reports a server error that became a 5xx response (lib/server/route.ts):
 * the error, with the response's status, the method and the path as tags.
 * The caller needn't wait for it (the response isn't held up); it never
 * throws.
 */
export async function reportServerError(
  err: unknown,
  request: RequestSummary,
  status: number,
  defer?: Deps["defer"],
): Promise<void> {
  const Sentry = await startedSentry();
  if (!Sentry) return;
  Sentry.withScope((scope) => {
    scope.setTag("http.status_code", String(status));
    scope.setTag("http.method", request.method);
    scope.setContext("request", { method: request.method, path: request.path });
    Sentry.captureException(err);
  });
  flushSoon(Sentry, defer);
}

/** A cron job as Sentry Crons should expect it (vercel.json; tests/cron-config.test.ts keeps them in step). */
export interface CronMonitor {
  /** Sentry's monitor slug. */
  slug: string;
  /** The route Vercel Cron calls. */
  path: string;
  /** Its schedule in vercel.json (UTC). */
  schedule: string;
  /** Minutes a run may be late before it counts as missed. */
  checkinMargin: number;
  /** Minutes a run may take before it counts as failed. */
  maxRuntime: number;
}

/**
 * The scheduled jobs Sentry watches: a run that is missed, fails or runs
 * too long becomes an issue after two in a row, and resolves after one good
 * run. Monitors are created in Sentry by the first check-in.
 */
export const CRON_MONITORS = {
  emailOutbox: { slug: "email-outbox", path: "/api/cron/email-outbox", schedule: "*/5 * * * *", checkinMargin: 5, maxRuntime: 3 },
  payouts: { slug: "payouts", path: "/api/cron/payouts", schedule: "30 * * * *", checkinMargin: 10, maxRuntime: 3 },
  checkoutExpiry: { slug: "checkout-expiry", path: "/api/cron/checkout-expiry", schedule: "*/2 * * * *", checkinMargin: 3, maxRuntime: 3 },
  salesMail: { slug: "sales-mail", path: "/api/cron/sales-mail", schedule: "*/10 * * * *", checkinMargin: 5, maxRuntime: 3 },
} as const satisfies Record<string, CronMonitor>;

/**
 * Runs a cron job's work inside a Sentry Crons check-in (in progress, then
 * ok or error), creating or updating the monitor from `monitor`. Without
 * Sentry it just runs `work`. A thrown error is checked in as an error and
 * then rethrown, so the route still answers 500 (and reports it).
 */
export async function withCronMonitor<T>(monitor: CronMonitor, deps: Pick<Deps, "defer">, work: () => Promise<T>): Promise<T> {
  const Sentry = await startedSentry();
  if (!Sentry) return work();
  try {
    return await Sentry.withMonitor(monitor.slug, work, {
      schedule: { type: "crontab", value: monitor.schedule },
      checkinMargin: monitor.checkinMargin,
      maxRuntime: monitor.maxRuntime,
      timezone: "Etc/UTC",
      failureIssueThreshold: 2,
      recoveryThreshold: 1,
    });
  } finally {
    flushSoon(Sentry, deps.defer);
  }
}

/** What the email cron found still overdue after its run (counts and ages only). */
export interface EmailQueueOverdue {
  /** Ticket, waitlist, follower, review, onboarding and alert emails waiting past their threshold. */
  transactional: number;
  /** Event reminders and organisers' messages to ticket holders waiting past theirs. */
  bulk: number;
  /** Seconds the oldest overdue job has waited past its due time. */
  oldestSeconds: number;
}

/**
 * Reports an overdue email queue as one Sentry issue ("Email queue
 * overdue"), whatever the counts, so an alert rule can follow it; the counts
 * go as extra data. Warning level: nothing has failed yet, but buyers will
 * notice soon. Never throws.
 */
export async function reportEmailQueueOverdue(overdue: EmailQueueOverdue, defer?: Deps["defer"]): Promise<void> {
  const Sentry = await startedSentry();
  if (!Sentry) return;
  Sentry.withScope((scope) => {
    scope.setLevel("warning");
    scope.setFingerprint(["email-queue-overdue"]);
    scope.setTag("alert", "email-queue-overdue");
    scope.setExtras({ ...overdue });
    Sentry.captureMessage("Email queue overdue");
  });
  flushSoon(Sentry, defer);
}

/**
 * Reports something an admin should look at (lib/server/ops-notice.ts) as one
 * Sentry issue per `key`. A fixed title only: no reference, amount or address.
 * Never throws.
 */
export async function reportOpsNotice(key: string, title: string, defer?: Deps["defer"]): Promise<void> {
  const Sentry = await startedSentry();
  if (!Sentry) return;
  Sentry.withScope((scope) => {
    scope.setLevel("error");
    scope.setFingerprint(["ops-notice", key]);
    scope.setTag("alert", key);
    Sentry.captureMessage(title);
  });
  flushSoon(Sentry, defer);
}
