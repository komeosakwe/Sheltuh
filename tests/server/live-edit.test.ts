import { createHash } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isLoggedValueDigest, LIVE_EDIT_LOG_VALUE_MAX_BYTES } from "@/lib/api/types";
import { AGE_RESTRICTION_TIGHTENED } from "@/lib/age-restriction";
import { TICKETING_LINK_REFUSED } from "@/lib/event-sections";
import { adminListEvents, adminUnpublishEvent } from "@/lib/server/handlers/admin";
import { getMyEvent } from "@/lib/server/handlers/events";
import {
  EVENT_LIVE_EDIT_LIMIT,
  LIVE_EDIT_ENDED,
  LIVE_EDIT_LIMIT,
  LIVE_EDIT_NOT_PUBLISHED,
  LIVE_EDIT_REVIEW_REQUIRED,
  updateLiveEvent,
} from "@/lib/server/handlers/live-edit";
import { setWhosGoing } from "@/lib/server/handlers/whos-going-setting";
import { getPublicEventBySlug } from "@/lib/server/handlers/public-events";
import { LIVE_EDIT_EMPTY, LIVE_EDIT_LOCKED } from "@/lib/server/event-input";
import { EXPECTED_UPDATED_AT_MESSAGE } from "@/lib/server/validation";
import type { EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * Live edits: PATCH /api/events/{id}/live (lib/server/handlers/live-edit.ts;
 * supabase/migrations/20261219000300_event_live_edit.sql;
 * docs/architecture.md, "Live edits").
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
  event = await publishedEvent(api, organiser, admin, { ageRestriction: "18_plus" });
});

const live = (eventId: string, body: unknown, token: string = organiser.token) =>
  api.call(updateLiveEvent, { token, params: { eventId }, body, method: "PATCH" });

/** The event as stored now, for its current updatedAt. */
async function current(eventId = event.eventId): Promise<EventRecord> {
  const res = await api.call(getMyEvent, { token: organiser.token, params: { eventId } });
  expect(res.status).toBe(200);
  return res.body as EventRecord;
}

async function logOf(eventId = event.eventId) {
  return api.db.query<{ action: string; actor_id: string; details: Record<string, { old: unknown; new: unknown }> | null }>(
    `select action::text as action, actor_id, details from public.event_moderation_log where event_id = $1 order by id`,
    [eventId],
  );
}

const SECTIONS = [
  { type: "lineup", items: [{ name: "Mia Rose", detail: "Headliner" }] },
  { type: "playlist", url: "https://open.spotify.com/playlist/37i9dQZF1DX" },
];

