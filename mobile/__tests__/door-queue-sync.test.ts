import { ApiError } from "~/api/client";
import { OfflineDoor, PRUNE_EVERY_MS, STORAGE_FAILED } from "~/door/offline/offline-door";
import { PRUNE_AFTER_MS, type DoorEntry, type DoorStore } from "~/door/offline/store";
import { EventDoorLog } from "~/door/offline/queue";
import {
  backoffMs,
  BACKOFF_MAX_MS,
  classifySync,
  DEFAULT_RETRY_AFTER_MS,
  LIVE_QUIET_MS,
  REPLAY_BUDGET,
  REPLAY_GAP_MS,
  REPLAY_WINDOW_MS,
  SyncRunner,
  type SyncStatus,
} from "~/door/offline/sync";
import type { CheckInResult, DoorScan } from "~/shared";
import { admitted, advance, deferred, EVENT_ID, NOW, TICKET, useDoorClock } from "./door-fixtures";
import { testStore } from "./door-store-helpers";

const scan = (code: string, n = 1): DoorScan => ({ code, requestId: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` });

describe("the guard and the queue (one event, one account)", () => {
  let on: boolean;
  async function openLog() {
    const t = testStore();
    await t.store.claim("acct-1");
    const log = await EventDoorLog.open(t.store, "acct-1", "evt-1", () => on);
    return { ...t, log };
  }
  beforeEach(() => {
    on = true;
  });

  it("a let-in is stored pending with its scan's request id, and the guard refuses the code from then on", async () => {
    const { log, store } = await openLog();
    expect(log.sighting("7KQM-2HXD")).toBeNull();
    expect(await log.enqueue(scan("7KQM-2HXD"), 1234)).toBe(true);
    expect(log.sighting("7KQM-2HXD")).toEqual({ how: "queued", at: 1234, pending: true });
    expect(log.pending()).toBe(1);
    const [entry] = await store.entries("acct-1", "evt-1");
    expect(entry).toMatchObject({ kind: "queued", state: "pending", payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: scan("7KQM-2HXD").requestId, at: 1234 } });
  });

  it("records the server's admissions and definite refusals while the switch is on, and nothing while it's off", async () => {
    const { log, store } = await openLog();
    on = false;
    await log.recordAnswer(scan("7KQM-2HXD"), admitted, 1000);
    expect(log.sighting("7KQM-2HXD")).toBeNull();
    expect(await store.entries("acct-1", "evt-1")).toEqual([]);

    on = true;
    await log.recordAnswer(scan("7KQM-2HXD"), admitted, 1000);
    expect(log.sighting("7KQM-2HXD")).toEqual({ how: "admitted", at: 1000, pending: false });
    await log.recordAnswer(scan("ABCD-EFGH"), { outcome: "invalid" }, 1100);
    expect(log.sighting("ABCD-EFGH")).toEqual({ how: "refused", at: 1100, pending: false });
    // An outcome this build doesn't know isn't a definite answer.
    await log.recordAnswer(scan("WXYZ-2345"), { outcome: "vip" } as unknown as CheckInResult, 1200);
    expect(log.sighting("WXYZ-2345")).toBeNull();
    // A newer answer replaces the older one.
    await log.recordAnswer(scan("7KQM-2HXD"), { outcome: "already_checked_in", ticket: TICKET }, 1300);
    expect(log.sighting("7KQM-2HXD")).toEqual({ how: "refused", at: 1300, pending: false });
    expect((await store.entries("acct-1", "evt-1")).length).toBe(2);
  });

  it("two answers for one code saved at once still leave one row, the newer (queue.ts:89)", async () => {
    const { log, store } = await openLog();
    const first = log.recordAnswer(scan("7KQM-2HXD"), { outcome: "invalid" }, 1000);
    const second = log.recordAnswer(scan("7KQM-2HXD"), { ...admitted, checkInId: "c9" }, 1100);
    await Promise.all([first, second]);
    expect((await store.entries("acct-1", "evt-1")).map((e) => [e.kind, e.payload.at])).toEqual([["admitted", 1100]]);
    // So an undo of the newer leaves nothing refusing the code.
    await log.forgetAdmission("c9");
    expect(log.sighting("7KQM-2HXD")).toBeNull();
  });

  it("an undo while its answer is still saving removes that answer's row (queue.ts:89)", async () => {
    const { store } = await openLog();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const insert = jest.fn(async (...args: Parameters<typeof store.insert>) => {
      await held;
      return store.insert(...args);
    });
    const slow = await EventDoorLog.open({ ...store, insert }, "acct-1", "evt-1", () => on);
    const saving = slow.recordAnswer(scan("7KQM-2HXD"), { ...admitted, checkInId: "c9" }, 1000);
    const forgetting = slow.forgetAdmission("c9");
    release();
    await Promise.all([saving, forgetting]);
    expect(slow.sighting("7KQM-2HXD")).toBeNull();
    expect(await store.entries("acct-1", "evt-1")).toEqual([]);
  });

  it("an answer that fails to save doesn't stop the next one", async () => {
    const { store } = await openLog();
    const insert = jest.fn(store.insert).mockRejectedValueOnce(new Error("busy"));
    const flaky = await EventDoorLog.open({ ...store, insert }, "acct-1", "evt-1", () => on);
    const first = flaky.recordAnswer(scan("7KQM-2HXD"), { outcome: "invalid" }, 1000);
    const second = flaky.recordAnswer(scan("7KQM-2HXD"), admitted, 1100);
    await expect(first).rejects.toThrow("busy");
    await second;
    expect(flaky.sighting("7KQM-2HXD")).toEqual({ how: "admitted", at: 1100, pending: false });
    expect((await store.entries("acct-1", "evt-1")).map((e) => e.kind)).toEqual(["admitted"]);
  });

  it("a newer answer that can't be saved leaves the older one refusing the code (CodeRabbit 4730300192)", async () => {
    const { log, store } = await openLog();
    await log.recordAnswer(scan("7KQM-2HXD"), admitted, 1000);
    const failing = await EventDoorLog.open(
      { ...store, insert: () => Promise.reject(new Error("disk full")) },
      "acct-1",
      "evt-1",
      () => on,
    );
    await expect(failing.recordAnswer(scan("7KQM-2HXD"), { outcome: "already_checked_in", ticket: TICKET }, 2000)).rejects.toThrow();
    expect(failing.sighting("7KQM-2HXD")).toEqual({ how: "admitted", at: 1000, pending: false });
    expect((await store.entries("acct-1", "evt-1")).map((e) => e.kind)).toEqual(["admitted"]);
  });

  it("the replacement is one transaction: a failure part-way changes nothing on disk", async () => {
    const { log, store, db } = await openLog();
    await log.recordAnswer(scan("7KQM-2HXD"), admitted, 1000);
    // Inserting fails after the old row's delete ran: the transaction rolls it back.
    db.raw.exec("CREATE TRIGGER no_more BEFORE INSERT ON door_entries BEGIN SELECT RAISE(ABORT, 'full'); END;");
    await expect(log.recordAnswer(scan("7KQM-2HXD"), { outcome: "invalid" }, 2000)).rejects.toThrow();
    expect((await store.entries("acct-1", "evt-1")).map((e) => [e.kind, e.payload.at])).toEqual([["admitted", 1000]]);
    expect(log.sighting("7KQM-2HXD")).toMatchObject({ how: "admitted" });
  });

  it("rows evicted under the cap leave the open guard too", async () => {
    const { log, db, store } = await openLog();
    await log.recordAnswer(scan("7KQM-2HXD"), admitted, 1000);
    const sealed = (db.raw.prepare("SELECT payload FROM door_entries").get() as { payload: string }).payload;
    const insert = db.raw.prepare("INSERT INTO door_entries (account, event_id, kind, state, created_at, payload) VALUES ('acct-1', 'evt-1', 'queued', 'pending', 0, ?)");
    for (let i = 1; i < 2000; i += 1) insert.run(sealed);
    expect(await log.enqueue(scan("ABCD-EFGH", 2), 2)).toBe(true);
    // The oldest settled row (the admitted answer) made room: the guard no longer refuses its code.
    expect(log.sighting("7KQM-2HXD")).toBeNull();
    expect((await store.entries("acct-1", "evt-1")).some((e) => e.kind === "admitted")).toBe(false);
  });

  it("after a sign-out's wipe, a write that was waiting leaves nothing behind (no new key, no row)", async () => {
    const { log, store, keys, db } = await openLog();
    const writing = log.recordAnswer(scan("7KQM-2HXD"), admitted, 1000);
    const wiping = store.wipe();
    await writing.catch(() => undefined);
    await wiping;
    await expect(log.recordAnswer(scan("ABCD-EFGH"), admitted, 2000)).rejects.toThrow();
    expect(keys.value).toBeNull();
    expect((db.raw.prepare("SELECT COUNT(*) AS n FROM door_entries").get() as { n: number }).n).toBe(0);
    // The next claim opens it again.
    await store.claim("acct-1");
    await expect(store.add("acct-1", "evt-1", { kind: "refused", state: "done", payload: { code: "WXYZ-2345", last4: "2345", requestId: null, at: 1 } })).resolves.not.toBeNull();
  });

  it("survives an app restart: the guard is rebuilt from the store", async () => {
    const { log, nextRun } = await openLog();
    await log.enqueue(scan("7KQM-2HXD"), 1234);
    await log.recordAnswer(scan("ABCD-EFGH"), admitted, 1300);
    const again = await EventDoorLog.open(nextRun(), "acct-1", "evt-1", () => on);
    expect(again.sighting("7KQM-2HXD")).toEqual({ how: "queued", at: 1234, pending: true });
    expect(again.sighting("ABCD-EFGH")).toMatchObject({ how: "admitted" });
    // Per event and per account.
    expect((await EventDoorLog.open(nextRun(), "acct-1", "evt-2", () => on)).sighting("7KQM-2HXD")).toBeNull();
  });

  it("an undo of an admission this phone recorded takes it out of the guard", async () => {
    const { log } = await openLog();
    await log.recordAnswer(scan("7KQM-2HXD"), { ...admitted, checkInId: "c9" }, 1000);
    await log.forgetAdmission("c9");
    expect(log.sighting("7KQM-2HXD")).toBeNull();
  });

  it("an undo from an Already-checked-in answer takes that refusal out of the guard too", async () => {
    const { log, store } = await openLog();
    await log.recordAnswer(scan("7KQM-2HXD"), { outcome: "already_checked_in", ticket: TICKET, checkedInAt: NOW.toISOString(), checkInId: "c1" }, 1000);
    expect(log.sighting("7KQM-2HXD")).toMatchObject({ how: "refused" });
    await log.forgetAdmission("c1");
    expect(log.sighting("7KQM-2HXD")).toBeNull();
    expect(await store.entries("acct-1", "evt-1")).toEqual([]);
  });

  it("a full queue refuses the let-in", async () => {
    const { log, db } = await openLog();
    await log.enqueue(scan("7KQM-2HXD"), 1);
    // Make the store hold 2,000 unsynced rows for the event.
    const sealed = (db.raw.prepare("SELECT payload FROM door_entries").get() as { payload: string }).payload;
    const insert = db.raw.prepare("INSERT INTO door_entries (account, event_id, kind, state, created_at, payload) VALUES ('acct-1', 'evt-1', 'queued', 'pending', 0, ?)");
    for (let i = 1; i < 2000; i += 1) insert.run(sealed);
    expect(await log.enqueue(scan("ABCD-EFGH", 2), 2)).toBe(false);
    expect(log.sighting("ABCD-EFGH")).toBeNull();
  });

  it("Needs review lists refused and unsynced let-ins until they're marked reviewed", async () => {
    const { log, store } = await openLog();
    await log.enqueue(scan("7KQM-2HXD"), 1);
    const [entry] = await store.entries("acct-1", "evt-1");
    const reviewed: DoorEntry = { ...entry, state: "review", settledAt: 5, payload: { ...entry.payload, answer: { outcome: "already_checked_in" } } };
    await store.update("acct-1", reviewed);
    log.settled(reviewed);
    expect(log.needsReview().map((e) => e.id)).toEqual([entry.id]);
    // Still refused here: the person was let in.
    expect(log.sighting("7KQM-2HXD")).toEqual({ how: "queued", at: 1, pending: false });
    await log.markReviewed(entry.id);
    expect(log.needsReview()).toEqual([]);
    expect((await store.entries("acct-1", "evt-1"))[0].state).toBe("reviewed");
  });
});

describe("what a replay's answer means", () => {
  it.each<[string, { result: CheckInResult } | { error: unknown }, string]>([
    ["admitted", { result: admitted }, "synced"],
    ["already checked in", { result: { outcome: "already_checked_in", ticket: TICKET } }, "review"],
    ["void", { result: { outcome: "not_admissible", ticket: TICKET } }, "review"],
    ["sent to someone else", { result: { outcome: "transferred", ticket: TICKET } }, "review"],
    ["wrong event", { result: { outcome: "other_event", ticket: TICKET, otherEventTitle: "Late Show" } }, "review"],
    ["invalid", { result: { outcome: "invalid" } }, "review"],
    ["unknown outcome", { result: { outcome: "admitted_vip" } as unknown as CheckInResult }, "review"],
    ["401", { error: new ApiError(401, "x") }, "signed-out"],
    ["429", { error: new ApiError(429, "x", undefined, undefined, 300_000) }, "wait"],
    ["404", { error: new ApiError(404, "x") }, "failed"],
    ["409", { error: new ApiError(409, "x") }, "failed"],
    ["400", { error: new ApiError(400, "x") }, "failed"],
    ["403", { error: new ApiError(403, "x") }, "failed"],
    ["413", { error: new ApiError(413, "x") }, "failed"],
    ["no answer", { error: new ApiError(0, "x") }, "backoff"],
    ["500", { error: new ApiError(500, "x") }, "backoff"],
    ["503", { error: new ApiError(503, "x") }, "backoff"],
    ["408", { error: new ApiError(408, "x") }, "backoff"],
    ["a thrown abort", { error: new Error("aborted") }, "backoff"],
  ])("%s → %s", (_label, reply, kind) => {
    expect(classifySync(reply).kind).toBe(kind);
  });

  it("keeps the answer for Needs review, and the admission for undo", () => {
    expect(classifySync({ result: admitted })).toEqual({
      kind: "synced",
      checkInId: "c9",
      answer: { outcome: "admitted", ticketTypeName: "General admission", checkedInAt: admitted.checkedInAt },
    });
    expect(classifySync({ result: { outcome: "other_event", ticket: TICKET, otherEventTitle: "Late Show" } })).toEqual({
      kind: "review",
      answer: { outcome: "other_event", ticketTypeName: "General admission", otherEventTitle: "Late Show" },
    });
  });

  it("waits as long as Retry-After says, or the API's 5 minutes", () => {
    expect(classifySync({ error: new ApiError(429, "x", undefined, undefined, 12_000) })).toEqual({ kind: "wait", ms: 12_000 });
    expect(classifySync({ error: new ApiError(429, "x") })).toEqual({ kind: "wait", ms: DEFAULT_RETRY_AFTER_MS });
  });

  it("backs off 2s, 4s, 8s … up to a minute", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(backoffMs)).toEqual([2000, 4000, 8000, 16_000, 32_000, BACKOFF_MAX_MS, BACKOFF_MAX_MS, BACKOFF_MAX_MS]);
  });
});

describe("the sync", () => {
  type Send = jest.Mock<Promise<CheckInResult>, [string, DoorScan, AbortSignal]>;
  let send: Send;
  let busy: boolean;
  let statuses: SyncStatus[];
  let settled: DoorEntry[];

  beforeEach(() => {
    useDoorClock();
    send = jest.fn();
    busy = false;
    statuses = [];
    settled = [];
  });
  afterEach(() => jest.useRealTimers());

  async function setup(codes: [string, string][]) {
    const t = testStore();
    await t.store.claim("acct-1");
    let n = 0;
    for (const [eventId, code] of codes) {
      n += 1;
      await t.store.add("acct-1", eventId, {
        kind: "queued",
        state: "pending",
        payload: { code, last4: code.slice(-4), requestId: scan(code, n).requestId, at: NOW.getTime() + n },
      });
    }
    const runner = new SyncRunner({
      store: t.store,
      account: "acct-1",
      send: (eventId, s, signal) => send(eventId, s, signal),
      liveBusy: () => busy,
      onSettled: (entry) => settled.push(entry),
      onStatus: (status) => statuses.push(status),
    });
    return { ...t, runner };
  }

  const states = async (store: Awaited<ReturnType<typeof setup>>["store"], eventId = "evt-1") =>
    (await store.entries("acct-1", eventId)).map((e) => [e.payload.code, e.state]);

  it("replays oldest first, one at a time, across events, with each scan's own request id", async () => {
    const { runner, store } = await setup([
      ["evt-1", "7KQM-2HXD"],
      ["evt-2", "ABCD-EFGH"],
      ["evt-1", "WXYZ-2345"],
    ]);
    const first = deferred<CheckInResult>();
    send.mockReturnValueOnce(first.promise).mockResolvedValue(admitted);
    runner.kick();
    await advance();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0].slice(0, 2)).toEqual(["evt-1", scan("7KQM-2HXD", 1)]);
    // Nothing else goes while the first is out.
    await advance(5000);
    expect(send).toHaveBeenCalledTimes(1);
    first.resolve(admitted);
    // The first took over a second, so the next goes at once; then one a second.
    await advance();
    expect(send).toHaveBeenCalledTimes(2);
    await advance(REPLAY_GAP_MS - 1);
    expect(send).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(send.mock.calls.map((c) => [c[0], c[1].code, c[1].requestId])).toEqual([
      ["evt-1", "7KQM-2HXD", scan("7KQM-2HXD", 1).requestId],
      ["evt-2", "ABCD-EFGH", scan("ABCD-EFGH", 2).requestId],
      ["evt-1", "WXYZ-2345", scan("WXYZ-2345", 3).requestId],
    ]);
    expect(await states(store)).toEqual([
      ["7KQM-2HXD", "synced"],
      ["WXYZ-2345", "synced"],
    ]);
    expect(settled.map((e) => e.payload.code)).toEqual(["7KQM-2HXD", "ABCD-EFGH", "WXYZ-2345"]);
    expect(runner.getStatus()).toEqual({ kind: "idle" });
  });

  it("a refusal or an unknown outcome needs review (with the answer); 404/409 couldn't sync; the queue goes on", async () => {
    const { runner, store } = await setup([
      ["evt-1", "7KQM-2HXD"],
      ["evt-1", "ABCD-EFGH"],
      ["evt-1", "WXYZ-2345"],
      ["evt-1", "MNPQ-6789"],
    ]);
    send
      .mockResolvedValueOnce({ outcome: "already_checked_in", ticket: TICKET, checkedInAt: "2026-10-17T09:42:00.000Z" })
      .mockResolvedValueOnce({ outcome: "mystery" } as unknown as CheckInResult)
      .mockRejectedValueOnce(new ApiError(404, "x"))
      .mockRejectedValueOnce(new ApiError(409, "x"));
    runner.kick();
    await advance(4 * REPLAY_GAP_MS);
    const entries = await store.entries("acct-1", "evt-1");
    expect(entries.map((e) => e.state)).toEqual(["review", "review", "failed", "failed"]);
    expect(entries[0].payload.answer).toEqual({ outcome: "already_checked_in", ticketTypeName: "General admission", checkedInAt: "2026-10-17T09:42:00.000Z" });
    expect(entries[1].payload.answer).toEqual({ outcome: "mystery" });
    expect(entries.slice(2).map((e) => e.payload.failedStatus)).toEqual([404, 409]);
  });

  it("401: stops with the let-in still pending, until resumed", async () => {
    const { runner, store } = await setup([
      ["evt-1", "7KQM-2HXD"],
      ["evt-1", "ABCD-EFGH"],
    ]);
    send.mockRejectedValueOnce(new ApiError(401, "x")).mockResolvedValue(admitted);
    runner.kick();
    await advance();
    expect(runner.getStatus()).toEqual({ kind: "signed-out" });
    expect(send).toHaveBeenCalledTimes(1);
    runner.kick();
    await advance(600_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await states(store)).toEqual([
      ["7KQM-2HXD", "pending"],
      ["ABCD-EFGH", "pending"],
    ]);
    runner.resume();
    await advance(2 * REPLAY_GAP_MS);
    expect(await states(store)).toEqual([
      ["7KQM-2HXD", "synced"],
      ["ABCD-EFGH", "synced"],
    ]);
  });

  it("429: waits for Retry-After before the same let-in, and a kick doesn't cut it short", async () => {
    const { runner, store } = await setup([["evt-1", "7KQM-2HXD"]]);
    send.mockRejectedValueOnce(new ApiError(429, "x", undefined, undefined, 300_000)).mockResolvedValue(admitted);
    runner.kick();
    await advance();
    expect(runner.getStatus()).toEqual({ kind: "waiting", until: NOW.getTime() + 300_000, why: "rate-limited" });
    runner.kick();
    await advance(299_999);
    expect(send).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][1]).toEqual(send.mock.calls[0][1]);
    expect(await states(store)).toEqual([["7KQM-2HXD", "synced"]]);
  });

  it("429 with Retry-After: 0 (or a past date) goes on at the replay pace, never stalling until a kick (sync.ts:346)", async () => {
    const { runner, store } = await setup([["evt-1", "7KQM-2HXD"]]);
    send
      .mockRejectedValueOnce(new ApiError(429, "x", undefined, undefined, 0))
      .mockRejectedValueOnce(new ApiError(429, "x", undefined, undefined, 0))
      .mockResolvedValue(admitted);
    runner.kick();
    await advance();
    expect(send).toHaveBeenCalledTimes(1);
    // Still one a second: no hot loop.
    await advance(REPLAY_GAP_MS - 1);
    expect(send).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(send).toHaveBeenCalledTimes(2);
    await advance(REPLAY_GAP_MS);
    expect(send).toHaveBeenCalledTimes(3);
    expect(await states(store)).toEqual([["7KQM-2HXD", "synced"]]);
    expect(runner.getStatus()).toEqual({ kind: "idle" });
  });

  it("no answer or a 5xx: backs off, longer each time; back online (a kick) tries at once", async () => {
    const { runner, store } = await setup([["evt-1", "7KQM-2HXD"]]);
    send.mockRejectedValueOnce(new ApiError(0, "x")).mockRejectedValueOnce(new ApiError(503, "x")).mockRejectedValueOnce(new ApiError(0, "x"));
    runner.kick();
    await advance();
    expect(runner.getStatus()).toMatchObject({ kind: "waiting", why: "unreachable", until: NOW.getTime() + 2000 });
    await advance(2000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(runner.getStatus()).toMatchObject({ kind: "waiting", why: "unreachable" });
    await advance(3999);
    expect(send).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(send).toHaveBeenCalledTimes(3);
    // 8s now, but the phone is back online.
    send.mockResolvedValue(admitted);
    runner.kick();
    // Still never more than one a second.
    await advance(REPLAY_GAP_MS);
    expect(send).toHaveBeenCalledTimes(4);
    expect(await states(store)).toEqual([["7KQM-2HXD", "synced"]]);
  });

  it("a replay with no answer in 8 seconds is aborted and backed off", async () => {
    const { runner } = await setup([["evt-1", "7KQM-2HXD"]]);
    send.mockImplementation(() => new Promise(() => undefined));
    // The phone's client rejects when its signal aborts; this fake never settles, so the runner's own race must.
    send.mockImplementationOnce((_e, _s, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))));
    runner.kick();
    await advance();
    expect(send).toHaveBeenCalledTimes(1);
    await advance(7999);
    expect(runner.getStatus()).toEqual({ kind: "syncing" });
    await advance(1);
    expect(runner.getStatus()).toMatchObject({ kind: "waiting", why: "unreachable" });
  });

  it("yields to live scans: nothing is replayed while one is out", async () => {
    const { runner } = await setup([["evt-1", "7KQM-2HXD"]]);
    send.mockResolvedValue(admitted);
    busy = true;
    runner.kick();
    await advance(10_000);
    expect(send).not.toHaveBeenCalled();
    busy = false;
    await advance(LIVE_QUIET_MS);
    expect(send).toHaveBeenCalledTimes(1);
    expect(runner.getStatus()).toEqual({ kind: "idle" });
  });

  it("paces replays: one a second, and no more than the budget in any window (then waits, and goes on)", async () => {
    const t = testStore();
    await t.store.claim("acct-1");
    for (let n = 1; n <= 5; n += 1) {
      await t.store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: { code: `ABCD-EF${"GHJKL"[n - 1]}${n + 1}`, last4: "x", requestId: scan("x", n).requestId, at: n } });
    }
    const runner = new SyncRunner({
      store: t.store,
      account: "acct-1",
      send: (eventId, s, signal) => send(eventId, s, signal),
      liveBusy: () => false,
      onSettled: () => undefined,
      onStatus: (status) => statuses.push(status),
      pace: { gapMs: 1000, budget: 3, windowMs: 10_000 },
    });
    send.mockResolvedValue(admitted);
    runner.kick();
    await advance();
    expect(send).toHaveBeenCalledTimes(1);
    await advance(999);
    expect(send).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(send).toHaveBeenCalledTimes(2);
    await advance(1000);
    expect(send).toHaveBeenCalledTimes(3);
    // The budget's spent until the first of them is 10 s old.
    expect(runner.getStatus()).toEqual({ kind: "waiting", until: NOW.getTime() + 10_000, why: "paced" });
    runner.kick();
    await advance(7999);
    expect(send).toHaveBeenCalledTimes(3);
    await advance(1);
    expect(send).toHaveBeenCalledTimes(4);
    // The real figures: well under the API's 600 per 5 minutes.
    expect([REPLAY_GAP_MS, REPLAY_BUDGET, REPLAY_WINDOW_MS]).toEqual([1000, 300, 300_000]);
  });

  it("a live scan's 429 pauses replays for its Retry-After, even one already out", async () => {
    const { runner } = await setup([
      ["evt-1", "7KQM-2HXD"],
      ["evt-1", "ABCD-EFGH"],
    ]);
    const first = deferred<CheckInResult>();
    send.mockReturnValueOnce(first.promise).mockResolvedValue(admitted);
    runner.kick();
    await advance();
    runner.waitUntil(NOW.getTime() + 60_000);
    first.resolve(admitted);
    await advance(30_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(runner.getStatus()).toMatchObject({ kind: "waiting", why: "rate-limited" });
    await advance(30_000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("sends nothing while the signed-in account isn't the queue's", async () => {
    const t = testStore();
    await t.store.claim("acct-1");
    await t.store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: scan("x", 1).requestId, at: 1 } });
    let signedIn: string | null = null;
    const runner = new SyncRunner({
      store: t.store,
      account: "acct-1",
      send: (eventId, s, signal) => send(eventId, s, signal),
      liveBusy: () => false,
      onSettled: () => undefined,
      onStatus: () => undefined,
      canSend: () => signedIn === "acct-1",
    });
    send.mockResolvedValue(admitted);
    runner.kick();
    await advance(60_000);
    expect(send).not.toHaveBeenCalled();
    expect(runner.getStatus()).toEqual({ kind: "signed-out" });
    signedIn = "acct-1";
    runner.resume();
    await advance();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("dispose is for good: start() doesn't bring it back", async () => {
    const { runner } = await setup([["evt-1", "7KQM-2HXD"]]);
    send.mockResolvedValue(admitted);
    runner.dispose();
    runner.start();
    runner.kick();
    await advance(10_000);
    expect(send).not.toHaveBeenCalled();
    expect(runner.getStatus()).toEqual({ kind: "stopped" });
  });

  /** A runner over `store` with this test's send, live flag and statuses. */
  function runnerOver(store: DoorStore) {
    return new SyncRunner({
      store,
      account: "acct-1",
      send: (eventId, s, signal) => send(eventId, s, signal),
      liveBusy: () => busy,
      onSettled: (entry) => settled.push(entry),
      onStatus: (status) => statuses.push(status),
    });
  }

  it("a 429 wait that runs out while a replay is out wakes the queue once that replay settles (CodeRabbit 4730300193)", async () => {
    const { runner } = await setup([
      ["evt-1", "7KQM-2HXD"],
      ["evt-1", "ABCD-EFGH"],
    ]);
    const first = deferred<CheckInResult>();
    send.mockReturnValueOnce(first.promise).mockResolvedValue(admitted);
    runner.kick();
    await advance();
    runner.waitUntil(NOW.getTime() + 1000);
    await advance(2000);
    // The wait is over, but the first is still out: nothing else goes yet.
    expect(send).toHaveBeenCalledTimes(1);
    first.resolve(admitted);
    await advance();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("…and after a replay that backs off, the next try still comes (CodeRabbit 4730300193)", async () => {
    const { runner } = await setup([["evt-1", "7KQM-2HXD"]]);
    const first = deferred<CheckInResult>();
    send.mockReturnValueOnce(first.promise).mockResolvedValue(admitted);
    runner.kick();
    await advance();
    runner.waitUntil(NOW.getTime() + 1000);
    await advance(2000);
    first.reject(new ApiError(0, "x"));
    await advance();
    expect(runner.getStatus()).toMatchObject({ kind: "waiting", why: "unreachable" });
    await advance(2000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("a 429 that comes while the queue is being read still holds the next send (CodeRabbit 4730300195)", async () => {
    const t = testStore();
    await t.store.claim("acct-1");
    await t.store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: scan("x", 1).requestId, at: 1 } });
    const reading = deferred<void>();
    const slow: DoorStore = { ...t.store, nextPending: (account) => reading.promise.then(() => t.store.nextPending(account)) };
    const runner = runnerOver(slow);
    send.mockResolvedValue(admitted);
    runner.kick();
    await advance();
    runner.waitUntil(NOW.getTime() + 60_000);
    reading.resolve();
    await advance(59_000);
    expect(send).not.toHaveBeenCalled();
    await advance(1000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("a storage failure during a 429 wait never shortens it (CodeRabbit 4730300195)", async () => {
    const t = testStore();
    await t.store.claim("acct-1");
    for (const [n, code] of [[1, "7KQM-2HXD"], [2, "ABCD-EFGH"]] as const) {
      await t.store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: { code, last4: code.slice(-4), requestId: scan("x", n).requestId, at: n } });
    }
    const failing: DoorStore = { ...t.store, update: () => Promise.reject(new Error("disk full")) };
    const runner = runnerOver(failing);
    const first = deferred<CheckInResult>();
    send.mockReturnValueOnce(first.promise).mockResolvedValue(admitted);
    runner.kick();
    await advance();
    runner.waitUntil(NOW.getTime() + 60_000);
    first.resolve(admitted);
    await advance(30_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(runner.getStatus()).toMatchObject({ kind: "waiting", why: "rate-limited", until: NOW.getTime() + 60_000 });
  });

  it("a store failure after stop() doesn't start it again", async () => {
    const t = testStore();
    const reading = deferred<null>();
    const runner = runnerOver({ ...t.store, nextPending: () => reading.promise });
    runner.kick();
    await advance();
    runner.stop();
    reading.reject(new Error("sqlite"));
    await advance(120_000);
    expect(runner.getStatus()).toEqual({ kind: "stopped" });
    expect(send).not.toHaveBeenCalled();
  });

  it("a live scan that starts while the queue is read goes first, and the replay's pace isn't spent", async () => {
    const t = testStore();
    await t.store.claim("acct-1");
    await t.store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: scan("x", 1).requestId, at: 1 } });
    const reading = deferred<void>();
    const runner = runnerOver({ ...t.store, nextPending: (account) => reading.promise.then(() => t.store.nextPending(account)) });
    send.mockResolvedValue(admitted);
    runner.kick();
    await advance();
    busy = true;
    reading.resolve();
    await advance(5000);
    expect(send).not.toHaveBeenCalled();
    busy = false;
    await advance(LIVE_QUIET_MS);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("a runner made again for the same store and account keeps the pace (no fresh budget)", async () => {
    const t = testStore();
    await t.store.claim("acct-1");
    for (const [n, code] of [[1, "7KQM-2HXD"], [2, "ABCD-EFGH"]] as const) {
      await t.store.add("acct-1", "evt-1", { kind: "queued", state: "pending", payload: { code, last4: code.slice(-4), requestId: scan("x", n).requestId, at: n } });
    }
    send.mockResolvedValue(admitted);
    const first = runnerOver(t.store);
    first.kick();
    await advance();
    first.dispose();
    expect(send).toHaveBeenCalledTimes(1);
    const second = runnerOver(t.store);
    second.kick();
    await advance(999);
    expect(send).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("stop() ends it", async () => {
    const { runner } = await setup([["evt-1", "7KQM-2HXD"]]);
    send.mockRejectedValue(new ApiError(0, "x"));
    runner.kick();
    await advance();
    runner.stop();
    await advance(120_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(runner.getStatus()).toEqual({ kind: "stopped" });
  });
});

describe("the Offline door for an account", () => {
  beforeEach(useDoorClock);
  afterEach(() => jest.useRealTimers());

  it("starts with the switch off, remembers it, and a live scan holds the sync back", async () => {
    const t = testStore();
    const send = jest.fn<Promise<CheckInResult>, [string, DoorScan, AbortSignal]>().mockResolvedValue(admitted);
    const door = new OfflineDoor({ store: t.store, account: "acct-1", send, signedInAccount: () => "acct-1" });
    await door.init();
    expect(door.getSnapshot()).toMatchObject({ status: "ready", enabled: false, vibrate: true, pending: 0 });
    await door.setEnabled(true);
    const log = await door.openEvent("evt-1");
    const hooks = door.hooksFor(log);
    expect(hooks.enabled()).toBe(true);
    door.noteLive(true);
    await hooks.enqueue(scan("7KQM-2HXD"), NOW.getTime());
    // The count is read on its own, just after.
    await advance();
    expect(door.getSnapshot().pending).toBe(1);
    await advance(5000);
    expect(send).not.toHaveBeenCalled();
    door.noteLive(false);
    // Not straight away: a moment's quiet after the live scan first.
    await advance(LIVE_QUIET_MS * 2);
    expect(send).toHaveBeenCalledTimes(1);
    expect(door.getSnapshot().pending).toBe(0);
    // The open log heard about it: no longer pending, still refused here.
    expect(log.sighting("7KQM-2HXD")).toEqual({ how: "queued", at: NOW.getTime(), pending: false });

    // A later run: the switch is still on.
    const again = new OfflineDoor({ store: t.nextRun(), account: "acct-1", send, signedInAccount: () => "acct-1" });
    await again.init();
    expect(again.getSnapshot().enabled).toBe(true);
    door.dispose();
    again.dispose();
  });

  it("another account signing in starts from nothing: the switch off, no let-ins", async () => {
    const t = testStore();
    const send = jest.fn<Promise<CheckInResult>, [string, DoorScan, AbortSignal]>().mockRejectedValue(new ApiError(0, "x"));
    const first = new OfflineDoor({ store: t.store, account: "acct-1", send, signedInAccount: () => "acct-1" });
    await first.init();
    await first.setEnabled(true);
    await first.hooksFor(await first.openEvent("evt-1")).enqueue(scan("7KQM-2HXD"), 1);
    first.dispose();

    const second = new OfflineDoor({ store: t.nextRun(), account: "acct-2", send, signedInAccount: () => "acct-2" });
    await second.init();
    expect(second.getSnapshot()).toMatchObject({ status: "ready", enabled: false, pending: 0 });
    expect(await second.unsyncedCount()).toBe(0);
    expect((await second.openEvent("evt-1")).sighting("7KQM-2HXD")).toBeNull();
    second.dispose();
  });

  it("sign-out's wipe: says how many would be lost first, then deletes them and the key", async () => {
    const t = testStore();
    const send = jest.fn<Promise<CheckInResult>, [string, DoorScan, AbortSignal]>().mockRejectedValue(new ApiError(0, "x"));
    const door = new OfflineDoor({ store: t.store, account: "acct-1", send, signedInAccount: () => "acct-1" });
    await door.init();
    await door.setEnabled(true);
    const hooks = door.hooksFor(await door.openEvent("evt-1"));
    await hooks.enqueue(scan("7KQM-2HXD", 1), 1);
    await hooks.enqueue(scan("ABCD-EFGH", 2), 2);
    expect(await door.unsyncedCount()).toBe(2);
    await door.wipe();
    expect(await t.store.pendingCount("acct-1")).toBe(0);
    expect(t.keys.value).toBeNull();
    expect(door.getSnapshot()).toMatchObject({ enabled: false, pending: 0, sync: { kind: "stopped" } });
    door.dispose();
  });

  it("a saved let-in is a let-in, even if reading the counts then fails (CodeRabbit 4730300191)", async () => {
    const t = testStore();
    const send = jest.fn<Promise<CheckInResult>, [string, DoorScan, AbortSignal]>().mockResolvedValue(admitted);
    let countsFail = false;
    const store: DoorStore = {
      ...t.store,
      pendingCount: (account) => (countsFail ? Promise.reject(new Error("locked")) : t.store.pendingCount(account)),
    };
    const door = new OfflineDoor({ store, account: "acct-1", send, signedInAccount: () => "acct-1" });
    await door.init();
    await door.setEnabled(true);
    const hooks = door.hooksFor(await door.openEvent(EVENT_ID));
    countsFail = true;
    await expect(hooks.enqueue(scan("7KQM-2HXD"), NOW.getTime())).resolves.toBe(true);
    // And the sync went on to replay it.
    await advance(LIVE_QUIET_MS);
    expect(send).toHaveBeenCalledTimes(1);
    door.dispose();
  });

  it("marking a review done updates the picker's badge count", async () => {
    const t = testStore();
    const door = new OfflineDoor({ store: t.store, account: "acct-1", send: jest.fn(), signedInAccount: () => "acct-1" });
    await t.store.claim("acct-1");
    const added = await t.store.add("acct-1", EVENT_ID, { kind: "queued", state: "pending", payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: scan("x", 1).requestId, at: 1 } });
    if (added) await t.store.update("acct-1", { ...added, state: "review", settledAt: NOW.getTime() });
    await door.init();
    expect(door.getSnapshot().reviews).toEqual({ [EVENT_ID]: 1 });
    const log = await door.openEvent(EVENT_ID);
    await log.markReviewed(added?.id ?? -1);
    await advance();
    expect(door.getSnapshot().reviews).toEqual({});
    door.dispose();
  });

  it("a review marked while the counts can't be read stays marked, and the next wake reads them again (offline-door.ts:160)", async () => {
    const t = testStore();
    let countsFail = false;
    const store: DoorStore = {
      ...t.store,
      reviewEvents: (account) => (countsFail ? Promise.reject(new Error("locked")) : t.store.reviewEvents(account)),
    };
    const door = new OfflineDoor({ store, account: "acct-1", send: jest.fn(), signedInAccount: () => "acct-1" });
    await t.store.claim("acct-1");
    const added = await t.store.add("acct-1", EVENT_ID, { kind: "queued", state: "pending", payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: scan("x", 1).requestId, at: 1 } });
    if (added) await t.store.update("acct-1", { ...added, state: "review", settledAt: NOW.getTime() });
    await door.init();
    const log = await door.openEvent(EVENT_ID);
    countsFail = true;
    await log.markReviewed(added?.id ?? -1);
    await advance();
    expect(log.needsReview()).toEqual([]);
    expect(door.getSnapshot().reviews).toEqual({ [EVENT_ID]: 1 });
    countsFail = false;
    door.wake();
    await advance();
    expect(door.getSnapshot().reviews).toEqual({});
    door.dispose();
  });

  it("a live scan's 429 wait outlives a restart", async () => {
    const t = testStore();
    const send = jest.fn<Promise<CheckInResult>, [string, DoorScan, AbortSignal]>().mockResolvedValue(admitted);
    const door = new OfflineDoor({ store: t.store, account: "acct-1", send, signedInAccount: () => "acct-1" });
    await door.init();
    await t.store.add("acct-1", EVENT_ID, { kind: "queued", state: "pending", payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: scan("x", 1).requestId, at: 1 } });
    door.noteRateLimited(300_000);
    await advance();
    door.dispose();
    const again = new OfflineDoor({ store: t.nextRun(), account: "acct-1", send, signedInAccount: () => "acct-1" });
    await again.init();
    await advance(299_000);
    expect(send).not.toHaveBeenCalled();
    expect(again.getSnapshot().sync).toMatchObject({ kind: "waiting", why: "rate-limited", until: NOW.getTime() + 300_000 });
    await advance(1000);
    expect(send).toHaveBeenCalledTimes(1);
    again.dispose();
  });

  it("disposed while it opens: it never becomes ready, syncs or prunes", async () => {
    const t = testStore();
    const opening = deferred<void>();
    const slow = { ...t.store, open: () => opening.promise.then(() => t.store.open()) };
    await t.store.claim("acct-1");
    await t.store.add("acct-1", EVENT_ID, { kind: "queued", state: "pending", payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: scan("x", 1).requestId, at: 1 } });
    const send = jest.fn<Promise<CheckInResult>, [string, DoorScan, AbortSignal]>().mockResolvedValue(admitted);
    const door = new OfflineDoor({ store: slow, account: "acct-1", send, signedInAccount: () => "acct-1" });
    const initing = door.init();
    door.dispose();
    opening.resolve();
    await initing;
    await advance(PRUNE_EVERY_MS * 2);
    expect(door.getSnapshot().status).toBe("loading");
    expect(send).not.toHaveBeenCalled();
    door.wake();
    await advance(10_000);
    expect(send).not.toHaveBeenCalled();
  });

  it("a replay doesn't go once another account is signed in", async () => {
    const t = testStore();
    let signedIn: string | null = "acct-1";
    const send = jest.fn<Promise<CheckInResult>, [string, DoorScan, AbortSignal]>().mockResolvedValue(admitted);
    const door = new OfflineDoor({ store: t.store, account: "acct-1", send, signedInAccount: () => signedIn });
    await door.init();
    await t.store.add("acct-1", EVENT_ID, { kind: "queued", state: "pending", payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: scan("x", 1).requestId, at: 1 } });
    signedIn = "acct-2";
    door.wake();
    await advance(10_000);
    expect(send).not.toHaveBeenCalled();
    door.dispose();
  });

  it("prunes every 15 minutes while open, and the open log forgets the cut codes", async () => {
    const t = testStore();
    const send = jest.fn<Promise<CheckInResult>, [string, DoorScan, AbortSignal]>().mockResolvedValue(admitted);
    const door = new OfflineDoor({ store: t.store, account: "acct-1", send, signedInAccount: () => "acct-1" });
    await door.init();
    await door.setEnabled(true);
    const log = await door.openEvent(EVENT_ID);
    await log.recordAnswer(scan("7KQM-2HXD"), admitted, Date.now());
    expect(log.sighting("7KQM-2HXD")).not.toBeNull();
    await advance(PRUNE_AFTER_MS);
    await advance(PRUNE_EVERY_MS);
    expect(log.sighting("7KQM-2HXD")).toBeNull();
    door.dispose();
  });

  it("counts unsynced let-ins for the sign-out warning whatever the door's state", async () => {
    const t = testStore();
    await t.store.claim("acct-1");
    await t.store.add("acct-1", EVENT_ID, { kind: "queued", state: "pending", payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: scan("x", 1).requestId, at: 1 } });
    const door = new OfflineDoor({ store: t.store, account: "acct-1", send: jest.fn(), signedInAccount: () => "acct-1" });
    // Not initialised (still "loading"): still counted.
    expect(await door.unsyncedCount()).toBe(1);
    const broken = new OfflineDoor({
      store: { ...t.store, pendingCount: () => Promise.reject(new Error("locked")) },
      account: "acct-1",
      send: jest.fn(),
      signedInAccount: () => "acct-1",
    });
    await expect(broken.unsyncedCount()).rejects.toThrow();
  });

  it("says why when the phone's storage can't be opened, and the switch stays off", async () => {
    const t = testStore();
    const broken = { ...t.store, open: () => Promise.reject(new Error("The keychain isn’t available until the phone is unlocked.")) };
    const door = new OfflineDoor({ store: broken, account: "acct-1", send: jest.fn(), signedInAccount: () => "acct-1" });
    await door.init();
    // Fixed words: never the keychain's or SQLite's own message.
    expect(door.getSnapshot()).toMatchObject({ status: "error", enabled: false, error: STORAGE_FAILED });
    expect((await door.openEvent("evt-1")).enabled()).toBe(false);
    door.dispose();
  });
});
