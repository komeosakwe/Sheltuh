import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { adminListEvents } from "@/lib/server/handlers/admin";
import { adminGetEvent } from "@/lib/server/handlers/admin-authoring";
import { getMyEvent, listMyEvents } from "@/lib/server/handlers/events";
import { listFavourites, putFavourite } from "@/lib/server/handlers/favourites";
import { getPublicOrganiserProfile } from "@/lib/server/handlers/public-organisers";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import { EVENT_LOG_LIMIT } from "@/lib/server/records";
import type { AdminEventRecord, EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * Which reads carry an event's moderation log (lib/server/records.ts:
 * EVENT_LOG_LIMIT, EVER_APPROVED_COLUMN; docs/architecture/tables.md,
 * `event_moderation_log`): the newest EVENT_LOG_LIMIT entries in one event's
 * read by its organiser or an admin, only the submits in the admin's lists,
 * and nothing in any public read or the organiser's list.
 */

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let event: EventRecord;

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

/** Every SQL statement the database is sent while `run` runs. */
async function statementsOf(run: () => Promise<unknown>): Promise<string[]> {
  const spy = vi.spyOn(api.db, "query");
  try {
    await run();
    return spy.mock.calls.map(([text]) => text);
  } finally {
    spy.mockRestore();
  }
}

/** `count` more `edited` entries by the organiser, numbered in `reason` ("edit 1" the oldest). */
async function addEdits(count: number) {
  await api.db.query(
    `insert into public.event_moderation_log (event_id, action, actor_id, reason, details)
     select $1, 'edited', $2, 'edit ' || n, jsonb_build_object('description', jsonb_build_object('old', 'a', 'new', 'b'))
       from generate_series(1, $3::int) n`,
    [event.eventId, organiser.userId, count],
  );
}

describe("public reads never touch the moderation log", () => {
  it("the feed, search, the event page, favourites and the organiser's public page don't read event_moderation_log", async () => {
    await addEdits(3);
    const member = await api.signUp();
    await api.call(putFavourite, { token: member.token, params: { eventId: event.eventId }, method: "PUT" });

    const reads: [string, () => Promise<{ status: number }>][] = [
      ["feed", () => api.call(listPublicEvents, {})],
      ["search", () => api.call(listPublicEvents, { query: { q: "Neon" } })],
      ["upcoming feed", () => api.call(listPublicEvents, { query: { upcoming: "1" } })],
      ["event page", () => api.call(getPublicEventBySlug, { params: { slug: event.slug } })],
      ["favourites", () => api.call(listFavourites, { token: member.token })],
      ["organiser page", () => api.call(getPublicOrganiserProfile, { params: { organiserId: organiser.organiserId } })],
    ];
    for (const [name, read] of reads) {
      let status = 0;
      const sql = await statementsOf(async () => {
        status = (await read()).status;
      });
      expect(status, name).toBe(200);
      expect(sql.length, name).toBeGreaterThan(0);
      for (const text of sql) expect(text, name).not.toContain("event_moderation_log");
    }

    // And their shapes never had it.
    const page = await api.call(getPublicEventBySlug, { params: { slug: event.slug } });
    expect(page.body).not.toHaveProperty("moderationLog");
    expect(page.body).not.toHaveProperty("ticketingLocked");
  });

  it("the organiser's list and the admin's lists never read the log's details, nor more than the submits", async () => {
    await addEdits(3);
    const lists: [string, () => Promise<{ status: number }>][] = [
      ["organiser's list", () => api.call(listMyEvents, { token: organiser.token })],
      ["admin list", () => api.call(adminListEvents, { token: admin.token, query: { status: "published" } })],
      ["admin recent", () => api.call(adminListEvents, { token: admin.token, query: { status: "published", recent: "1" } })],
      ["admin edited", () => api.call(adminListEvents, { token: admin.token, query: { status: "published", edited: "1" } })],
    ];
    for (const [name, read] of lists) {
      let status = 0;
      const sql = await statementsOf(async () => {
        status = (await read()).status;
      });
      expect(status, name).toBe(200);
      for (const text of sql) expect(text, name).not.toMatch(/\.details\b/);
    }
  });
});

describe(`one event's read: the newest ${EVENT_LOG_LIMIT} entries`, () => {
  it(`the organiser's and the admin's reads by id return at most ${EVENT_LOG_LIMIT}, the newest, oldest first; ticketingLocked still holds`, async () => {
    // submitted + approved + 60 edits: the approval is well outside the newest 50.
    await addEdits(60);
    const expected = Array.from({ length: EVENT_LOG_LIMIT }, (_, i) => `edit ${60 - EVENT_LOG_LIMIT + 1 + i}`);

    const mine = await api.call(getMyEvent, { token: organiser.token, params: { eventId: event.eventId } });
    expect(mine.status).toBe(200);
    const record = mine.body as EventRecord;
    expect(record.moderationLog).toHaveLength(EVENT_LOG_LIMIT);
    expect(record.moderationLog.map((e) => e.reason)).toEqual(expected);
    expect(record.moderationLog.at(-1)).toMatchObject({ action: "edited", by: organiser.userId, changes: { description: { old: "a", new: "b" } } });
    expect(record.ticketingLocked).toBe(true);

    const byAdmin = await api.call(adminGetEvent, { token: admin.token, params: { eventId: event.eventId } });
    expect(byAdmin.status).toBe(200);
    expect((byAdmin.body as AdminEventRecord).moderationLog.map((e) => e.reason)).toEqual(expected);
    expect((byAdmin.body as AdminEventRecord).ticketingLocked).toBe(true);
    expect((byAdmin.body as AdminEventRecord).publishedAt).toEqual(expect.any(String));

    // Every entry is still stored.
    const [{ count }] = await api.db.query<{ count: number }>(
      `select count(*)::int as count from public.event_moderation_log where event_id = $1`,
      [event.eventId],
    );
    expect(count).toBe(62);
  });

  it("an event with a short log gets all of it, and the organiser's list none, with ticketingLocked read on its own", async () => {
    const mine = await api.call(getMyEvent, { token: organiser.token, params: { eventId: event.eventId } });
    expect((mine.body as EventRecord).moderationLog.map((e) => e.action)).toEqual(["submitted", "approved"]);

    const list = await api.call(listMyEvents, { token: organiser.token });
    expect(list.status).toBe(200);
    const item = (list.body.items as EventRecord[]).find((e) => e.eventId === event.eventId)!;
    expect(item.moderationLog).toEqual([]);
    expect(item.ticketingLocked).toBe(true);
  });

  it("the admin's lists carry only the submits (who and when), enough for the review queue", async () => {
    await addEdits(5);
    const res = await api.call(adminListEvents, { token: admin.token, query: { status: "published" } });
    expect(res.status).toBe(200);
    const item = (res.body.items as AdminEventRecord[]).find((e) => e.eventId === event.eventId)!;
    expect(item.moderationLog).toEqual([{ action: "submitted", by: organiser.userId, at: expect.any(String) }]);
    expect(item.ticketingLocked).toBe(true);
    expect(item.publishedBy).toBe("sheltuh");
  });
});
