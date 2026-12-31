import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/http";
import { runHandler } from "@/lib/server/route";

/**
 * createPostgresDb's line for a connection (lib/server/db.ts), against a
 * stand-in for postgres.js that records what it was asked: with every
 * connection busy, a query waits at most QUEUE_MAX_WAIT_MS, is then turned
 * away with a 503 and is never sent to the database.
 */

interface FakeQuery extends Promise<unknown[]> {
  cancel: () => void;
  resolveWith: (rows: unknown[]) => void;
}

const driver = vi.hoisted(() => ({ queries: [] as { text: string; query: FakeQuery }[] }));

vi.mock("postgres", () => ({
  default: () => ({
    options: { host: ["127.0.0.1"], path: false, ssl: false, parsers: {}, serializers: {} },
    end: async () => {},
    unsafe(text: string) {
      let resolveWith: (rows: unknown[]) => void = () => {};
      const promise = new Promise<unknown[]>((resolve) => {
        resolveWith = resolve;
      });
      const query = Object.assign(promise, { resolveWith, cancel: () => {} });
      driver.queries.push({ text, query });
      return query;
    },
  }),
}));

afterEach(() => {
  driver.queries.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const sent = () => driver.queries.map((q) => q.text);

describe("createPostgresDb: waiting for a connection", () => {
  it("turns a query away with a 503 after QUEUE_MAX_WAIT_MS, never sends it, and serves the next one as usual", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { createPostgresDb, POOL_MAX, QUEUE_MAX_WAIT_MS, DATABASE_BUSY_MESSAGE } = await import("@/lib/server/db");
    const db = createPostgresDb("postgres://user@127.0.0.1/db");

    const running = Array.from({ length: POOL_MAX }, (_, i) => db.query(`select 'busy ${i}'`));
    await vi.advanceTimersByTimeAsync(0);
    expect(sent()).toHaveLength(POOL_MAX);

    const turnedAway = db.query("select 'never sent'").catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(QUEUE_MAX_WAIT_MS - 1);
    // In line 1 ms after it: it has its whole wait ahead of it when the first is turned away.
    const patient = db.query("select 'patient'");
    await vi.advanceTimersByTimeAsync(1);

    const err = await turnedAway;
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).statusCode).toBe(503);
    expect((err as HttpError).message).toBe(DATABASE_BUSY_MESSAGE);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(`Database: a query waited ${QUEUE_MAX_WAIT_MS} ms for a connection and was turned away.`);

    // A connection comes free: the one still waiting gets it, the one turned away never does.
    driver.queries[0].query.resolveWith([{ ok: 1 }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent()).toHaveLength(POOL_MAX + 1);
    expect(sent()).toContain("select 'patient'");
    expect(sent()).not.toContain("select 'never sent'");
    driver.queries.at(-1)!.query.resolveWith([{ ok: 2 }]);
    await expect(patient).resolves.toEqual([{ ok: 2 }]);

    for (const { query } of driver.queries) query.resolveWith([]);
    await Promise.all(running);
    await vi.advanceTimersByTimeAsync(QUEUE_MAX_WAIT_MS * 3);
    expect(sent()).not.toContain("select 'never sent'");
  });

  it("many turned away in one spell write one log line", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { createPostgresDb, POOL_MAX, QUEUE_MAX_WAIT_MS } = await import("@/lib/server/db");
    const db = createPostgresDb("postgres://user@127.0.0.1/db");
    const running = Array.from({ length: POOL_MAX }, () => db.query("select 'busy'"));
    const waiting = Array.from({ length: 8 }, () => db.query("select 'waiting'").catch((err: unknown) => err));
    await vi.advanceTimersByTimeAsync(QUEUE_MAX_WAIT_MS);
    for (const err of await Promise.all(waiting)) expect(err).toBeInstanceOf(HttpError);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(sent()).toHaveLength(POOL_MAX);
    for (const { query } of driver.queries) query.resolveWith([]);
    await Promise.all(running);
  });

  it("a handler whose query was turned away answers 503 with the message, not a 500", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { createPostgresDb, POOL_MAX, QUEUE_MAX_WAIT_MS } = await import("@/lib/server/db");
    const db = createPostgresDb("postgres://user@127.0.0.1/db");
    const running = Array.from({ length: POOL_MAX }, () => db.query("select 'busy'"));
    const response = runHandler(
      async () => Response.json(await db.query("select 1")),
      new Request("https://sheltuh.test/api/anything"),
      {},
      {} as never,
    );
    await vi.advanceTimersByTimeAsync(QUEUE_MAX_WAIT_MS);
    const res = await response;
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Sheltüh is busy. Try again in a moment." });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    for (const { query } of driver.queries) query.resolveWith([]);
    await Promise.all(running);
  });
});
