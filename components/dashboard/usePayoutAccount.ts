"use client";

import { useEffect, useState } from "react";
import type { GetToken } from "@/lib/api/client";
import { getPayoutAccount } from "@/lib/api/organisers";
import type { PayoutAccount } from "@/lib/api/types";

/** Until the bank is known (or when Stripe can't say), the account Sheltüh pays into. */
export const PAYOUT_ACCOUNT_FALLBACK = "Stripe account · Connected";

/**
 * "CommBank •••• 2210": the bank the organiser's payouts go to, as Latte's FINAL frames write it (Payouts 807:11867,
 * New event Step 3 807:12226). "Bank account •••• 2210" when Stripe doesn't know the bank's name; null when there's
 * nothing to show (PAYOUT_ACCOUNT_FALLBACK then).
 */
export function payoutAccountLine(account: PayoutAccount["account"] | undefined): string | null {
  if (!account) return null;
  return `${account.bankName?.trim() || "Bank account"} •••• ${account.last4}`;
}

/**
 * The organiser's bank (GET /organisers/me/payout-account), read once payouts are on (`enabled`). Null while it loads,
 * when there's none to show, or when it couldn't be read: the caller shows PAYOUT_ACCOUNT_FALLBACK then.
 */
export function usePayoutAccount(enabled: boolean, getToken: GetToken): string | null {
  const [line, setLine] = useState<{ for: GetToken; line: string | null } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    getPayoutAccount(getToken).then(
      (result) => {
        if (!cancelled) setLine({ for: getToken, line: payoutAccountLine(result.account) });
      },
      () => {
        // Best-effort: the Stripe account line stands in.
        if (!cancelled) setLine({ for: getToken, line: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, getToken]);
  return enabled && line?.for === getToken ? line.line : null;
}
