import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CITIES, CITY_RADIUS_KM, cityAt } from "@/lib/cities";
import { distanceKm } from "@/lib/geo";
import { adminUpdateEvent } from "@/lib/server/handlers/admin-authoring";
import { getMyEvent, updateEventDraft } from "@/lib/server/handlers/events";
import { updateLiveEvent } from "@/lib/server/handlers/live-edit";
import type { EventRecord } from "@/lib/server/types";
import type { Coordinates } from "@/lib/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, eventInput, insertOrder, LISTING_COMPLETE, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";
import { SHOW_YEAR } from "../test-utils/show-year";

/**
 * Event listing fields: supabase/migrations/20270105000000_event_listing_fields.sql (the generated
 * public.events.city over private.event_city; summary, access_details and postcode, read by
 * create_event_draft, edit_event_draft, admin_edit_event and, but for postcode, organiser_edit_live_event);
 * lib/cities.ts cityAt, the same rule; docs/architecture.md, "Event listing fields".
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

/** The point `km` from `from` on the initial bearing `bearingDeg` (great circle, 6371 km sphere). */
function destination(from: Coordinates, bearingDeg: number, km: number): Coordinates {
  const rad = Math.PI / 180;
  const d = km / 6371;
  const b = bearingDeg * rad;
  const lat1 = from.lat * rad;
  const lng1 = from.lng * rad;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
  const lng2 = lng1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: lat2 / rad, lng: lng2 / rad };
}

async function eventCity(lat: number | null, lng: number | null): Promise<string | null> {
  const [row] = await api.db.query<{ city: string | null }>(
    `select private.event_city($1::double precision, $2::double precision) as city`,
    [lat, lng],
  );
  return row.city;
}

interface Stored {
  city: string | null;
  summary: string | null;
  access_details: string | null;
  postcode: string | null;
}

async function stored(eventId: string): Promise<Stored> {
  const [row] = await api.db.query<Stored>(
    `select city, summary, access_details, postcode from public.events where id = $1`,
    [eventId],
  );
  return row;
}

async function updatedAtOf(eventId: string): Promise<string> {
  const [row] = await api.db.query<{ at: string }>(`select updated_at::text as at from public.events where id = $1`, [eventId]);
  return row.at;
}

/** p_fields as the API sends them to create_event_draft / edit_event_draft / admin_edit_event, a legacy location. */
const FIELDS = {
  title: "Listing fields",
  description: "Four bands, one warehouse.",
  category: "live-music",
  venueName: "The Tote",
  venueAddress: "71 Johnston St",
  suburb: "Collingwood",
  startsAt: `${SHOW_YEAR}-03-06T09:00:00.000Z`,
  endsAt: `${SHOW_YEAR}-03-06T12:30:00.000Z`,
};

async function createDraft(fields: Record<string, unknown>): Promise<string> {
  const [row] = await api.db.query<{ id: string }>(
    `select private.create_event_draft($1, $2, $3::text::jsonb, '[]'::jsonb) as id`,
    [organiser.organiserId, `listing-${crypto.randomUUID().slice(0, 8)}`, JSON.stringify(fields)],
  );
  return row.id;
}

async function editDraft(eventId: string, fields: Record<string, unknown>): Promise<string> {
  const [row] = await api.db.query<{ result: string }>(
    `select private.edit_event_draft($1, $2, $3::text::jsonb, '[]'::jsonb) as result`,
    [eventId, organiser.organiserId, JSON.stringify(fields)],
  );
  return row.result;
}

async function adminEdit(eventId: string, fields: Record<string, unknown>): Promise<string> {
  const [row] = await api.db.query<{ result: string }>(
    `select private.admin_edit_event($1, $2, $3::timestamptz, $4::text::jsonb, '[]'::jsonb, false, null) as result`,
    [eventId, admin.userId, await updatedAtOf(eventId), JSON.stringify(fields)],
  );
  return row.result;
}

async function liveEdit(eventId: string, fields: Record<string, unknown>, limit = 60): Promise<string> {
  const [row] = await api.db.query<{ result: string }>(
    `select result from private.organiser_edit_live_event($1, $2, $3, $4::timestamptz, $5::text::jsonb, $6, '1 hour'::interval, 30, '24 hours'::interval)`,
    [eventId, organiser.organiserId, organiser.userId, await updatedAtOf(eventId), JSON.stringify(fields), limit],
  );
  return row.result;
}

