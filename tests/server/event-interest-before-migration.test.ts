import { beforeAll, describe, expect, it } from "vitest";
import { getGoingSummary, getMyGoing } from "@/lib/server/handlers/going";
import { deleteMyInterest, getMyInterest, putMyInterest } from "@/lib/server/handlers/interest";
import { getPublicEventBySlug } from "@/lib/server/handlers/public-events";
import type { EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { goingMember } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";

// The new site on a database without 20261231000000_event_interest.sql (left out, not dropped): the code may be
// deployed first, on the live site. The event page and Who's Going must work as before, and the ticketless
// "I'm going" reads as closed (the web hides its button). Then the migration is applied under the running app,
// which picks it up. The tests run in order.

const MIGRATION = "20261231000000_event_interest.sql";

let api: TestApi;
let applyMissing: () => Promise<void>;
let event: EventRecord;
let fan: { token: string; userId: string };

beforeAll(async () => {
  const testDb = await createTestDb({ without: MIGRATION });
  applyMissing = testDb.applyMissing;
  api = new TestApi(testDb.db);
  const admin = await signUpAdmin(api);
  const organiser = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, organiser, admin);
  for (let i = 0; i < 3; i++) await goingMember(api, event);
  fan = await api.signUp();
});

const params = () => ({ eventId: event.eventId });

describe("before the migration", () => {
  it("the event page and Who's Going work as before; interestedCount is null", async () => {
    expect((await api.call(getPublicEventBySlug, { params: { slug: event.slug } })).status).toBe(200);
    expect((await api.call(getGoingSummary, { params: params() })).body).toEqual({
      count: 3,
      closed: false,
      countHidden: false,
      interestedCount: null,
    });
    expect((await api.call(getMyGoing, { token: fan.token, params: params() })).status).toBe(200);
  });

  it("interest reads as closed, undo is a harmless no-op, and a tap is a 503 with a code", async () => {
    const closed = { interested: false, open: false };
    expect((await api.call(getMyInterest, { token: fan.token, params: params() })).body).toEqual(closed);
    expect((await api.call(deleteMyInterest, { token: fan.token, method: "DELETE", params: params() })).body).toEqual(closed);
    expect((await api.call(getMyInterest, { token: fan.token, params: { eventId: crypto.randomUUID() } })).status).toBe(404);
    const tap = await api.call(putMyInterest, { token: fan.token, method: "PUT", params: params() });
    expect([tap.status, tap.body.code]).toEqual([503, "event_interest_unavailable"]);
  });

  it("purge_social_data, which Supabase Cron calls, still runs", async () => {
    await expect(api.db.query(`select * from private.purge_social_data()`)).resolves.toHaveLength(1);
  });
});

describe("once it's applied, under the same running app", () => {
  it("interest opens and taps count", async () => {
    await applyMissing();
    expect((await api.call(getMyInterest, { token: fan.token, params: params() })).body).toEqual({ interested: false, open: true });
    const tap = await api.call(putMyInterest, { token: fan.token, method: "PUT", params: params() });
    expect(tap.body).toEqual({ interested: true, open: true });
    for (let i = 0; i < 2; i++) {
      const other = await api.signUp();
      expect((await api.call(putMyInterest, { token: other.token, method: "PUT", params: params() })).status).toBe(200);
    }
    expect((await api.call(getGoingSummary, { params: params() })).body).toMatchObject({ count: 3, interestedCount: 3 });
  });
});
