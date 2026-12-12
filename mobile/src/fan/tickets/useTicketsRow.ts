import { useEffect } from "react";
import { useAuth } from "~/auth/AuthProvider";
import { deviceTicketsCache } from "./device";
import type { TicketsCache } from "./tickets-cache";
import { setUpcomingCount, useUpcomingCount } from "./tickets-store";
import { upcomingDetail } from "./ticket-words";

/**
 * Me's Tickets row (docs/design/app-fan-b4.md §6.6): shown signed in, or with a stored session that can't be
 * refreshed (its tickets are on the phone); hidden signed out. Its detail is the upcoming count from the last list
 * read, or the phone's saved copy (read once here; another account's copy is wiped by that read), omitted until known.
 */
export function useTicketsRow(cache: TicketsCache = deviceTicketsCache()): { shown: boolean; detail: string | undefined } {
  const { state } = useAuth();
  const shown = state.status === "signed-in" || state.status === "offline";
  const account = state.status === "signed-in" ? state.userId : null;
  const upcoming = useUpcomingCount(account);
  const known = upcoming !== null;
  useEffect(() => {
    if (!shown || known) return;
    let live = true;
    cache.readList(account).then(
      (saved) => {
        if (live && saved) setUpcomingCount(account, saved.counts.upcoming);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [shown, known, account, cache]);
  return { shown, detail: shown && upcoming !== null ? upcomingDetail(upcoming) : undefined };
}
