import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/server/db";
import { getHealth, HEALTH_DB_TIMEOUT_MS } from "@/lib/server/handlers/health";
import { TestApi } from "./helpers/api";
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
    const res = await new TestApi(db).call(getHealth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("asks one trivial question: select 1", async () => {
    const queries: string[] = [];
    const watching = new TestApi({
      query: async (text, params) => {
        queries.push(text);
        return db.query(text, params);
      },
    });
    expect((await watching.call(getHealth)).status).toBe(200);
    expect(queries).toEqual(["select 1 as ok"]);
  });

  it("503 { ok: false } when the database fails, logging the SQLSTATE only (never the driver's message)", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = new TestApi({
      query: async () => {
        throw Object.assign(new Error("connect ECONNREFUSED db.abcdefgh.supabase.co"), { code: "08006" });
      },
    });
    const res = await failing.call(getHealth);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(error).toHaveBeenCalledWith("Health check: the database query failed (SQLSTATE 08006).");
    expect(JSON.stringify(error.mock.calls)).not.toContain("supabase.co");
  });

  it(`503 { ok: false } when the database takes longer than ${HEALTH_DB_TIMEOUT_MS} ms`, async () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const hanging = new TestApi({ query: () => new Promise(() => {}) });
    const pending = hanging.call(getHealth);
    await vi.advanceTimersByTimeAsync(HEALTH_DB_TIMEOUT_MS);
    const res = await pending;
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false });
    expect(error).toHaveBeenCalledWith(`Health check: the database didn't answer within ${HEALTH_DB_TIMEOUT_MS} ms.`);
  });
});
