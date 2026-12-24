import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getMyEvent } from "@/lib/server/handlers/events";
import { getGoingSummary } from "@/lib/server/handlers/going";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import {
  EVENT_WHOS_GOING_LIMIT,
  WHOS_GOING_EXTERNAL,
  WHOS_GOING_LIMIT,
  WHOS_GOING_LOCKED,
  setWhosGoing,
} from "@/lib/server/handlers/whos-going-setting";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * The organiser's "Show Who's Going" (PUT /api/events/{id}/whos-going;
 * supabase/migrations/20261219000200_event_whos_going_setting.sql).
 */

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };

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
});

const put = (eventId: string, body: unknown, token: string = organiser.token) =>
  api.call(setWhosGoing, { token, params: { eventId }, body, method: "PUT" });

async function stored(eventId: string) {
  const [row] = await api.db.query<{ enabled: boolean; locked: boolean }>(
    `select whos_going_enabled as enabled, whos_going_locked as locked from public.events where id = $1`,
    [eventId],
  );
  return row;
}

async function editedEntries(eventId: string) {
  return api.db.query<{ actor_id: string; details: unknown }>(
    `select actor_id, details from public.event_moderation_log where event_id = $1 and action = 'edited' order by id`,
    [eventId],
  );
}

describe("the organiser's Who's Going setting", () => {
  it("turns it off and on again, logged by the organiser's account, moving updatedAt; the same again changes nothing", async () => {
    const event = await publishedEvent(api, organiser, admin);
    expect(event).toMatchObject({ whosGoingShown: true, whosGoingLocked: false });

    const off = await put(event.eventId, { shown: false });
    expect(off.status).toBe(200);
    expect(off.headers.get("cache-control")).toMatch(/no-store/);
    expect(off.body).toMatchObject({ eventId: event.eventId, shown: false, locked: false });
    expect(Date.parse(off.body.updatedAt)).toBeGreaterThan(Date.parse(event.updatedAt));
    expect(await stored(event.eventId)).toEqual({ enabled: false, locked: false });
    expect(await editedEntries(event.eventId)).toEqual([
      { actor_id: organiser.userId, details: { whosGoing: { old: true, new: false } } },
    ]);

    // Closed for the public: a count of 0, flagged closed.
    const summary = await api.call(getGoingSummary, { params: { eventId: event.eventId } });
    expect(summary.body).toMatchObject({ count: 0, closed: true });

    const again = await put(event.eventId, { shown: false });
    expect(again.status).toBe(200);
    expect(again.body.updatedAt).toBe(off.body.updatedAt);
    expect(await editedEntries(event.eventId)).toHaveLength(1);

    const on = await put(event.eventId, { shown: true });
    expect(on.body).toMatchObject({ shown: true, locked: false });
    const mine = await api.call(getMyEvent, { token: organiser.token, params: { eventId: event.eventId } });
    expect(mine.body).toMatchObject({ whosGoingShown: true, whosGoingLocked: false, updatedAt: on.body.updatedAt });
    expect(mine.body.moderationLog.at(-1)).toMatchObject({ action: "edited", by: organiser.userId, changes: { whosGoing: { old: false, new: true } } });
  });

  it("works on a draft too; the public event says only whether it's shown, never the lock", async () => {
    const draft = await draftEvent(api, organiser);
    expect((await put(draft.eventId, { shown: false })).status).toBe(200);
    const event = await publishedEvent(api, organiser, admin, { title: "Public one" });
    const page = await api.call(getPublicEventBySlug, { params: { slug: event.slug } });
    expect(page.body).toMatchObject({ whosGoingShown: true });
    expect(page.body).not.toHaveProperty("whosGoingLocked");
  });

  it("the public event and every list say it's off once it is (switched off, or locked off by Sheltüh)", async () => {
    const off = await publishedEvent(api, organiser, admin, { title: "Off" });
    const locked = await publishedEvent(api, organiser, admin, { title: "Locked" });
    const on = await publishedEvent(api, organiser, admin, { title: "On" });
    expect((await put(off.eventId, { shown: false })).status).toBe(200);
    await api.db.query(`update public.events set whos_going_enabled = false, whos_going_locked = true where id = $1`, [locked.eventId]);

    for (const [event, shown] of [[off, false], [locked, false], [on, true]] as const) {
      const page = await api.call(getPublicEventBySlug, { params: { slug: event.slug } });
      expect(page.body, event.slug).toMatchObject({ whosGoingShown: shown });
      expect(page.body).not.toHaveProperty("whosGoingLocked");
    }
    const list = await api.call(listPublicEvents, { query: { limit: "50" } });
    const byTitle = new Map<string, { whosGoingShown?: boolean }>(
      list.body.items.map((item: { title: string; whosGoingShown?: boolean }) => [item.title, item]),
    );
    expect(byTitle.get("Off")).toMatchObject({ whosGoingShown: false });
    expect(byTitle.get("Locked")).toMatchObject({ whosGoingShown: false });
    expect(byTitle.get("On")).toMatchObject({ whosGoingShown: true });
    expect(byTitle.get("Locked")).not.toHaveProperty("whosGoingLocked");
  });

  it("an admin's switch-off locks it: the organiser can't turn it on (409), nothing written", async () => {
    const event = await publishedEvent(api, organiser, admin);
    await api.db.query(`update public.events set whos_going_enabled = false, whos_going_locked = true where id = $1`, [event.eventId]);
    const res = await put(event.eventId, { shown: true });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: WHOS_GOING_LOCKED, code: "whos_going_locked", fieldErrors: { shown: WHOS_GOING_LOCKED } });
    expect(await stored(event.eventId)).toEqual({ enabled: false, locked: true });
    // Asking for off is already so.
    expect((await put(event.eventId, { shown: false })).body).toMatchObject({ shown: false, locked: true });
    expect(await editedEntries(event.eventId)).toEqual([]);
    const mine = await api.call(getMyEvent, { token: organiser.token, params: { eventId: event.eventId } });
    expect(mine.body).toMatchObject({ whosGoingShown: false, whosGoingLocked: true });
  });

  it("the database never has it locked and on at once", async () => {
    const event = await draftEvent(api, organiser);
    await expect(api.db.query(`update public.events set whos_going_locked = true where id = $1`, [event.eventId])).rejects.toThrow(
      /events_whos_going_locked_off/,
    );
  });

  it("refuses an external event (409)", async () => {
    const event = await draftEvent(api, organiser, {
      ticketingMode: "external",
      externalTicketUrl: "https://humanitix.com/e/x",
      ticketTypes: [],
    });
    const res = await put(event.eventId, { shown: false });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: WHOS_GOING_EXTERNAL, code: "external" });
  });

  it("401 signed out, 403 not an approved organiser, 404 someone else's or no event, 400 a bad body", async () => {
    const event = await draftEvent(api, organiser);
    const signedOut = await api.call(setWhosGoing, { params: { eventId: event.eventId }, body: { shown: false }, method: "PUT" });
    expect(signedOut.status).toBe(401);
    const member = await api.signUp();
    expect((await put(event.eventId, { shown: false }, member.token)).status).toBe(403);
    const other = await approvedOrganiser(api, admin, { displayName: "Other Collective" });
    expect((await put(event.eventId, { shown: false }, other.token)).status).toBe(404);
    expect((await put(crypto.randomUUID(), { shown: false })).status).toBe(404);
    expect((await put("not-an-id", { shown: false })).status).toBe(404);
    for (const bad of [{}, { shown: "false" }, { shown: null }, { shown: false, locked: false }]) {
      const res = await put(event.eventId, bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(Object.keys(res.body.fieldErrors)).toEqual(["shown"]);
    }
    expect(await stored(event.eventId)).toEqual({ enabled: true, locked: false });
  });

  it("limits changes per event (10 a day) and per account (30 an hour), only for changes made", async () => {
    expect(WHOS_GOING_LIMIT).toEqual({ limit: 30, window: "1 hour" });
    const event = await draftEvent(api, organiser);
    for (let i = 0; i < EVENT_WHOS_GOING_LIMIT.limit; i++) {
      expect((await put(event.eventId, { shown: i % 2 === 1 })).status).toBe(200);
    }
    // Unchanged costs nothing, so still 200.
    expect((await put(event.eventId, { shown: true })).status).toBe(200);
    const limited = await put(event.eventId, { shown: false });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await stored(event.eventId)).toEqual({ enabled: true, locked: false });
    expect(await editedEntries(event.eventId)).toHaveLength(10);
  });
});
