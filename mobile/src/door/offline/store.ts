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
 * - At most 2,000 rows per event and account (DOOR_STORE_CAP). Room is made by dropping the oldest settled rows
 *   (synced, reviewed, or the server's own answers); a let-in that hasn't synced, or needs review, is never
 *   dropped, so a full queue refuses new let-ins instead.
 * - 24 hours after a row settles (synced, or the server's answer) its code is cut to the last 4 characters and
 *   its request id dropped (`prune`).
 * - `claim(account)`: everything is wiped when another account signs in. `wipe()` (sign-out) deletes every row,
 *   the settings and the key itself.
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
  /** Saves a row's new state and payload. */
  update(account: string, entry: DoorEntry): Promise<void>;
  remove(id: number): Promise<void>;
  /** The oldest pending let-in across the account's events, or null. */
  nextPending(account: string): Promise<DoorEntry | null>;
  /** How many let-ins haven't synced, across the account's events. */
  pendingCount(account: string): Promise<number>;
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
`;

/** The account the stored rows belong to. */
const OWNER = "owner";
/** Settings live alongside, prefixed. */
const SETTING = "setting:";

export function createDoorStore({
  db,
  keys,
  cipher,
  now = Date.now,
}: {
  db: SqlDb;
  keys: KeyStore;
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

  async function wipeAll(): Promise<void> {
    await db.run("DELETE FROM door_entries", []);
    await db.run("DELETE FROM door_meta", []);
    key = null;
    await keys.remove();
  }

  const COLUMNS = "id, event_id, kind, state, created_at, settled_at, payload";

  return {
    open: () => serial(open),

    claim: (account) =>
      serial(async () => {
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

    add: (account, eventId, { kind, state, payload }) =>
      serial(async () => {
        await open();
        const [{ n }] = await db.all<{ n: number }>("SELECT COUNT(*) AS n FROM door_entries WHERE account = ? AND event_id = ?", [account, eventId]);
        if (n >= DOOR_STORE_CAP) {
          const marks = DROPPABLE.map(() => "?").join(", ");
          await db.run(
            `DELETE FROM door_entries WHERE id IN (
               SELECT id FROM door_entries WHERE account = ? AND event_id = ? AND state IN (${marks}) ORDER BY id LIMIT ?
             )`,
            [account, eventId, ...DROPPABLE, n - DOOR_STORE_CAP + 1],
          );
          const [{ n: left }] = await db.all<{ n: number }>("SELECT COUNT(*) AS n FROM door_entries WHERE account = ? AND event_id = ?", [
            account,
            eventId,
          ]);
          if (left >= DOOR_STORE_CAP) return null;
        }
        const createdAt = now();
        const settledAt = state === "pending" ? null : createdAt;
        const sealed = await seal(account, eventId, kind, payload);
        const { lastInsertRowId } = await db.run(
          "INSERT INTO door_entries (account, event_id, kind, state, created_at, settled_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [account, eventId, kind, state, createdAt, settledAt, sealed],
        );
        return { id: lastInsertRowId, eventId, kind, state, createdAt, settledAt, payload };
      }),

    update: (account, entry) =>
      serial(async () => {
        await open();
        const sealed = await seal(account, entry.eventId, entry.kind, entry.payload);
        await db.run("UPDATE door_entries SET state = ?, settled_at = ?, payload = ? WHERE id = ? AND account = ?", [
          entry.state,
          entry.settledAt,
          sealed,
          entry.id,
          account,
        ]);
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

    prune: () =>
      serial(async () => {
        await open();
        const [owner] = await db.all<{ value: string }>("SELECT value FROM door_meta WHERE name = ?", [OWNER]);
        const rows = await db.all<Row & { account: string }>(
          `SELECT ${COLUMNS}, account FROM door_entries WHERE pruned = 0 AND settled_at IS NOT NULL AND settled_at <= ?`,
          [now() - PRUNE_AFTER_MS],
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
        await open();
        await db.run("INSERT OR REPLACE INTO door_meta (name, value) VALUES (?, ?)", [SETTING + name, value]);
      }),

    wipe: () =>
      serial(async () => {
        await open();
        await wipeAll();
      }),
  };
}

/** A code's last four characters ("7KQM-2HXD" → "2HXD"). */
export function last4Of(code: string): string {
  return code.slice(-4);
}
