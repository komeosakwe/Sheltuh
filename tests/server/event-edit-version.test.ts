import postgres from "postgres";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EVENT_EDIT_CONFLICT_CODE } from "@/lib/api/types";
import type { Db } from "@/lib/server/db";
import { DRAFT_EDIT_CONFLICT, getMyEvent, updateEventDraft } from "@/lib/server/handlers/events";
import { runHandler } from "@/lib/server/route";
import { EXPECTED_UPDATED_AT_MESSAGE } from "@/lib/server/validation";
import { SITE_URL, TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, eventInput, setUpPayouts, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * The organiser's edit with an optional version check (PATCH /api/events/{id},
 * `expectedUpdatedAt`; docs/architecture/api/README.md, "Editing a draft: version check").
 */

let api: TestApi;
let reset: () => Promise<void>;
let serverUrl: string | undefined;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  serverUrl = testDb.url;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  // Its events have paid tickets (eventInput), which need payouts.
  await setUpPayouts(api, organiser.organiserId);
});

const CONFLICT_BODY = {
  error: DRAFT_EDIT_CONFLICT,
  fieldErrors: { expectedUpdatedAt: DRAFT_EDIT_CONFLICT },
  code: EVENT_EDIT_CONFLICT_CODE,
};

function patch(eventId: string, body: Record<string, unknown>, token = organiser.token) {
  return api.call(updateEventDraft, { token, params: { eventId }, method: "PATCH", body });
}

async function read(eventId: string, token = organiser.token) {
  const res = await api.call(getMyEvent, { token, params: { eventId } });
  expect(res.status).toBe(200);
  return res.body;
}

/**
 * Sets the event's stored updated_at exactly (the trigger would make it now()):
 * a known version a minute or more in the past, so the next write's is always
 * a different millisecond.
 */
async function setUpdatedAt(eventId: string, at: string) {
  await api.db.query(`alter table public.events disable trigger events_set_updated_at`);
  try {
    await api.db.query(`update public.events set updated_at = $2::text::timestamptz where id = $1`, [eventId, at]);
  } finally {
    await api.db.query(`alter table public.events enable trigger events_set_updated_at`);
  }
}

/** A draft whose stored version is `at` (microseconds and all), as the organiser's client reads it. */
async function draftAt(at = "2026-01-01T00:00:00.123456Z") {
  const draft = await draftEvent(api, organiser);
  await setUpdatedAt(draft.eventId, at);
  return read(draft.eventId);
}

