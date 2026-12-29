import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db, QueryOptions } from "@/lib/server/db";
import { getHealth, HEALTH_DB_TIMEOUT_MS, HEALTH_RATE_LIMIT } from "@/lib/server/handlers/health";
import { NO_CLIENT_IP, TestApi } from "./helpers/api";
import { createTestDb } from "./helpers/test-db";

/** GET /api/health (lib/server/handlers/health.ts): the uptime monitor's check. */

let db: Db;

beforeAll(async () => {
  db = (await createTestDb()).db;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("GET /api/health", () => {
  it("200 { ok: true } when the database answers, never cached, nothing else in it, no sign-in needed", async () => {
    const res = await new TestApi(db).call(getHealth, { headers: { "x-forwarded-for": "198.51.100.2" } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("asks one trivial question, select 1, after one hit on the client's rate limit", async () => {
    const queries: string[] = [];
    const watching = new TestApi({
      query: async (text, params) => {
        queries.push(text);
        return db.query(text, params);
      },
    });
    expect((await watching.call(getHealth, { headers: { "x-forwarded-for": "198.51.100.1" } })).status).toBe(200);
    expect(queries).toEqual([
      "select private.take_client_rate_limit($1, $2, $3, $4::interval) as allowed",
      "select 1 as ok",
    ]);
  });

  it("without a client IP the limit is skipped (fails open, as the others), and the check still runs", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const queries: string[] = [];
    const watching = new TestApi({
      query: async (text, params) => {
        queries.push(text);
        return db.query(text, params);
      },
    });
    expect((await watching.call(getHealth, { headers: NO_CLIENT_IP })).status).toBe(200);
    expect(queries).toEqual(["select 1 as ok"]);
    expect(warn).toHaveBeenCalledWith("A health check without a client IP header: the per-client limit was skipped.");
  });

  it(`429 { ok: false } past ${HEALTH_RATE_LIMIT.hits} checks a minute from one client, with Retry-After and never cached; others unaffected`, async () => {
    const api = new TestApi(db);
    const from = (ip: string) => api.call(getHealth, { headers: { "x-forwarded-for": ip } });
    for (let i = 0; i < HEALTH_RATE_LIMIT.hits; i++) expect((await from("198.51.100.7")).status).toBe(200);
    const limited = await from("198.51.100.7");
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({ ok: false });
    expect(limited.headers.get("retry-after")).toBe("60");
    expect(limited.headers.get("cache-control")).toBe("no-store");
    expect((await from("198.51.100.8")).status).toBe(200);
  });

  it("503 { ok: false } when the database fails, logging the SQLSTATE only (never the driver's message)", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = new TestApi({
      query: async () => {
        throw Object.assign(new Error("connect ECONNREFUSED db.abcdefgh.supabase.co"), { code: "08006" });
      },
    });
    const res = await failing.call(getHealth, { headers: { "x-forwarded-for": "198.51.100.3" } });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(error).toHaveBeenCalledWith("Health check: the database query failed (SQLSTATE 08006).");
    expect(JSON.stringify(error.mock.calls)).not.toContain("supabase.co");
  });

  it(`503 { ok: false } when the database takes longer than ${HEALTH_DB_TIMEOUT_MS} ms, and the query is cancelled`, async () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const signals: (AbortSignal | undefined)[] = [];
    const hanging = new TestApi({
      query: (_text: string, _params?: unknown[], options?: QueryOptions) => {
        signals.push(options?.signal);
        // As the real driver: the query rejects once it's cancelled.
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(new Error("canceling statement due to user request")));
        });
      },
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const pending = hanging.call(getHealth);
    await vi.advanceTimersByTimeAsync(HEALTH_DB_TIMEOUT_MS);
    const res = await pending;
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false });
    expect(error).toHaveBeenCalledWith(`Health check: the database didn't answer within ${HEALTH_DB_TIMEOUT_MS} ms.`);
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
  });

  it("the time limit covers the rate-limit hit too: a hanging limiter is cancelled and the check is a 503", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const signals: (AbortSignal | undefined)[] = [];
    const hanging = new TestApi({
      query: (_text: string, _params?: unknown[], options?: QueryOptions) => {
        signals.push(options?.signal);
        return new Promise(() => {});
      },
    });
    const pending = hanging.call(getHealth, { headers: { "x-forwarded-for": "198.51.100.9" } });
    await vi.advanceTimersByTimeAsync(HEALTH_DB_TIMEOUT_MS);
    expect((await pending).status).toBe(503);
    expect(signals.map((signal) => signal?.aborted)).toEqual([true]);
  });
});