async function lastLog(eventId: string) {
  const rows = await api.db.query<{ action: string; actor_id: string; details: Record<string, { old: unknown; new: unknown }> | null }>(
    `select action::text as action, actor_id, details from public.event_moderation_log where event_id = $1 order by id desc limit 1`,
    [eventId],
  );
  return rows[0];
}

describe("private.event_city and lib/cities.ts cityAt", () => {
  it("names each city at its centre and near it, and none past the radius or without a pin", async () => {
    expect(CITY_RADIUS_KM).toBe(25);
    for (const city of CITIES) {
      const { lat, lng } = city.centre;
      expect(await eventCity(lat, lng), city.slug).toBe(city.slug);
      for (const bearing of [0, 90, 180, 270]) {
        const near = destination(city.centre, bearing, 15);
        const edge = destination(city.centre, bearing, CITY_RADIUS_KM - 0.05);
        const past = destination(city.centre, bearing, CITY_RADIUS_KM + 0.05);
        const far = destination(city.centre, bearing, 40);
        expect(distanceKm(city.centre, edge)).toBeLessThan(CITY_RADIUS_KM);
        expect(distanceKm(city.centre, past)).toBeGreaterThan(CITY_RADIUS_KM);
        expect(await eventCity(near.lat, near.lng), `${city.slug} 15 km at ${bearing}`).toBe(city.slug);
        expect(await eventCity(edge.lat, edge.lng), `${city.slug} edge at ${bearing}`).toBe(city.slug);
        expect(await eventCity(past.lat, past.lng), `${city.slug} past at ${bearing}`).toBeNull();
        expect(await eventCity(far.lat, far.lng), `${city.slug} 40 km at ${bearing}`).toBeNull();
      }
    }
    expect(await eventCity(null, null)).toBeNull();
    expect(await eventCity(-37.8136, null)).toBeNull();
    expect(await eventCity(null, 144.9631)).toBeNull();
    // Not a latitude and longitude: null, never an error (events_venue_pin_bounds refuses such a pin itself).
    for (const [lat, lng] of [
      [Number.POSITIVE_INFINITY, 144.9631],
      [-37.8136, Number.NEGATIVE_INFINITY],
      [Number.NaN, 144.9631],
      [-37.8136, Number.NaN],
      [-91, 144.9631],
      [-37.8136, 181],
    ]) {
      expect(await eventCity(lat, lng), `${lat},${lng}`).toBeNull();
      expect(cityAt(lat, lng), `${lat},${lng}`).toBeNull();
    }
    // Geelong (about 65 km from Melbourne's GPO), Adelaide (no page), Hobart.
    expect(await eventCity(-38.1499, 144.3617)).toBeNull();
    expect(await eventCity(-34.9285, 138.6007)).toBeNull();
    expect(await eventCity(-42.8821, 147.3272)).toBeNull();
  });

  it("agrees with cityAt on sample points, the edge of each radius included", async () => {
    const points: Coordinates[] = [
      { lat: -37.7997, lng: 144.9784 }, // Fitzroy
      { lat: -37.7663, lng: 144.9591 }, // Brunswick
      { lat: -38.1499, lng: 144.3617 }, // Geelong
      { lat: -37.9, lng: 145.3 }, // Melbourne's east, past the radius
      { lat: -33.8978, lng: 151.1795 }, // Newtown
      { lat: -33.7969, lng: 151.2840 }, // Manly
      { lat: -33.6, lng: 150.75 }, // Sydney's north-west, past the radius
      { lat: -27.4575, lng: 153.0355 }, // Fortitude Valley
      { lat: -27.95, lng: 153.4 }, // Gold Coast
      { lat: -31.9478, lng: 115.8592 }, // Northbridge
      { lat: -32.0569, lng: 115.7439 }, // Fremantle
      { lat: -34.9285, lng: 138.6007 }, // Adelaide
      { lat: -12.4634, lng: 130.8456 }, // Darwin
    ];
    for (const city of CITIES) {
      for (let bearing = 0; bearing < 360; bearing += 30) {
        for (const km of [5, 20, CITY_RADIUS_KM - 0.01, CITY_RADIUS_KM + 0.01, 30, 60]) {
          points.push(destination(city.centre, bearing, km));
        }
      }
    }
    const rows = await api.db.query<{ city: string | null }>(
      `select private.event_city(p.lat, p.lng) as city
         from jsonb_to_recordset($1::text::jsonb) as p (n integer, lat double precision, lng double precision)
        order by p.n`,
      [JSON.stringify(points.map((p, n) => ({ n, ...p })))],
    );
    const cities = rows.map((r) => r.city);
    expect(cities).toEqual(points.map((p) => cityAt(p.lat, p.lng)?.slug ?? null));
    // Both sides of every edge were sampled.
    expect(cities.filter((c) => c === null).length).toBeGreaterThan(0);
    expect(cityAt(null, null)).toBeNull();
  });

  it("is immutable, strict and parallel safe (a generated column needs immutable)", async () => {
    const [fn] = await api.db.query<{ volatile: string; strict: boolean; parallel: string }>(
      `select provolatile as volatile, proisstrict as strict, proparallel as parallel
         from pg_proc where pronamespace = to_regnamespace('private') and proname = 'event_city'`,
    );
    expect(fn).toEqual({ volatile: "i", strict: true, parallel: "s" });
  });
});

