import type { Caller } from "./auth";
import type { Deps } from "./deps";
import { orderReference } from "./order-reference";
import { memberSocialReady } from "./member-social";

/**
 * After the response, records which account made an order
 * (private.order_accounts), when the request was signed in and the order is
 * for the account's own confirmed email. Other members see an event on
 * someone's Been to only through such an order or an accepted transfer
 * (docs/architecture.md, "Been to"): an email address alone proves nothing,
 * since anyone can buy a ticket with it. Best effort: it never fails or
 * slows a checkout, and an order without a record is only ever shown to its
 * holder. `buyer`: the request's caller, if any (optionalCaller). Logs the short reference only.
 */
export function recordOrderAccountSoon(deps: Deps, orderId: string, buyer: Caller | Promise<Caller | null>): void {
  // A token that can't be checked is a guest's.
  const verified = Promise.resolve(buyer).catch(() => null);
  deps.defer(async () => {
    const caller = await verified;
    if (!caller?.emailVerified || !caller.email) return;
    try {
      if (!(await memberSocialReady(deps.db))) return;
      await deps.db.query(
        `insert into private.order_accounts (order_id, user_id)
         select o.id, $2 from public.orders o where o.id = $1 and lower(o.buyer_email) = lower($3)
         on conflict (order_id) do nothing`,
        [orderId, caller.userId, caller.email.trim()],
      );
    } catch {
      console.error(`Order ${orderReference(orderId)}: the account that made it couldn't be recorded.`);
    }
  });
}
