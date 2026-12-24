import { rateLimitSecret, takeClientLimit, type KeyedLimit } from "../client-limits";
import { pgErrorCode, type Db } from "../db";
import type { Deps } from "../deps";
import { retryAfterHeader, windowSeconds } from "../http";
import type { Handler } from "../route";

/**
 * GET /api/health — public, for an external uptime monitor (docs/DEPLOYMENT.md,
 * "Uptime monitoring"). Takes one hit on the client's HEALTH_RATE_LIMIT, then
 * asks the database for `select 1`, giving up after HEALTH_DB_TIMEOUT_MS:
 *
 *   200  `{ ok: true }`: the database answered
 *   429  `{ ok: false }` with Retry-After: over HEALTH_RATE_LIMIT from this
 *        client (a monitor checks once a minute at most; anything faster is
 *        someone using the route to load the database)
 *   503  `{ ok: false }`: the database failed or was too slow (a paused
 *        project, an exhausted pool)
 *
 * Nothing else: no version, no error text, no timings. Never cached
 * (`no-store`), so a monitor always reaches the function and the database.
 * The rate limit fails open like the others (lib/server/client-limits.ts).
 * At the time limit both queries are cancelled (Db QueryOptions.signal), so a
 * slow check doesn't hold a pooled connection for QUERY_TIMEOUT_MS.
 */

/** How long the database may take (the rate-limit hit and `select 1` together) before the check counts as failed. */
export const HEALTH_DB_TIMEOUT_MS = 3_000;

/** Checks per client (its keyed IP address) per fixed window: far above any monitor's once-a-minute check. */
export const HEALTH_RATE_LIMIT: KeyedLimit = { bucket: "health", hits: 30, window: "1 minute" };

const NO_STORE = { "cache-control": "no-store" } as const;

/** `db`, with every query cancelled when `signal` aborts. */
function cancellable(db: Db, signal: AbortSignal): Db {
  return { query: (text, params) => db.query(text, params, { signal }) };
}

/** The rate-limit hit, then `select 1`: "limited", or whether the database answered as expected. */
async function check(req: Request, deps: Deps, signal: AbortSignal): Promise<"limited" | boolean> {
  const db = cancellable(deps.db, signal);
  const secret = rateLimitSecret(deps, "the health check's rate limit was skipped");
  if (!(await takeClientLimit(req, { ...deps, db }, secret, HEALTH_RATE_LIMIT, "A health check"))) return "limited";
  const [row] = await db.query<{ ok: number }>("select 1 as ok");
  return row?.ok === 1;
}

export const getHealth: Handler = async (req, _params, deps) => {
  const controller = new AbortController();
  const timedOut = new Promise<"timeout">((resolve) => {
    controller.signal.addEventListener("abort", () => resolve("timeout"), { once: true });
  });
  const timer = setTimeout(() => controller.abort(), HEALTH_DB_TIMEOUT_MS);
  const checking = check(req, deps, controller.signal);
  // After the time limit the cancelled query rejects: expected, and not an unhandled rejection.
  checking.catch(() => {});
  let ok = false;
  try {
    const answer = await Promise.race([checking, timedOut]);
    if (answer === "limited") {
      return Response.json(
        { ok: false },
        { status: 429, headers: { ...NO_STORE, ...retryAfterHeader(windowSeconds(HEALTH_RATE_LIMIT.window)) } },
      );
    }
    if (answer === "timeout") console.error(`Health check: the database didn't answer within ${HEALTH_DB_TIMEOUT_MS} ms.`);
    ok = answer === true;
  } catch (err) {
    // The SQLSTATE only: a driver's message can quote the connection string's host.
    console.error(`Health check: the database query failed (SQLSTATE ${pgErrorCode(err) ?? "unknown"}).`);
  } finally {
    clearTimeout(timer);
  }
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: NO_STORE });
};
