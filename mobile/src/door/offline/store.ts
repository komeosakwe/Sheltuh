/**
 * The Offline door's storage on the phone (the native app plan §2.1.5): a SQLite database in the app's sandbox,
 * every row's contents AES-GCM encrypted.
 *
 * - One random AES-256 key, in SecureStore with AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY (src/door/offline/device.ts):
 *   never in a backup, never on another phone. A fresh nonce per write.
 * - Each row's additional data is its account, event and kind, so a row can't be moved to another account or
 *   event, and any change to it fails to decrypt. A row that won't decrypt is deleted.
 * - Only what the door needs: the code (until pruned), the scan's request id (until pruned), when, and what
 *   Sheltüh answered. Never a buyer's name or email; never the event's codes or hashes from the server.
 * - Not encrypted (SQLite needs them to query): the account's user id, event ids, each row's kind and state, its
 *   created and settled times, and the settings' on/off values. `secure_delete` is on, and a wipe VACUUMs, so
 *   deleted rows don't linger in the file.
 * - At most 2,000 rows per event and account (DOOR_STORE_CAP). Room is made by dropping the oldest settled rows
 *   (synced, reviewed, or the server's own answers); a let-in that hasn't synced, or needs review, is never
 *   dropped, so a full queue refuses new let-ins instead.
 * - 24 hours after a row settles (synced, or the server's answer) its code is cut to the last 4 characters and
 *   its request id dropped (`prune`).
 * - `claim(account)`: everything is wiped when another account signs in. `wipe()` (sign-out) deletes the key
 *   first (that alone makes every row unreadable, and needs no database), then every row and setting. If any of
 *   that fails it leaves a "wipe pending" marker in the keychain, and the next `claim` wipes before anything else,
 *   even for the same account.
 *
 * The database, key store and cipher are injected, so this runs in Jest against real SQLite (node:sqlite) and
 * real AES-GCM (Node's WebCrypto).
 */
import type { Cipher, KeyStore } from "~/auth/encrypted-storage";

/** A value SQLite takes or gives back. */
export type SqlValue = string | number | null;

/** The few calls the store makes (expo-sqlite's async API on the phone). */
export interface SqlDb {
  exec(sql: string): Promise<void>;
  run(sql: string, params: SqlValue[]): Promise<{ changes: number; lastInsertRowId: number }>;
  all<T>(sql: string, params: SqlValue[]): Promise<T[]>;
}

/** `admitted`/`refused`: the server's answer to a live scan here (the guard). `queued`: a let-in offline. */
export type EntryKind = "admitted" | "refused" | "queued";

/**
 * `done`: an admitted/refused row. A queued row is `pending` until Sheltüh answers its sync, then `synced`
 * (admitted), `review` (refused, or an answer this build doesn't know) or `failed` (couldn't sync: 404/409 and
 * the like); `reviewed` once staff have seen it.
 */
export type EntryState = "done" | "pending" | "synced" | "review" | "failed" | "reviewed";

/** The server's answer to a synced let-in, for Needs review. */
export interface SyncAnswer {
  outcome: string;
  ticketTypeName?: string;
  checkedInAt?: string;
  otherEventTitle?: string;
}

/** What's encrypted in a row. */
export interface EntryPayload {
  /** The canonical code, until 24 hours after it settled; then null. */
  code: string | null;
  last4: string;
  /** The scan's request id (a queued row's sync resends it), until pruned. */
  requestId: string | null;
  /** When it happened here: the staff's decision (queued) or the server's answer (epoch ms). */
  at: number;
  /** The admission an undo reverses (the server's), when there is one. */
  checkInId?: string;
  ticketTypeName?: string;
  /** A queued row's sync answer (synced, review). */
  answer?: SyncAnswer;
  /** Why a queued row couldn't sync (failed): the HTTP status. */
  failedStatus?: number;
}

export interface DoorEntry {
  id: number;
  eventId: string;
  kind: EntryKind;
  state: EntryState;
  createdAt: number;
  /** When it stopped being pending (null while pending): pruning counts 24 hours from here. */
  settledAt: number | null;
  payload: EntryPayload;
}

