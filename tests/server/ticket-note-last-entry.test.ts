import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LAST_ENTRY_RANGE_MESSAGE } from "@/lib/last-entry";
import { TICKET_NOTE_HIDDEN, TICKET_NOTE_NO_LINKS, TICKET_NOTE_TOO_LONG } from "@/lib/ticket-note";
import { adminListEvents } from "@/lib/server/handlers/admin";
import { adminCreateEvent, adminGetEvent, adminUpdateEvent } from "@/lib/server/handlers/admin-authoring";
import { createEventDraft, getMyEvent, submitEventForReview, updateEventDraft } from "@/lib/server/handlers/events";
import { createCheckout, getOrderBySession } from "@/lib/server/handlers/orders";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import { getReceivedTicket, viewTicketOffer } from "@/lib/server/handlers/ticket-transfers";
import type { AdminEventRecord } from "@/lib/server/types";
import { embeddedSession, TestApi } from "./helpers/api";
import {
  approvedOrganiser,
  draftEvent,
  enablePayouts,
  eventInput,
  insertOrder,
  publishedEvent,
  setUpPayouts,
  signUpAdmin,
  withoutHostCard,
} from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";
import { accept, mintToken, OFFER, paidOrder, send } from "./helpers/ticket-transfers";
import { SHOW_YEAR } from "../test-utils/show-year";

/**
 * The line on the ticket (`ticketNote`) and last entry (`lastEntry` in,
 * `lastEntryAt` out): docs/architecture.md, "Ticket note and last entry";
 * supabase/migrations/20261208000000_ticket_note_last_entry.sql;
 * lib/ticket-note.ts, lib/last-entry.ts, lib/server/event-input.ts
 * parseTicketNote / parseLastEntry.
 */

const NOTE = "Be here. Be now. Phones stay in the pouch.";
// eventInput's times: Sat 6 Mar 2027, 8 pm to 11:30 pm in Melbourne (AEDT, UTC+11).
const STARTS_AT = `${SHOW_YEAR}-03-06T09:00:00.000Z`;
const ENDS_AT = `${SHOW_YEAR}-03-06T12:30:00.000Z`;
const LAST_ENTRY = { date: `${SHOW_YEAR}-03-06`, time: "22:30" };
const LAST_ENTRY_AT = `${SHOW_YEAR}-03-06T11:30:00.000Z`;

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

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const create = (body: Record<string, unknown>, token = organiser.token) =>
  api.call(createEventDraft, { token, body: eventInput(body) });
const patch = (eventId: string, body: Record<string, unknown>, token = organiser.token) =>
  api.call(updateEventDraft, { token, params: { eventId }, body: eventInput(body), method: "PATCH" });

async function stored(eventId: string): Promise<{ note: string | null; lastEntryAt: string | null }> {
  const [r] = await api.db.query<{ note: string | null; last_entry_at: Date | string | null }>(
    `select ticket_note as note, last_entry_at from public.events where id = $1`,
    [eventId],
  );
  return { note: r.note, lastEntryAt: r.last_entry_at === null ? null : new Date(r.last_entry_at).toISOString() };
}

/** The API's field errors for a create with these extra fields. */
async function refused(body: Record<string, unknown>): Promise<Record<string, string>> {
  const res = await create({ title: `Refused ${crypto.randomUUID().slice(0, 6)}`, ...body });
  expect(res.status, JSON.stringify(body)).toBe(400);
  return res.body.fieldErrors;
}

/** The note a create stores (and returns). */
async function acceptedNote(ticketNote: unknown): Promise<string | undefined> {
  const res = await create({ title: `Taken ${crypto.randomUUID().slice(0, 6)}`, ticketNote });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  expect((await stored(res.body.eventId)).note).toEqual(res.body.ticketNote ?? null);
  return res.body.ticketNote;
}

async function submit(eventId: string) {
  await setUpPayouts(api, organiser.organiserId);
  const res = await api.call(submitEventForReview, { token: organiser.token, params: { eventId }, method: "POST" });
  expect(res.status).toBe(200);
  expect(res.body.status).toBe("pending_review");
}

