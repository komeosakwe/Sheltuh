import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * createPostgresDb's QueryOptions.signal (lib/server/db.ts), against a stand-in
 * for postgres.js that records what it was asked: an aborted query is
 * cancelled on the server (postgres.js `cancel()`), one aborted before it gets
 * a connection never starts, a finished query is never cancelled, and a
 * cancelled one's client is closed and never used again. The real
 * driver's cancel: db-cancel-race.test.ts (TEST_DATABASE_URL).
 */

interface FakeQuery extends Promise<unknown[]> {
  cancel: ReturnType<typeof vi.fn>;
  canceller?: (query: unknown) => unknown;
  resolveWith: (rows: unknown[]) => void;
}

const driver = vi.hoisted(() => ({
  queries: [] as { text: string; query: FakeQuery }[],
  /** The options of each client.end(). */
  ends: [] as unknown[],
  /** Stands in for the function postgres.js keeps behind a query's cancel(). */
  canceller: undefined as ((query: unknown) => unknown) | undefined,
}));

vi.mock("postgres", () => ({
  default: () => ({
    options: { host: ["127.0.0.1"], path: false, ssl: false, parsers: {}, serializers: {} },
    end: async (options: unknown) => void driver.ends.push(options),
    unsafe(text: string) {
      let resolveWith: (rows: unknown[]) => void = () => {};
      let rejectWith: (err: Error) => void = () => {};
      const promise = new Promise<unknown[]>((resolve, reject) => {
        resolveWith = resolve;
        rejectWith = reject;
      });
      const query = Object.assign(promise, {
        resolveWith,
        canceller: driver.canceller,
        cancel: vi.fn(() => rejectWith(Object.assign(new Error("canceling statement due to user request"), { code: "57014" }))),
      });
      driver.queries.push({ text, query });
      return query;
    },
  }),
}));

afterEach(() => {
  driver.queries.length = 0;
  driver.ends.length = 0;
  driver.canceller = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("createPostgresDb: QueryOptions.signal", () => {
  it("cancels a running query when the signal aborts, and the query rejects", async () => {
    const { createPostgresDb } = await import("@/lib/server/db");
    const db = createPostgresDb("postgres://user@127.0.0.1/db");
    const controller = new AbortController();
    const pending = db.query("select pg_sleep(10)", [], { signal: controller.signal });
    await vi.waitFor(() => expect(driver.queries).toHaveLength(1));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "57014" });
    expect(driver.queries[0].query.cancel).toHaveBeenCalledTimes(1);
  });

  it("never starts a query whose signal is already aborted", async () => {
    const { createPostgresDb } = await import("@/lib/server/db");
    const db = createPostgresDb("postgres://user@127.0.0.1/db");
    await expect(db.query("select 1", [], { signal: AbortSignal.abort() })).rejects.toThrow();
    expect(driver.queries).toHaveLength(0);
  });

  it("doesn't cancel a query that has finished, and works as before without a signal", async () => {
    const { createPostgresDb } = await import("@/lib/server/db");
    const db = createPostgresDb("postgres://user@127.0.0.1/db");
    const controller = new AbortController();
    const pending = db.query("select 1 as ok", [], { signal: controller.signal });
    await vi.waitFor(() => expect(driver.queries).toHaveLength(1));
    driver.queries[0].query.resolveWith([{ ok: 1 }]);
    expect(await pending).toEqual([{ ok: 1 }]);
    controller.abort();
    expect(driver.queries[0].query.cancel).not.toHaveBeenCalled();

    const plain = db.query("select 2 as ok");
    await vi.waitFor(() => expect(driver.queries).toHaveLength(2));
    driver.queries[1].query.resolveWith([{ ok: 2 }]);
    expect(await plain).toEqual([{ ok: 2 }]);
  });
});

describe("createPostgresDb: cancelling", () => {
  it("cancels a query still running after QUERY_TIMEOUT_MS, and closes its client once it has stopped", async () => {
    vi.useFakeTimers();
    const { createPostgresDb, QUERY_TIMEOUT_MS } = await import("@/lib/server/db");
    const pending = createPostgresDb("postgres://user@127.0.0.1/db").query("select pg_sleep(60)");
    const outcome = expect(pending).rejects.toMatchObject({ code: "57014" });
    await vi.advanceTimersByTimeAsync(QUERY_TIMEOUT_MS - 1);
    expect(driver.queries[0].query.cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(driver.queries[0].query.cancel).toHaveBeenCalledTimes(1);
    await outcome;
    expect(driver.ends).toEqual([{ timeout: 0 }]);
    // Nothing left to fire.
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["rejects", () => Promise.reject(Object.assign(new Error("connect ECONNREFUSED db.internal:6543"), { code: "ECONNREFUSED" }))],
    [
      "throws",
      () => {
        throw Object.assign(new Error("connect ECONNREFUSED db.internal:6543"), { code: "ECONNREFUSED" });
      },
    ],
  ])("a cancel request that %s is logged by its code only; the client is closed after the grace", async (_how, canceller) => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    driver.canceller = canceller;
    const { CANCEL_GRACE_SECONDS, createPostgresDb, QUERY_TIMEOUT_MS } = await import("@/lib/server/db");
    const pending = createPostgresDb("postgres://user@127.0.0.1/db").query("select pg_sleep(60)");
    await vi.advanceTimersByTimeAsync(QUERY_TIMEOUT_MS);
    expect(warn.mock.calls).toEqual([["Database: a cancel request couldn't be sent (ECONNREFUSED)."]]);
    expect(driver.ends).toEqual([]);
    await vi.advanceTimersByTimeAsync(CANCEL_GRACE_SECONDS * 1000);
    expect(driver.ends).toEqual([{ timeout: 0 }]);
    driver.queries[0].query.resolveWith([]);
    await pending;
  });
});
