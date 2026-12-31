import type { Deps } from "./deps";
import { redactForLog } from "./email-address";
import type { RateWindow } from "./http";
import { reportOpsNotice } from "./monitoring";
import { buildOpsNoticeEmail, type OpsNotice } from "./ops-alert-email";

/**
 * Alerts to the admins that have no payment exception behind them: a line in
 * the log, a Sentry issue (when it's on) and an email to OPS_ALERT_EMAIL.
 * Never a buyer's details.
 */

/** Emails the notice. False (logged) when OPS_ALERT_EMAIL isn't set; throws when the send fails. */
export async function emailOpsNotice(deps: Deps, notice: OpsNotice): Promise<boolean> {
  const to = deps.opsAlertEmail();
  if (!to) {
    console.error(`${notice.title}: OPS_ALERT_EMAIL isn't set, so nobody was emailed.`);
    return false;
  }
  await deps.sendEmail(buildOpsNoticeEmail(to, notice, deps.siteUrl()));
  return true;
}

/**
 * Raises `notice` at most once per `window` for its `key` (a fixed label, at
 * most 50 characters), after the response. For something that repeats until
 * it's put right: every occurrence is logged; Sentry and the email are told
 * once per window. A failed email gives the turn back, so the next occurrence
 * tries both again; if the turn can't be taken (the database), Sentry is told.
 * Never throws: the caller's own answer matters more than the alert.
 */
export async function raiseOpsNotice(deps: Deps, key: string, window: RateWindow, notice: OpsNotice): Promise<void> {
  console.error(`Ops alert: ${notice.title}.`);
  const bucket = `ops_notice:${key}`;
  try {
    let allowed: boolean;
    try {
      [{ allowed }] = await deps.db.query<{ allowed: boolean }>(
        `select private.take_platform_rate_limit($1, 1, $2::interval) as allowed`,
        [bucket, window],
      );
    } catch (err) {
      await reportOpsNotice(key, notice.title, deps.defer);
      throw err;
    }
    if (!allowed) return;
    await reportOpsNotice(key, notice.title, deps.defer);
    deps.defer(async () => {
      try {
        await emailOpsNotice(deps, notice);
      } catch (err) {
        console.error(`Ops alert "${notice.title}" wasn't emailed:`, redactForLog(err instanceof Error ? err.message : "unknown error"));
        await deps.db.query(`delete from private.platform_rate_limits where bucket = $1`, [bucket]);
      }
    });
  } catch (err) {
    console.error(`Ops alert "${notice.title}" couldn't be raised:`, redactForLog(err instanceof Error ? err.message : "unknown error"));
  }
}

/**
 * Emails `notice` at most once per `window` (at most a day: older counters
 * are purged) for its `key`, before returning. For an alert that mustn't be
 * lost: the turn is recorded only once the email has gone, so a run cut off
 * in between sends it again rather than never, and a failed send is thrown
 * for the caller to retry or log. Two callers at once may both send it.
 * `issue` groups the Sentry issue, when `key` is about one thing of many.
 */
export async function emailOpsNoticeOnce(deps: Deps, key: string, window: RateWindow, notice: OpsNotice, issue = key): Promise<void> {
  console.error(`Ops alert: ${notice.title}.`);
  const bucket = `ops_notice:${key}`;
  const [sent] = await deps.db.query(
    `select 1 from private.platform_rate_limits where bucket = $1 and window_started_at > now() - $2::interval`,
    [bucket, window],
  );
  if (sent) return;
  await reportOpsNotice(issue, notice.title, deps.defer);
  await emailOpsNotice(deps, notice);
  await deps.db.query(`select private.take_platform_rate_limit($1, 1, $2::interval)`, [bucket, window]);
}
