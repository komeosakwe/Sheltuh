import postgres from "postgres";
import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_REPORT_REASONS } from "@/lib/api/types";
import { MEMBER_INTERESTS } from "@/lib/member-profile-extras";
import { createBlock } from "@/lib/server/handlers/blocks";
import { adminGetMemberProfile, adminRemoveProfileContent, getMemberProfile } from "@/lib/server/handlers/member-profiles";
import {
  deleteMyCover,
  getMemberCover,
  getMyCover,
  MEMBER_COVER_UPLOAD_RATE_LIMIT,
  putMyCover,
} from "@/lib/server/handlers/profile-covers";
import { deleteMyProfile, getMyProfile, patchMyProfile, putMyProfile } from "@/lib/server/handlers/profiles";
import {
  adminGetReport,
  adminGetReportCover,
  adminListReports,
  adminResolveReport,
  createReport,
  REPORT_RATE_LIMIT,
} from "@/lib/server/handlers/reports";
import {
  encodeMemberCover,
  MAX_MEMBER_COVER_BYTES,
  MAX_MEMBER_COVER_SMALL_BYTES,
  MEMBER_COVER_SIZE,
  MEMBER_COVER_SMALL_SIZE,
} from "@/lib/server/member-cover";
import { MAX_COVER_UPLOAD_BYTES } from "@/lib/server/organiser-cover";
import { runHandler, type Handler } from "@/lib/server/route";
import type { EventRecord } from "@/lib/server/types";
import { SITE_URL, TestApi } from "./helpers/api";
import { approvedOrganiser, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { CAMERA_MAKE, jpegWithGps, webpChunks } from "./helpers/images";
import { member, suspend, type Member } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";

// Profile covers, interests and links, and event reports: docs/architecture.md,
// "Covers, links and interests", "Event reports";
// supabase/migrations/20261229000500_profile_extras_event_reports.sql.

let api: TestApi;
/** Set on a real Postgres (TEST_DATABASE_URL): the races that need two connections. */
let serverUrl: string | undefined;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };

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
});

type Person = Member & { profileId: string };

async function person(displayName = "Ada", visible = true): Promise<Person> {
  const m = await member(api, { displayName });
  const [row] = await api.db.query<{ public_id: string }>(
    `update public.profiles set profile_visible = $2 where user_id = $1 returning public_id`,
    [m.userId, visible],
  );
  return { ...m, profileId: row.public_id };
}

const patch = (m: { token: string }, body: Record<string, unknown>) =>
  api.call(patchMyProfile, { token: m.token, method: "PATCH", body });
const own = async (m: { token: string }) => (await api.call(getMyProfile, { token: m.token })).body;
const view = (viewer: { token: string }, p: { profileId: string }) =>
  api.call(getMemberProfile, { token: viewer.token, params: { profileId: p.profileId } });

/** Runs a handler and returns the raw Response (for image bodies). */
function raw<P extends Record<string, string>>(
  handler: Handler<P>,
  token: string | undefined,
  params: P,
  init: { method?: string; body?: Uint8Array; query?: string; headers?: Record<string, string> } = {},
) {
  const req = new Request(`${SITE_URL}/api/test${init.query ?? ""}`, {
    method: init.method ?? "GET",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...init.headers },
    // A copy into a plain ArrayBuffer-backed array (a Buffer's backing store isn't a BodyInit).
    body: init.body ? new Uint8Array(init.body) : undefined,
  });
  return runHandler(handler, req, params, api.deps);
}
const upload = (token: string | undefined, body: Uint8Array) => raw(putMyCover, token, {}, { method: "PUT", body });
const cover = (viewer: { token: string }, p: { profileId: string }, query = "", headers = {}) =>
  raw(getMemberCover, viewer.token, { profileId: p.profileId }, { query, headers });
const photo = (colour = "#2244aa") => sharp({ create: { width: 900, height: 900, channels: 3, background: colour } }).jpeg().toBuffer();
const rowsOf = async (table: string) => (await api.db.query<{ n: number }>(`select count(*)::int as n from ${table}`))[0].n;

// ---------------------------------------------------------------------------

