import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseDescription } from "@/lib/server/event-input";
import { adminCreateEvent, adminGetEvent, adminUpdateEvent } from "@/lib/server/handlers/admin-authoring";
import { createEventDraft, getMyEvent, updateEventDraft } from "@/lib/server/handlers/events";
import type { AdminEventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, eventInput, publishedEvent, setUpPayouts, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * Event descriptions are cleaned like other text people write for others to
 * read (lib/server/event-input.ts, parseDescription; docs/architecture.md,
 * "Event descriptions"), on create and edit, organiser and admin alike.
 */

const INVISIBLE_ERROR = "Descriptions can't contain control, invisible or text-direction characters.";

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
  await setUpPayouts(api, organiser.organiserId);
});

function create(description: unknown) {
  return api.call(createEventDraft, { token: organiser.token, body: eventInput({ description }) });
}

function edit(eventId: string, description: unknown) {
  return api.call(updateEventDraft, { token: organiser.token, params: { eventId }, method: "PATCH", body: eventInput({ description }) });
}

/** Stores `description` as it is, as a row saved before these rules could have it. */
async function storeLegacyDescription(eventId: string, description: string) {
  await api.db.query(`update public.events set description = $1 where id = $2`, [description, eventId]);
}

async function storedDescription(eventId: string): Promise<string> {
  const [row] = await api.db.query<{ description: string }>(`select description from public.events where id = $1`, [eventId]);
  return row.description;
}

