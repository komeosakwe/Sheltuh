import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SHARE_METHODS } from "@/lib/api/types";
import type { Db } from "@/lib/server/db";
import { addDays, melbourneDateOf } from "@/lib/server/analytics-range";
import { adminUnpublishEvent } from "@/lib/server/handlers/admin";
import {
  adminGetShareCounts,
  MAX_SHARE_BODY_BYTES,
  recordEventShare,
  SHARE_CLIENT_RATE_LIMIT,
  SHARE_EVENT_RATE_LIMIT,
} from "@/lib/server/handlers/event-shares";
import type { EventRecord } from "@/lib/server/types";
import { SITE_URL, TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/** docs/architecture.md, "Share counts": POST /api/events/{id}/shares and GET /api/admin/shares. */

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let event: EventRecord;

const BROWSER_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, organiser, admin);
});

function shareRequest(eventId: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`${SITE_URL}/api/events/${eventId}/shares`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": BROWSER_UA, ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

const share = (method: unknown = "copy_link", eventId: string = event.eventId, headers?: Record<string, string>) =>
  api.send(recordEventShare, shareRequest(eventId, { method }, headers), { eventId });

const today = () => melbourneDateOf(new Date());

async function shareRows(eventId: string = event.eventId) {
  return api.db.query<{ method: string; day: string; shares: number }>(
    `select method, day::text as day, shares from public.event_share_counts where event_id = $1 order by method`,
    [eventId],
  );
}

describe("POST /api/events/{eventId}/shares", () => {
  it("counts a share per event, method and Melbourne day: 204, private", async () => {
    const res = await share("native_share");
    expect(res.status).toBe(204);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    await share("native_share");
    await share("copy_link");
    expect(await shareRows()).toEqual([
      { method: "copy_link", day: today(), shares: 1 },
      { method: "native_share", day: today(), shares: 2 },
    ]);
  });

  it("takes every listed method, and the database's check is the same list", async () => {
    for (const method of SHARE_METHODS) expect((await share(method)).status).toBe(204);
    expect((await shareRows()).map((r) => r.method).sort()).toEqual([...SHARE_METHODS].sort());
    // A method outside the list is refused by the table itself, whatever writes it.
    await expect(
      api.db.query(`select private.record_share($1, 'carrier_pigeon', 60, '1 minute')`, [event.eventId]),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("is a 400 for a missing or unknown method, and counts nothing", async () => {
    // (No method at all is the empty body below: share()'s default would fill one in.)
    for (const method of ["", "instagram", "COPY_LINK", 3, null, { $ne: null }, ["copy_link"]]) {
      const res = await share(method);
      expect(res.status, JSON.stringify(method)).toBe(400);
      expect(res.body.fieldErrors).toHaveProperty("method");
    }
    for (const body of [undefined, {}, "not json"]) {
      const res = await api.send(recordEventShare, shareRequest(event.eventId, body), { eventId: event.eventId });
      expect(res.status).toBe(400);
    }
    expect(await shareRows()).toEqual([]);
  });

  it("is a 404 for an unknown, malformed, draft or unpublished event, and counts nothing", async () => {
    const draft = await draftEvent(api, organiser);
    for (const eventId of [crypto.randomUUID(), "nope", draft.eventId]) {
      const res = await share("copy_link", eventId);
      expect(res.status, eventId).toBe(404);
    }
    await api.call(adminUnpublishEvent, { token: admin.token, params: { eventId: event.eventId }, body: { reason: "x" } });
    expect((await share()).status).toBe(404);
    const [{ count }] = await api.db.query<{ count: number }>(`select count(*)::int as count from public.event_share_counts`);
    expect(count).toBe(0);
  });

  it("ignores bots, link previews, non-JSON and cross-site requests, and bodies over the cap", async () => {
    for (const ua of ["", "curl/8.4.0", "facebookexternalhit/1.1", "WhatsApp/2.23.20.0"]) {
      expect((await share("copy_link", event.eventId, { "user-agent": ua })).status).toBe(204);
    }
    expect((await share("copy_link", event.eventId, { "content-type": "text/plain" })).status).toBe(204);
    expect((await share("copy_link", event.eventId, { "sec-fetch-site": "cross-site" })).status).toBe(204);
    const big = await api.send(
      recordEventShare,
      shareRequest(event.eventId, { method: "copy_link", padding: "x".repeat(MAX_SHARE_BODY_BYTES) }),
      { eventId: event.eventId },
    );
    expect(big.status).toBe(204);
    expect(await shareRows()).toEqual([]);
    // Same-origin (the site's own fetch) and no Sec-Fetch-Site at all (the app) both count.
    await share("copy_link", event.eventId, { "sec-fetch-site": "same-origin" });
    await share("app_share", event.eventId, { "user-agent": "Sheltuh/1.4.0 (ios)" });
    expect((await shareRows()).map((r) => r.method)).toEqual(["app_share", "copy_link"]);
  });

  it("stores nothing about who shared: the table holds only event, method, day and a count", async () => {
    const columns = await api.db.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'event_share_counts' order by ordinal_position`,
    );
    expect(columns.map((c) => c.column_name)).toEqual(["event_id", "method", "day", "shares"]);
  });

  it("drops one client's shares past its limit, quietly, across events; other clients still count", async () => {
    const other = await publishedEvent(api, organiser, admin);
    const me = { "x-forwarded-for": "203.0.113.7" };
    for (let i = 0; i < SHARE_CLIENT_RATE_LIMIT.hits; i++) {
      expect((await share("copy_link", i % 2 ? other.eventId : event.eventId, me)).status).toBe(204);
    }
    const over = await share("copy_link", event.eventId, me);
    expect(over.status).toBe(204);
    const counted = async () =>
      (await api.db.query<{ n: number }>(`select coalesce(sum(shares), 0)::int as n from public.event_share_counts`))[0].n;
    expect(await counted()).toBe(SHARE_CLIENT_RATE_LIMIT.hits);
    // Nothing of the address is stored: the limit's key is a keyed hash.
    const keys = await api.db.query<{ client_key: string }>(
      `select client_key from private.client_rate_limits where bucket = $1`,
      [SHARE_CLIENT_RATE_LIMIT.bucket],
    );
    expect(keys).toHaveLength(1);
    expect(keys[0].client_key).toMatch(/^[0-9a-f]{64}$/);
    expect(await share("copy_link", event.eventId, { "x-forwarded-for": "198.51.100.20" })).toMatchObject({ status: 204 });
    expect(await counted()).toBe(SHARE_CLIENT_RATE_LIMIT.hits + 1);
  });

  it("stops counting an event past its per-minute cap, whoever is sending, and starts again next window", async () => {
    await api.db.query(
      `insert into private.event_rate_limits (event_id, bucket, window_started_at, hits) values ($1, 'shares', now(), $2)`,
      [event.eventId, SHARE_EVENT_RATE_LIMIT.hits],
    );
    expect((await share()).status).toBe(204);
    expect(await shareRows()).toEqual([]);
    // Views have their own cap: a capped share bucket doesn't touch them, nor other events.
    const other = await publishedEvent(api, organiser, admin);
    await share("copy_link", other.eventId);
    expect(await shareRows(other.eventId)).toHaveLength(1);

    await api.db.query(`update private.event_rate_limits set window_started_at = now() - interval '61 seconds'`);
    await share();
    expect(await shareRows()).toEqual([{ method: "copy_link", day: today(), shares: 1 }]);
  });

  it("counts concurrent shares exactly, and concurrent shares can't pass the event's cap", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => share("whatsapp")));
    expect(results.every((r) => r.status === 204)).toBe(true);
    expect(await shareRows()).toEqual([{ method: "whatsapp", day: today(), shares: 20 }]);

    const other = await publishedEvent(api, organiser, admin);
    const capped = await Promise.all(
      Array.from({ length: 12 }, () =>
        api.db.query<{ result: string }>(`select private.record_share($1, 'email', 5, '1 minute') as result`, [other.eventId]),
      ),
    );
    expect(capped.map(([r]) => r.result).filter((r) => r === "recorded")).toHaveLength(5);
    expect((await shareRows(other.eventId))[0].shares).toBe(5);
  });

  it("answers 204 if the database fails, logging no request detail", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken: Db = {
      async query() {
        throw new Error("connection refused");
      },
    };
    const res = await new TestApi(broken).send(recordEventShare, shareRequest(event.eventId, { method: "copy_link" }), {
      eventId: event.eventId,
    });
    expect(res.status).toBe(204);
    expect(error).toHaveBeenCalledWith("Recording a share failed:", "connection refused");
    expect(JSON.stringify(error.mock.calls)).not.toContain("copy_link");
    error.mockRestore();
  });
});

describe("GET /api/admin/shares", () => {
  const report = (token?: string) => api.call(adminGetShareCounts, { token });

  async function seed(eventId: string, method: string, day: string, shares: number) {
    await api.db.query(`insert into public.event_share_counts (event_id, method, day, shares) values ($1, $2, $3::date, $4)`, [
      eventId,
      method,
      day,
      shares,
    ]);
  }

  it("is for admins only: 401 signed out, 403 for an organiser", async () => {
    expect((await report()).status).toBe(401);
    expect((await report(organiser.token)).status).toBe(403);
  });

  it("is empty, and says since when nothing, before anything is shared", async () => {
    const res = await report(admin.token);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body).toEqual({
      available: true,
      recentFrom: addDays(today(), -29),
      countedSince: null,
      totals: { last30Days: 0, allTime: 0, byMethod: SHARE_METHODS.map((method) => ({ method, last30Days: 0, allTime: 0 })) },
      eventCount: 0,
      events: [],
    });
  });

  it("totals per method and per event, over the last 30 days and all time, most shared first", async () => {
    const quiet = await publishedEvent(api, organiser, admin, { title: "Quiet night" });
    const recentEdge = addDays(today(), -29);
    const justOutside = addDays(today(), -30);
    await seed(event.eventId, "copy_link", today(), 3);
    await seed(event.eventId, "copy_link", recentEdge, 2);
    await seed(event.eventId, "copy_link", justOutside, 4);
    await seed(event.eventId, "instagram_story", "2026-01-05", 1);
    await seed(quiet.eventId, "app_share", today(), 2);

    const res = await report(admin.token);
    expect(res.status).toBe(200);
    expect(res.body.countedSince).toBe("2026-01-05");
    expect(res.body.eventCount).toBe(2);
    expect(res.body.totals).toMatchObject({ last30Days: 7, allTime: 12 });
    expect(res.body.totals.byMethod.filter((m: { allTime: number }) => m.allTime)).toEqual([
      { method: "copy_link", last30Days: 5, allTime: 9 },
      { method: "instagram_story", last30Days: 0, allTime: 1 },
      { method: "app_share", last30Days: 2, allTime: 2 },
    ]);
    expect(res.body.events.map((e: { eventId: string }) => e.eventId)).toEqual([event.eventId, quiet.eventId]);
    const [first, second] = res.body.events;
    expect(first).toMatchObject({ title: event.title, slug: event.slug, status: "published", last30Days: 5, allTime: 10 });
    expect(first.startsAt).toBe(new Date(event.startsAt).toISOString());
    expect(first.byMethod).toHaveLength(SHARE_METHODS.length);
    expect(first.byMethod.find((m: { method: string }) => m.method === "copy_link")).toEqual({ method: "copy_link", last30Days: 5, allTime: 9 });
    expect(second).toMatchObject({ title: "Quiet night", last30Days: 2, allTime: 2 });
    // Counts and the event's public facts only: nothing about anyone who shared, nor the organiser.
    expect(Object.keys(first).sort()).toEqual(["allTime", "byMethod", "eventId", "last30Days", "slug", "startsAt", "status", "timeZone", "title"]);
  });

  it("keeps an unpublished event's counts, with its status; a deleted event's go with it", async () => {
    await share("copy_link");
    await api.call(adminUnpublishEvent, { token: admin.token, params: { eventId: event.eventId }, body: { reason: "x" } });
    const res = await report(admin.token);
    expect(res.body.events).toHaveLength(1);
    expect(res.body.events[0].status).not.toBe("published");
    await api.db.query(`delete from public.events where id = $1`, [event.eventId]);
    expect((await report(admin.token)).body.events).toEqual([]);
  });
});