describe("public.events.city", () => {
  it("follows the venue pin on every write, and is null without one", async () => {
    // The fixture's pin is Collingwood's centre.
    const event = await draftEvent(api, organiser);
    expect((await stored(event.eventId)).city).toBe("melbourne");
    const unpinned = await draftEvent(api, organiser, { location: null });
    expect((await stored(unpinned.eventId)).city).toBeNull();

    // Moved to Newtown, then to Geelong (no city), then the pin removed.
    await api.db.query(`update public.events set location_source = 'manual_pin', venue_lat = -33.8978, venue_lng = 151.1795 where id = $1`, [
      event.eventId,
    ]);
    expect((await stored(event.eventId)).city).toBe("sydney");
    await api.db.query(`update public.events set venue_lat = -38.1499, venue_lng = 144.3617 where id = $1`, [event.eventId]);
    expect((await stored(event.eventId)).city).toBeNull();
    await api.db.query(`update public.events set location_source = 'legacy', venue_lat = null, venue_lng = null where id = $1`, [
      event.eventId,
    ]);
    expect((await stored(event.eventId)).city).toBeNull();

    // The API's own edit moves it too (a pin in Fitzroy).
    const res = await api.call(updateEventDraft, {
      token: organiser.token,
      params: { eventId: event.eventId },
      body: eventInput({ suburb: "Fitzroy", location: { source: "manual_pin", pin: { lat: -37.7997, lng: 144.9784 } } }),
      method: "PATCH",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await stored(event.eventId)).city).toBe("melbourne");
  });

  it("can't be written", async () => {
    const event = await draftEvent(api, organiser);
    await expect(api.db.query(`update public.events set city = 'sydney' where id = $1`, [event.eventId])).rejects.toThrow(
      /city/,
    );
    expect((await stored(event.eventId)).city).toBe("melbourne");
  });

  it("events_city_starts_idx serves a city's published events in the feed's order", async () => {
    await draftEvent(api, organiser);
    // One connection in both test drivers, so the setting holds for the explain; reset after.
    await api.db.query(`set enable_seqscan = off`);
    let plan: Record<string, string>[];
    try {
      plan = await api.db.query<Record<string, string>>(
        `explain select e.id from public.events e where e.status = 'published' and e.city = 'melbourne' order by e.starts_at, e.id`,
      );
    } finally {
      await api.db.query(`reset enable_seqscan`);
    }
    expect(plan.map((row) => Object.values(row)[0]).join("\n")).toMatch(/events_city_starts_idx/);
  });
});

