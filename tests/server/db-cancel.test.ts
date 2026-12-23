import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * createPostgresDb's QueryOptions.signal (lib/server/db.ts), against a stand-in
 * for postgres.js that records what it was asked: an aborted query is
 * cancelled on the server (postgres.js `cancel()`), one aborted before it gets
 * a connection never starts, and a finished query is never cancelled. The real
 * driver's cancel: db-cancel-race.test.ts (TEST_DATABASE_URL).
 */

interface FakeQuery extends Promise<unknown[]> {
  cancel: ReturnType<typeof vi.fn>;
  resolveWith: (rows: unknown[]) => void;
}

const driver = vi.hoisted(() => ({ queries: [] as { text: string; query: FakeQuery }[] }));

vi.mock("postgres", () => ({
  default: () => ({
    options: { host: ["127.0.0.1"], path: false, ssl: false },
    end: async () => {},
    unsafe(text: string) {
      let resolveWith: (rows: unknown[]) => void = () => {};
      let rejectWith: (err: Error) => void = () => {};
      const promise = new Promise<unknown[]>((resolve, reject) => {
        resolveWith = resolve;
        rejectWith = reject;
      });
      const query = Object.assign(promise, {
        resolveWith,
        cancel: vi.fn(() => rejectWith(Object.assign(new Error("canceling statement due to user request"), { code: "57014" }))),
      });
      driver.queries.push({ text, query });
      return query;
    },
  }),
}));

afterEach(() => {
  driver.queries.length = 0;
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
