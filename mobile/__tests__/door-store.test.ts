import { createDoorStore, DOOR_STORE_CAP, PRUNE_AFTER_MS, type EntryPayload, type SqlDb } from "~/door/offline/store";
import { nodeCipher, testStore } from "./door-store-helpers";

const CODE = "7KQM-2HXD";
const REQUEST_ID = "00000000-0000-4000-8000-000000000001";
const payload = (code = CODE, at = 1000): EntryPayload => ({ code, last4: code.slice(-4), requestId: REQUEST_ID, at });

/** Every stored payload column, as the bytes on disk. */
const rawPayloads = (db: ReturnType<typeof testStore>["db"]) =>
  (db.raw.prepare("SELECT payload FROM door_entries").all() as { payload: string }[]).map((r) => r.payload);

describe("the Offline door store", () => {
  let clock: number;
  const now = () => clock;
  beforeEach(() => {
    clock = Date.parse("2026-10-17T09:56:00.000Z");
  });

  it("reads back what it wrote, and stores only ciphertext (no code, no request id)", async () => {
    const { store, db, nextRun } = testStore(now);
    await store.claim("acct-1");
    const added = await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    expect(added).toMatchObject({ eventId: "evt-1", kind: "queued", state: "pending", settledAt: null, payload: payload() });
    expect(await store.entries("acct-1", "evt-1")).toEqual([added]);
    // A later run of the app reads it too (the key is in the keychain).
    expect(await nextRun().entries("acct-1", "evt-1")).toEqual([added]);
    const [stored] = rawPayloads(db);
    expect(stored.startsWith("v1.")).toBe(true);
    for (const secret of [CODE, "7KQM", REQUEST_ID]) {
      expect(stored).not.toContain(secret);
      expect(Buffer.from(stored.slice(3), "base64").toString("latin1")).not.toContain(secret);
    }
  });

  it("uses a fresh nonce per write", async () => {
    const { store, db } = testStore(now);
    await store.claim("acct-1");
    const entry = await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    const before = rawPayloads(db)[0];
    if (entry) await store.update("acct-1", entry);
    expect(rawPayloads(db)[0]).not.toBe(before);
  });

  it("drops a row that was changed, moved to another event or account, or sealed with another key", async () => {
    const { store, db, keys, nextRun } = testStore(now);
    await store.claim("acct-1");
    await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    const count = () => (db.raw.prepare("SELECT COUNT(*) AS n FROM door_entries").get() as { n: number }).n;

    // Moved to another event: the additional data no longer matches.
    db.raw.exec("UPDATE door_entries SET event_id = 'evt-2'");
    expect(await store.entries("acct-1", "evt-2")).toEqual([]);
    expect(count()).toBe(0);

    // Changed by one bit.
    await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    const sealed = rawPayloads(db)[0];
    const bytes = Buffer.from(sealed.slice(3), "base64");
    bytes[20] ^= 1;
    db.raw.prepare("UPDATE door_entries SET payload = ?").run(`v1.${bytes.toString("base64")}`);
    expect(await store.entries("acct-1", "evt-1")).toEqual([]);

    // Its kind changed (a let-in made to look like the server's answer).
    await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    db.raw.exec("UPDATE door_entries SET kind = 'admitted'");
    expect(await store.entries("acct-1", "evt-1")).toEqual([]);

    // Another key in a later run (the keychain was reset).
    await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    keys.value = null;
    expect(await nextRun().entries("acct-1", "evt-1")).toEqual([]);
    expect(count()).toBe(0);
  });

  it("another account signing in wipes everything first, the key included", async () => {
    const { store, db, keys } = testStore(now);
    await store.claim("acct-1");
    await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    await store.setSetting("offline-door", "on");
    const oldKey = keys.value;
    // The same account again keeps it.
    await store.claim("acct-1");
    expect(await store.pendingCount("acct-1")).toBe(1);

    await store.claim("acct-2");
    expect(await store.pendingCount("acct-1")).toBe(0);
    expect(await store.entries("acct-2", "evt-1")).toEqual([]);
    expect(await store.getSetting("offline-door")).toBeNull();
    expect((db.raw.prepare("SELECT COUNT(*) AS n FROM door_entries").get() as { n: number }).n).toBe(0);
    expect(keys.value).toBeNull();
    await store.add("acct-2", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    expect(keys.value).not.toBe(oldKey);
  });

  it("rows with no owner on record (a run cut short) are wiped on claim", async () => {
    const { store, db } = testStore(now);
    await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    await store.claim("acct-1");
    expect((db.raw.prepare("SELECT COUNT(*) AS n FROM door_entries").get() as { n: number }).n).toBe(0);
  });

  it("wipe deletes every row, every setting and the key: restored ciphertext can't be read", async () => {
    const { store, db, keys } = testStore(now);
    await store.claim("acct-1");
    await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    await store.setSetting("offline-door", "on");
    const sealed = rawPayloads(db)[0];
    await store.wipe();
    expect(rawPayloads(db)).toEqual([]);
    expect(await store.getSetting("offline-door")).toBeNull();
    expect(keys.value).toBeNull();
    await store.claim("acct-1");
    db.raw
      .prepare("INSERT INTO door_entries (account, event_id, kind, state, created_at, payload) VALUES ('acct-1', 'evt-1', 'queued', 'pending', 0, ?)")
      .run(sealed);
    expect(await store.entries("acct-1", "evt-1")).toEqual([]);
  });

  it("24 hours after a row settles, its code is cut to the last 4 and its request id dropped; pending rows keep theirs", async () => {
    const { store } = testStore(now);
    await store.claim("acct-1");
    const pending = await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload("ABCD-EFGH") });
    const synced = await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    if (!synced || !pending) throw new Error("not added");
    await store.update("acct-1", { ...synced, state: "synced", settledAt: clock });
    const answer = await store.add("acct-1", "evt-1", { kind: "admitted", state: "done", payload: { ...payload("WXYZ-2345"), requestId: null } });

    clock += PRUNE_AFTER_MS - 1;
    await store.prune();
    expect((await store.entries("acct-1", "evt-1")).map((e) => e.payload.code)).toEqual(["ABCD-EFGH", CODE, "WXYZ-2345"]);

    clock += 1;
    await store.prune();
    const after = await store.entries("acct-1", "evt-1");
    expect(after.map((e) => [e.payload.code, e.payload.last4, e.payload.requestId])).toEqual([
      ["ABCD-EFGH", "EFGH", REQUEST_ID],
      [null, "2HXD", null],
      [null, "2345", null],
    ]);
    expect(after[2].id).toBe(answer?.id);
  });

  it(`holds at most ${DOOR_STORE_CAP} rows per event: the oldest settled go first, and unsynced let-ins are never dropped`, async () => {
    const { store, db } = testStore(now);
    await store.claim("acct-1");
    // Fill straight in SQL (sealing 2,000 rows one by one is slow): 1,999 settled answers and one let-in.
    const one = await store.add("acct-1", "evt-1", { kind: "refused", state: "done", payload: payload() });
    const sealed = rawPayloads(db)[0];
    const insert = db.raw.prepare(
      "INSERT INTO door_entries (account, event_id, kind, state, created_at, settled_at, payload) VALUES ('acct-1', 'evt-1', 'refused', 'done', 0, 0, ?)",
    );
    for (let i = 1; i < DOOR_STORE_CAP - 1; i += 1) insert.run(sealed);
    await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload("ABCD-EFGH") });
    const count = () => (db.raw.prepare("SELECT COUNT(*) AS n FROM door_entries WHERE event_id = 'evt-1'").get() as { n: number }).n;
    expect(count()).toBe(DOOR_STORE_CAP);

    // Full: one more drops the oldest settled row.
    const added = await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload("WXYZ-2345") });
    expect(added).not.toBeNull();
    expect(count()).toBe(DOOR_STORE_CAP);
    expect(db.raw.prepare("SELECT id FROM door_entries WHERE id = ?").get(one?.id ?? -1)).toBeUndefined();

    // Another event has its own 2,000.
    expect(await store.add("acct-1", "evt-2", { kind: "queued", state: "pending", payload: payload() })).not.toBeNull();

    // Every row waiting to sync (or needing review): nothing may go, so a new let-in is refused.
    db.raw.exec("UPDATE door_entries SET state = 'pending' WHERE event_id = 'evt-1'");
    expect(await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload("MNPQ-6789") })).toBeNull();
    expect(count()).toBe(DOOR_STORE_CAP);
  });

  it("gives the oldest pending let-in across the account's events, and counts them", async () => {
    const { store } = testStore(now);
    await store.claim("acct-1");
    const first = await store.add("acct-1", "evt-2", { kind: "queued", state: "pending", payload: payload("ABCD-EFGH") });
    await store.add("acct-1", "evt-1", { kind: "admitted", state: "done", payload: payload() });
    const second = await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    expect(await store.pendingCount("acct-1")).toBe(2);
    expect((await store.nextPending("acct-1"))?.id).toBe(first?.id);
    if (first) await store.update("acct-1", { ...first, state: "synced", settledAt: clock });
    expect((await store.nextPending("acct-1"))?.id).toBe(second?.id);
    expect(await store.pendingCount("acct-1")).toBe(1);
  });

  it("keeps settings until a wipe", async () => {
    const { store } = testStore(now);
    expect(await store.getSetting("offline-door")).toBeNull();
    await store.setSetting("offline-door", "on");
    expect(await store.getSetting("offline-door")).toBe("on");
  });

  it("an update never gives a pruned row its code back (Mark reviewed after 24 hours)", async () => {
    const { store } = testStore(now);
    await store.claim("acct-1");
    const added = await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    if (!added) throw new Error("not added");
    const settled = await store.update("acct-1", { ...added, state: "review", settledAt: clock });
    expect(settled.payload.code).toBe(CODE);
    clock += PRUNE_AFTER_MS;
    await store.prune();
    // The open log still holds the full code in memory; saving it must not write it back.
    const reviewed = await store.update("acct-1", { ...settled, state: "reviewed" });
    expect(reviewed.payload).toMatchObject({ code: null, requestId: null, last4: "2HXD" });
    expect((await store.entries("acct-1", "evt-1"))[0].payload.code).toBeNull();
  });

  it("an update of a row settled over 24 hours ago strips its code even before a prune", async () => {
    const { store } = testStore(now);
    await store.claim("acct-1");
    const added = await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    if (!added) throw new Error("not added");
    const stored = await store.update("acct-1", { ...added, state: "review", settledAt: clock - PRUNE_AFTER_MS });
    expect(stored.payload.code).toBeNull();
    expect((await store.entries("acct-1", "evt-1"))[0].payload.code).toBeNull();
  });

  it("turns on secure_delete, so deleted rows don't linger in the file", async () => {
    const { store, db } = testStore(now);
    await store.open();
    expect(db.raw.prepare("PRAGMA secure_delete").get()).toEqual({ secure_delete: 1 });
  });

  it("a wipe deletes the key first, needing no database; if the rest fails, the next claim finishes it, even for the same account", async () => {
    const t = testStore(now);
    await t.store.claim("acct-1");
    await t.store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    // The same file, but the database refuses everything this run.
    const broken: SqlDb = {
      exec: () => Promise.reject(new Error("disk I/O error")),
      run: () => Promise.reject(new Error("disk I/O error")),
      all: () => Promise.reject(new Error("disk I/O error")),
    };
    const failing = createDoorStore({ db: broken, keys: t.keys, wipeMarker: t.marker, cipher: nodeCipher, now });
    await expect(failing.wipe()).rejects.toThrow();
    expect(t.keys.value).toBeNull();
    expect(t.marker.value).toBe("pending");
    // The next run: the same account signs in, and the rows go before anything is read.
    const next = t.nextRun();
    await next.claim("acct-1");
    expect((t.db.raw.prepare("SELECT COUNT(*) AS n FROM door_entries").get() as { n: number }).n).toBe(0);
    expect(t.marker.value).toBeNull();
  });

  it("keeps a small encrypted value per account (the picker's last list), wiped with everything", async () => {
    const { store, db } = testStore(now);
    await store.claim("acct-1");
    expect(await store.getCached("acct-1", "door-events")).toBeNull();
    await store.setCached("acct-1", "door-events", JSON.stringify([{ title: "Night Market" }]));
    expect(await store.getCached("acct-1", "door-events")).toEqual({ value: JSON.stringify([{ title: "Night Market" }]), savedAt: clock });
    const raw = (db.raw.prepare("SELECT payload FROM door_cache").get() as { payload: string }).payload;
    expect(raw).not.toContain("Night Market");
    // Bound to its account: moved to another, it won't read (and is dropped).
    db.raw.exec("UPDATE door_cache SET account = 'acct-2'");
    expect(await store.getCached("acct-2", "door-events")).toBeNull();
    await store.setCached("acct-1", "door-events", "[]");
    await store.wipe();
    expect(db.raw.prepare("SELECT COUNT(*) AS n FROM door_cache").get()).toEqual({ n: 0 });
  });

  it("counts let-ins that need review, per event", async () => {
    const { store } = testStore(now);
    await store.claim("acct-1");
    const a = await store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: payload() });
    const b = await store.add("acct-1", "evt-2", { kind: "queued", state: "pending", payload: payload("ABCD-EFGH") });
    await store.add("acct-1", "evt-2", { kind: "refused", state: "done", payload: payload("WXYZ-2345") });
    if (!a || !b) throw new Error("not added");
    await store.update("acct-1", { ...a, state: "review", settledAt: clock });
    await store.update("acct-1", { ...b, state: "failed", settledAt: clock });
    expect(await store.reviewCounts("acct-1")).toEqual({ "evt-1": 1, "evt-2": 1 });
  });
});