describe("interests", () => {
  it("nobody has any to start with; set, replaced and cleared; shown on the caller's own and others' views", async () => {
    const m = await person();
    const viewer = await person("Viewer");
    expect(await own(m)).toMatchObject({ interests: [], links: [], hasCover: false });
    const res = await patch(m, { interests: ["live-music", "art", "live-music"] });
    expect(res.status).toBe(200);
    expect(res.body.interests).toEqual(["live-music", "art"]);
    expect((await view(viewer, m)).body.interests).toEqual(["live-music", "art"]);
    // Other fields leave them alone, and they leave other fields alone.
    expect((await patch(m, { bio: "Hi" })).body).toMatchObject({ bio: "Hi", interests: ["live-music", "art"] });
    expect((await patch(m, { interests: ["film"] })).body).toMatchObject({ bio: "Hi", interests: ["film"] });
    expect((await patch(m, { interests: null })).body.interests).toEqual([]);
  });

  it("takes every one on the list, 5 at a time, and nothing else", async () => {
    const m = await person();
    const ids = MEMBER_INTERESTS.map((i) => i.id);
    expect(MEMBER_INTERESTS.map((i) => i.label)).toEqual([
      "Live music", "Art", "Pop-ups", "Fashion", "Film", "Food & drink", "Markets", "Clubs", "Theatre", "Workshops",
    ]);
    expect((await patch(m, { interests: ids.slice(0, 5) })).status).toBe(200);
    expect((await patch(m, { interests: ids.slice(5) })).status).toBe(200);
    for (const bad of [ids.slice(0, 6), ["Live music"], ["golf"], "art", [1], [null]]) {
      const res = await patch(m, { interests: bad });
      expect([res.status, Object.keys(res.body.fieldErrors)]).toEqual([400, ["interests"]]);
    }
    expect((await own(m)).interests).toEqual(ids.slice(5));
    // The database refuses the same.
    for (const bad of [`array['golf']`, `array['art','art']`, `array['art',null]`, `array['${ids.slice(0, 6).join("','")}']`]) {
      await expect(
        api.db.query(`update private.profile_extras set interests = ${bad}::text[] where user_id = $1`, [m.userId]),
      ).rejects.toMatchObject({ code: "23514" });
    }
  });
});

describe("links", () => {
  it("Spotify: a link on open.spotify.com only, stored as its path and rebuilt by the server", async () => {
    const m = await person();
    const res = await patch(m, { spotifyPath: "https://open.spotify.com/user/alexchen?si=tracking" });
    expect(res.body).toMatchObject({ spotifyPath: "user/alexchen", spotifyUrl: "https://open.spotify.com/user/alexchen" });
    expect((await patch(m, { spotifyPath: "open.spotify.com/user/alex.2" })).body.spotifyPath).toBe("user/alex.2");
    for (const bad of [
      "https://open.spotify.com.evil.example/user/alexchen",
      "https://evil.example/open.spotify.com/user/alexchen",
      "https://open.spotify.com@evil.example/user/alexchen",
      "javascript:alert(1)",
      "https://open.spotify.com/user/<script>",
      "user/a/../../b",
      7,
    ]) {
      const bads = await patch(m, { spotifyPath: bad });
      expect([bad, bads.status, Object.keys(bads.body.fieldErrors ?? {})]).toEqual([bad, 400, ["spotifyPath"]]);
    }
    const cleared = (await patch(m, { spotifyPath: "" })).body;
    expect(cleared).not.toHaveProperty("spotifyPath");
    expect(cleared).not.toHaveProperty("spotifyUrl");
  });

  it("others: up to 3 https links, labelled with the site's own name", async () => {
    const m = await person();
    const viewer = await person("Viewer");
    const res = await patch(m, { links: ["example.com/alex", " https://www.Bandcamp.com/x?y=1 ", "", ] });
    expect(res.status).toBe(200);
    const expected = [
      { url: "https://example.com/alex", label: "example.com" },
      { url: "https://www.bandcamp.com/x?y=1", label: "bandcamp.com" },
    ];
    expect(res.body.links).toEqual(expected);
    expect((await view(viewer, m)).body.links).toEqual(expected);
    // A lookalike letter shows as what it is, and a repeat counts once.
    expect((await patch(m, { links: ["https://аpple.com/", "https://аpple.com"] })).body.links).toEqual([
      { url: "https://xn--pple-43d.com/", label: "xn--pple-43d.com" },
    ]);
    expect((await patch(m, { links: [] })).body.links).toEqual([]);
  });

  it.each([
    "http://example.com",
    "javascript:alert(1)",
    "javascript://example.com/%0aalert(1)",
    "data:text/html,<script>alert(1)</script>",
    "ftp://example.com/x",
    "https://user:pass@example.com",
    "https://example.com:8443/",
    "https://127.0.0.1/",
    "https://0x7f.1/",
    "https://localhost/",
    "https://intranet/",
    "https://[::1]/",
    "https://bit.ly/abc",
    "https://exa mple.com",
    "https://example.com\\@evil.example",
    `https://example.com/${"a".repeat(300)}`,
    `example.com/${"é".repeat(150)}`,
    "<b>hi</b>",
    42,
  ])("refuses %j, on its own position", async (bad) => {
    const m = await person();
    const res = await patch(m, { links: ["https://example.com", bad] });
    expect([res.status, Object.keys(res.body.fieldErrors ?? {})]).toEqual([400, ["links.1"]]);
    expect((await own(m)).links).toEqual([]);
  });

  it("refuses a fourth, and anything but a list; the database refuses what the API would", async () => {
    const m = await person();
    for (const bad of [["a.com", "b.com", "c.com", "d.com"], "https://example.com", {}]) {
      const res = await patch(m, { links: bad });
      expect([res.status, Object.keys(res.body.fieldErrors)]).toEqual([400, ["links"]]);
    }
    await patch(m, { interests: ["art"] });
    for (const bad of [["http://example.com"], ["https://a.com/", "https://a.com/"], [`https://a.com/${"x".repeat(300)}`]]) {
      await expect(
        api.db.query(`update private.profile_extras set links = $2::text[] where user_id = $1`, [m.userId, bad]),
      ).rejects.toMatchObject({ code: "23514" });
    }
  });

  it("a bad field changes nothing; suspended 403, no profile 404, unconfirmed 403", async () => {
    const m = await person();
    expect((await patch(m, { displayName: "New name", links: ["nope"] })).status).toBe(400);
    expect((await own(m)).displayName).toBe("Ada");
    await suspend(api, m);
    expect((await patch(m, { interests: ["art"] })).status).toBe(403);
    expect((await patch(await member(api, { profile: false }), { interests: ["art"] })).status).toBe(404);
    expect((await patch(await member(api, { emailVerified: false }), { interests: ["art"] })).status).toBe(403);
    expect(await rowsOf("private.profile_extras")).toBe(0);
  });
});