/** An event with offline let-ins that need review (the picker's Needs review section). */
export interface ReviewEvent {
  eventId: string;
  count: number;
  /** When the earliest of them was stored (a plain column: the let-in's own time is encrypted). */
  firstAt: number;
}

export const DOOR_STORE_CAP = 2000;
export const PRUNE_AFTER_MS = 24 * 60 * 60 * 1000;

/** States whose rows can go to make room (nothing anyone still needs to act on). */
const DROPPABLE: EntryState[] = ["done", "synced", "reviewed"];

export interface DoorStore {
  /** Opens the database (once). Rejects if SQLite or the keychain can't be used. */
  open(): Promise<void>;
  /** The phone now belongs to `account`: everything stored for any other account is wiped first. */
  claim(account: string): Promise<void>;
  /** The event's rows, oldest first. Rows that won't decrypt are deleted. */
  entries(account: string, eventId: string): Promise<DoorEntry[]>;
  /** Adds a row; null when the event already has DOOR_STORE_CAP rows nobody may drop. */
  add(account: string, eventId: string, row: { kind: EntryKind; state: EntryState; payload: EntryPayload }): Promise<DoorEntry | null>;
  /**
   * Adds a row in one transaction with deleting `replaces` (an older answer for the same code), and says which
   * rows made room under the cap (`evicted`). If anything fails, nothing changed: the older rows are still there.
   */
  insert(
    account: string,
    eventId: string,
    row: { kind: EntryKind; state: EntryState; payload: EntryPayload },
    replaces?: number[],
  ): Promise<{ entry: DoorEntry | null; evicted: number[] }>;
  /**
   * Saves a row's new state and payload, and gives back what was stored: a row already pruned, or settled over
   * 24 hours ago, never gets its code or request id back.
   */
  update(account: string, entry: DoorEntry): Promise<DoorEntry>;
  remove(id: number): Promise<void>;
  /** The oldest pending let-in across the account's events, or null. */
  nextPending(account: string): Promise<DoorEntry | null>;
  /** How many let-ins haven't synced, across the account's events. */
  pendingCount(account: string): Promise<number>;
  /** Let-ins that need review (refused at sync, or couldn't sync), per event. */
  reviewCounts(account: string): Promise<Record<string, number>>;
  /** The events with let-ins that need review, oldest first: how many, and when the first was let in (epoch ms). */
  reviewEvents(account: string): Promise<ReviewEvent[]>;
  /** A small encrypted value kept for the account (the picker's last event list), with when it was saved. */
  getCached(account: string, name: string): Promise<{ value: string; savedAt: number } | null>;
  setCached(account: string, name: string, value: string): Promise<void>;
  /** Cuts codes to their last 4 characters 24 hours after they settled. */
  prune(): Promise<void>;
  getSetting(name: string): Promise<string | null>;
  setSetting(name: string, value: string): Promise<void>;
  /** Deletes every row, every setting and the key: nothing stored before can be read again. */
  wipe(): Promise<void>;
}

interface Row {
  id: number;
  event_id: string;
  kind: EntryKind;
  state: EntryState;
  created_at: number;
  settled_at: number | null;
  payload: string;
}

const FORMAT = "v1.";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const additionalData = (account: string, eventId: string, kind: EntryKind) =>
  encoder.encode(`sheltuh.door.v1|${account}|${eventId}|${kind}`);

const SCHEMA = `
  PRAGMA secure_delete = ON;
  CREATE TABLE IF NOT EXISTS door_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account TEXT NOT NULL,
    event_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    state TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    settled_at INTEGER,
    pruned INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS door_entries_event ON door_entries (account, event_id, id);
  CREATE INDEX IF NOT EXISTS door_entries_state ON door_entries (account, state, id);
  CREATE TABLE IF NOT EXISTS door_meta (name TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS door_cache (
    account TEXT NOT NULL,
    name TEXT NOT NULL,
    saved_at INTEGER NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (account, name)
  );
`;

const cacheData = (account: string, name: string) => encoder.encode(`sheltuh.door.v1|${account}|cache|${name}`);

/** The account the stored rows belong to. */
const OWNER = "owner";
/** Settings live alongside, prefixed. */
const SETTING = "setting:";

