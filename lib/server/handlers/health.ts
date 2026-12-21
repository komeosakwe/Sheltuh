import { pgErrorCode } from "../db";
import type { Handler } from "../route";

/**
 * GET /api/health — public, for an external uptime monitor (docs/DEPLOYMENT.md,
 * "Uptime monitoring"). Asks the database for `select 1`, giving up after
 * HEALTH_DB_TIMEOUT_MS: 200 `{ ok: true }` if it answered, 503 `{ ok: false }`
 * if it failed or was too slow (a paused project, an exhausted pool). Nothing
 * else: no version, no error text, no timings. Never cached (`no-store`), so a
 * monitor always reaches the function and the database. No auth and no rate
 * limit: it's one trivial query, and it reads and writes nothing.
 */

/** How long the database may take to answer before the check counts as failed. */
export const HEALTH_DB_TIMEOUT_MS = 3_000;

const NO_STORE = { "cache-control": "no-store" } as const;

export const getHealth: Handler = async (_req, _params, { db }) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), HEALTH_DB_TIMEOUT_MS);
  });
  let ok = false;
  try {
    const answer = await Promise.race([db.query<{ ok: number }>("select 1 as ok"), timedOut]);
    if (answer === "timeout") console.error(`Health check: the database didn't answer within ${HEALTH_DB_TIMEOUT_MS} ms.`);
    ok = answer !== "timeout" && answer[0]?.ok === 1;
  } catch (err) {
    // The SQLSTATE only: a driver's message can quote the connection string's host.
    console.error(`Health check: the database query failed (SQLSTATE ${pgErrorCode(err) ?? "unknown"}).`);
  } finally {
    clearTimeout(timer);
  }
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: NO_STORE });
};
