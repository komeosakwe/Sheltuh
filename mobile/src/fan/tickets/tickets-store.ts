import { useSyncExternalStore } from "react";
import type { MyTicketItem } from "~/shared";

/**
 * Me → Tickets' memory (docs/design/app-fan-b4.md §3): the ticket chosen in the list, so the ticket screen takes no
 * route params (an order id is a credential), and the last upcoming count read, for Me's Tickets row. Never on disk;
 * cleared on every sign-out (src/auth/account-data.ts), and only ever handed to the account that set it.
 */

interface Chosen {
  account: string;
  item: MyTicketItem;
}

let chosen: Chosen | null = null;
let upcoming: { account: string; count: number } | null = null;
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}

/** Whether a value set by `owner` may be handed to `account`: the same known account only. */
function sameAccount(owner: string, account: string | null): boolean {
  return account !== null && owner === account;
}

export function chooseTicket(account: string | null, item: MyTicketItem): void {
  chosen = account === null ? null : { account, item };
}

export function chosenTicket(account: string | null): MyTicketItem | null {
  return chosen && sameAccount(chosen.account, account) ? chosen.item : null;
}

export function setUpcomingCount(account: string | null, count: number): void {
  if (account === null || (upcoming?.account === account && upcoming.count === count)) return;
  upcoming = { account, count };
  changed();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The account's upcoming count from the last list read (or the cache), null when not known yet. */
export function useUpcomingCount(account: string | null): number | null {
  const snapshot = useSyncExternalStore(subscribe, () => upcoming);
  return snapshot && sameAccount(snapshot.account, account) ? snapshot.count : null;
}

/** Forgets everything (sign-out). */
export function clearTicketsStore(): void {
  chosen = null;
  upcoming = null;
  changed();
}
