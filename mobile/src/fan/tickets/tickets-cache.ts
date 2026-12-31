import type { EncryptedStorage } from "~/auth/encrypted-storage";
import type { MyTicketItem, MyTicketsPage } from "~/shared";
import type { TicketView } from "./ticket-view";

/**
 * Me → Tickets kept on the phone for the door with no signal (docs/design/app-fan-b4.md §5.10, plan §2.6): one value
 * in its own encrypted storage (src/fan/tickets/device.ts: its own key and folder), for one account only:
 * - the list's first page (`items`, `counts`) and each ticket opened (its TicketView), each with when it was saved;
 * - another account's value is never read: it's wiped first (an account change);
 * - an entry whose event ended more than 30 days ago is dropped when the value is next written;
 * - `wipe()` (every sign-out, src/auth/account-data.ts) deletes the key, then the value.
 *
 * Reads and writes run in turn, so two writes never lose each other's entries. A write passes the `epoch()` it read
 * at the start of its request: one whose request began before a wipe is dropped, so a slow answer can't put a
 * signed-out account's tickets back on the phone. A value that can't be read (another
 * key, damage, an older shape) is the same as none.
 */

/** The value's name in its storage. */
export const TICKETS_CACHE_NAME = "sheltuh.tickets.v1";
/** Entries of events that ended longer ago than this are dropped. */
export const KEEP_AFTER_END_MS = 30 * 24 * 60 * 60 * 1000;

export interface CachedList {
  items: MyTicketItem[];
  counts: MyTicketsPage["counts"];
  /** When it was saved (epoch ms). */
  savedAt: number;
}

export interface CachedView {
  view: TicketView;
  savedAt: number;
}

interface TicketsDoc {
  version: 1;
  account: string;
  list?: CachedList;
  views: Record<string, CachedView>;
}

export interface TicketsCache {
  /** The account's saved list, or null (always for `account` null: an account that isn't known sees nothing). */
  readList(account: string | null): Promise<CachedList | null>;
  /** Bumped by every wipe: read it when a request starts, and pass it to the write its answer makes. */
  epoch(): number;
  writeList(account: string, page: Pick<MyTicketsPage, "items" | "counts">, since: number): Promise<void>;
  readView(account: string | null, key: string): Promise<CachedView | null>;
  writeView(account: string, key: string, view: TicketView, since: number): Promise<void>;
  /** Forgets one ticket; nothing when there's no value for `account`, or a wipe came after `since`. */
  dropView(account: string, key: string, since: number): Promise<void>;
  /** Everything, and the key. */
  wipe(): Promise<void>;
}

function isDoc(value: unknown): value is TicketsDoc {
  if (typeof value !== "object" || value === null) return false;
  const version: unknown = Reflect.get(value, "version");
  const account: unknown = Reflect.get(value, "account");
  const views: unknown = Reflect.get(value, "views");
  return version === 1 && typeof account === "string" && typeof views === "object" && views !== null;
}

/** When an entry's event ended (or started, with no end), in epoch ms; null when it isn't known (unlisted). */
function endedAt(event: { eventStartsAt?: string; eventEndsAt?: string }): number | null {
  const when = event.eventEndsAt ?? event.eventStartsAt;
  if (!when) return null;
  const ms = Date.parse(when);
  return Number.isFinite(ms) ? ms : null;
}

function fresh(account: string): TicketsDoc {
  return { version: 1, account, views: {} };
}

export function createTicketsCache(storage: EncryptedStorage, now: () => number = Date.now): TicketsCache {
  let tail: Promise<unknown> = Promise.resolve();
  // Counts wipes, as called (not as run): a write whose request began before one is dropped.
  let wipes = 0;
  function inTurn<T>(operation: () => Promise<T>): Promise<T> {
    const run = tail.then(operation);
    tail = run.catch(() => undefined);
    return run;
  }

  async function load(): Promise<TicketsDoc | null> {
    const raw = await storage.getItem(TICKETS_CACHE_NAME);
    if (raw === null) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isDoc(parsed)) return parsed;
    } catch {
      // Unreadable: the same as none.
    }
    await storage.removeItem(TICKETS_CACHE_NAME);
    return null;
  }

  /** The doc for `account`: another account's is wiped, and none is returned. Nothing for an unknown account. */
  async function docFor(account: string | null): Promise<TicketsDoc | null> {
    if (account === null) return null;
    const doc = await load();
    if (!doc) return null;
    if (doc.account !== account) {
      await storage.wipe();
      return null;
    }
    return doc;
  }

  function prune(doc: TicketsDoc): TicketsDoc {
    const cutoff = now() - KEEP_AFTER_END_MS;
    const views: Record<string, CachedView> = {};
    for (const [key, entry] of Object.entries(doc.views)) {
      const ended = endedAt(entry.view);
      if (ended === null ? entry.savedAt >= cutoff : ended >= cutoff) views[key] = entry;
    }
    return { ...doc, views };
  }

  async function update(account: string, change: (doc: TicketsDoc) => TicketsDoc, since = wipes): Promise<void> {
    if (since !== wipes) return;
    const doc = (await docFor(account)) ?? fresh(account);
    await storage.setItem(TICKETS_CACHE_NAME, JSON.stringify(prune(change(doc))));
  }

  return {
    readList: (account) => inTurn(async () => (await docFor(account))?.list ?? null),
    epoch: () => wipes,
    writeList: (account, page, since) =>
      inTurn(() => update(account, (doc) => ({ ...doc, list: { items: page.items, counts: page.counts, savedAt: now() } }), since)),
    readView: (account, key) => inTurn(async () => (await docFor(account))?.views[key] ?? null),
    writeView: (account, key, view, since) =>
      inTurn(() => update(account, (doc) => ({ ...doc, views: { ...doc.views, [key]: { view, savedAt: now() } } }), since)),
    dropView: (account, key, since) =>
      inTurn(async () => {
        // A drop never makes a value: none for this account (wiped, or another's) means nothing to forget.
        if (since !== wipes) return;
        const doc = await docFor(account);
        if (!doc || !(key in doc.views)) return;
        const views = { ...doc.views };
        delete views[key];
        await storage.setItem(TICKETS_CACHE_NAME, JSON.stringify(prune({ ...doc, views })));
      }),
    wipe: () => {
      wipes += 1;
      return inTurn(() => storage.wipe());
    },
  };
}
