import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pgErrorCode } from "@/lib/server/db";
import { adminApproveOrganiser, adminSuspendOrganiser } from "@/lib/server/handlers/admin";
import { adminCreateOrganiser } from "@/lib/server/handlers/admin-authoring";
import { findEventById } from "@/lib/server/handlers/event-queries";
import { followOrganiser, listMyFollowing } from "@/lib/server/handlers/follows";
import { applyAsOrganiser } from "@/lib/server/handlers/organisers";
import { getPublicEventBySlug } from "@/lib/server/handlers/public-events";
import { getPublicOrganiserProfile } from "@/lib/server/handlers/public-organisers";
import { buildHolderMessageEmail } from "@/lib/server/holder-message-email";
import { resetOrganiserSlugWarning } from "@/lib/server/organiser-slug";
import { findPublicOrganiserShare } from "@/lib/server/share-metadata";
import { readSitemapEntries } from "@/lib/server/sitemap";
import { ticketDetails } from "@/lib/server/ticket-email";
import { SITE_URL, TestApi } from "./helpers/api";
import { application, approvedOrganiser, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// Organisers' page addresses (supabase/migrations/20261231000700_organiser_slugs.sql; docs/architecture.md,
// "Organiser addresses"). The file starts on a database without the migration, as the live site may be when the code
// deploys: everything works by id. Then the migration runs under the same app: the backfill, and from then on every
// approval gets an address. The tests run in order.

const MIGRATION = "20261231000700_organiser_slugs.sql";

let api: TestApi;
let applyMissing: () => Promise<void>;
let url: string | undefined;
let admin: { token: string; userId: string };
/** Approved through the API before the migration. */
let early: { token: string; userId: string; organiserId: string };

/** Organisers as they might be on the live site before the migration: inserted as stored, oldest first. */
const LEGACY = [
  { name: "M.Kay Presents", status: "approved", slug: "mkay-presents" },
  { name: "M.Kay Presents", status: "approved", slug: "mkay-presents-2" },
  { name: "Sheltüh Nights", status: "approved", slug: "sheltuh-nights" },
  { name: "Café Ørsted & Straße", status: "approved", slug: "cafe-orsted-and-strasse" },
  { name: "  Zoë’s  “Late” Show!! ", status: "approved", slug: "zoes-late-show" },
  { name: "🎉🎉", status: "approved", slug: "host" },
  { name: "東京", status: "approved", slug: "host-2" },
  { name: "Apply", status: "approved", slug: "apply-2" },
  { name: "0b6f4a52-3c1d-4e8f-9a7b-1c2d3e4f5a6b", status: "approved", slug: "0b6f4a52-3c1d-4e8f-9a7b-1c2d3e4f5a6b-2" },
  {
    name: "The Extraordinarily Long Name Of A Collective That Runs Warehouse Parties Every Weekend",
    status: "approved",
    slug: "the-extraordinarily-long-name-of-a-collective-that-runs",
  },
  { name: "Pending Pat", status: "pending", slug: null },
  { name: "Rejected Rita", status: "rejected", slug: null },
] as const;

const legacyIds: string[] = [];

beforeAll(async () => {
  const testDb = await createTestDb({ without: MIGRATION });
  applyMissing = testDb.applyMissing;
  url = testDb.url;
  api = new TestApi(testDb.db);
  admin = await signUpAdmin(api);
  early = await approvedOrganiser(api, admin, { displayName: "Early Birds" });
  for (const [i, organiser] of LEGACY.entries()) {
    const [row] = await api.db.query<{ id: string }>(
      `insert into public.organisers (display_name, contact_email, description, categories, status, created_at, updated_at)
       values ($1, 'legacy@example.com', '', '{live-music}', $2::public.organiser_status,
               timestamptz '2026-11-01' + make_interval(days => $3), timestamptz '2026-12-01' + make_interval(days => $3))
       returning id`,
      [organiser.name, organiser.status, i],
    );
    legacyIds.push(row.id);
  }
});

const profile = (organiserId: string) => api.call(getPublicOrganiserProfile, { params: { organiserId } });
const slugOf = async (organiserId: string) =>
  (await api.db.query<{ slug: string | null }>(`select slug from public.organisers where id = $1`, [organiserId]))[0].slug;

describe("before the migration", () => {
  it("pages, the API and the sitemap work by id; an address finds nothing, never an error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    resetOrganiserSlugWarning();
    try {
      const byId = await profile(early.organiserId);
      expect(byId.status).toBe(200);
      expect(byId.body.slug).toBeUndefined();
      expect((await profile("early-birds")).status).toBe(404);
      expect(await findPublicOrganiserShare(api.db, "early-birds")).toBeNull();
      expect((await findPublicOrganiserShare(api.db, early.organiserId))?.slug).toBeUndefined();
      // Said once per process, not per request.
      expect((await profile("early-birds")).status).toBe(404);
      expect(warn).toHaveBeenCalledTimes(1);

      const event = await publishedEvent(api, early, admin, { title: "Before Addresses" });
      const page = await api.call(getPublicEventBySlug, { params: { slug: event.slug } });
      expect(page.status).toBe(200);
      expect(page.body.organiserSlug).toBeUndefined();
      expect((await findEventById(api.db, event.eventId))?.organiserSlug).toBeUndefined();

      const keys = (await readSitemapEntries(api.db)).organisers.map((o) => o.key);
      expect(keys).toContain(early.organiserId);
      expect(keys.every((key) => /^[0-9a-f-]{36}$/.test(key))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });
});

describe("the migration's backfill", () => {
  let updatedBefore: Map<string, string>;

  it("leaves every row's updated_at as it was", async () => {
    const rows = await api.db.query<{ id: string; updated_at: string }>(`select id, updated_at::text from public.organisers`);
    updatedBefore = new Map(rows.map((r) => [r.id, r.updated_at]));
    await applyMissing();
    const after = await api.db.query<{ id: string; updated_at: string }>(`select id, updated_at::text from public.organisers`);
    expect(new Map(after.map((r) => [r.id, r.updated_at]))).toEqual(updatedBefore);
  });

  it("gives each approved organiser an address from their name, oldest first, -2 and on for a taken one; none to anyone else", async () => {
    for (const [i, organiser] of LEGACY.entries()) {
      expect(await slugOf(legacyIds[i]), organiser.name).toBe(organiser.slug);
    }
    expect(await slugOf(early.organiserId)).toBe("early-birds");
  });

  it("the same running app picks it up: the profile, the event, the sitemap and the follow list carry the address", async () => {
    const byId = await profile(early.organiserId);
    expect(byId.body.slug).toBe("early-birds");
    const bySlug = await profile("early-birds");
    expect(bySlug.status).toBe(200);
    expect(bySlug.body).toEqual(byId.body);

    const event = await publishedEvent(api, early, admin, { title: "After Addresses" });
    expect((await api.call(getPublicEventBySlug, { params: { slug: event.slug } })).body.organiserSlug).toBe("early-birds");

    const keys = (await readSitemapEntries(api.db)).organisers.map((o) => o.key);
    expect(keys).toEqual(expect.arrayContaining(["early-birds", "mkay-presents", "mkay-presents-2", "sheltuh-nights"]));
    expect(keys).not.toContain(early.organiserId);
    expect(keys.some((key) => key.startsWith("pending") || key.startsWith("rejected"))).toBe(false);

    const fan = await api.signUp();
    expect((await api.call(followOrganiser, { token: fan.token, params: { organiserId: early.organiserId }, body: {} })).status).toBe(201);
    expect((await api.call(listMyFollowing, { token: fan.token })).body.items).toEqual([
      expect.objectContaining({ organiserId: early.organiserId, slug: "early-birds" }),
    ]);
  });
});

describe("once applied", () => {
  it("an applicant has no address until approved; approval takes it from the name they have then", async () => {
    const user = await api.signUp();
    const applied = await api.call(applyAsOrganiser, { token: user.token, body: { ...application, displayName: "First Name Co" } });
    const organiserId = applied.body.organiserId as string;
    expect(applied.body.slug).toBeUndefined();
    expect(await slugOf(organiserId)).toBeNull();
    // As a rejected applicant's resubmission could: the name changes before anyone approves it.
    await api.db.query(`update public.organisers set display_name = 'Second Name Co' where id = $1`, [organiserId]);
    const approved = await api.call(adminApproveOrganiser, { token: admin.token, params: { organiserId }, method: "POST" });
    expect(approved.body.slug).toBe("second-name-co");
  });

  it("an admin-created organiser has one at once; a third of the same name gets -3", async () => {
    const res = await api.call(adminCreateOrganiser, {
      token: admin.token,
      body: { ...application, displayName: "M.Kay Presents", contactEmail: "mkay@example.com" },
    });
    expect(res.status).toBe(201);
    expect(res.body.slug).toBe("mkay-presents-3");
  });

  it("is set once: a later name change, a takedown and reinstatement keep it; changing or clearing it is refused", async () => {
    const organiser = await approvedOrganiser(api, admin, { displayName: "Stable Sounds" });
    expect(await slugOf(organiser.organiserId)).toBe("stable-sounds");
    await api.db.query(`update public.organisers set display_name = 'Renamed Sounds' where id = $1`, [organiser.organiserId]);
    expect(await slugOf(organiser.organiserId)).toBe("stable-sounds");

    const suspended = await api.call(adminSuspendOrganiser, {
      token: admin.token,
      params: { organiserId: organiser.organiserId },
      method: "POST",
      body: { reason: "Test." },
    });
    expect(suspended.status).toBe(200);
    // Taken down: the address shows nothing, as the id doesn't.
    expect((await profile("stable-sounds")).status).toBe(404);
    await api.db.query(`update public.organisers set status = 'approved' where id = $1`, [organiser.organiserId]);
    expect(await slugOf(organiser.organiserId)).toBe("stable-sounds");
    expect((await profile("stable-sounds")).status).toBe(200);

    for (const value of ["other-sounds", null]) {
      const err = await api.db
        .query(`update public.organisers set slug = $2 where id = $1`, [organiser.organiserId, value])
        .catch((e: unknown) => e);
      expect(pgErrorCode(err), String(value)).toBe("23514");
    }
  });

  it("the database refuses a duplicate, a malformed one, a uuid-shaped one, a reserved one, and an approved organiser without one", async () => {
    const insert = (slug: string | null, status = "pending") =>
      api.db
        .query(
          `insert into public.organisers (display_name, contact_email, description, categories, status, slug)
           values ('Direct', 'direct@example.com', '', '{live-music}', $2::public.organiser_status, $1)`,
          [slug, status],
        )
        .then(() => "inserted", (e: unknown) => pgErrorCode(e));
    expect(await insert("early-birds")).toBe("23505");
    for (const bad of ["Upper", "a--b", "-a", "a-", "a b", "ü", "a".repeat(81), "0b6f4a52-3c1d-4e8f-9a7b-1c2d3e4f5a6b", "apply", "join", "submit", "me"]) {
      expect(await insert(bad), bad).toBe("23514");
    }
    // A slug-less approved row is given one by the trigger, so the check never fires from the app.
    expect(await insert(null, "approved")).toBe("inserted");
    expect(await api.db.query(`select slug from public.organisers where display_name = 'Direct'`)).toEqual([{ slug: "direct" }]);
    // The check itself: with the trigger off, an approved row without one is refused.
    await api.db.query(`alter table public.organisers disable trigger organisers_assign_slug`);
    try {
      expect(await insert(null, "approved")).toBe("23514");
    } finally {
      await api.db.query(`alter table public.organisers enable trigger organisers_assign_slug`);
    }
  });

  it("the links in emails use the address: ticket details, the follower email, the holder message", async () => {
    const host = await approvedOrganiser(api, admin, { displayName: "Mail Room" });
    const other = await approvedOrganiser(api, admin, { displayName: "Next Door" });
    const fan = await api.signUp();
    for (const organiserId of [other.organiserId, host.organiserId]) {
      const res = await api.call(followOrganiser, { token: fan.token, params: { organiserId }, body: { notifyNewEvents: true } });
      expect(res.status).toBe(201);
    }
    api.sendEmail.mockClear();
    const event = await publishedEvent(api, host, admin, { title: "Mail Night" });
    await api.runDeferred();
    const [follower] = api.sendEmail.mock.calls.map(([m]) => m).filter((m) => m.to === fan.email);
    expect(follower.html).toContain(`href="${SITE_URL}/organisers/mail-room"`);
    expect(follower.html).toContain(`href="${SITE_URL}/organisers/next-door"`);
    expect(`${follower.html}${follower.text}`).not.toContain(`/organisers/${host.organiserId}`);

    const record = (await findEventById(api.db, event.eventId))!;
    expect(record.organiserSlug).toBe("mail-room");
    expect(ticketDetails(record, SITE_URL).text.join("\n")).toContain(`${SITE_URL}/organisers/mail-room`);

    const message = buildHolderMessageEmail({
      to: fan.email,
      messageId: crypto.randomUUID(),
      eventTitle: record.title,
      organiserName: "Mail Room",
      organiserId: host.organiserId,
      organiserSlug: record.organiserSlug,
      subject: "Doors",
      body: "Doors at 7.",
      siteUrl: SITE_URL,
      stopToken: "t".repeat(43),
    });
    expect(message.html).toContain(`href="${SITE_URL}/organisers/mail-room"`);
  });
});

// Two sessions at once: only a real server (PGlite is one connection). Run with TEST_DATABASE_URL.
describe.skipIf(!process.env.TEST_DATABASE_URL)("approvals at once (real Postgres only)", () => {
  const sessions: postgres.Sql[] = [];
  afterAll(async () => {
    await Promise.all(sessions.map((s) => s.end()));
  });

  it("two organisers of one name approved at the same moment get different addresses; the second waits for the first", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const user = await api.signUp();
      const applied = await api.call(applyAsOrganiser, { token: user.token, body: { ...application, displayName: "Twin Peaks" } });
      ids.push(applied.body.organiserId as string);
    }
    const [one, two] = [0, 1].map(() => postgres(url as string, { max: 1, onnotice: () => {} }));
    sessions.push(one, two);
    const approve = (conn: postgres.Sql, id: string) =>
      conn.unsafe(`update public.organisers set status = 'approved' where id = $1 returning slug`, [id]);
    await one.unsafe("begin");
    const [first] = await approve(one, ids[0]);
    expect(first.slug).toBe("twin-peaks");
    // The second approval blocks on the first's lock rather than picking the same address.
    const [{ pid }] = await two.unsafe("select pg_backend_pid() as pid");
    const pending = approve(two, ids[1]).execute();
    for (let i = 0; ; i++) {
      const [row] = await api.db.query<{ wait_event_type: string | null }>(`select wait_event_type from pg_stat_activity where pid = $1`, [pid]);
      if (row?.wait_event_type === "Lock") break;
      if (i > 200) throw new Error("never blocked");
      await new Promise((r) => setTimeout(r, 25));
    }
    await one.unsafe("commit");
    const [second] = await pending;
    expect(second.slug).toBe("twin-peaks-2");
  });
});