describe("the columns' checks", () => {
  const set = (eventId: string, column: string, value: string | null) =>
    api.db.query(`update public.events set ${column} = $2 where id = $1`, [eventId, value]);

  it("summary: one line of 1 to 100 characters, trimmed, no double spaces or invisible characters", async () => {
    const { eventId } = await draftEvent(api, organiser);
    for (const ok of [null, "x", "Art, music and fashion under one roof.", "é".repeat(100), "Brunswick ❤️ Fitzroy"]) {
      await set(eventId, "summary", ok);
      expect((await stored(eventId)).summary).toBe(ok);
    }
    for (const bad of ["", "x".repeat(101), " leading", "trailing ", "two  spaces", "two\nlines", "tab\there", "zero\u200Bwidth", "bidi\u202Eoverride"]) {
      await expect(set(eventId, "summary", bad), JSON.stringify(bad)).rejects.toThrow(/events_summary_check/);
    }
  });

  it("access_details: 1 to 300 characters, lines with at most one blank line between", async () => {
    const { eventId } = await draftEvent(api, organiser);
    for (const ok of [null, "Step-free entry via the side door.", "Lift to level 1.\nAccessible toilet.", "One.\n\nTwo.", "a".repeat(300)]) {
      await set(eventId, "access_details", ok);
      expect((await stored(eventId)).access_details).toBe(ok);
    }
    for (const bad of ["", "a".repeat(301), "One.\n\n\nTwo.", "\nFirst blank", "Last blank\n", " padded", "zero\u200Bwidth", "cr\r\nlf"]) {
      await expect(set(eventId, "access_details", bad), JSON.stringify(bad)).rejects.toThrow(/events_access_details_check/);
    }
  });

  it("postcode: four digits", async () => {
    const { eventId } = await draftEvent(api, organiser);
    for (const ok of [null, "3066", "0800"]) {
      await set(eventId, "postcode", ok);
      expect((await stored(eventId)).postcode).toBe(ok);
    }
    for (const bad of ["", "306", "30661", "abcd", " 3066", "3066 ", "３０６６"]) {
      await expect(set(eventId, "postcode", bad), JSON.stringify(bad)).rejects.toThrow(/events_postcode_check/);
    }
  });
});

describe("create_event_draft and edit_event_draft", () => {
  it("create stores them (absent, null or '': null)", async () => {
    const full = await createDraft({ ...FIELDS, summary: "A night of noise.", accessDetails: "Step-free.", postcode: "3066" });
    expect(await stored(full)).toEqual({ city: null, summary: "A night of noise.", access_details: "Step-free.", postcode: "3066" });
    const blank = await createDraft({ ...FIELDS, summary: "", accessDetails: null, postcode: "" });
    expect(await stored(blank)).toMatchObject({ summary: null, access_details: null, postcode: null });
    const absent = await createDraft(FIELDS);
    expect(await stored(absent)).toMatchObject({ summary: null, access_details: null, postcode: null });
    // A pin in p_fields sets the city.
    const pinned = await createDraft({ ...FIELDS, locationSource: "manual_pin", pinLat: -27.4575, pinLng: 153.0355 });
    expect((await stored(pinned)).city).toBe("brisbane");
  });

  it("the edit sets them when sent, keeps them when not, and clears them with null or ''", async () => {
    const eventId = await createDraft({ ...FIELDS, summary: "First.", accessDetails: "Ramp.", postcode: "3066" });
    expect(await editDraft(eventId, { ...FIELDS, summary: "Second." })).toBe("updated");
    expect(await stored(eventId)).toMatchObject({ summary: "Second.", access_details: "Ramp.", postcode: "3066" });
    expect(await editDraft(eventId, FIELDS)).toBe("updated");
    expect(await stored(eventId)).toMatchObject({ summary: "Second.", access_details: "Ramp.", postcode: "3066" });
    expect(await editDraft(eventId, { ...FIELDS, summary: null, accessDetails: "", postcode: "3000" })).toBe("updated");
    expect(await stored(eventId)).toMatchObject({ summary: null, access_details: null, postcode: "3000" });
    expect(await editDraft(eventId, { ...FIELDS, postcode: null })).toBe("updated");
    expect((await stored(eventId)).postcode).toBeNull();
  });

  it("the edit keeps its guards: another organiser's event, a published event, a stricter age with orders", async () => {
    const eventId = await createDraft({ ...FIELDS, summary: "Kept.", ageRestriction: "16_plus" });
    const [other] = await api.db.query<{ result: string }>(
      `select private.edit_event_draft($1, gen_random_uuid(), $2::text::jsonb, '[]'::jsonb) as result`,
      [eventId, JSON.stringify({ ...FIELDS, summary: "Theirs." })],
    );
    expect(other.result).toBe("not_found");

    await insertOrder(api, { eventId, organiserId: organiser.organiserId }, "fan@example.com", "paid");
    expect(await editDraft(eventId, { ...FIELDS, summary: "Stricter.", ageRestriction: "18_plus" })).toBe("age_restriction_tightened");
    expect((await stored(eventId)).summary).toBe("Kept.");

    const published = await publishedEvent(api, organiser, admin);
    expect(await editDraft(published.eventId, { ...FIELDS, summary: "Live." })).toBe("not_editable");
    // As it was published (the fixture's, which publishing needs).
    expect((await stored(published.eventId)).summary).toBe(LISTING_COMPLETE.summary);
  });

  it("the API's edit (which doesn't send them yet) keeps what's stored", async () => {
    const event = await draftEvent(api, organiser);
    await api.db.query(`update public.events set summary = 'Kept.', access_details = 'Ramp.', postcode = '3066' where id = $1`, [event.eventId]);
    const res = await api.call(updateEventDraft, {
      token: organiser.token,
      params: { eventId: event.eventId },
      body: eventInput({ title: "Renamed", ticketNote: "Bring ID", ageRestriction: "18_plus" }),
      method: "PATCH",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ title: "Renamed", ticketNote: "Bring ID", ageRestriction: "18_plus" });
    expect(await stored(event.eventId)).toMatchObject({ summary: "Kept.", access_details: "Ramp.", postcode: "3066" });
  });
});

