import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adminCreateEvent, adminGetEvent, adminUpdateEvent } from "@/lib/server/handlers/admin-authoring";
import { createEventDraft, getMyEvent, updateEventDraft } from "@/lib/server/handlers/events";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import { getPublicOrganiserProfile } from "@/lib/server/handlers/public-organisers";
import type { AdminEventRecord, EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, eventInput, publishedEvent, setUpPayouts, signUpAdmin, suburbPin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * Text-direction (bidi) control characters in organiser-supplied event text
 * (lib/text-direction.ts; docs/architecture.md, "Formatted text"): removed as
 * the text is saved, by every write path, and as stored text is read, so text
 * saved before can't show in a misleading order either. Every such character
 * here is written as an escape.
 */

const RLO = "‮";
const PDF = "‬";
const LRI = "⁦";
const RLI = "⁧";
const PDI = "⁩";
const LRM = "‎";
const RLM = "‏";
const ALM = "؜";
const ALL_CONTROLS = "؜‎‏‪‫‬‭‮⁦⁧⁨⁩";

const FAMILY = "\u{1F468}‍\u{1F469}‍\u{1F467}"; // man, woman, girl: joined by ZWJ
const HEBREW = "ערב ג'אז"; // a jazz evening
const ARABIC = "حفلة موسيقية"; // a music night
const THAI_ZWSP = "สวัสดี​ครับ";

/** Organiser text carrying a control in every free-text field, and what's saved of it. */
const HOSTILE = {
  title: `${RLO}Neon Static${PDF} ${LRI}gnp.exe${PDI}`,
  description: `${RLM}Four bands, ${RLO}one warehouse${PDF}.\n${HEBREW}${RLM} ${ARABIC}${ALM} ${FAMILY} ${THAI_ZWSP}`,
  venueName: `The ${LRM}Tote${RLM}`,
  venueAddress: `71 ${RLI}Johnston${PDI} St`,
  suburb: `${RLO}Collingwood${PDF}`,
  ticketTypes: [
    {
      id: "ga",
      name: `${RLO}General admission`,
      description: `Standing ${LRI}room${PDI}`,
      priceCents: 3000,
      feePolicy: "buyer-pays",
      quantityAvailable: 10,
    },
  ],
};
const CLEAN = {
  title: "Neon Static gnp.exe",
  description: `Four bands, one warehouse.\n${HEBREW} ${ARABIC} ${FAMILY} ${THAI_ZWSP}`,
  venueName: "The Tote",
  venueAddress: "71 Johnston St",
  suburb: "Collingwood",
  ticketTypes: [
    { id: "ga", name: "General admission", description: "Standing room", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 },
  ],
};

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

const PIN = suburbPin("Collingwood");

/** The text columns as stored, and each ticket type's. */
async function stored(eventId: string) {
  const [event] = await api.db.query<{ title: string; description: string; venue_name: string; venue_address: string; suburb: string }>(
    `select title, description, venue_name, venue_address, suburb from public.events where id = $1`,
    [eventId],
  );
  if (!event) throw new Error(`no event ${eventId}`);
  const tickets = await api.db.query<{ name: string; description: string | null }>(
    `select name, description from public.ticket_types where event_id = $1 order by position`,
    [eventId],
  );
  return { ...event, tickets };
}

function expectClean(event: Pick<EventRecord, "title" | "description" | "venueName" | "venueAddress" | "suburb" | "ticketTypes">) {
  expect(event).toMatchObject({
    title: CLEAN.title,
    description: CLEAN.description,
    venueName: CLEAN.venueName,
    venueAddress: CLEAN.venueAddress,
    suburb: CLEAN.suburb,
  });
  expect(event.ticketTypes.map((t) => ({ name: t.name, description: t.description }))).toEqual([
    { name: "General admission", description: "Standing room" },
  ]);
}

async function expectStoredClean(eventId: string) {
  expect(await stored(eventId)).toEqual({
    title: CLEAN.title,
    description: CLEAN.description,
    venue_name: CLEAN.venueName,
    venue_address: CLEAN.venueAddress,
    suburb: CLEAN.suburb,
    tickets: [{ name: "General admission", description: "Standing room" }],
  });
}

describe("saving event text removes text-direction controls", () => {
  it("on an organiser's create: every free-text field, keeping joiners, zero-width spaces and RTL text", async () => {
    const res = await api.call(createEventDraft, { token: organiser.token, body: eventInput({ ...HOSTILE, location: PIN }) });
    expect(res.status).toBe(201);
    expectClean(res.body);
    await expectStoredClean(res.body.eventId);
    // The suburb was found once cleaned (the pin is checked against it), and the slug is the clean title's.
    expect(res.body.location).toMatchObject({ source: "manual_pin" });
    expect(res.body.slug).toBe("neon-static-gnp-exe");
  });

  it("on an organiser's edit", async () => {
    const created = await api.call(createEventDraft, { token: organiser.token, body: eventInput({ location: PIN }) });
    const res = await api.call(updateEventDraft, {
      token: organiser.token,
      params: { eventId: created.body.eventId },
      body: eventInput({ ...HOSTILE, location: PIN }),
      method: "PATCH",
    });
    expect(res.status).toBe(200);
    expectClean(res.body);
    await expectStoredClean(created.body.eventId);
  });

  it("another organiser's event is still a 404, and nothing is written", async () => {
    const created = await api.call(createEventDraft, { token: organiser.token, body: eventInput({ location: PIN }) });
    const other = await approvedOrganiser(api, admin, { displayName: "Other Collective", contactEmail: "other@static.example" });
    const res = await api.call(updateEventDraft, {
      token: other.token,
      params: { eventId: created.body.eventId },
      body: eventInput({ ...HOSTILE, location: PIN }),
      method: "PATCH",
    });
    expect(res.status).toBe(404);
    expect((await stored(created.body.eventId)).title).toBe("Neon Static");
  });

  it("signed out is still a 401", async () => {
    const res = await api.call(createEventDraft, { body: eventInput(HOSTILE) });
    expect(res.status).toBe(401);
  });

  it("a field of nothing but controls is blank: the usual required errors, nothing saved", async () => {
    const res = await api.call(createEventDraft, {
      token: organiser.token,
      body: eventInput({
        title: ALL_CONTROLS,
        description: ` ${RLO}${PDF} `,
        venueName: LRM,
        venueAddress: RLM,
        suburb: ALM,
        ticketTypes: [{ id: "ga", name: `${RLI}${PDI}`, priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 }],
      }),
    });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toMatchObject({
      title: "This field is required.",
      description: "This field is required.",
      venueName: "This field is required.",
      venueAddress: "This field is required.",
      suburb: "This field is required.",
      "ticketTypes[0].name": "Enter a ticket name.",
    });
    const [{ count }] = await api.db.query<{ count: number }>(`select count(*)::int as count from public.events`);
    expect(count).toBe(0);
  });

  it("a ticket description of nothing but controls is no description", async () => {
    const res = await api.call(createEventDraft, {
      token: organiser.token,
      body: eventInput({
        location: PIN,
        ticketTypes: [{ id: "ga", name: "GA", description: `${RLO}${PDF}`, priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 }],
      }),
    });
    expect(res.status).toBe(201);
    expect(res.body.ticketTypes[0]).not.toHaveProperty("description");
    expect((await stored(res.body.eventId)).tickets).toEqual([{ name: "GA", description: null }]);
  });

  it("lengths are counted without the controls", async () => {
    const res = await api.call(createEventDraft, {
      token: organiser.token,
      body: eventInput({ location: PIN, title: `${"a".repeat(150)}${RLO.repeat(20)}` }),
    });
    expect(res.status).toBe(201);
    expect(res.body.title).toBe("a".repeat(150));
  });

  it("on an admin's create and edit (the moderation log records the clean text)", async () => {
    const created = await api.call(adminCreateEvent, {
      token: admin.token,
      body: { ...eventInput({ ...HOSTILE, location: PIN }), organiserId: organiser.organiserId },
    });
    expect(created.status).toBe(201);
    expectClean(created.body);
    await expectStoredClean(created.body.eventId);

    const event = created.body as AdminEventRecord;
    const res = await api.call(adminUpdateEvent, {
      token: admin.token,
      params: { eventId: event.eventId },
      body: {
        ...eventInput({ location: PIN }),
        title: `Neon Static: ${RLO}Encore${PDF}`,
        ticketTypes: event.ticketTypes,
        ticketingMode: event.ticketingMode,
        externalTicketUrl: null,
        externalFree: event.externalFree,
        expectedUpdatedAt: event.updatedAt,
      },
      method: "PATCH",
    });
    expect(res.status).toBe(200);
    expect(res.body.title).toBe("Neon Static: Encore");
    expect((await stored(event.eventId)).title).toBe("Neon Static: Encore");
    expect(res.body.moderationLog.at(-1).changes.title).toEqual({ old: CLEAN.title, new: "Neon Static: Encore" });
  });
});

describe("reading event text saved before removes text-direction controls", () => {
  /** A published event, then its text set straight in the database as an older version of the API would have saved it. */
  async function legacyEvent() {
    const event = await publishedEvent(api, organiser, admin);
    await api.db.query(
      `update public.events set title = $2, description = $3, venue_name = $4, venue_address = $5, suburb = $6 where id = $1`,
      [event.eventId, HOSTILE.title, HOSTILE.description, HOSTILE.venueName, HOSTILE.venueAddress, HOSTILE.suburb],
    );
    await api.db.query(`update public.ticket_types set name = $2, description = $3 where event_id = $1`, [
      event.eventId,
      HOSTILE.ticketTypes[0].name,
      HOSTILE.ticketTypes[0].description,
    ]);
    await api.db.query(`update public.organisers set display_name = $2, description = $3 where id = $1`, [
      organiser.organiserId,
      `Static ${RLO}Collective${PDF}`,
      `${RLI}Warehouse gigs${PDI} in ${RLO}Collingwood${PDF}.`,
    ]);
    return event;
  }

  it("on the public event page, the public list and the organiser's profile", async () => {
    const event = await legacyEvent();

    const page = await api.call(getPublicEventBySlug, { params: { slug: event.slug } });
    expect(page.status).toBe(200);
    expectClean(page.body);
    expect(page.body.organiserName).toBe("Static Collective");
    expect(page.body.organiserBio).toBe("Warehouse gigs in Collingwood.");

    const list = await api.call(listPublicEvents);
    expect(list.status).toBe(200);
    expectClean(list.body.items[0]);

    const profile = await api.call(getPublicOrganiserProfile, { params: { organiserId: organiser.organiserId } });
    expect(profile.status).toBe(200);
    expect(profile.body.displayName).toBe("Static Collective");
    expect(profile.body.description).toBe("Warehouse gigs in Collingwood.");
    expectClean(profile.body.upcomingEvents[0]);

    // Nothing in any of them.
    expect(JSON.stringify([page.body, list.body, profile.body])).not.toMatch(/[؜‎‏‪-‮⁦-⁩]/u);
  });

  it("in the organiser's and the admin's views, while the stored text is left as it was", async () => {
    const event = await legacyEvent();
    const own = await api.call(getMyEvent, { token: organiser.token, params: { eventId: event.eventId } });
    expectClean(own.body);
    const adminView = await api.call(adminGetEvent, { token: admin.token, params: { eventId: event.eventId } });
    expectClean(adminView.body);
    // No data migration: the row keeps what was saved until it's next edited.
    expect((await stored(event.eventId)).title).toBe(HOSTILE.title);
  });
});
