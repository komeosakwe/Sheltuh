import net from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CANCEL_GRACE_SECONDS, createPostgresDb, POOL_MAX, QUERY_TIMEOUT_MS } from "@/lib/server/db";

/**
 * A cancelled query must never cost another one (lib/server/db.ts). A cancel
 * request travels on a connection of its own, so it can arrive after its
 * query has finished; these tests put a proxy in front of a real Postgres
 * that can hold cancel requests back, or be unreachable for them. They need
 * TEST_DATABASE_URL (CLAUDE.md, "Quality gates").
 */
const serverUrl = process.env.TEST_DATABASE_URL;

/** The first Int32s of a CancelRequest: its length, 16, then its code. */
const isCancelRequest = (first: Buffer) => first.length >= 8 && first.readInt32BE(0) === 16 && first.readInt32BE(4) === 80877102;

/** ReadyForQuery, idle: what ends a login. */
const READY_FOR_QUERY = Buffer.from([0x5a, 0, 0, 0, 5, 0x49]);

class CancelProxy {
  private readonly server = net.createServer((client) => this.accept(client));
  private readonly sockets = new Set<net.Socket>();
  private holding = false;
  private held: (() => void)[] = [];
  /** Connections are accepted, but nothing is ever answered: they stay half open. */
  silent = false;
  /** Logins are answered, but nothing sent after them reaches the server. */
  stallAfterLogin = false;
  /** Connections the pool has open right now. */
  open = 0;
  accepted = 0;
  private port = 0;
  readonly name = `cancel-race-${crypto.randomUUID()}`;
  /** Cancel requests delivered: the server has acted on them and hung up. */
  delivered = 0;
  received = 0;

  constructor(private readonly target: URL) {}

  async listen() {
    await new Promise<void>((resolve) => this.server.listen(this.port, "127.0.0.1", resolve));
    this.port = (this.server.address() as net.AddressInfo).port;
  }

  get url() {
    const url = new URL(this.target);
    url.host = `127.0.0.1:${this.port}`;
    // This pool's connections, told apart from every other one on the server.
    url.searchParams.set("application_name", this.name);
    return url.toString();
  }

  /** Keeps cancel requests until the returned function is called. */
  hold() {
    this.holding = true;
    return () => {
      this.holding = false;
      for (const deliver of this.held.splice(0)) deliver();
    };
  }

  /** No new connection (so no cancel request) gets through; the open ones carry on. */
  stopListening() {
    this.server.close();
  }

  close() {
    this.server.close();
    for (const socket of this.sockets) socket.destroy();
  }

  private accept(client: net.Socket) {
    this.track(client);
    this.open += 1;
    this.accepted += 1;
    client.once("close", () => (this.open -= 1));
    if (this.silent) return void client.resume();
    client.once("data", (first) => {
      client.pause();
      const cancel = isCancelRequest(first);
      const deliver = () => {
        const upstream = net.connect(Number(this.target.port || 5432), this.target.hostname);
        this.track(upstream);
        upstream.write(first);
        client.pipe(upstream);
        if (this.stallAfterLogin && !cancel) {
          // Until the server's first ReadyForQuery: before it's passed on, the client can't have sent a statement.
          const untilReady = (chunk: Buffer) => {
            if (!chunk.includes(READY_FOR_QUERY)) return;
            upstream.off("data", untilReady);
            client.unpipe(upstream);
            client.resume();
          };
          upstream.on("data", untilReady);
        }
        upstream.pipe(client);
        client.once("close", () => upstream.destroy());
        upstream.once("close", () => {
          if (cancel) this.delivered += 1;
          client.destroy();
        });
      };
      if (cancel) this.received += 1;
      if (cancel && this.holding) this.held.push(deliver);
      else deliver();
    });
  }

  private track(socket: net.Socket) {
    this.sockets.add(socket);
    socket.on("error", () => {});
    socket.once("close", () => this.sockets.delete(socket));
  }
}

