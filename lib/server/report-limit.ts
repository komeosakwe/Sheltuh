import type { Deps } from "./deps";
import { tooManyRequests, windowSeconds } from "./http";

/**
 * How often one account can load reports (private.take_rate_limit): each load
 * is around a dozen queries. Far above what the screens ask for, with every
 * tab and range tried: it only stops a script.
 */
export const REPORT_LIMITS = {
  /** The free analytics: an event's and the overview, their CSVs included. */
  analytics: { bucket: "analytics", hits: 120, window: "1 minute" },
  /** Pro's reports: one event's and events side by side. */
  insights: { bucket: "insights", hits: 60, window: "1 minute" },
} as const;

/** Takes one load from the account's allowance: 429 `rate_limited` with Retry-After once it's used up. After every other refusal. */
export async function takeReportTurn(deps: Deps, userId: string, kind: keyof typeof REPORT_LIMITS): Promise<void> {
  const { bucket, hits, window } = REPORT_LIMITS[kind];
  const [{ allowed }] = await deps.db.query<{ allowed: boolean }>(`select private.take_rate_limit($1, $2, $3, $4::interval) as allowed`, [
    userId,
    bucket,
    hits,
    window,
  ]);
  if (!allowed) throw tooManyRequests("Too many reports at once. Try again in a minute.", windowSeconds(window), undefined, { code: "rate_limited" });
}