describe("cover", () => {
  it("is re-encoded, cropped to the banner in two sizes with no metadata, replaced and removed", async () => {
    const m = await person();
    const viewer = await person("Viewer");
    const res = await upload(m.token, await jpegWithGps());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.hasCover).toBe(true);
    expect(body.coverUrl).toMatch(new RegExp(`^/api/profiles/${m.profileId}/cover\\?v=\\d+$`));
    expect(body.coverSmallUrl).toMatch(/\/cover\?size=small&v=\d+$/);
    expect((await view(viewer, m)).body).toMatchObject({ hasCover: true, coverUrl: body.coverUrl, coverSmallUrl: body.coverSmallUrl });

    for (const [query, size] of [["", MEMBER_COVER_SIZE], ["?size=small", MEMBER_COVER_SMALL_SIZE]] as const) {
      const got = await cover(viewer, m, query);
      expect(got.status).toBe(200);
      expect(got.headers.get("content-type")).toBe("image/webp");
      expect(got.headers.get("cache-control")).toBe("private, no-cache");
      expect(got.headers.get("cross-origin-resource-policy")).toBe("same-origin");
      const bytes = Buffer.from(await got.arrayBuffer());
      expect(await sharp(bytes).metadata()).toMatchObject({ format: "webp", ...size });
      expect(webpChunks(bytes).filter((c) => /EXIF|XMP|ICCP/.test(c))).toEqual([]);
      expect(bytes.includes(CAMERA_MAKE)).toBe(false);
      expect((await cover(viewer, m, query, { "if-none-match": got.headers.get("etag") })).status).toBe(304);
    }
    const mine = await raw(getMyCover, m.token, {});
    expect([mine.status, mine.headers.get("cache-control")]).toEqual([200, "private, no-cache"]);

    await api.db.query(`update private.profile_covers set updated_at = now() - interval '1 minute'`);
    const before = (await own(m)).coverUrl;
    expect((await (await upload(m.token, await photo("#ff0000"))).json()).coverUrl).not.toBe(before);
    expect(await rowsOf("private.profile_covers")).toBe(1);

    for (let i = 0; i < 2; i += 1) expect((await raw(deleteMyCover, m.token, {}, { method: "DELETE" })).status).toBe(204);
    expect(await own(m)).toMatchObject({ hasCover: false });
    expect(await own(m)).not.toHaveProperty("coverUrl");
    expect((await cover(viewer, m)).status).toBe(404);
    expect((await raw(getMyCover, m.token, {})).status).toBe(404);
  });

  it("refuses what isn't a photo (400), too big (413), the unready (401, 403, 404) and too many (429)", async () => {
    const m = await person();
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`);
    const polyglot = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), svg]);
    const truncated = (await photo()).subarray(0, 300);
    for (const bad of [svg, polyglot, truncated, Buffer.from("GIF89a")]) {
      const res = await upload(m.token, bad);
      expect(res.status).toBe(400);
      expect(Object.keys((await res.json()).fieldErrors)).toEqual(["cover"]);
    }
    expect((await upload(m.token, Buffer.alloc(MAX_COVER_UPLOAD_BYTES + 1, 0xff))).status).toBe(413);
    const image = await photo();
    expect((await upload(undefined, image)).status).toBe(401);
    expect((await upload((await member(api, { emailVerified: false })).token, image)).status).toBe(403);
    expect((await upload((await member(api, { profile: false })).token, image)).status).toBe(404);
    const banned = await person();
    await suspend(api, banned);
    expect((await upload(banned.token, image)).status).toBe(403);
    expect(await rowsOf("private.profile_covers")).toBe(0);
    await api.db.query(`update private.rate_limits set hits = $2 where user_id = $1 and bucket = 'profile_cover_uploads'`, [
      m.userId,
      MEMBER_COVER_UPLOAD_RATE_LIMIT.hits,
    ]);
    expect((await upload(m.token, image)).status).toBe(429);
  });

  it("any photo fits its bounds, noise included", async () => {
    const { data, info } = await sharp({
      create: { width: 1560, height: 768, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 90 } },
    })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const noisy = await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).png().toBuffer();
    const { image, small } = await encodeMemberCover(noisy);
    expect(image.length).toBeLessThanOrEqual(MAX_MEMBER_COVER_BYTES);
    expect(small.length).toBeLessThanOrEqual(MAX_MEMBER_COVER_SMALL_BYTES);
  });

  it("is seen by whoever may see the profile, and nobody else; admins' reads are logged", async () => {
    const m = await person();
    await upload(m.token, await photo());
    const viewer = await person("Viewer");
    const missing = await (await cover(viewer, { profileId: crypto.randomUUID() })).json();
    const hiddenFrom = async (who: { token: string }) => {
      const res = await cover(who, m);
      expect([res.status, await res.json()]).toEqual([404, missing]);
    };
    expect((await cover(viewer, m)).status).toBe(200);
    expect((await raw(getMemberCover, undefined, { profileId: m.profileId })).status).toBe(401);
    expect((await cover(await member(api, { emailVerified: false }), m)).status).toBe(403);
    await hiddenFrom(await member(api, { profile: false }));
    const blocked = await person("Blocked");
    await api.call(createBlock, { token: m.token, method: "POST", body: { profileId: blocked.profileId } });
    await hiddenFrom(blocked);

    await patch(m, { profileVisible: false });
    await hiddenFrom(viewer);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    expect((await cover(admin, m)).status).toBe(200);
    expect(info).toHaveBeenCalledWith(expect.stringContaining(`the cover of member profile ${m.profileId}`));
    info.mockRestore();
    await patch(m, { profileVisible: true });
    await suspend(api, m);
    await hiddenFrom(viewer);
    // They can still take it down.
    expect((await raw(deleteMyCover, m.token, {}, { method: "DELETE" })).status).toBe(204);
  });
});

describe("deletion", () => {
  it("deleting the profile, or the account, deletes the cover, interests and links", async () => {
    const people = [await person("A"), await person("B")];
    for (const p of people) {
      await upload(p.token, await photo());
      await patch(p, { interests: ["art"], links: ["example.com"], spotifyPath: "user/alex" });
    }
    await api.call(deleteMyProfile, { token: people[0].token, method: "DELETE" });
    expect([await rowsOf("private.profile_covers"), await rowsOf("private.profile_extras")]).toEqual([1, 1]);
    const back = await api.call(putMyProfile, {
      token: people[0].token,
      method: "PUT",
      body: { displayName: "Back", adultConfirmed: true },
    });
    expect(back.body).toMatchObject({ interests: [], links: [], hasCover: false });
    await api.db.query(`select * from private.delete_account($1)`, [people[1].userId]);
    expect([await rowsOf("private.profile_covers"), await rowsOf("private.profile_extras")]).toEqual([0, 0]);
  });
});

describe("moderation", () => {
  it("a profile report copies the cover and links, kept after they change; both can be removed, logged", async () => {
    const m = await person();
    const reporter = await person("Reporter");
    await upload(m.token, await photo());
    await patch(m, { spotifyPath: "user/alex", links: ["example.com/a"] });
    const report = await api.call(createReport, {
      token: reporter.token,
      method: "POST",
      body: { profileId: m.profileId, reason: "spam" },
    });
    expect(report.status).toBe(201);
    const { reportId } = report.body;

    const removed = await api.call(adminRemoveProfileContent, {
      token: admin.token,
      method: "POST",
      params: { profileId: m.profileId },
      body: { fields: ["cover", "links"], reason: "Advertising" },
    });
    expect(removed.status).toBe(200);
    expect(removed.body).toMatchObject({ removed: ["cover", "links"], hasCover: false, links: [] });
    expect(removed.body.moderationLog[0]).toMatchObject({ removed: ["cover", "links"], reason: "Advertising" });
    expect(await own(m)).toMatchObject({ hasCover: false, links: [] });
    expect(await own(m)).not.toHaveProperty("spotifyUrl");
    const seen = await api.call(adminGetMemberProfile, { token: admin.token, params: { profileId: m.profileId } });
    expect(seen.body.hasCover).toBe(false);

    const [listed] = (await api.call(adminListReports, { token: admin.token })).body.items;
    expect(listed).toMatchObject({
      reportId,
      targetType: "profile",
      reportedCoverUrl: `/api/admin/reports/${reportId}/cover`,
      reportedLinks: ["https://open.spotify.com/user/alex", "https://example.com/a"],
    });
    const copy = await raw(adminGetReportCover, admin.token, { reportId });
    expect([copy.status, copy.headers.get("cache-control")]).toEqual([200, "private, no-store"]);
    expect((await sharp(Buffer.from(await copy.arrayBuffer())).metadata()).width).toBe(MEMBER_COVER_SIZE.width);
    expect((await raw(adminGetReportCover, reporter.token, { reportId })).status).toBe(403);

    // The purge keeps the copy while the report has it, and takes it with the report.
    const purge = async () => {
      await api.db.query(`update private.report_photos set last_used_at = now() - interval '2 days'`);
      await api.db.query(`select private.purge_social_data()`);
      return rowsOf("private.report_photos");
    };
    expect(await purge()).toBe(1);
    await api.db.query(`update private.user_reports set status = 'dismissed', resolved_at = now() - interval '25 months'`);
    expect(await purge()).toBe(0);
  });
});

describe("event reports", () => {
  let organiser: { token: string; userId: string; organiserId: string };
  let event: EventRecord;

  beforeEach(async () => {
    organiser = await approvedOrganiser(api, admin);
    event = await publishedEvent(api, organiser, admin, {
      ticketTypes: [{ id: "free", name: "Free entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 100 }],
    });
  });

  const report = (m: { token?: string }, body: Record<string, unknown> = {}) =>
    api.call(createReport, { token: m.token, method: "POST", body: { eventId: event.eventId, reason: "scam", ...body } });
  const queue = async (status = "open") => (await api.call(adminListReports, { token: admin.token, query: { status } })).body.items;
  const resolve = (reportId: string, action: string) =>
    api.call(adminResolveReport, { token: admin.token, method: "POST", params: { reportId }, body: { action } });

  it("takes each of the Figma's reasons, into the admins' queue, without saying who reported it", async () => {
    expect(EVENT_REPORT_REASONS.map((r) => r.label)).toEqual([
      "It didn’t happen", "It wasn’t as described", "Safety concern", "Scam or fraud", "Offensive content", "Something else",
    ]);
    const reporters: Member[] = [];
    for (const { value } of EVENT_REPORT_REASONS) {
      // Signed in is enough: no profile, no confirmed email.
      const m = await member(api, { profile: false, emailVerified: false });
      reporters.push(m);
      const res = await report(m, { reason: value, details: " The venue changed and we weren’t told. " });
      expect(res.status).toBe(201);
      expect(Object.keys(res.body).sort()).toEqual(["createdAt", "reportId"]);
    }
    await api.db.query(`update public.events set title = 'Renamed since' where id = $1`, [event.eventId]);
    const items = await queue();
    expect(items.map((r: { reason: string }) => r.reason)).toEqual(EVENT_REPORT_REASONS.map((r) => r.value));
    expect(items[0]).toMatchObject({
      targetType: "event",
      eventId: event.eventId,
      eventTitle: event.title,
      details: "The venue changed and we weren’t told.",
      context: [],
    });
    for (const m of reporters) {
      expect(JSON.stringify(items)).not.toContain(m.userId);
      expect(JSON.stringify(items)).not.toContain(m.email);
    }
    // The host can't read the queue.
    expect((await api.call(adminListReports, { token: organiser.token })).status).toBe(403);
  });

  it("one open report per reporter and event: another is added to the first; a new one once it's resolved", async () => {
    const m = await member(api);
    const first = await report(m);
    const again = await report(m, { reason: "safety" });
    expect([again.status, again.body]).toEqual([200, first.body]);
    // Nothing they said is lost: the admins see both, in order, and what was said first is as it was.
    expect((await report(m, { reason: "safety", details: "A fire exit was locked." })).status).toBe(200);
    const items = await queue();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ reason: "scam" });
    expect(items[0]).not.toHaveProperty("details");
    expect(items[0].additions).toEqual([
      { reason: "safety", createdAt: expect.any(String) },
      { reason: "safety", details: "A fire exit was locked.", createdAt: expect.any(String) },
    ]);
    // Saying the same again (a double tap, a retry) adds nothing and uses no allowance.
    const hits = async () =>
      (await api.db.query<{ hits: number }>(`select hits from private.rate_limits where user_id = $1 and bucket = 'user_reports'`, [m.userId]))[0].hits;
    expect(await hits()).toBe(3);
    for (const body of [{}, { reason: "safety" }, { reason: "safety", details: "A fire exit was locked." }]) {
      expect((await report(m, body)).status).toBe(200);
    }
    expect([await hits(), await rowsOf("private.user_report_additions")]).toEqual([3, 2]);
    // Over the day's limit, it says so rather than thanking them for something it didn't keep.
    await api.db.query(`update private.rate_limits set hits = $2 where user_id = $1`, [m.userId, REPORT_RATE_LIMIT.hits]);
    expect((await report(m, { reason: "other" })).status).toBe(429);
    expect(await rowsOf("private.user_report_additions")).toBe(2);
    await api.db.query(`update private.rate_limits set hits = 1 where user_id = $1`, [m.userId]);
    expect((await report(await member(api))).status).toBe(201);
    expect((await resolve(first.body.reportId, "dismiss")).status).toBe(200);
    expect((await report(m)).status).toBe(201);
    const other = await member(api);
    const together = await Promise.all([1, 2, 3].map(() => report(other)));
    expect(together.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    // Three different ones at once: one report, and nothing lost.
    const third = await member(api);
    const reasons = ["safety", "scam", "offensive"];
    const mixed = await Promise.all(reasons.map((reason) => report(third, { reason })));
    expect(mixed.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    const theirs = (await queue()).find((r: { reportId: string }) => r.reportId === mixed[0].body.reportId);
    expect([theirs.reason, ...theirs.additions.map((a: { reason: string }) => a.reason)].sort()).toEqual([...reasons].sort());
    // They go with the report.
    await api.db.query(`update private.user_reports set status = 'dismissed', resolved_at = now() - interval '25 months'`);
    await api.db.query(`select private.purge_social_data()`);
    expect(await rowsOf("private.user_report_additions")).toBe(0);
  });

  it("400 for a member's reason, a second target or the host's own event; 401 signed out; 429 over the day's reports", async () => {
    const m = await member(api);
    expect((await report({})).status).toBe(401);
    for (const [body, field] of [
      [{ reason: "harassment" }, "reason"],
      [{ reason: undefined }, "reason"],
      [{ profileId: crypto.randomUUID() }, "eventId"],
      [{ messageId: "1" }, "eventId"],
      [{ details: "x".repeat(1001) }, "details"],
    ] as const) {
      const res = await report(m, body);
      expect([res.status, Object.keys(res.body.fieldErrors)]).toEqual([400, [field]]);
    }
    expect((await report(organiser)).status).toBe(400);
    // An event's reason isn't a member report's.
    const wrong = await api.call(createReport, {
      token: m.token,
      method: "POST",
      body: { profileId: crypto.randomUUID(), reason: "scam" },
    });
    expect(Object.keys(wrong.body.fieldErrors)).toEqual(["reason"]);
    await api.db.query(
      `insert into private.rate_limits (user_id, bucket, window_started_at, hits) values ($1, 'user_reports', now(), $2)`,
      [m.userId, REPORT_RATE_LIMIT.hits],
    );
    expect((await report(m)).status).toBe(429);
    expect(await queue()).toEqual([]);
  });

  it("an event off the site is the unknown one's 404, except to someone with a ticket or a refund for it", async () => {
    const [holder, refunded, stranger] = [await member(api), await member(api), await member(api)];
    await insertOrder(api, event, holder.email);
    const refund = await insertOrder(api, event, refunded.email);
    await api.db.query(`update public.orders set status = 'refunded' where id = $1`, [refund]);
    await api.db.query(`update public.events set status = 'draft' where id = $1`, [event.eventId]);
    const unknown = await report(stranger, { eventId: crypto.randomUUID() });
    const res = await report(stranger);
    expect([res.status, res.body]).toEqual([404, unknown.body]);
    expect((await report(stranger, { eventId: "nope" })).status).toBe(404);
    // The holder's address, unconfirmed: proves nothing.
    const claims = api.tokenFor({ userId: stranger.userId, email: holder.email, emailVerified: false, isAdmin: false });
    expect((await report({ token: claims })).status).toBe(404);
    expect((await report(holder)).status).toBe(201);
    expect((await report(refunded)).status).toBe(201);
  });

  it("is dismissed or closed as dealt with, and never suspends anyone; a member's report is never 'dealt with'", async () => {
    const m = await person();
    const { reportId } = (await report(m)).body;
    const suspended = await resolve(reportId, "suspend");
    expect([suspended.status, Object.keys(suspended.body.fieldErrors)]).toEqual([400, ["action"]]);
    const done = await resolve(reportId, "action");
    expect([done.status, done.body.status]).toEqual([200, "actioned"]);
    expect((await resolve(reportId, "dismiss")).status).toBe(409);
    expect(await rowsOf("private.social_suspensions")).toBe(0);

    const reporter = await person("Reporter");
    const about = await api.call(createReport, {
      token: reporter.token,
      method: "POST",
      body: { profileId: m.profileId, reason: "spam" },
    });
    expect((await resolve(about.body.reportId, "action")).status).toBe(400);
    expect((await resolve(about.body.reportId, "suspend")).status).toBe(200);
    expect(await rowsOf("private.social_suspensions")).toBe(1);
  });

  describe("closing a report something was added to", () => {
    const close = (reportId: string, body: Record<string, unknown>) =>
      api.call(adminResolveReport, { token: admin.token, method: "POST", params: { reportId }, body });
    const one = (reportId: string, token = admin.token) => api.call(adminGetReport, { token, params: { reportId } });

    it("stays open (409 report_changed) until the admin has seen everything; a client that doesn't say how many closes it", async () => {
      const m = await member(api);
      const { reportId } = (await report(m)).body;
      await report(m, { reason: "safety", details: "A fire exit was locked." });
      const refused = await close(reportId, { action: "action", note: "Done", additionsSeen: 0 });
      expect([refused.status, refused.body.code]).toEqual([409, "report_changed"]);
      const now = await one(reportId);
      expect([now.status, now.headers.get("cache-control")]).toEqual([200, "private, no-store"]);
      expect(now.body).toMatchObject({ reportId, status: "open", additions: [{ reason: "safety", details: "A fire exit was locked." }] });
      expect(now.body).not.toHaveProperty("resolutionNote");
      expect(now.body).toEqual((await queue())[0]);
      expect((await close(reportId, { action: "action", additionsSeen: 1 })).status).toBe(200);
      // Closed already is the plain 409, whatever it says it saw.
      const again = await close(reportId, { action: "dismiss", additionsSeen: 0 });
      expect([again.status, again.body.code]).toEqual([409, undefined]);

      const next = (await report(m)).body.reportId;
      await report(m, { reason: "safety" });
      expect((await close(next, { action: "dismiss" })).status).toBe(200);
    });

    it("suspends nobody when a profile report has changed", async () => {
      const [m, reporter] = [await person(), await person("Reporter")];
      const about = (reason: string) =>
        api.call(createReport, { token: reporter.token, method: "POST", body: { profileId: m.profileId, reason } });
      const { reportId } = (await about("spam")).body;
      await about("harassment");
      expect((await close(reportId, { action: "suspend", additionsSeen: 0 })).body.code).toBe("report_changed");
      expect(await rowsOf("private.social_suspensions")).toBe(0);
      expect((await close(reportId, { action: "suspend", additionsSeen: 1 })).status).toBe(200);
      expect(await rowsOf("private.social_suspensions")).toBe(1);
    });

    it("the previous app's four-argument call works, unambiguously", async () => {
      const m = await member(api);
      const { reportId } = (await report(m)).body;
      await report(m, { reason: "safety" });
      expect(await api.db.query(`select private.resolve_report($1, $2, $3, $4) as result`, [reportId, admin.userId, "dismiss", null])).toEqual([
        { result: "resolved" },
      ]);
      expect(await api.db.query(`select pronargs from pg_proc where proname = 'resolve_report'`)).toEqual([{ pronargs: 4 }]);
    });

    it("validates the count (400); one report is for admins, and a 404 when unknown", async () => {
      const m = await member(api);
      const { reportId } = (await report(m)).body;
      for (const additionsSeen of [-1, 1.5, "0", 1e12, {}]) {
        const res = await close(reportId, { action: "dismiss", additionsSeen });
        expect([res.status, Object.keys(res.body.fieldErrors ?? {})]).toEqual([400, ["additionsSeen"]]);
      }
      expect((await one(reportId, m.token)).status).toBe(403);
      expect((await api.call(adminGetReport, { params: { reportId } })).status).toBe(401);
      expect((await one(crypto.randomUUID())).status).toBe(404);
      expect((await one("nope")).status).toBe(404);
    });

    // Two transactions at once need two connections: real Postgres only.
    describe.skipIf(!process.env.TEST_DATABASE_URL)("at the same moment", () => {
      const waited = () => new Promise((r) => setTimeout(r, 200));

      it("an addition being made is waited for, and counted: the report stays open", async () => {
        const m = await member(api);
        const { reportId } = (await report(m)).body;
        const adding = postgres(serverUrl!, { max: 1, onnotice: () => {} });
        try {
          await adding.unsafe("begin");
          await adding.unsafe(`select private.file_event_report($1, $2, $3, 'safety', 'Late news', 20, interval '1 day')`, [
            m.userId,
            m.email,
            event.eventId,
          ]);
          const closing = close(reportId, { action: "dismiss", additionsSeen: 0 });
          await waited();
          await adding.unsafe("commit");
          expect((await closing).body.code).toBe("report_changed");
        } finally {
          await adding.end();
        }
        expect((await one(reportId)).body).toMatchObject({ status: "open", additions: [{ details: "Late news" }] });
      });

      it("a report being closed is waited for: what's added then is a new report, not lost on the closed one", async () => {
        const m = await member(api);
        const { reportId } = (await report(m)).body;
        const closing = postgres(serverUrl!, { max: 1, onnotice: () => {} });
        try {
          await closing.unsafe("begin");
          await closing.unsafe(`select private.resolve_report_seen($1, $2, 'dismiss', null, 0)`, [reportId, admin.userId]);
          const adding = report(m, { reason: "safety", details: "Late news" });
          await waited();
          await closing.unsafe("commit");
          const res = await adding;
          expect(res.status).toBe(201);
          expect(res.body.reportId).not.toBe(reportId);
        } finally {
          await closing.end();
        }
        expect(await queue()).toMatchObject([{ reason: "safety", details: "Late news" }]);
        expect((await one(reportId)).body).not.toHaveProperty("additions");
      });
    });
  });

  it("the reporter's account deletion keeps the report, without them", async () => {
    const m = await member(api);
    await report(m, { details: "Never happened" });
    await api.db.query(`select * from private.delete_account($1)`, [m.userId]);
    expect(await api.db.query(`select reporter_id, reported_user_id, details from private.user_reports`)).toEqual([
      { reporter_id: null, reported_user_id: null, details: "Never happened" },
    ]);
  });

  it("the database keeps event reports about events: no member, a title, their own reasons", async () => {
    const m = await member(api);
    const insert = (columns: string, values: string) =>
      api.db.query(`insert into private.user_reports (reporter_id, ${columns}) values ($1, ${values})`, [m.userId]);
    for (const [columns, values] of [
      ["target_type, reason", "'event', 'scam'"],
      ["target_type, reason, reported_event_title", "'event', 'spam', 'X'"],
      ["target_type, reason, reported_event_title, reported_user_id", "'event', 'scam', 'X', $1"],
      ["target_type, reason", "'profile', 'scam'"],
    ]) {
      await expect(insert(columns, values)).rejects.toMatchObject({ code: "23514" });
    }
  });
});