describe("PATCH /events/{id} with expectedUpdatedAt", () => {
  it("saves when it matches the current version, read at millisecond precision", async () => {
    const event = await draftAt();
    // The column has microseconds; the API sends milliseconds.
    expect(event.updatedAt).toBe("2026-01-01T00:00:00.123Z");
    const res = await patch(event.eventId, eventInput({ title: "Neon Static II", expectedUpdatedAt: event.updatedAt }));
    expect(res.status).toBe(200);
    // The organiser's own draft: never stored by a shared cache.
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body.title).toBe("Neon Static II");
    expect(res.body.updatedAt).not.toBe(event.updatedAt);
    // The new version saves again; the same instant in another zone matches too.
    const again = await patch(event.eventId, eventInput({ title: "Neon Static III", expectedUpdatedAt: res.body.updatedAt }));
    expect(again.status).toBe(200);
    await setUpdatedAt(event.eventId, "2026-01-01T00:00:00.123456Z");
    const zoned = await patch(event.eventId, eventInput({ title: "Neon Static IV", expectedUpdatedAt: "2026-01-01T11:00:00.123+11:00" }));
    expect(zoned.status).toBe(200);
  });

  it("refuses a stale version (409 event_edit_conflict) and changes nothing", async () => {
    const event = await draftAt();
    const before = await read(event.eventId);
    for (const stale of ["2026-01-01T00:00:00.122Z", "2026-01-01T00:00:00.124Z", "2025-12-31T23:59:59.999Z"]) {
      const res = await patch(
        event.eventId,
        eventInput({
          title: "Overwritten",
          ticketTypes: [{ id: "early", name: "Early bird", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 3 }],
          expectedUpdatedAt: stale,
        }),
      );
      expect(res.status).toBe(409);
      expect(res.body).toEqual(CONFLICT_BODY);
    }
    expect(await read(event.eventId)).toEqual(before);
    const [row] = await api.db.query<{ at: string }>(
      `select to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') as at from public.events where id = $1`,
      [event.eventId],
    );
    expect(row.at).toBe("2026-01-01T00:00:00.123456");
  });

  it("another edit in between makes the version read before it stale", async () => {
    const event = await draftAt();
    expect((await patch(event.eventId, eventInput({ title: "First", expectedUpdatedAt: event.updatedAt }))).status).toBe(200);
    const second = await patch(event.eventId, eventInput({ title: "Second", expectedUpdatedAt: event.updatedAt }));
    expect(second.status).toBe(409);
    expect(second.body).toEqual(CONFLICT_BODY);
    expect((await read(event.eventId)).title).toBe("First");
  });

  it("a change that lands after the event was read but before the write is caught by the write itself", async () => {
    const event = await draftAt();
    // The event changes (another device's save) just before the conditional write runs: the handler's own
    // read saw the old version, so only the check in the write's statement can refuse it.
    const racing: Db = {
      async query<T>(text: string, params?: unknown[]) {
        if (text.includes("current_version")) {
          await api.db.query(`update public.events set title = 'Changed elsewhere' where id = $1`, [event.eventId]);
        }
        return api.db.query<T>(text, params);
      },
    };
    const req = new Request(`${SITE_URL}/api/events/${event.eventId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", authorization: `Bearer ${organiser.token}` },
      body: JSON.stringify(eventInput({ title: "Mine", expectedUpdatedAt: event.updatedAt })),
    });
    const res = await runHandler(updateEventDraft, req, { eventId: event.eventId }, { ...api.deps, db: racing });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(CONFLICT_BODY);
    const after = await read(event.eventId);
    expect(after.title).toBe("Changed elsewhere");
    expect(after.ticketTypes).toEqual(event.ticketTypes);
  });

  it("two saves of the same version at once: exactly one wins", async () => {
    const event = await draftAt();
    const results = await Promise.all([
      patch(event.eventId, eventInput({ title: "Phone", expectedUpdatedAt: event.updatedAt })),
      patch(event.eventId, eventInput({ title: "Laptop", expectedUpdatedAt: event.updatedAt })),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = results.find((r) => r.status === 200)!.body.title;
    expect((await read(event.eventId)).title).toBe(winner);
  });

  it("without it (absent or null), saves as before: last write wins", async () => {
    const event = await draftAt();
    const absent = await patch(event.eventId, eventInput({ title: "Absent" }));
    expect(absent.status).toBe(200);
    expect(absent.body.title).toBe("Absent");
    // Saved over a version this client never read.
    const nulled = await patch(event.eventId, eventInput({ title: "Null", expectedUpdatedAt: null }));
    expect(nulled.status).toBe(200);
    expect((await read(event.eventId)).title).toBe("Null");
  });

  it("refuses a malformed value (400 fieldErrors.expectedUpdatedAt), with the other fields' errors, and changes nothing", async () => {
    const event = await draftAt();
    const before = await read(event.eventId);
    const malformed: unknown[] = [
      "",
      "yesterday",
      1767225600123,
      true,
      { at: event.updatedAt },
      "2026-01-01",
      "2026-01-01T00:00:00",
      "2026-01-01 00:00:00.123Z",
      "2026-02-30T00:00:00Z",
      "2026-13-01T00:00:00Z",
      "2026-01-01T24:00:00Z",
      "2026-01-01T00:60:00Z",
      "2026-01-01T00:00:00+15:00",
      "2026-01-01T00:00:00.1234567Z",
      ` ${event.updatedAt}`,
    ];
    for (const value of malformed) {
      const res = await patch(event.eventId, eventInput({ title: "Changed", expectedUpdatedAt: value }));
      expect([value, res.status]).toEqual([value, 400]);
      expect([value, res.body.fieldErrors]).toEqual([value, { expectedUpdatedAt: EXPECTED_UPDATED_AT_MESSAGE }]);
    }
    const both = await patch(event.eventId, eventInput({ title: "", expectedUpdatedAt: "yesterday" }));
    expect(both.status).toBe(400);
    expect(Object.keys(both.body.fieldErrors).sort()).toEqual(["expectedUpdatedAt", "title"]);
    expect(await read(event.eventId)).toEqual(before);
  });

  it("another organisation's event is still a 404 (never a 409), whatever the version, and nothing changes", async () => {
    const other = await approvedOrganiser(api, admin, { displayName: "Paper Moon" });
    await setUpPayouts(api, other.organiserId);
    const theirs = await draftEvent(api, other);
    await setUpdatedAt(theirs.eventId, "2026-01-01T00:00:00.123456Z");
    const before = await read(theirs.eventId, other.token);
    for (const expectedUpdatedAt of [before.updatedAt, "2020-01-01T00:00:00.000Z", undefined]) {
      const res = await patch(theirs.eventId, eventInput({ title: "Hijacked", expectedUpdatedAt }));
      expect(res.status).toBe(404);
      expect(res.body.code).toBeUndefined();
    }
    expect(await read(theirs.eventId, other.token)).toEqual(before);
  });

  it("needs a signed-in approved organiser (401 / 403)", async () => {
    const event = await draftAt();
    expect((await patch(event.eventId, eventInput({ expectedUpdatedAt: event.updatedAt }), "")).status).toBe(401);
    const member = await api.signUp();
    expect((await patch(event.eventId, eventInput({ expectedUpdatedAt: event.updatedAt }), member.token)).status).toBe(403);
  });

  it("a current version doesn't lift the other refusals: a published event is still 409 not editable", async () => {
    const event = await draftAt();
    await api.db.query(`update public.events set status = 'published' where id = $1`, [event.eventId]);
    const current = await read(event.eventId);
    const res = await patch(event.eventId, eventInput({ title: "Changed", expectedUpdatedAt: current.updatedAt }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBeUndefined();
    expect(res.body.error).toBe("This event can't be edited while it's pending review or published.");
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("a save racing another write (real Postgres only)", () => {
  /** Until some session of this database waits on a lock (the API's save, on the event row). */
  async function untilASaveWaits() {
    for (let i = 0; ; i++) {
      const [row] = await api.db.query<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );
      if (row.n > 0) return;
      if (i > 200) throw new Error("the save never waited");
      await new Promise((r) => setTimeout(r, 25));
    }
  }

  it("waits for the write holding the event row, then is stale (409): nothing of it saved", async () => {
    const event = await draftAt();
    const other = postgres(serverUrl!, { max: 1, onnotice: () => {} });
    try {
      await other.unsafe("begin");
      // Another save of the event, not yet committed: it holds the row.
      await other.unsafe(`update public.events set title = 'Changed elsewhere' where id = $1`, [event.eventId]);
      const pending = patch(event.eventId, eventInput({ title: "Mine", expectedUpdatedAt: event.updatedAt }));
      await untilASaveWaits();
      await other.unsafe("commit");
      const res = await pending;
      expect(res.status).toBe(409);
      expect(res.body).toEqual(CONFLICT_BODY);
    } finally {
      await other.end();
    }
    expect((await read(event.eventId)).title).toBe("Changed elsewhere");
  });

  it("a write that rolls back leaves the version current: the waiting save goes through", async () => {
    const event = await draftAt();
    const other = postgres(serverUrl!, { max: 1, onnotice: () => {} });
    try {
      await other.unsafe("begin");
      await other.unsafe(`update public.events set title = 'Abandoned' where id = $1`, [event.eventId]);
      const pending = patch(event.eventId, eventInput({ title: "Mine", expectedUpdatedAt: event.updatedAt }));
      await untilASaveWaits();
      await other.unsafe("rollback");
      const res = await pending;
      expect(res.status).toBe(200);
      expect(res.body.title).toBe("Mine");
    } finally {
      await other.end();
    }
  });
});