export function createDoorStore({
  db,
  keys,
  wipeMarker,
  cipher,
  now = Date.now,
}: {
  db: SqlDb;
  keys: KeyStore;
  /** Holds "a wipe didn't finish" (the keychain, so it needs no database). */
  wipeMarker: KeyStore;
  cipher: Cipher;
  now?: () => number;
}): DoorStore {
  // Every call runs alone, in order, so a read-then-write (the cap, a prune) can't interleave with another.
  let chain: Promise<unknown> = Promise.resolve();
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = chain.then(task, task);
    chain = next.catch(() => undefined);
    return next;
  }

  let opened: Promise<void> | null = null;
  const open = () => {
    opened ??= db.exec(SCHEMA).catch((error: unknown) => {
      opened = null;
      throw error;
    });
    return opened;
  };

  // The key, once read or made, for the rest of the run. Only `wipe` removes it.
  let key: string | null = null;
  async function existingKey(): Promise<string | null> {
    key ??= await keys.get();
    return key;
  }
  async function keyForWriting(): Promise<string> {
    const stored = await existingKey();
    if (stored) return stored;
    const created = await cipher.generateKey();
    await keys.set(created);
    key = created;
    return created;
  }

  async function seal(account: string, eventId: string, kind: EntryKind, payload: EntryPayload): Promise<string> {
    const sealed = await cipher.seal(encoder.encode(JSON.stringify(payload)), await keyForWriting(), additionalData(account, eventId, kind));
    return FORMAT + sealed;
  }

  /** The row, or null (and the row deleted) when it won't decrypt. */
  async function read(account: string, row: Row): Promise<DoorEntry | null> {
    const k = await existingKey();
    try {
      if (!k || !row.payload.startsWith(FORMAT)) throw new Error("unreadable");
      const plaintext = await cipher.open(row.payload.slice(FORMAT.length), k, additionalData(account, row.event_id, row.kind));
      const payload = JSON.parse(decoder.decode(plaintext)) as EntryPayload;
      return {
        id: row.id,
        eventId: row.event_id,
        kind: row.kind,
        state: row.state,
        createdAt: row.created_at,
        settledAt: row.settled_at,
        payload,
      };
    } catch {
      // Another key, a damaged row, or one moved between accounts or events: unreadable for good.
      await db.run("DELETE FROM door_entries WHERE id = ?", [row.id]);
      return null;
    }
  }

  async function readAll(account: string, rows: Row[]): Promise<DoorEntry[]> {
    const out: DoorEntry[] = [];
    for (const row of rows) {
      const entry = await read(account, row);
      if (entry) out.push(entry);
    }
    return out;
  }

  /**
   * The key goes first (every row is unreadable without it, and it needs no database), then the rows, settings
   * and cache, then a VACUUM. Any failure leaves the "wipe pending" marker for the next claim, and rejects.
   */
  async function wipeAll(): Promise<void> {
    let failed = false;
    key = null;
    try {
      await keys.remove();
    } catch {
      failed = true;
    }
    try {
      await open();
      await db.run("DELETE FROM door_entries", []);
      await db.run("DELETE FROM door_meta", []);
      await db.run("DELETE FROM door_cache", []);
      await db.exec("VACUUM");
    } catch {
      failed = true;
    }
    if (failed) {
      await wipeMarker.set("pending");
      throw new Error("The door's storage wasn't fully wiped.");
    }
    await wipeMarker.remove();
  }

  const STALE = () => now() - PRUNE_AFTER_MS;

  /**
   * After a sign-out's wipe, nothing more is written until the next claim: a write that was already waiting would
   * otherwise make a new key and leave a row behind on a phone that's been signed out.
   */
  let closed = false;
  function assertOpenForWrites(): void {
    if (closed) throw new Error("The door's storage was wiped.");
  }

  async function insertRow(
    account: string,
    eventId: string,
    { kind, state, payload }: { kind: EntryKind; state: EntryState; payload: EntryPayload },
    replaces: number[],
  ): Promise<{ entry: DoorEntry | null; evicted: number[] }> {
    assertOpenForWrites();
    await open();
    // Sealed first: a key or cipher failure changes nothing.
    const sealed = await seal(account, eventId, kind, payload);
    await db.exec("BEGIN IMMEDIATE");
    try {
      for (const id of replaces) await db.run("DELETE FROM door_entries WHERE id = ? AND account = ?", [id, account]);
      const evicted: number[] = [];
      const [{ n }] = await db.all<{ n: number }>("SELECT COUNT(*) AS n FROM door_entries WHERE account = ? AND event_id = ?", [account, eventId]);
      if (n >= DOOR_STORE_CAP) {
        const marks = DROPPABLE.map(() => "?").join(", ");
        const oldest = await db.all<{ id: number }>(
          `SELECT id FROM door_entries WHERE account = ? AND event_id = ? AND state IN (${marks}) ORDER BY id LIMIT ?`,
          [account, eventId, ...DROPPABLE, n - DOOR_STORE_CAP + 1],
        );
        if (n - oldest.length >= DOOR_STORE_CAP) {
          await db.exec("ROLLBACK");
          return { entry: null, evicted: [] };
        }
        for (const { id } of oldest) {
          await db.run("DELETE FROM door_entries WHERE id = ?", [id]);
          evicted.push(id);
        }
      }
      const createdAt = now();
      const settledAt = state === "pending" ? null : createdAt;
      const { lastInsertRowId } = await db.run(
        "INSERT INTO door_entries (account, event_id, kind, state, created_at, settled_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [account, eventId, kind, state, createdAt, settledAt, sealed],
      );
      await db.exec("COMMIT");
      return { entry: { id: lastInsertRowId, eventId, kind, state, createdAt, settledAt, payload }, evicted };
    } catch (error) {
      await db.exec("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  const COLUMNS = "id, event_id, kind, state, created_at, settled_at, payload";

  return {
    open: () => serial(open),

    claim: (account) =>
      serial(async () => {
        // A wipe that didn't finish comes first, whoever signs in.
        if (await wipeMarker.get()) await wipeAll();
        closed = false;
        await open();
        const [owner] = await db.all<{ value: string }>("SELECT value FROM door_meta WHERE name = ?", [OWNER]);
        if (owner?.value === account) return;
        // Someone else's (or nobody's, from a run that was cut short): none of it is this account's to see.
        const [any] = await db.all<{ n: number }>("SELECT COUNT(*) AS n FROM door_entries", []);
        if (owner || (any?.n ?? 0) > 0) await wipeAll();
        await db.run("INSERT OR REPLACE INTO door_meta (name, value) VALUES (?, ?)", [OWNER, account]);
      }),

    entries: (account, eventId) =>
      serial(async () => {
        await open();
        const rows = await db.all<Row>(`SELECT ${COLUMNS} FROM door_entries WHERE account = ? AND event_id = ? ORDER BY id`, [account, eventId]);
        return readAll(account, rows);
      }),

    add: (account, eventId, row) => serial(async () => (await insertRow(account, eventId, row, [])).entry),

    insert: (account, eventId, row, replaces = []) => serial(() => insertRow(account, eventId, row, replaces)),

    update: (account, entry) =>
      serial(async () => {
        assertOpenForWrites();
        await open();
        const [row] = await db.all<{ pruned: number }>("SELECT pruned FROM door_entries WHERE id = ? AND account = ?", [entry.id, account]);
        const cut = row?.pruned === 1 || (entry.settledAt !== null && entry.settledAt <= STALE());
        const stored: DoorEntry = cut ? { ...entry, payload: { ...entry.payload, code: null, requestId: null } } : entry;
        const sealed = await seal(account, stored.eventId, stored.kind, stored.payload);
        await db.run("UPDATE door_entries SET state = ?, settled_at = ?, payload = ?, pruned = ? WHERE id = ? AND account = ?", [
          stored.state,
          stored.settledAt,
          sealed,
          cut ? 1 : 0,
          stored.id,
          account,
        ]);
        return stored;
      }),

    remove: (id) =>
      serial(async () => {
        await open();
        await db.run("DELETE FROM door_entries WHERE id = ?", [id]);
      }),

    nextPending: (account) =>
      serial(async () => {
        await open();
        // Oldest first; a row that won't decrypt is deleted, and the next one tried.
        for (;;) {
          const rows = await db.all<Row>(`SELECT ${COLUMNS} FROM door_entries WHERE account = ? AND state = 'pending' ORDER BY id LIMIT 1`, [
            account,
          ]);
          if (rows.length === 0) return null;
          const entry = await read(account, rows[0]);
          if (entry) return entry;
        }
      }),

    pendingCount: (account) =>
      serial(async () => {
        await open();
        const [{ n }] = await db.all<{ n: number }>("SELECT COUNT(*) AS n FROM door_entries WHERE account = ? AND state = 'pending'", [account]);
        return n;
      }),

    reviewCounts: (account) =>
      serial(async () => {
        await open();
        const rows = await db.all<{ event_id: string; n: number }>(
          "SELECT event_id, COUNT(*) AS n FROM door_entries WHERE account = ? AND kind = 'queued' AND state IN ('review', 'failed') GROUP BY event_id",
          [account],
        );
        return Object.fromEntries(rows.map((row) => [row.event_id, row.n]));
      }),

    reviewEvents: (account) =>
      serial(async () => {
        await open();
        const rows = await db.all<{ event_id: string; n: number; first_at: number }>(
          `SELECT event_id, COUNT(*) AS n, MIN(created_at) AS first_at FROM door_entries
            WHERE account = ? AND kind = 'queued' AND state IN ('review', 'failed') GROUP BY event_id ORDER BY first_at`,
          [account],
        );
        return rows.map((row) => ({ eventId: row.event_id, count: row.n, firstAt: row.first_at }));
      }),

    getCached: (account, name) =>
      serial(async () => {
        await open();
        const [row] = await db.all<{ saved_at: number; payload: string }>("SELECT saved_at, payload FROM door_cache WHERE account = ? AND name = ?", [
          account,
          name,
        ]);
        if (!row) return null;
        const k = await existingKey();
        try {
          if (!k || !row.payload.startsWith(FORMAT)) throw new Error("unreadable");
          const plaintext = await cipher.open(row.payload.slice(FORMAT.length), k, cacheData(account, name));
          return { value: decoder.decode(plaintext), savedAt: row.saved_at };
        } catch {
          await db.run("DELETE FROM door_cache WHERE account = ? AND name = ?", [account, name]);
          return null;
        }
      }),

    setCached: (account, name, value) =>
      serial(async () => {
        assertOpenForWrites();
        await open();
        const sealed = FORMAT + (await cipher.seal(encoder.encode(value), await keyForWriting(), cacheData(account, name)));
        await db.run("INSERT OR REPLACE INTO door_cache (account, name, saved_at, payload) VALUES (?, ?, ?, ?)", [account, name, now(), sealed]);
      }),

    prune: () =>
      serial(async () => {
        await open();
        const [owner] = await db.all<{ value: string }>("SELECT value FROM door_meta WHERE name = ?", [OWNER]);
        const rows = await db.all<Row & { account: string }>(
          `SELECT ${COLUMNS}, account FROM door_entries WHERE pruned = 0 AND settled_at IS NOT NULL AND settled_at <= ?`,
          [STALE()],
        );
        for (const row of rows) {
          // Rows only ever belong to the owner (claim); anything else is unreadable by design.
          const entry = owner?.value === row.account ? await read(row.account, row) : null;
          if (!entry) {
            await db.run("DELETE FROM door_entries WHERE id = ?", [row.id]);
            continue;
          }
          const payload: EntryPayload = { ...entry.payload, code: null, requestId: null };
          const sealed = await seal(row.account, row.event_id, row.kind, payload);
          await db.run("UPDATE door_entries SET payload = ?, pruned = 1 WHERE id = ?", [sealed, row.id]);
        }
      }),

    getSetting: (name) =>
      serial(async () => {
        await open();
        const [row] = await db.all<{ value: string }>("SELECT value FROM door_meta WHERE name = ?", [SETTING + name]);
        return row?.value ?? null;
      }),

    setSetting: (name, value) =>
      serial(async () => {
        assertOpenForWrites();
        await open();
        await db.run("INSERT OR REPLACE INTO door_meta (name, value) VALUES (?, ?)", [SETTING + name, value]);
      }),

    wipe: () =>
      serial(async () => {
        closed = true;
        await wipeAll();
      }),
  };
}

/** A code's last four characters ("7KQM-2HXD" → "2HXD"). */
export function last4Of(code: string): string {
  return code.slice(-4);
}
