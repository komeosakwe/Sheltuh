import type { Deps } from "../deps";
import { PG_UNDEFINED_FUNCTION, pgErrorCode } from "../db";

/**
 * How long a card checkout nobody paid keeps the name and email typed into it
 * (docs/architecture.md, "Payment checks and alerts"). Card orders with any
 * sign of a payment are never touched (private.clear_unpaid_order_details).
 */
export const UNPAID_DETAILS = { keepFor: "30 days", batch: 500, every: "1 hour" } as const;

/** Clears what is due, at most hourly. Without 20261226000100_unpaid_order_details.sql it does nothing. */
export async function clearUnpaidOrderDetails(deps: Deps): Promise<number> {
  const [{ allowed }] = await deps.db.query<{ allowed: boolean }>(
    `select private.take_platform_rate_limit('unpaid_details', 1, $1::interval) as allowed`,
    [UNPAID_DETAILS.every],
  );
  if (!allowed) return 0;
  try {
    const [{ cleared }] = await deps.db.query<{ cleared: number }>(
      `select private.clear_unpaid_order_details($1::interval, $2) as cleared`,
      [UNPAID_DETAILS.keepFor, UNPAID_DETAILS.batch],
    );
    return cleared;
  } catch (err) {
    if (pgErrorCode(err) === PG_UNDEFINED_FUNCTION) return 0;
    throw err;
  }
}
