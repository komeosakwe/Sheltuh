import { useCallback, useEffect, useState } from "react";
import type { ApiClient } from "~/api/client";
import { getSocialCounts } from "~/api/social";
import type { MemberSocialCounts } from "~/shared";

/**
 * Me's numbers (GET /me/social) for `account`. An extra: null until they're read, and while they can't be (offline, or a
 * server without them yet), so Me just doesn't show them. A later read that fails keeps the last ones.
 */
export function useSocialCounts(api: ApiClient | null, account: string | null): { counts: MemberSocialCounts | null; refresh: () => void } {
  const [read, setRead] = useState<{ account: string; counts: MemberSocialCounts } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!api || !account) return;
    const controller = new AbortController();
    getSocialCounts(api, controller.signal).then(
      (counts) => {
        if (!controller.signal.aborted) setRead({ account, counts });
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [api, account, attempt]);
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  return { counts: read && read.account === account ? read.counts : null, refresh };
}