describe("event descriptions on create (POST /events)", () => {
  it.each([
    ["a right-to-left override (U+202E)", "Tickets ‮eerf‬ at the door"],
    ["a zero-width space (U+200B)", "Four bands,​ one warehouse."],
    ["a bidi isolate (U+2066)", "Four bands, ⁦one⁩ warehouse."],
    ["a byte-order mark (U+FEFF)", "﻿Four bands, one warehouse."],
    ["a soft hyphen (U+00AD)", "Ware­house party."],
    ["a control character (U+0007)", "Four bands\u0007 one warehouse."],
    ["a NUL", "Four bands\u0000 one warehouse."],
    ["a line separator (U+2028)", "Four bands one warehouse."],
  ])("refuses %s with a 400 on the description field", async (_name, description) => {
    const res = await create(description);
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual({ description: INVISIBLE_ERROR });
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from public.events`);
    expect(n).toBe(0);
  });

  it("refuses a description that is blank, missing, not a string, or nothing visible", async () => {
    for (const description of ["", "   \n\t  ", undefined, null, 42, "‍‌"]) {
      const res = await create(description);
      expect(res.status, JSON.stringify(description)).toBe(400);
      expect(Object.keys(res.body.fieldErrors)).toEqual(["description"]);
    }
  });

  it("refuses accents stacked on one character", async () => {
    const res = await create(`Z${"́".repeat(20)}algo night`);
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual({ description: "Descriptions can't stack accents or other marks on one character." });
  });

  it("refuses an unpaired surrogate with a 400, not a database error", async () => {
    for (const description of ["Hi \uD800 there", "Hi \uDC00", "\uD83C"]) {
      const res = await create(description);
      expect(res.status, JSON.stringify(description)).toBe(400);
      expect(res.body.fieldErrors).toEqual({ description: "Descriptions can't contain incomplete characters. Try retyping it." });
    }
    // A pair is one character (an emoji), and fine.
    expect((await create("Hi \uD83C\uDFB8")).status).toBe(201);
  });

  it("refuses a long run of combining marks before normalising it (NFC reorders them in quadratic time)", async () => {
    const description = `a${"\u0301".repeat(7999)}${"\u0316".repeat(7999)}`;
    const res = await create(description);
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual({ description: "Descriptions can't stack accents or other marks on one character." });

    const normalize = vi.spyOn(String.prototype, "normalize");
    try {
      const errors: Record<string, string> = {};
      expect(parseDescription(description, errors)).toBe("");
      expect(errors.description).toBe("Descriptions can't stack accents or other marks on one character.");
      expect(normalize).not.toHaveBeenCalled();
    } finally {
      normalize.mockRestore();
    }
  });

  it("normalises to NFC and LF line breaks, strips trailing spaces and collapses runs of blank lines", async () => {
    const res = await create("  Café night  \r\nLine two\t\r\n\r\n\r\n\r\nLast line.  ");
    expect(res.status).toBe(201);
    expect(res.body.description).toBe("Café night\nLine two\n\nLast line.");
    expect(await storedDescription(res.body.eventId)).toBe("Café night\nLine two\n\nLast line.");
  });

  it("keeps links, formatting markers, emoji sequences and flags as written", async () => {
    const description = [
      "**Line-up** announced: *Neon Static*, __Paper Moon__.",
      "Details at https://example.com/line-up and www.example.org.",
      "Family friendly 👨‍👩‍👧 🏴󠁧󠁢󠁳󠁣󠁴󠁿 ❤️ — مرحبا, नमस्ते.",
    ].join("\n");
    const res = await create(description);
    expect(res.status).toBe(201);
    expect(res.body.description).toBe(description);
  });

  it("counts the 4000 limit in characters (code points) after cleaning, like the database", async () => {
    // 4000 emoji are 8000 UTF-16 units: still 4000 characters.
    const atLimit = await create("🎸".repeat(4000));
    expect(atLimit.status).toBe(201);
    expect(Array.from(atLimit.body.description as string)).toHaveLength(4000);

    // Trailing whitespace that cleaning strips doesn't count.
    expect((await create(`${"a".repeat(4000)}   \n\n  `)).status).toBe(201);

    const over = await create("a".repeat(4001));
    expect(over.status).toBe(400);
    expect(over.body.fieldErrors).toEqual({ description: "Must be 4000 characters or fewer." });

    // Far too long raw input is refused before any cleaning runs.
    const huge = await create(" ".repeat(16_001));
    expect(huge.status).toBe(400);
    expect(huge.body.fieldErrors).toEqual({ description: "Must be 4000 characters or fewer." });
  });

  it("reports a description error alongside the body's other field errors", async () => {
    const res = await api.call(createEventDraft, {
      token: organiser.token,
      body: eventInput({ title: "", description: "Hi‮" }),
    });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fieldErrors).sort()).toEqual(["description", "title"]);
  });
});

describe("event descriptions on edit (PATCH /events/{id})", () => {
  it("refuses a new description with invisible or text-direction characters, and keeps the stored one", async () => {
    const draft = await draftEvent(api, organiser);
    const res = await edit(draft.eventId, "Now ‮eerf‬!");
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual({ description: INVISIBLE_ERROR });
    expect(await storedDescription(draft.eventId)).toBe("Four bands, one warehouse.");
  });

  it("cleans an edited description", async () => {
    const draft = await draftEvent(api, organiser);
    const res = await edit(draft.eventId, "New\r\nline  ");
    expect(res.status).toBe(200);
    expect(res.body.description).toBe("New\nline");
  });

  it("keeps a description saved before these rules when it's sent back unchanged, and checks any change to it", async () => {
    const draft = await draftEvent(api, organiser);
    const legacy = "Old text​ with a zero-width space.";
    await storeLegacyDescription(draft.eventId, legacy);

    // The editor sends the stored text back (trimmed) with a change elsewhere: saved, the description untouched.
    const kept = await api.call(updateEventDraft, {
      token: organiser.token,
      params: { eventId: draft.eventId },
      method: "PATCH",
      body: eventInput({ title: "Renamed", description: `${legacy}\n` }),
    });
    expect(kept.status).toBe(200);
    expect(kept.body.title).toBe("Renamed");
    expect(await storedDescription(draft.eventId)).toBe(legacy);

    // Any change to it is checked in full.
    const changed = await edit(draft.eventId, `${legacy} More.`);
    expect(changed.status).toBe(400);
    expect(changed.body.fieldErrors).toEqual({ description: INVISIBLE_ERROR });
    expect(await storedDescription(draft.eventId)).toBe(legacy);

    // Not another event's description: only this event's stored text is kept.
    const other = await draftEvent(api, organiser);
    expect((await edit(other.eventId, legacy)).status).toBe(400);
  });

  it("keeps a legacy description with CRLF line breaks sent back as a textarea gives it (LF)", async () => {
    const draft = await draftEvent(api, organiser);
    const legacy = "Line one\u200B\r\nLine two";
    await storeLegacyDescription(draft.eventId, legacy);
    const res = await api.call(updateEventDraft, {
      token: organiser.token,
      params: { eventId: draft.eventId },
      method: "PATCH",
      body: eventInput({ title: "Renamed", description: "Line one\u200B\nLine two" }),
    });
    expect(res.status).toBe(200);
    expect(await storedDescription(draft.eventId)).toBe(legacy);
  });

  it("checks a non-string description in full even when one is stored", async () => {
    const draft = await draftEvent(api, organiser);
    const res = await edit(draft.eventId, 42);
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fieldErrors)).toEqual(["description"]);
  });

  it("is read back unchanged from GET /events/{id} after a cleaned save", async () => {
    const draft = await draftEvent(api, organiser);
    await edit(draft.eventId, "Café");
    const res = await api.call(getMyEvent, { token: organiser.token, params: { eventId: draft.eventId } });
    expect(res.body.description).toBe("Café");
  });
});

describe("event descriptions on the admin paths", () => {
  function adminEditBody(event: AdminEventRecord, overrides: Record<string, unknown>) {
    return {
      ...eventInput(),
      ticketTypes: event.ticketTypes,
      ticketingMode: event.ticketingMode,
      externalTicketUrl: event.externalTicketUrl ?? null,
      externalFree: event.externalFree,
      expectedUpdatedAt: event.updatedAt,
      reason: "Organiser asked.",
      ...overrides,
    };
  }

  async function adminEvent(eventId: string): Promise<AdminEventRecord> {
    return (await api.call(adminGetEvent, { token: admin.token, params: { eventId } })).body as AdminEventRecord;
  }

  function adminPatch(eventId: string, body: unknown) {
    return api.call(adminUpdateEvent, { token: admin.token, params: { eventId }, body, method: "PATCH" });
  }

  it("refuses an admin-created event's description with a direction override", async () => {
    const res = await api.call(adminCreateEvent, {
      token: admin.token,
      body: { ...eventInput({ description: "Free‮ entry" }), organiserId: organiser.organiserId },
    });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual({ description: INVISIBLE_ERROR });
  });

  it("cleans an admin edit, refuses a hostile one, and keeps a stored legacy description sent back unchanged", async () => {
    const published = await publishedEvent(api, organiser, admin);
    const eventId = published.eventId;

    const hostile = await adminPatch(eventId, adminEditBody(await adminEvent(eventId), { description: "Sold​ out" }));
    expect(hostile.status).toBe(400);
    expect(hostile.body.fieldErrors).toEqual({ description: INVISIBLE_ERROR });

    const cleaned = await adminPatch(eventId, adminEditBody(await adminEvent(eventId), { description: "Line one\r\nLine two  " }));
    expect(cleaned.status).toBe(200);
    expect(cleaned.body.description).toBe("Line one\nLine two");

    const legacy = "Legacy ‮txet‬";
    await storeLegacyDescription(eventId, legacy);
    const event = await adminEvent(eventId);
    expect(event.description).toBe(legacy);
    const kept = await adminPatch(eventId, adminEditBody(event, { title: "Renamed", description: legacy }));
    expect(kept.status).toBe(200);
    expect(await storedDescription(eventId)).toBe(legacy);
  });
});