describe("PATCH /api/events/{id}/live", () => {
  it("changes only the live-editable fields, keeps the rest and the status, and logs old and new by the organiser", async () => {
    const before = await current();
    const res = await live(event.eventId, {
      expectedUpdatedAt: before.updatedAt,
      description: "  New words for the night.  ",
      category: "fashion",
      beforeYouGo: [{ label: "Dress code", value: "Black" }],
      ticketNote: "Bring ID",
      ageRestriction: "16_plus",
      sections: SECTIONS,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const after = res.body as EventRecord;
    expect(after).toMatchObject({
      status: "published",
      description: "New words for the night.",
      category: "fashion",
      beforeYouGo: [{ label: "Dress code", value: "Black" }],
      ticketNote: "Bring ID",
      ageRestriction: "16_plus",
      sections: SECTIONS,
      // Untouched.
      title: before.title,
      startsAt: before.startsAt,
      endsAt: before.endsAt,
      venueName: before.venueName,
      ticketTypes: before.ticketTypes,
      refundPolicy: before.refundPolicy,
    });
    expect(Date.parse(after.updatedAt)).toBeGreaterThan(Date.parse(before.updatedAt));

    const log = await logOf();
    const last = log.at(-1)!;
    expect(last.action).toBe("edited");
    expect(last.actor_id).toBe(organiser.userId);
    expect(Object.keys(last.details!).sort()).toEqual(
      ["ageRestriction", "beforeYouGo", "category", "description", "sections", "ticketNote"].sort(),
    );
    expect(last.details!.ageRestriction).toEqual({ old: "18_plus", new: "16_plus" });
    expect(last.details!.description).toEqual({ old: before.description, new: "New words for the night." });
    // No re-review: still published, nothing new but the edit.
    expect(log.filter((l) => l.action !== "edited").map((l) => l.action)).toEqual(["submitted", "approved"]);

    // The public page shows it at once.
    const pub = await api.call(getPublicEventBySlug, { params: { slug: event.slug } });
    expect(pub.body).toMatchObject({ description: "New words for the night.", ageRestriction: "16_plus", sections: SECTIONS });
  });

  it("absent fields are kept, null clears the optional ones, and an edit that changes nothing writes nothing", async () => {
    let version = (await current()).updatedAt;
    let res = await live(event.eventId, { expectedUpdatedAt: version, ticketNote: "Bring ID", sections: SECTIONS });
    expect(res.status).toBe(200);
    version = res.body.updatedAt;
    res = await live(event.eventId, { expectedUpdatedAt: version, ticketNote: null, sections: [] });
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty("ticketNote");
    expect(res.body).not.toHaveProperty("sections");
    expect(res.body.ageRestriction).toBe("18_plus");
    version = res.body.updatedAt;

    const entries = (await logOf()).length;
    const same = await live(event.eventId, { expectedUpdatedAt: version, description: res.body.description });
    expect(same.status).toBe(200);
    expect(same.body.updatedAt).toBe(version);
    expect(await logOf()).toHaveLength(entries);
  });

  it("refuses every field that can't change live, by name, and writes nothing", async () => {
    const before = await current();
    for (const field of ["title", "start", "end", "venueName", "location", "ticketTypes", "ticketingMode", "externalTicketUrl", "refundPolicy", "imageUrl"]) {
      const res = await live(event.eventId, { expectedUpdatedAt: before.updatedAt, description: "Changed", [field]: "x" });
      expect(res.status).toBe(400);
      expect(res.body.fieldErrors[field]).toBe(LIVE_EDIT_LOCKED);
    }
    const odd = await live(event.eventId, { expectedUpdatedAt: before.updatedAt, description: "Changed", "a b": 1 });
    expect(odd.status).toBe(400);
    expect(odd.body.fieldErrors.body).toBeDefined();
    expect((await current()).updatedAt).toBe(before.updatedAt);
  });

  it("validates each field as the editor does, and needs a version and something to change", async () => {
    const { updatedAt } = await current();
    const cases: [Record<string, unknown>, string][] = [
      [{ description: "" }, "description"],
      [{ description: null }, "description"],
      [{ category: "opera" }, "category"],
      [{ beforeYouGo: "Dress code" }, "beforeYouGo"],
      [{ ticketNote: "See https://example.com" }, "ticketNote"],
      [{ ageRestriction: "21_plus" }, "ageRestriction"],
      [{ sections: "lineup" }, "sections"],
      // A ticketing site's link on a Sheltüh-ticketed event.
      [{ sections: [{ type: "links", items: [{ label: "Tickets", url: "https://events.humanitix.com/x" }] }] }, "sections[0].items[0].url"],
    ];
    for (const [fields, key] of cases) {
      const res = await live(event.eventId, { expectedUpdatedAt: updatedAt, ...fields });
      expect(res.status, JSON.stringify(fields)).toBe(400);
      expect(res.body.fieldErrors[key], JSON.stringify(res.body.fieldErrors)).toBeDefined();
    }
    const humanitix = await live(event.eventId, {
      expectedUpdatedAt: updatedAt,
      sections: [{ type: "links", items: [{ label: "Tickets", url: "https://events.humanitix.com/x" }] }],
    });
    expect(humanitix.body.fieldErrors["sections[0].items[0].url"]).toBe(TICKETING_LINK_REFUSED);

    const noVersion = await live(event.eventId, { description: "Changed" });
    expect(noVersion.status).toBe(400);
    expect(noVersion.body.fieldErrors).toEqual({ expectedUpdatedAt: EXPECTED_UPDATED_AT_MESSAGE });
    const badVersion = await live(event.eventId, { expectedUpdatedAt: "yesterday", description: "Changed" });
    expect(badVersion.body.fieldErrors).toEqual({ expectedUpdatedAt: EXPECTED_UPDATED_AT_MESSAGE });

    const empty = await live(event.eventId, { expectedUpdatedAt: updatedAt });
    expect(empty.status).toBe(400);
    expect(empty.body.error).toBe(LIVE_EDIT_EMPTY);
    expect((await current()).updatedAt).toBe(updatedAt);
  });

  it("401 signed out, 403 not an approved organiser, 404 another organiser's event or no event", async () => {
    const { updatedAt } = await current();
    const body = { expectedUpdatedAt: updatedAt, description: "Mine now" };
    const signedOut = await api.call(updateLiveEvent, { params: { eventId: event.eventId }, body, method: "PATCH" });
    expect(signedOut.status).toBe(401);
    const member = await api.signUp();
    expect((await live(event.eventId, body, member.token)).status).toBe(403);
    const other = await approvedOrganiser(api, admin, { contactEmail: "other-org@example.com" });
    expect((await live(event.eventId, body, other.token)).status).toBe(404);
    expect((await live("not-a-uuid", body)).status).toBe(404);
    expect((await live(crypto.randomUUID(), body)).status).toBe(404);
    expect((await current()).description).toBe(event.description);
  });

  it("409 when the event isn't live: a draft, unpublished by Sheltüh, or ended", async () => {
    const draft = await draftEvent(api, organiser);
    const res = await live(draft.eventId, { expectedUpdatedAt: draft.updatedAt, description: "Changed" });
    expect([res.status, res.body.code, res.body.error]).toEqual([409, "event_not_published", LIVE_EDIT_NOT_PUBLISHED]);

    const unpublished = await api.call(adminUnpublishEvent, {
      token: admin.token,
      params: { eventId: event.eventId },
      body: { reason: "Wrong venue." },
      method: "POST",
    });
    expect(unpublished.status).toBe(200);
    const down = await current();
    const refused = await live(event.eventId, { expectedUpdatedAt: down.updatedAt, description: "Changed" });
    expect([refused.status, refused.body.code]).toEqual([409, "event_not_published"]);

    const second = await publishedEvent(api, organiser, admin);
    await api.db.query(`update public.events set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' where id = $1`, [
      second.eventId,
    ]);
    const ended = await current(second.eventId);
    const late = await live(second.eventId, { expectedUpdatedAt: ended.updatedAt, description: "Changed" });
    expect([late.status, late.body.code, late.body.error]).toEqual([409, "event_ended", LIVE_EDIT_ENDED]);
  });

  it("409 review_required when the organiser's events are reviewed, or the last decision wasn't an approval", async () => {
    await api.db.query(`update public.organisers set event_review_required = true where id = $1`, [organiser.organiserId]);
    let version = (await current()).updatedAt;
    const reviewed = await live(event.eventId, { expectedUpdatedAt: version, description: "Changed" });
    expect([reviewed.status, reviewed.body.code, reviewed.body.error]).toEqual([409, "review_required", LIVE_EDIT_REVIEW_REQUIRED]);

    await api.db.query(`update public.organisers set event_review_required = false where id = $1`, [organiser.organiserId]);
    // Published, but its latest decision is a rejection (as a published event from before the log could read).
    await api.db.query(`insert into public.event_moderation_log (event_id, action, actor_id, reason) values ($1, 'rejected', $2, 'Check')`, [
      event.eventId,
      admin.userId,
    ]);
    version = (await current()).updatedAt;
    const rejected = await live(event.eventId, { expectedUpdatedAt: version, description: "Changed" });
    expect([rejected.status, rejected.body.code]).toEqual([409, "review_required"]);
    expect((await current()).description).toBe(event.description);
  });

  it("409 event_changed for a stale version: of two edits of one version only the first is saved", async () => {
    const { updatedAt } = await current();
    const first = await live(event.eventId, { expectedUpdatedAt: updatedAt, description: "First" });
    expect(first.status).toBe(200);
    const second = await live(event.eventId, { expectedUpdatedAt: updatedAt, description: "Second" });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("event_changed");
    expect(second.body.fieldErrors.expectedUpdatedAt).toBeDefined();
    expect((await current()).description).toBe("First");
    expect((await logOf()).filter((l) => l.action === "edited")).toHaveLength(1);

    // Any other write moves the version too: a Who's Going change returns the new one to edit from.
    const toggled = await api.call(setWhosGoing, { token: organiser.token, params: { eventId: event.eventId }, body: { shown: false }, method: "PUT" });
    expect(toggled.status).toBe(200);
    const stale = await live(event.eventId, { expectedUpdatedAt: first.body.updatedAt, description: "Third" });
    expect(stale.body.code).toBe("event_changed");
    const fresh = await live(event.eventId, { expectedUpdatedAt: toggled.body.updatedAt, description: "Third" });
    expect(fresh.status).toBe(200);
  });

  it("the age restriction is only relaxed once the event has orders; before, it can go either way", async () => {
    let version = (await current()).updatedAt;
    // No orders yet: stricter is fine.
    const stricter = await live(event.eventId, { expectedUpdatedAt: version, ageRestriction: "18_plus" });
    expect(stricter.status).toBe(200);
    const looser = await live(event.eventId, { expectedUpdatedAt: version, ageRestriction: "15_plus" });
    expect(looser.status).toBe(200);
    version = looser.body.updatedAt;

    await insertOrder(api, event, "fan@example.com", "paid");
    for (const tighter of ["16_plus", "18_plus"]) {
      const res = await live(event.eventId, { expectedUpdatedAt: version, ageRestriction: tighter, description: "Not saved" });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("age_restriction_tightened");
      expect(res.body.fieldErrors).toEqual({ ageRestriction: AGE_RESTRICTION_TIGHTENED });
    }
    expect((await current()).description).toBe(event.description);
    const relaxed = await live(event.eventId, { expectedUpdatedAt: version, ageRestriction: "all_ages" });
    expect(relaxed.status).toBe(200);
    const cleared = await live(event.eventId, { expectedUpdatedAt: relaxed.body.updatedAt, ageRestriction: null });
    expect(cleared.status).toBe(200);
    // From none (rank 0) back to all ages is no stricter.
    const back = await live(event.eventId, { expectedUpdatedAt: cleared.body.updatedAt, ageRestriction: "all_ages" });
    expect(back.status).toBe(200);
  });

  it(`is rate limited per account (${LIVE_EDIT_LIMIT.limit} an hour) and per event (${EVENT_LIVE_EDIT_LIMIT.limit} a day); refusals and no-ops use no slot`, async () => {
    const { updatedAt } = await current();
    await api.db.query(`insert into private.rate_limits (user_id, bucket, window_started_at, hits) values ($1, 'live_event_edits', now(), $2)`, [
      organiser.userId,
      LIVE_EDIT_LIMIT.limit,
    ]);
    // Nothing to change: answered before the allowance.
    expect((await live(event.eventId, { expectedUpdatedAt: updatedAt, description: event.description })).status).toBe(200);
    const account = await live(event.eventId, { expectedUpdatedAt: updatedAt, description: "Changed" });
    expect([account.status, account.body.code]).toEqual([429, "rate_limited"]);
    expect(Number(account.headers.get("retry-after"))).toBe(3600);

    await api.db.query(`delete from private.rate_limits where user_id = $1 and bucket = 'live_event_edits'`, [organiser.userId]);
    await api.db.query(
      `insert into private.event_rate_limits (event_id, bucket, window_started_at, hits) values ($1, 'live_event_edits', now(), $2)`,
      [event.eventId, EVENT_LIVE_EDIT_LIMIT.limit],
    );
    const perEvent = await live(event.eventId, { expectedUpdatedAt: updatedAt, description: "Changed" });
    expect([perEvent.status, perEvent.body.code]).toEqual([429, "event_rate_limited"]);
    expect(Number(perEvent.headers.get("retry-after"))).toBe(24 * 3600);
    expect((await current()).description).toBe(event.description);
  });

  it(`logs a value over ${LIVE_EDIT_LOG_VALUE_MAX_BYTES} bytes as its size and hash (the event keeps it whole); shorter ones whole`, async () => {
    /** `n` characters of plain words (no trailing space). */
    const words = (n: number) => "abcdefghi ".repeat(Math.ceil(n / 10)).slice(0, n - 1) + "z";
    /** The digest of a string as the migration makes it: over its JSON text. */
    const digestOf = (text: string) => {
      const json = JSON.stringify(text);
      return { omitted: true, bytes: Buffer.byteLength(json), sha256: createHash("sha256").update(json).digest("hex") };
    };
    const atLimit = words(LIVE_EDIT_LOG_VALUE_MAX_BYTES - 2); // its JSON text: exactly the limit
    const overLimit = words(LIVE_EDIT_LOG_VALUE_MAX_BYTES - 1); // one byte over
    const long = words(4000);
    const lineup = {
      type: "lineup",
      items: Array.from({ length: 30 }, (_, i) => ({ name: `Artist number ${i + 1} with a long stage name`, detail: "Support" })),
    };

    let version = (await current()).updatedAt;
    let res = await live(event.eventId, { expectedUpdatedAt: version, description: atLimit });
    expect(res.status).toBe(200);
    expect((await logOf()).at(-1)!.details).toEqual({ description: { old: event.description, new: atLimit } });

    version = res.body.updatedAt;
    res = await live(event.eventId, { expectedUpdatedAt: version, description: overLimit });
    expect(res.status).toBe(200);
    expect((await logOf()).at(-1)!.details).toEqual({ description: { old: atLimit, new: digestOf(overLimit) } });

    version = res.body.updatedAt;
    res = await live(event.eventId, { expectedUpdatedAt: version, description: long, ticketNote: "Bring ID", sections: [lineup] });
    expect(res.status).toBe(200);
    const details = (await logOf()).at(-1)!.details!;
    expect(details.description).toEqual({ old: digestOf(overLimit), new: digestOf(long) });
    expect(details.ticketNote).toEqual({ old: null, new: "Bring ID" });
    // The sections' digest is over their stored JSON text: the same hash as the event's own sections now.
    const [row] = await api.db.query<{ bytes: number; sha256: string }>(
      `select octet_length(convert_to(sections::text, 'UTF8')) as bytes, encode(sha256(convert_to(sections::text, 'UTF8')), 'hex') as sha256
         from public.events where id = $1`,
      [event.eventId],
    );
    expect(row.bytes).toBeGreaterThan(LIVE_EDIT_LOG_VALUE_MAX_BYTES);
    expect(details.sections).toEqual({ old: null, new: { omitted: true, bytes: row.bytes, sha256: row.sha256 } });
    // The entry stays small, whatever was changed.
    const [{ size }] = await api.db.query<{ size: number }>(
      `select octet_length(details::text) as size from public.event_moderation_log where event_id = $1 order by id desc limit 1`,
      [event.eventId],
    );
    expect(size).toBeLessThan(1024);

    // The event holds the whole values; the organiser's log shows the digests, which the type guard tells apart.
    const after = res.body as EventRecord;
    expect(after.description).toBe(long);
    expect(after.sections).toEqual([lineup]);
    const changes = after.moderationLog.at(-1)!.changes!;
    expect(isLoggedValueDigest(changes.description!.new)).toBe(true);
    expect(isLoggedValueDigest(changes.description!.old)).toBe(true);
    expect(isLoggedValueDigest(changes.sections!.new)).toBe(true);
    expect(isLoggedValueDigest(changes.ticketNote!.new)).toBe(false);
    expect(changes.ticketNote).toEqual({ old: null, new: "Bring ID" });

    // A change past the first 1024 bytes is still a change (judged on the whole values), logged with two hashes.
    const longer = `${long.slice(0, -1)}y`;
    version = after.updatedAt;
    res = await live(event.eventId, { expectedUpdatedAt: version, description: longer });
    expect(res.status).toBe(200);
    expect(res.body.updatedAt).not.toBe(version);
    expect((await logOf()).at(-1)!.details).toEqual({ description: { old: digestOf(long), new: digestOf(longer) } });
  });

  it("the database refuses anything but the live-editable fields, whatever the caller sends", async () => {
    const { updatedAt } = await current();
    await expect(
      api.db.query(
        `select * from private.organiser_edit_live_event($1, $2, $3, $4::timestamptz, $5::text::jsonb, 60, '1 hour'::interval, 30, '24 hours'::interval)`,
        [event.eventId, organiser.organiserId, organiser.userId, updatedAt, JSON.stringify({ title: "Renamed" })],
      ),
    ).rejects.toThrow(/title can't be changed live/);
    // Another organiser's account, or none: not found.
    const [{ result }] = await api.db.query<{ result: string }>(
      `select result from private.organiser_edit_live_event($1, $2, $3, $4::timestamptz, $5::text::jsonb, 60, '1 hour'::interval, 30, '24 hours'::interval)`,
      [event.eventId, organiser.organiserId, admin.userId, updatedAt, JSON.stringify({ description: "x" })],
    );
    expect(result).toBe("not_found");
  });
});

describe("GET /api/admin/events?status=published&edited=1 (Recently edited)", () => {
  it("lists events their organiser edited, newest first, with when; not admin edits", async () => {
    const quiet = await publishedEvent(api, organiser, admin, { title: "Quiet" });
    const second = await publishedEvent(api, organiser, admin, { title: "Second" });
    const a = await live(event.eventId, { expectedUpdatedAt: (await current()).updatedAt, description: "Edited first" });
    expect(a.status).toBe(200);
    const b = await live(second.eventId, { expectedUpdatedAt: (await current(second.eventId)).updatedAt, description: "Edited second" });
    expect(b.status).toBe(200);
    // An admin's edit of the quiet one isn't the organiser's.
    await api.db.query(`insert into public.event_moderation_log (event_id, action, actor_id, details) values ($1, 'edited', $2, '{}'::jsonb)`, [
      quiet.eventId,
      admin.userId,
    ]);

    const res = await api.call(adminListEvents, { token: admin.token, query: { status: "published", edited: "1" } });
    expect(res.status).toBe(200);
    expect(res.body.items.map((i: { eventId: string }) => i.eventId)).toEqual([second.eventId, event.eventId]);
    expect(res.body.items[0].organiserEditedAt).toEqual(expect.any(String));

    const badQueries: Record<string, string>[] = [
      { status: "draft", edited: "1" },
      { status: "published", edited: "1", recent: "1" },
      { status: "published", edited: "maybe" },
    ];
    for (const query of badQueries) {
      const bad = await api.call(adminListEvents, { token: admin.token, query });
      expect(bad.status, JSON.stringify(query)).toBe(400);
    }
    expect((await api.call(adminListEvents, { token: organiser.token, query: { status: "published", edited: "1" } })).status).toBe(403);
  });
});