describe("admin_edit_event", () => {
  it("writes and logs them with the other fields; not sent, kept and unchanged", async () => {
    const eventId = await createDraft({ ...FIELDS, ticketNote: "Bring ID" });
    expect(await adminEdit(eventId, { ...FIELDS, ticketNote: "Bring ID" })).toBe("unchanged");

    expect(await adminEdit(eventId, { ...FIELDS, ticketNote: "Bring ID", summary: "A night.", accessDetails: "Ramp.", postcode: "3066" })).toBe(
      "updated",
    );
    expect(await stored(eventId)).toMatchObject({ summary: "A night.", access_details: "Ramp.", postcode: "3066" });
    const entry = await lastLog(eventId);
    expect(entry).toMatchObject({ action: "edited", actor_id: admin.userId });
    expect(entry.details).toEqual({
      summary: { old: null, new: "A night." },
      accessDetails: { old: null, new: "Ramp." },
      postcode: { old: null, new: "3066" },
    });

    // Not sent (the ticket note neither): kept, so nothing changes.
    expect(await adminEdit(eventId, FIELDS)).toBe("unchanged");
    expect(await stored(eventId)).toMatchObject({ summary: "A night.", access_details: "Ramp.", postcode: "3066" });
  });

  it("an unsent field is no change; '' and null clear them; the age rule still holds", async () => {
    const eventId = await createDraft({ ...FIELDS, summary: "A night.", accessDetails: "Ramp.", postcode: "3066", ageRestriction: "16_plus" });
    expect(await adminEdit(eventId, { ...FIELDS, ageRestriction: "16_plus" })).toBe("unchanged");
    expect(await adminEdit(eventId, { ...FIELDS, ageRestriction: "16_plus", summary: "", accessDetails: null })).toBe("updated");
    expect(await stored(eventId)).toMatchObject({ summary: null, access_details: null, postcode: "3066" });
    expect((await lastLog(eventId)).details).toEqual({
      summary: { old: "A night.", new: null },
      accessDetails: { old: "Ramp.", new: null },
    });

    await insertOrder(api, { eventId, organiserId: organiser.organiserId }, "fan@example.com", "paid");
    expect(await adminEdit(eventId, { ...FIELDS, ageRestriction: "18_plus", summary: "Stricter." })).toBe("age_restriction_tightened");
    expect((await stored(eventId)).summary).toBeNull();
    // A stale version is refused.
    const [stale] = await api.db.query<{ result: string }>(
      `select private.admin_edit_event($1, $2, now() - interval '1 day', $3::text::jsonb, '[]'::jsonb, false, null) as result`,
      [eventId, admin.userId, JSON.stringify({ ...FIELDS, ageRestriction: "16_plus", summary: "Late." })],
    );
    expect(stale.result).toBe("stale");
  });

  it("the API's edit (which doesn't send them yet) keeps what's stored", async () => {
    const event = await draftEvent(api, organiser);
    await api.db.query(`update public.events set summary = 'Kept.', access_details = 'Ramp.', postcode = '3066' where id = $1`, [event.eventId]);
    const current = (await api.call(getMyEvent, { token: organiser.token, params: { eventId: event.eventId } })).body as EventRecord;
    const res = await api.call(adminUpdateEvent, {
      token: admin.token,
      params: { eventId: event.eventId },
      body: {
        ...eventInput({ title: "Renamed by admin" }),
        ticketTypes: current.ticketTypes,
        ticketingMode: current.ticketingMode,
        expectedUpdatedAt: current.updatedAt,
      },
      method: "PATCH",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.moderationLog.at(-1).changes).toEqual({ title: { old: "Neon Static", new: "Renamed by admin" } });
    expect(await stored(event.eventId)).toMatchObject({ summary: "Kept.", access_details: "Ramp.", postcode: "3066" });
  });
});

describe("organiser_edit_live_event", () => {
  it("changes summary and accessDetails live, logged by the organiser; refuses postcode", async () => {
    const event = await publishedEvent(api, organiser, admin);
    expect(await liveEdit(event.eventId, { summary: "Tonight.", accessDetails: "Step-free." })).toBe("updated");
    expect(await stored(event.eventId)).toMatchObject({ summary: "Tonight.", access_details: "Step-free." });
    const entry = await lastLog(event.eventId);
    expect(entry).toMatchObject({ action: "edited", actor_id: organiser.userId });
    // From what it was published with (the fixture's, which publishing needs).
    expect(entry.details).toEqual({
      summary: { old: LISTING_COMPLETE.summary, new: "Tonight." },
      accessDetails: { old: LISTING_COMPLETE.accessDetails, new: "Step-free." },
    });
    const [{ status }] = await api.db.query<{ status: string }>(`select status::text as status from public.events where id = $1`, [event.eventId]);
    expect(status).toBe("published");

    // Sent as stored: unchanged. Cleared with '' and null.
    expect(await liveEdit(event.eventId, { summary: "Tonight." })).toBe("unchanged");
    expect(await liveEdit(event.eventId, { summary: "", accessDetails: null })).toBe("updated");
    expect(await stored(event.eventId)).toMatchObject({ summary: null, access_details: null });

    await expect(liveEdit(event.eventId, { postcode: "3066" })).rejects.toThrow(/postcode can't be changed live/);
  });

  it("keeps its allowance, version and age rules", async () => {
    const event = await publishedEvent(api, organiser, admin, { ageRestriction: "16_plus" });
    // A limit of one: the first change takes it; an unchanged edit costs nothing; the next change is refused.
    expect(await liveEdit(event.eventId, { summary: "One." }, 1)).toBe("updated");
    expect(await liveEdit(event.eventId, { summary: "One." }, 1)).toBe("unchanged");
    expect(await liveEdit(event.eventId, { summary: "Two." }, 1)).toBe("rate_limited");
    expect((await stored(event.eventId)).summary).toBe("One.");

    await insertOrder(api, event, "fan@example.com", "paid");
    expect(await liveEdit(event.eventId, { summary: "Three.", ageRestriction: "18_plus" })).toBe("age_restriction_tightened");
    const [stale] = await api.db.query<{ result: string }>(
      `select result from private.organiser_edit_live_event($1, $2, $3, now() - interval '1 day', $4::text::jsonb, 60, '1 hour'::interval, 30, '24 hours'::interval)`,
      [event.eventId, organiser.organiserId, organiser.userId, JSON.stringify({ summary: "Late." })],
    );
    expect(stale.result).toBe("stale");
    expect((await stored(event.eventId)).summary).toBe("One.");
  });

  it("the API's live edit (which doesn't send them yet) keeps what's stored", async () => {
    const event = await publishedEvent(api, organiser, admin);
    await api.db.query(`update public.events set summary = 'Kept.', access_details = 'Ramp.', postcode = '3066' where id = $1`, [event.eventId]);
    const current = (await api.call(getMyEvent, { token: organiser.token, params: { eventId: event.eventId } })).body as EventRecord;
    const res = await api.call(updateLiveEvent, {
      token: organiser.token,
      params: { eventId: event.eventId },
      body: { expectedUpdatedAt: current.updatedAt, description: "New words." },
      method: "PATCH",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await stored(event.eventId)).toMatchObject({ summary: "Kept.", access_details: "Ramp.", postcode: "3066" });
  });
});