describe("the organiser's create and edit", () => {
  it("stores both, returns them on the organiser's record, and has no field without them", async () => {
    const event = await draftEvent(api, organiser, { ticketNote: NOTE, lastEntry: LAST_ENTRY });
    expect(event).toMatchObject({ ticketNote: NOTE, lastEntryAt: LAST_ENTRY_AT, startsAt: STARTS_AT, endsAt: ENDS_AT });
    expect(await stored(event.eventId)).toEqual({ note: NOTE, lastEntryAt: LAST_ENTRY_AT });
    const mine = await api.call(getMyEvent, { token: organiser.token, params: { eventId: event.eventId } });
    expect(mine.body).toMatchObject({ ticketNote: NOTE, lastEntryAt: LAST_ENTRY_AT });

    const none = await draftEvent(api, organiser, { title: "Plain" });
    expect(none).not.toHaveProperty("ticketNote");
    expect(none).not.toHaveProperty("lastEntryAt");
    expect(await stored(none.eventId)).toEqual({ note: null, lastEntryAt: null });
  });

  it("cleans the note (NFC, whitespace runs to one space, trimmed) and stores blank as none", async () => {
    expect(await acceptedNote("  Be here.\n\tBe   now. ")).toBe("Be here. Be now.");
    expect(await acceptedNote("Café only")).toBe("Café only");
    for (const none of [null, "", "   ", "\n"]) expect(await acceptedNote(none), JSON.stringify(none)).toBeUndefined();
    expect(await acceptedNote("<b>Phones</b> off")).toBe("<b>Phones</b> off");
  });

  it("takes up to 60 characters, counted in code points after NFC", async () => {
    expect(await acceptedNote("a".repeat(60))).toBe("a".repeat(60));
    expect(await acceptedNote("🎟".repeat(60))).toBe("🎟".repeat(60));
    expect(await refused({ ticketNote: "a".repeat(61) })).toEqual({ ticketNote: TICKET_NOTE_TOO_LONG });
    expect(await refused({ ticketNote: "क़".repeat(31) })).toEqual({ ticketNote: TICKET_NOTE_TOO_LONG });
    expect(await refused({ ticketNote: " ".repeat(241) })).toEqual({ ticketNote: TICKET_NOTE_TOO_LONG });
  });

  it("refuses links, emails, hidden and ill-formed characters, stacked marks and anything but text", async () => {
    expect(await refused({ ticketNote: "Tix at venue.com" })).toEqual({ ticketNote: TICKET_NOTE_NO_LINKS });
    expect((await refused({ ticketNote: "Ask door@venue" })).ticketNote).toBe("The line on the ticket can't include email addresses.");
    expect(await refused({ ticketNote: "Be​here" })).toEqual({ ticketNote: TICKET_NOTE_HIDDEN });
    expect(await refused({ ticketNote: "⠀" })).toEqual({ ticketNote: TICKET_NOTE_HIDDEN });
    expect((await refused({ ticketNote: "Be \uD800 here" })).ticketNote).toMatch(/incomplete characters/);
    expect((await refused({ ticketNote: `Ze${"́".repeat(8)}` })).ticketNote).toMatch(/stack accents/);
    for (const bad of [42, true, ["Be here"], { text: "Be here" }]) {
      expect(await refused({ ticketNote: bad }), JSON.stringify(bad)).toEqual({ ticketNote: "Send the line on the ticket as text, or null." });
    }
  });

  it("reads last entry in the event's zone, overnight too", async () => {
    const perth = await draftEvent(api, organiser, {
      title: "Perth night",
      suburb: "Fremantle",
      venueAddress: "1 High St",
      state: "WA",
      timeZone: "Australia/Perth",
      lastEntry: LAST_ENTRY,
    });
    // 10:30 pm in Perth (UTC+8).
    expect(perth.lastEntryAt).toBe(`${SHOW_YEAR}-03-06T14:30:00.000Z`);

    const overnight = await draftEvent(api, organiser, {
      title: "Overnight",
      end: { date: `${SHOW_YEAR}-03-07`, time: "03:00" },
      lastEntry: { date: `${SHOW_YEAR}-03-07`, time: "01:00" },
    });
    expect(overnight.lastEntryAt).toBe(`${SHOW_YEAR}-03-06T14:00:00.000Z`);
  });

  it("takes last entry from the start up to before the end, and refuses it outside", async () => {
    expect((await draftEvent(api, organiser, { title: "At start", lastEntry: { date: `${SHOW_YEAR}-03-06`, time: "20:00" } })).lastEntryAt).toBe(STARTS_AT);
    expect((await draftEvent(api, organiser, { title: "Last minute", lastEntry: { date: `${SHOW_YEAR}-03-06`, time: "23:29" } })).lastEntryAt).toBe(
      `${SHOW_YEAR}-03-06T12:29:00.000Z`,
    );
    for (const time of ["19:59", "23:30", "23:45"]) {
      expect(await refused({ lastEntry: { date: `${SHOW_YEAR}-03-06`, time } }), time).toEqual({ lastEntry: LAST_ENTRY_RANGE_MESSAGE });
    }
    expect(await refused({ lastEntry: { date: `${SHOW_YEAR}-03-07`, time: "22:30" } })).toEqual({ lastEntry: LAST_ENTRY_RANGE_MESSAGE });
  });

  it("refuses a last entry that isn't a date and time, and one the zone skips (DST)", async () => {
    expect(await refused({ lastEntry: "22:30" })).toEqual({ lastEntry: "Enter a date and time." });
    expect(await refused({ lastEntry: { date: `6/3/${SHOW_YEAR}`, time: "22:30" } })).toEqual({ lastEntry: "Enter a valid date." });
    expect(await refused({ lastEntry: { date: `${SHOW_YEAR}-03-06`, time: "10:30 pm" } })).toEqual({ lastEntry: "Enter a valid time." });
    // Melbourne skips 2:00-2:59 am on Sun 3 Oct 2027.
    const errors = await refused({
      start: { date: `${SHOW_YEAR}-10-03`, time: "00:30" },
      end: { date: `${SHOW_YEAR}-10-03`, time: "05:00" },
      lastEntry: { date: `${SHOW_YEAR}-10-03`, time: "02:30" },
    });
    expect(Object.keys(errors)).toEqual(["lastEntry"]);
    expect(errors.lastEntry).toMatch(/clocks/i);
  });

  it("reports its errors with the other fields' at once; an end before the start has only its own", async () => {
    const both = await refused({ title: "", ticketNote: "venue.com", lastEntry: { date: `${SHOW_YEAR}-03-06`, time: "19:00" } });
    expect(Object.keys(both).sort()).toEqual(["lastEntry", "ticketNote", "title"]);
    const backwards = await refused({ end: { date: `${SHOW_YEAR}-03-06`, time: "19:00" }, lastEntry: LAST_ENTRY });
    expect(backwards).toEqual({ end: "End time must be after the start time." });
  });

  it("an edit keeps both when the keys aren't sent, replaces them, and clears them with null", async () => {
    const event = await draftEvent(api, organiser, { ticketNote: NOTE, lastEntry: LAST_ENTRY });
    const kept = await patch(event.eventId, { title: "Renamed" });
    expect(kept.status).toBe(200);
    expect(kept.body).toMatchObject({ title: "Renamed", ticketNote: NOTE, lastEntryAt: LAST_ENTRY_AT });

    const replaced = await patch(event.eventId, { ticketNote: "Phones in the pouch", lastEntry: { date: `${SHOW_YEAR}-03-06`, time: "21:00" } });
    expect(replaced.body).toMatchObject({ ticketNote: "Phones in the pouch", lastEntryAt: `${SHOW_YEAR}-03-06T10:00:00.000Z` });

    const cleared = await patch(event.eventId, { ticketNote: null, lastEntry: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body).not.toHaveProperty("ticketNote");
    expect(cleared.body).not.toHaveProperty("lastEntryAt");
    expect(await stored(event.eventId)).toEqual({ note: null, lastEntryAt: null });

    await patch(event.eventId, { ticketNote: NOTE });
    expect((await patch(event.eventId, { ticketNote: "  " })).body).not.toHaveProperty("ticketNote");
  });

  it("moving the times without the key keeps a last entry they still hold and clears one they don't (no 500)", async () => {
    const event = await draftEvent(api, organiser, { lastEntry: LAST_ENTRY });
    const later = await patch(event.eventId, { end: { date: `${SHOW_YEAR}-03-07`, time: "01:00" } });
    expect(later.status).toBe(200);
    expect(later.body.lastEntryAt).toBe(LAST_ENTRY_AT);

    const moved = await patch(event.eventId, { start: { date: `${SHOW_YEAR}-03-13`, time: "20:00" }, end: { date: `${SHOW_YEAR}-03-13`, time: "23:30" } });
    expect(moved.status).toBe(200);
    expect(moved.body).not.toHaveProperty("lastEntryAt");
    expect(await stored(event.eventId)).toEqual({ note: null, lastEntryAt: null });
  });

  it("an invalid edit writes nothing", async () => {
    const event = await draftEvent(api, organiser, { ticketNote: NOTE, lastEntry: LAST_ENTRY });
    const badNote = await patch(event.eventId, { title: "Changed", ticketNote: "venue.com", lastEntry: { date: `${SHOW_YEAR}-03-06`, time: "21:00" } });
    expect(badNote.status).toBe(400);
    const badEntry = await patch(event.eventId, { title: "Changed", ticketNote: "Other", lastEntry: { date: `${SHOW_YEAR}-03-06`, time: "23:30" } });
    expect(badEntry.status).toBe(400);
    const [r] = await api.db.query<{ title: string }>(`select title from public.events where id = $1`, [event.eventId]);
    expect(r.title).toBe("Neon Static");
    expect(await stored(event.eventId)).toEqual({ note: NOTE, lastEntryAt: LAST_ENTRY_AT });
  });

  it("follows the edit rules of the other fields: not while in review or published", async () => {
    const event = await draftEvent(api, organiser, { ticketNote: NOTE, lastEntry: LAST_ENTRY });
    await submit(event.eventId);
    const res = await patch(event.eventId, { ticketNote: "Changed in review", lastEntry: null });
    expect(res.status).toBe(409);
    expect(await stored(event.eventId)).toEqual({ note: NOTE, lastEntryAt: LAST_ENTRY_AT });

    const live = await publishedEvent(api, organiser, admin, { title: "Live", ticketNote: NOTE });
    expect((await patch(live.eventId, { title: "Live", ticketNote: null })).status).toBe(409);
    expect((await stored(live.eventId)).note).toBe(NOTE);
  });
});

describe("who can set and read them", () => {
  it("401 signed out, 403 for an account that isn't an approved organiser", async () => {
    expect((await api.call(createEventDraft, { body: eventInput({ ticketNote: NOTE }) })).status).toBe(401);
    const member = await api.signUp();
    expect((await create({ ticketNote: NOTE, lastEntry: LAST_ENTRY }, member.token)).status).toBe(403);
  });

  it("another organiser's event is a 404 to read and to edit, and stays as it was", async () => {
    const event = await draftEvent(api, organiser, { ticketNote: NOTE, lastEntry: LAST_ENTRY });
    const other = await approvedOrganiser(api, admin, { displayName: "Other Collective", contactEmail: "other@example.com" });
    const read = await api.call(getMyEvent, { token: other.token, params: { eventId: event.eventId } });
    expect(read.status).toBe(404);
    expect(JSON.stringify(read.body)).not.toContain("pouch");
    expect((await patch(event.eventId, { ticketNote: "Hijacked", lastEntry: null }, other.token)).status).toBe(404);
    expect(await stored(event.eventId)).toEqual({ note: NOTE, lastEntryAt: LAST_ENTRY_AT });
  });

  it("the public event has last entry but never the note, on its page and in the feed alike", async () => {
    const event = await publishedEvent(api, organiser, admin, { ticketNote: NOTE, lastEntry: LAST_ENTRY });
    const page = await api.call(getPublicEventBySlug, { params: { slug: event.slug } });
    expect(page.status).toBe(200);
    expect(page.body.lastEntryAt).toBe(LAST_ENTRY_AT);
    expect(page.body).not.toHaveProperty("ticketNote");
    expect(JSON.stringify(page.body)).not.toContain("pouch");
    const list = await api.call(listPublicEvents);
    const item = list.body.items.find((e: { slug: string }) => e.slug === event.slug);
    expect(item).toEqual(withoutHostCard(page.body));
    expect(JSON.stringify(list.body)).not.toContain("pouch");

    const plain = await publishedEvent(api, organiser, admin, { title: "Plain" });
    expect((await api.call(getPublicEventBySlug, { params: { slug: plain.slug } })).body).not.toHaveProperty("lastEntryAt");
  });

  it("a draft's aren't public", async () => {
    const draft = await draftEvent(api, organiser, { ticketNote: NOTE, lastEntry: LAST_ENTRY });
    expect((await api.call(getPublicEventBySlug, { params: { slug: draft.slug } })).status).toBe(404);
    expect(JSON.stringify((await api.call(listPublicEvents)).body)).not.toContain("pouch");
  });

  it("admins see both in the review queue and on the event", async () => {
    const event = await draftEvent(api, organiser, { ticketNote: NOTE, lastEntry: LAST_ENTRY });
    await submit(event.eventId);
    const queue = await api.call(adminListEvents, { token: admin.token, query: { status: "pending_review" } });
    expect(queue.body.items.find((e: { eventId: string }) => e.eventId === event.eventId)).toMatchObject({
      ticketNote: NOTE,
      lastEntryAt: LAST_ENTRY_AT,
    });
    const one = await api.call(adminGetEvent, { token: admin.token, params: { eventId: event.eventId } });
    expect(one.body).toMatchObject({ ticketNote: NOTE, lastEntryAt: LAST_ENTRY_AT });
  });
});

describe("an admin's create and edit", () => {
  const editBody = (event: AdminEventRecord, overrides: Record<string, unknown> = {}) => ({
    ...eventInput(),
    ticketTypes: event.ticketTypes,
    ticketingMode: event.ticketingMode,
    expectedUpdatedAt: event.updatedAt,
    ...overrides,
  });
  const adminEdit = (eventId: string, body: unknown) =>
    api.call(adminUpdateEvent, { token: admin.token, params: { eventId }, body, method: "PATCH" });

  it("creates with both, edits them (logged old and new), keeps them unsent with no change seen, and clears them", async () => {
    const created = await api.call(adminCreateEvent, {
      token: admin.token,
      body: { ...eventInput({ ticketNote: NOTE, lastEntry: LAST_ENTRY }), organiserId: organiser.organiserId },
    });
    expect(created.status).toBe(201);
    const event = created.body as AdminEventRecord;
    expect(event).toMatchObject({ ticketNote: NOTE, lastEntryAt: LAST_ENTRY_AT });

    const edited = await adminEdit(event.eventId, editBody(event, { ticketNote: "Phones off", lastEntry: { date: `${SHOW_YEAR}-03-06`, time: "21:00" } }));
    expect(edited.status).toBe(200);
    const entry = edited.body.moderationLog.at(-1);
    expect(entry.action).toBe("edited");
    expect(entry.changes.ticketNote).toEqual({ old: NOTE, new: "Phones off" });
    expect(Date.parse(entry.changes.lastEntryAt.old)).toBe(Date.parse(LAST_ENTRY_AT));
    expect(Date.parse(entry.changes.lastEntryAt.new)).toBe(Date.parse(`${SHOW_YEAR}-03-06T10:00:00.000Z`));
    expect(Object.keys(entry.changes).sort()).toEqual(["lastEntryAt", "ticketNote"]);

    // Not sent: kept, nothing else changed, so nothing is written or logged.
    const logLength = edited.body.moderationLog.length;
    const unchanged = await adminEdit(event.eventId, editBody(edited.body));
    expect(unchanged.status).toBe(200);
    expect(unchanged.body).toMatchObject({ ticketNote: "Phones off", lastEntryAt: `${SHOW_YEAR}-03-06T10:00:00.000Z` });
    expect(unchanged.body.moderationLog).toHaveLength(logLength);
    // The same values sent again (the note before cleaning): no change either.
    const same = await adminEdit(
      event.eventId,
      editBody(unchanged.body, { ticketNote: "  Phones   off ", lastEntry: { date: `${SHOW_YEAR}-03-06`, time: "21:00" } }),
    );
    expect(same.body.moderationLog).toHaveLength(logLength);

    const cleared = await adminEdit(event.eventId, editBody(same.body, { ticketNote: null, lastEntry: null }));
    expect(cleared.status).toBe(200);
    expect(cleared.body).not.toHaveProperty("ticketNote");
    expect(cleared.body).not.toHaveProperty("lastEntryAt");
    const clearedChanges = cleared.body.moderationLog.at(-1).changes;
    expect(clearedChanges.ticketNote).toEqual({ old: "Phones off", new: null });
    expect(clearedChanges.lastEntryAt.new).toBeNull();
    expect(await stored(event.eventId)).toEqual({ note: null, lastEntryAt: null });
  });

  it("moving a published event's times without the key clears a last entry they no longer hold, and logs it", async () => {
    const event = await publishedEvent(api, organiser, admin, { lastEntry: LAST_ENTRY });
    const current = (await api.call(adminGetEvent, { token: admin.token, params: { eventId: event.eventId } })).body as AdminEventRecord;
    const res = await adminEdit(
      event.eventId,
      editBody(current, { start: { date: `${SHOW_YEAR}-03-13`, time: "20:00" }, end: { date: `${SHOW_YEAR}-03-13`, time: "23:30" } }),
    );
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty("lastEntryAt");
    expect(res.body.moderationLog.at(-1).changes.lastEntryAt.new).toBeNull();
    const page = await api.call(getPublicEventBySlug, { params: { slug: event.slug } });
    expect(page.body).not.toHaveProperty("lastEntryAt");
  });

  it("validates like the organiser's form", async () => {
    const res = await api.call(adminCreateEvent, {
      token: admin.token,
      body: { ...eventInput({ ticketNote: "venue.com", lastEntry: { date: `${SHOW_YEAR}-03-06`, time: "23:30" } }), organiserId: organiser.organiserId },
    });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual({ ticketNote: TICKET_NOTE_NO_LINKS, lastEntry: LAST_ENTRY_RANGE_MESSAGE });
  });

  it("isn't for a signed-in organiser", async () => {
    const event = await draftEvent(api, organiser, { ticketNote: NOTE });
    const res = await api.call(adminUpdateEvent, {
      token: organiser.token,
      params: { eventId: event.eventId },
      body: { ...eventInput({ ticketNote: null }), expectedUpdatedAt: event.updatedAt, ticketingMode: "sheltuh" },
      method: "PATCH",
    });
    expect(res.status).toBe(403);
    expect((await stored(event.eventId)).note).toBe(NOTE);
  });
});

describe("the ticket holders' views", () => {
  const TIERS = [
    { id: "ga", name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 50 },
    { id: "rsvp", name: "RSVP", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 50 },
  ];
  const ticketPage = async (orderId: string) => (await api.call(getOrderBySession, { params: { sessionId: orderId } })).body;

  async function holderEvent() {
    const event = await publishedEvent(api, organiser, admin, { ticketTypes: TIERS, ticketNote: NOTE, lastEntry: LAST_ENTRY });
    await enablePayouts(api, organiser.organiserId);
    let n = 0;
    api.stripe.checkout.sessions.create.mockImplementation(async () => embeddedSession(`cs_test_${++n}`));
    return event;
  }

  /** A free order booked by a member with their own verified email: paid straight away. */
  async function memberFreeOrder(eventId: string) {
    const member = await api.signUp({ email: `member-${crypto.randomUUID().slice(0, 8)}@example.com` });
    const res = await api.call(createCheckout, {
      token: member.token,
      params: { eventId },
      body: { lineItems: [{ ticketTypeId: "rsvp", quantity: 1 }], buyerEmail: member.email },
    });
    expect(res.status).toBe(201);
    return new URL(res.body.url).searchParams.get("session_id") as string;
  }

  it("the ticket page carries both for a paid order of a published event, even with the link alone", async () => {
    const event = await holderEvent();
    const orderId = await memberFreeOrder(event.eventId);
    expect(await ticketPage(orderId)).toMatchObject({
      status: "paid",
      eventListed: true,
      eventStartsAt: STARTS_AT,
      eventLastEntryAt: LAST_ENTRY_AT,
      ticketNote: NOTE,
      eventTimeZone: "Australia/Melbourne",
    });
  });

  it("the ticket page leaves them out once the event isn't published, of an order that isn't paid, and when there are none", async () => {
    const event = await holderEvent();
    const orderId = await memberFreeOrder(event.eventId);
    const refundedId = await insertOrder(api, event, "refunded@example.com", "refunded");
    const refunded = await ticketPage(refundedId);
    expect(refunded.status).toBe("refunded");
    expect(refunded).not.toHaveProperty("ticketNote");
    expect(refunded).not.toHaveProperty("eventLastEntryAt");

    await api.db.query(`update public.events set status = 'draft' where id = $1`, [event.eventId]);
    const unlisted = await ticketPage(orderId);
    expect(unlisted.eventListed).toBe(false);
    expect(unlisted).not.toHaveProperty("ticketNote");
    expect(unlisted).not.toHaveProperty("eventLastEntryAt");

    const plain = await publishedEvent(api, organiser, admin, { title: "Plain", ticketTypes: TIERS });
    const plainPage = await ticketPage(await memberFreeOrder(plain.eventId));
    expect(plainPage).not.toHaveProperty("ticketNote");
    expect(plainPage).not.toHaveProperty("eventLastEntryAt");
  });

  it("an offer and the received ticket carry both while the event is published, and drop them once it isn't", async () => {
    vi.stubEnv("NEXT_PUBLIC_TICKET_TRANSFERS", "1");
    vi.spyOn(console, "info").mockImplementation(() => {});
    const event = await holderEvent();
    const order = await paidOrder(api, event.eventId, "alex@example.com", 2);
    const sent = await send(api, order.orderId, OFFER, { access: order.access });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const token = await mintToken(api, sent.body.transferId);

    const offer = await api.call(viewTicketOffer, { body: { token } });
    expect(offer.status).toBe(200);
    expect(offer.body).toMatchObject({ status: "open", eventListed: true, ticketNote: NOTE, eventLastEntryAt: LAST_ENTRY_AT });

    const sam = await api.signUp({ email: OFFER.email });
    expect((await accept(api, token, sam)).status).toBe(200);
    const received = () => api.call(getReceivedTicket, { token: sam.token, params: { transferId: sent.body.transferId } });
    expect((await received()).body).toMatchObject({ status: "valid", ticketNote: NOTE, eventLastEntryAt: LAST_ENTRY_AT });

    await api.db.query(`update public.events set status = 'draft' where id = $1`, [event.eventId]);
    const unlisted = (await received()).body;
    expect(unlisted.eventListed).toBe(false);
    expect(unlisted).not.toHaveProperty("ticketNote");
    expect(unlisted).not.toHaveProperty("eventLastEntryAt");
  });
});

describe("the database", () => {
  async function freshDraft() {
    return draftEvent(api, organiser, { title: `DB ${crypto.randomUUID().slice(0, 6)}` });
  }
  const setNote = (eventId: string, note: string | null) =>
    api.db.query(`update public.events set ticket_note = $2 where id = $1`, [eventId, note]);

  it("holds the note's limits whatever the code sends", async () => {
    const event = await freshDraft();
    for (const bad of ["", " Be", "Be ", "Be  here", "a".repeat(61), "Be\nhere", "Be\there", "Be\u0085here", "Be​here", "Be‮here", "⠀", "Beㅤhere"]) {
      await expect(setNote(event.eventId, bad), JSON.stringify(bad)).rejects.toThrow(/events_ticket_note_check/);
    }
    for (const good of [null, NOTE, "a".repeat(60), "🎟".repeat(60), "Crew 👩‍🎤 ❤️"]) {
      await expect(setNote(event.eventId, good), JSON.stringify(good)).resolves.toBeDefined();
    }
  });

  it("holds start <= last entry < end, whichever column moves", async () => {
    const event = await freshDraft();
    const setLast = (sql: string) => api.db.query(`update public.events set last_entry_at = ${sql} where id = $1`, [event.eventId]);
    for (const bad of ["starts_at - interval '1 minute'", "ends_at", "ends_at + interval '1 hour'"]) {
      await expect(setLast(bad), bad).rejects.toThrow(/events_last_entry_check/);
    }
    await setLast("starts_at");
    await setLast("ends_at - interval '1 minute'");
    await expect(
      api.db.query(`update public.events set starts_at = ends_at - interval '30 seconds' where id = $1`, [event.eventId]),
    ).rejects.toThrow(/events_last_entry_check/);
    await expect(
      api.db.query(`update public.events set ends_at = last_entry_at where id = $1`, [event.eventId]),
    ).rejects.toThrow(/events_last_entry_check/);
    await setLast("null");
  });

  it("the edit functions clear a stored last entry the new times no longer hold, and keep one they do", async () => {
    const event = await draftEvent(api, organiser, { lastEntry: LAST_ENTRY, ticketNote: NOTE });
    const fields = (startsAt: string, endsAt: string) =>
      JSON.stringify({ ...eventInput(), startsAt, endsAt, ticketingMode: "sheltuh" });
    const edit = async (startsAt: string, endsAt: string) => {
      const [r] = await api.db.query<{ result: string }>(
        `select private.edit_event_draft($1, $2, $3::text::jsonb, $4::text::jsonb) as result`,
        [event.eventId, organiser.organiserId, fields(startsAt, endsAt), JSON.stringify(event.ticketTypes)],
      );
      expect(r.result).toBe("updated");
    };
    await edit(STARTS_AT, `${SHOW_YEAR}-03-06T13:00:00.000Z`);
    expect(await stored(event.eventId)).toEqual({ note: NOTE, lastEntryAt: LAST_ENTRY_AT });
    await edit(`${SHOW_YEAR}-03-06T11:30:00.000Z`, `${SHOW_YEAR}-03-06T13:00:00.000Z`);
    expect(await stored(event.eventId)).toEqual({ note: NOTE, lastEntryAt: LAST_ENTRY_AT });
    await edit(`${SHOW_YEAR}-03-06T11:31:00.000Z`, `${SHOW_YEAR}-03-06T13:00:00.000Z`);
    expect(await stored(event.eventId)).toEqual({ note: NOTE, lastEntryAt: null });
  });

  it("a caller from before the fields (no keys) creates none, and its edits keep the stored values", async () => {
    const event = await draftEvent(api, organiser, { ticketNote: NOTE, lastEntry: LAST_ENTRY });
    const fields = { ...eventInput(), startsAt: event.startsAt, endsAt: event.endsAt, ticketingMode: "sheltuh" };
    expect(fields).not.toHaveProperty("ticketNote");
    expect(fields).not.toHaveProperty("lastEntry");

    const [r] = await api.db.query<{ result: string }>(
      `select private.edit_event_draft($1, $2, $3::text::jsonb, $4::text::jsonb) as result`,
      [event.eventId, organiser.organiserId, JSON.stringify(fields), JSON.stringify(event.ticketTypes)],
    );
    expect(r.result).toBe("updated");
    expect(await stored(event.eventId)).toEqual({ note: NOTE, lastEntryAt: LAST_ENTRY_AT });

    const current = (await api.call(adminGetEvent, { token: admin.token, params: { eventId: event.eventId } })).body as AdminEventRecord;
    const [a] = await api.db.query<{ result: string }>(
      `select private.admin_edit_event($1, $2, $3::timestamptz, $4::text::jsonb, $5::text::jsonb, false, null) as result`,
      [event.eventId, admin.userId, current.updatedAt, JSON.stringify({ ...fields, title: "Admin renamed" }), JSON.stringify(current.ticketTypes)],
    );
    expect(a.result).toBe("updated");
    expect(await stored(event.eventId)).toEqual({ note: NOTE, lastEntryAt: LAST_ENTRY_AT });
    const log = (await api.call(adminGetEvent, { token: admin.token, params: { eventId: event.eventId } })).body.moderationLog;
    expect(log.at(-1).changes).toEqual({ title: { old: "Neon Static", new: "Admin renamed" } });

    const [{ id }] = await api.db.query<{ id: string }>(
      `select private.create_event_draft($1, $2, $3::text::jsonb, $4::text::jsonb) as id`,
      [organiser.organiserId, "old-app-create", JSON.stringify(fields), JSON.stringify(event.ticketTypes)],
    );
    expect(await stored(id)).toEqual({ note: null, lastEntryAt: null });
  });

  it("the redefined functions aren't callable by clients, pin an empty search_path and aren't security definer", async () => {
    const fns = [
      "private.admin_edit_event(uuid, uuid, timestamptz, jsonb, jsonb, boolean, text)",
      "private.create_event_draft(uuid, text, jsonb, jsonb)",
      "private.edit_event_draft(uuid, uuid, jsonb, jsonb)",
    ];
    const found = await api.db.query<{ fn: string; anon: boolean; authed: boolean; pub: boolean; config: string[] | null; definer: boolean }>(
      `select f.fn,
              has_function_privilege('anon', f.fn, 'execute') as anon,
              has_function_privilege('authenticated', f.fn, 'execute') as authed,
              exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                       where a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub,
              p.proconfig as config,
              p.prosecdef as definer
         from unnest($1::text[]) as f (fn)
         join pg_proc p on p.oid = f.fn::regprocedure
        order by f.fn`,
      [fns],
    );
    expect(found.map((f) => f.fn)).toEqual(fns);
    for (const f of found) {
      expect(f, f.fn).toEqual({ fn: f.fn, anon: false, authed: false, pub: false, config: ['search_path=""'], definer: false });
    }
  });

  it("the columns have no grants of their own", async () => {
    const [r] = await api.db.query<{ anon: boolean; authed: boolean }>(
      `select has_column_privilege('anon', 'public.events', 'ticket_note', 'select') as anon,
              has_column_privilege('authenticated', 'public.events', 'ticket_note', 'select') as authed`,
    );
    expect(r).toEqual({ anon: false, authed: false });
  });
});