describe.skipIf(!serverUrl)("a cancelled query never costs another one", () => {
  let proxy: CancelProxy;
  let db: ReturnType<typeof createPostgresDb>;
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => void unhandled.push(reason);

  beforeAll(() => {
    process.on("unhandledRejection", onUnhandled);
  });
  afterAll(() => {
    process.off("unhandledRejection", onUnhandled);
  });

  beforeEach(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    unhandled.length = 0;
    proxy = new CancelProxy(new URL(serverUrl as string));
    await proxy.listen();
    db = createPostgresDb(proxy.url);
  });
  afterEach(() => {
    proxy.close();
    vi.restoreAllMocks();
  });

  const sleep = (seconds: number, signal?: AbortSignal) =>
    db.query<{ ok: number }>(`select 1 as ok from pg_sleep(${seconds})`, [], { signal });

  it("a cancel that arrives after its query finished doesn't cancel the next one", async () => {
    await db.query("select 1"); // one warm connection
    const release = proxy.hold();
    const controller = new AbortController();
    const slow = sleep(0.3, controller.signal).catch(() => []);
    setTimeout(() => controller.abort(), 100);
    await slow;
    await vi.waitFor(() => expect(proxy.received).toBe(1));

    const next = Promise.all(Array.from({ length: POOL_MAX }, () => sleep(1)));
    next.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 300)); // they're running
    release();
    await vi.waitFor(() => expect(proxy.delivered).toBe(1));
    expect(await next).toEqual(Array(POOL_MAX).fill([{ ok: 1 }]));
  });

  it("a cancel that can't be delivered is no unhandled rejection, and the request still ends", { timeout: 20_000 }, async () => {
    await db.query("select 1");
    proxy.stopListening();
    const controller = new AbortController();
    const stuck = sleep(12, controller.signal);
    const started = Date.now();
    setTimeout(() => controller.abort(), 100);
    await expect(stuck).rejects.toThrow();
    // Not when the query would have finished by itself.
    expect(Date.now() - started).toBeLessThan(9_000);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(unhandled).toEqual([]);

    // The database can be reached again: so can its queries.
    await proxy.listen();
    expect(await sleep(0)).toEqual([{ ok: 1 }]);
  });

  it("a slow spell doesn't drain the pool: every query cancelled, twice over, then they all run", async () => {
    for (let spell = 0; spell < 2; spell++) {
      const controller = new AbortController();
      const slow = Array.from({ length: POOL_MAX }, () => sleep(30, controller.signal));
      const settled = Promise.allSettled(slow);
      await new Promise((resolve) => setTimeout(resolve, 500));
      controller.abort();
      for (const result of await settled) expect(result).toMatchObject({ status: "rejected", reason: { code: "57014" } });
    }
    expect(await Promise.all(Array.from({ length: POOL_MAX * 3 }, () => sleep(0.05)))).toHaveLength(POOL_MAX * 3);
    // And none left behind on the server: no more connections than the pool has.
    await vi.waitFor(async () => {
      const [{ n }] = await db.query<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
          where application_name = $1`,
        [proxy.name],
      );
      expect(n).toBeLessThanOrEqual(POOL_MAX);
    });
  });

  it("connections aborted while still opening are closed at once, not kept beside their replacements", async () => {
    proxy.silent = true;
    for (let round = 0; round < 4; round++) {
      const controller = new AbortController();
      const early = Promise.allSettled(Array.from({ length: POOL_MAX }, () => sleep(0, controller.signal)));
      // This round's are open, and the last round's are gone.
      await vi.waitFor(() => expect([proxy.accepted, proxy.open]).toEqual([POOL_MAX * (round + 1), POOL_MAX]));
      controller.abort();
      for (const result of await early) expect(result.status).toBe("rejected");
    }
    await vi.waitFor(() => expect(proxy.open).toBe(0));
    proxy.silent = false;
    expect(await sleep(0)).toEqual([{ ok: 1 }]);
  });

  it("queries cancelled while still connecting leave the pool whole", async () => {
    const controller = new AbortController();
    const early = Promise.allSettled(Array.from({ length: POOL_MAX }, () => sleep(5, controller.signal)));
    setTimeout(() => controller.abort(), 0);
    for (const result of await early) expect(result.status).toBe("rejected");
    expect(await Promise.all(Array.from({ length: POOL_MAX }, () => sleep(0)))).toHaveLength(POOL_MAX);
  });

  // Closing a connection whose first statement is unanswered must reject that statement's promise and nothing else.
  // Both ways a query is given up on: its request's own deadline, and QUERY_TIMEOUT_MS.
  it.each([
    ["the caller's deadline, 2 s", 2_000],
    ["the pool's own limit", undefined],
  ])("the first statement after login gets no answer (%s): the query rejects, and nothing is left unhandled", { timeout: 60_000 }, async (_, after) => {
    proxy.stallAfterLogin = true;
    const started = Date.now();
    const signal = after === undefined ? undefined : AbortSignal.timeout(after);
    await expect(sleep(0, signal)).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan((after ?? QUERY_TIMEOUT_MS) + CANCEL_GRACE_SECONDS * 1000 + 2_000);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(unhandled).toEqual([]);

    proxy.stallAfterLogin = false;
    expect(await sleep(0)).toEqual([{ ok: 1 }]);
  });
});
