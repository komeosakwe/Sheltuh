import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adminListOrganisers, adminRemoveOrganiserCover } from "@/lib/server/handlers/admin";
import {
  adminAddLibraryCover,
  adminDeleteLibraryCover,
  adminGetOrganiserCoverChoices,
  adminListCoverLibrary,
  adminMoveLibraryCover,
  adminSetOrganiserLibraryCover,
  adminUpdateLibraryCover,
  adminUploadOrganiserCover,
  getLibraryCoverImage,
  getMyCoverChoices,
  MAX_LIBRARY_COVERS,
  pickMyLibraryCover,
} from "@/lib/server/handlers/cover-library";
import { getOrganiserCover, putMyOrganiserCover } from "@/lib/server/handlers/organiser-covers";
import { getMyOrganiser } from "@/lib/server/handlers/organisers";
import { runHandler, type Handler } from "@/lib/server/route";
import { SITE_URL, TestApi } from "./helpers/api";
import { approvedOrganiser, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// The banner library: docs/architecture/organiser-profiles.md, "Banner library";
// supabase/migrations/20270103000000_cover_library.sql.

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let host: { token: string; userId: string; organiserId: string; email: string };

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
  host = await approvedOrganiser(api, admin);
});

const png = (r: number, g = 40, b = 40) =>
  sharp({ create: { width: 700, height: 200, channels: 3, background: { r, g, b } } }).png().toBuffer();

function rawRequest(method: string, token: string | undefined, body?: BodyInit, query: Record<string, string> = {}) {
  const url = new URL(`${SITE_URL}/api/test`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return new Request(url, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body });
}

async function addBanner(name = "Warehouse night") {
  return addBannerAs(admin.token, name);
}

async function addBannerAs(token: string | undefined, name: string, altText = "A dark warehouse lit orange") {
  return api.send(adminAddLibraryCover, rawRequest("POST", token, new Uint8Array(await png(200)), { name, altText }));
}

async function library() {
  return (await api.call(adminListCoverLibrary, { token: admin.token })).body;
}

function getImage(coverId: string, options: { token?: string; query?: string } = {}) {
  const req = new Request(`${SITE_URL}/api/test${options.query ?? ""}`, {
    headers: options.token ? { authorization: `Bearer ${options.token}` } : {},
  });
  return runHandler(getLibraryCoverImage as Handler<{ coverId: string }>, req, { coverId }, api.deps);
}

async function storedCover(organiserId: string) {
  const [row] = await api.db.query<{ image: Uint8Array; library_cover_id: string | null }>(
    `select image, library_cover_id from private.organiser_covers where organiser_id = $1`,
    [organiserId],
  );
  return row;
}

async function logEntries(organiserId: string) {
  return api.db.query<{ changed_fields: Record<string, unknown>; actor_id: string }>(
    `select changed_fields, actor_id from private.organiser_profile_edits where organiser_id = $1 and changed_fields ? 'cover' order by id`,
    [organiserId],
  );
}

const pick = (libraryCoverId: unknown, token = host.token) =>
  api.call(pickMyLibraryCover, { token, method: "PUT", body: { libraryCoverId } });

describe("the library (admin)", () => {
  it("starts empty and set up; the reads are private, no-store", async () => {
    expect(await library()).toEqual({ setUp: true, items: [] });
    const reads = [
      await api.call(adminListCoverLibrary, { token: admin.token }),
      await api.call(adminGetOrganiserCoverChoices, { token: admin.token, params: { organiserId: host.organiserId } }),
      await api.call(getMyCoverChoices, { token: host.token }),
    ];
    for (const res of reads) expect([res.status, res.headers.get("cache-control")]).toEqual([200, "private, no-store"]);
  });

  it("adds a banner re-encoded as a cover, with its name and alt text", async () => {
    const res = await addBanner();
    expect(res.status).toBe(200);
    const [item] = res.body.items;
    expect(item).toMatchObject({ name: "Warehouse night", altText: "A dark warehouse lit orange", hidden: false, usedBy: 0 });
    expect(item.imageUrl).toMatch(new RegExp(`^/api/cover-library/${item.id}/image\\?v=\\d+$`));
    expect(item.smallUrl).toMatch(/\?size=small&v=\d+$/);
    const [row] = await api.db.query<{ image: Uint8Array; small: Uint8Array }>(
      `select image, small from private.cover_library where id = $1`,
      [item.id],
    );
    expect(await sharp(Buffer.from(row.image)).metadata()).toMatchObject({ format: "webp", width: 2240, height: 640 });
    expect(await sharp(Buffer.from(row.small)).metadata()).toMatchObject({ format: "webp", width: 1120, height: 320 });
  });

  it("requires a name and alt text, checked before the image is read", async () => {
    const res = await api.send(
      adminAddLibraryCover,
      rawRequest("POST", admin.token, new Uint8Array(await png(1)), { name: "", altText: "x".repeat(201) }),
    );
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fieldErrors).sort()).toEqual(["altText", "name"]);
    expect((await library()).items).toEqual([]);
  });

  it("refuses a file that isn't an image", async () => {
    const res = await api.send(
      adminAddLibraryCover,
      rawRequest("POST", admin.token, new TextEncoder().encode("not an image"), { name: "A", altText: "B" }),
    );
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors.cover).toBeTruthy();
  });

  it("is admin-only: 401 signed out, 403 for a host or member, for every route", async () => {
    const member = await api.signUp();
    await addBanner();
    const [{ id }] = (await library()).items;
    for (const token of [undefined, host.token, member.token]) {
      const want = token ? 403 : 401;
      expect((await api.call(adminListCoverLibrary, { token })).status).toBe(want);
      expect((await addBannerAs(token, "Nope")).status).toBe(want);
      expect(
        (await api.call(adminUpdateLibraryCover, { token, method: "PATCH", params: { coverId: id }, body: { name: "x", altText: "y", hidden: true } }))
          .status,
      ).toBe(want);
      expect((await api.call(adminMoveLibraryCover, { token, params: { coverId: id }, body: { direction: "down" } })).status).toBe(want);
      expect((await api.call(adminDeleteLibraryCover, { token, method: "DELETE", params: { coverId: id } })).status).toBe(want);
      expect((await api.call(adminGetOrganiserCoverChoices, { token, params: { organiserId: host.organiserId } })).status).toBe(want);
      expect(
        (await api.call(adminSetOrganiserLibraryCover, { token, params: { organiserId: host.organiserId }, body: { libraryCoverId: id } })).status,
      ).toBe(want);
      expect(
        (
          await api.send(
            adminUploadOrganiserCover,
            rawRequest("POST", token, new Uint8Array(await png(5))),
            { organiserId: host.organiserId },
          )
        ).status,
      ).toBe(want);
    }
    expect((await library()).items).toHaveLength(1);
    expect(await storedCover(host.organiserId)).toBeUndefined();
  });

  it("renames, hides, reorders and deletes", async () => {
    await addBanner("One");
    await addBanner("Two");
    await addBanner("Three");
    const ids = (await library()).items.map((i: { id: string }) => i.id);

    const renamed = await api.call(adminUpdateLibraryCover, {
      token: admin.token,
      method: "PATCH",
      params: { coverId: ids[0] },
      body: { name: "First", altText: "New words", hidden: true },
    });
    expect(renamed.body.items[0]).toMatchObject({ name: "First", altText: "New words", hidden: true });

    const moved = await api.call(adminMoveLibraryCover, { token: admin.token, params: { coverId: ids[0] }, body: { direction: "down" } });
    expect(moved.body.items.map((i: { id: string }) => i.id)).toEqual([ids[1], ids[0], ids[2]]);
    const top = await api.call(adminMoveLibraryCover, { token: admin.token, params: { coverId: ids[1] }, body: { direction: "up" } });
    expect(top.status).toBe(200);
    expect(top.body.items.map((i: { id: string }) => i.id)).toEqual([ids[1], ids[0], ids[2]]);
    const last = await api.call(adminMoveLibraryCover, { token: admin.token, params: { coverId: ids[2] }, body: { direction: "up" } });
    expect(last.body.items.map((i: { id: string }) => i.id)).toEqual([ids[1], ids[2], ids[0]]);

    const bad = await api.call(adminMoveLibraryCover, { token: admin.token, params: { coverId: ids[2] }, body: { direction: "left" } });
    expect(bad.status).toBe(400);

    const deleted = await api.call(adminDeleteLibraryCover, { token: admin.token, method: "DELETE", params: { coverId: ids[1] } });
    expect(deleted.body.items.map((i: { id: string }) => i.id)).toEqual([ids[2], ids[0]]);
    const again = await api.call(adminDeleteLibraryCover, { token: admin.token, method: "DELETE", params: { coverId: ids[1] } });
    expect(again.status).toBe(404);
    const unknown = await api.call(adminUpdateLibraryCover, {
      token: admin.token,
      method: "PATCH",
      params: { coverId: "not-a-uuid" },
      body: { name: "a", altText: "b", hidden: false },
    });
    expect(unknown.status).toBe(404);
  });

  it(`holds at most ${MAX_LIBRARY_COVERS}`, async () => {
    for (let i = 0; i < MAX_LIBRARY_COVERS; i++) {
      await api.db.query(
        `select private.add_library_cover($1, $2, 'alt', '\\x01'::bytea, '\\x01'::bytea)`,
        [admin.userId, `B${i}`],
      );
    }
    const res = await addBanner();
    expect([res.status, res.body.code]).toEqual([409, "library_full"]);
  });
});

describe("the images", () => {
  it("serves a visible banner to anyone, and a hidden one only to an admin", async () => {
    await addBanner();
    const [item] = (await library()).items;
    const version = new URL(item.imageUrl, SITE_URL).searchParams.get("v");

    const pub = await getImage(item.id, { query: `?v=${version}` });
    expect(pub.status).toBe(200);
    expect(pub.headers.get("content-type")).toBe("image/webp");
    expect(pub.headers.get("cache-control")).toContain("s-maxage");
    const small = await getImage(item.id, { query: `?size=small&v=${version}` });
    expect((await sharp(Buffer.from(await small.arrayBuffer())).metadata()).width).toBe(1120);

    await api.call(adminUpdateLibraryCover, {
      token: admin.token,
      method: "PATCH",
      params: { coverId: item.id },
      body: { name: item.name, altText: item.altText, hidden: true },
    });
    expect((await getImage(item.id)).status).toBe(404);
    expect((await getImage(item.id, { token: host.token })).status).toBe(404);
    const asAdmin = await getImage(item.id, { token: admin.token });
    expect([asAdmin.status, asAdmin.headers.get("cache-control")]).toEqual([200, "private, no-store"]);
    expect((await getImage(crypto.randomUUID())).status).toBe(404);
    expect((await getImage("nope")).status).toBe(404);
  });
});

describe("hosts pick a banner", () => {
  it("sees only visible banners, picks one (a copy), and it shows as chosen", async () => {
    await addBanner("Shown");
    await addBanner("Hidden");
    const [shown, hidden] = (await library()).items;
    await api.call(adminUpdateLibraryCover, {
      token: admin.token,
      method: "PATCH",
      params: { coverId: hidden.id },
      body: { name: "Hidden", altText: "x", hidden: true },
    });

    const choices = await api.call(getMyCoverChoices, { token: host.token });
    expect(choices.body).toEqual({
      items: [{ id: shown.id, name: "Shown", altText: shown.altText, imageUrl: shown.imageUrl, smallUrl: shown.smallUrl }],
      chosenId: null,
    });

    const res = await pick(shown.id);
    expect(res.status).toBe(200);
    expect(res.body.coverUrl).toMatch(new RegExp(`^/api/organisers/${host.organiserId}/cover`));
    expect((await api.call(getMyCoverChoices, { token: host.token })).body.chosenId).toBe(shown.id);
    expect((await storedCover(host.organiserId)).library_cover_id).toBe(shown.id);
    expect((await library()).items[0].usedBy).toBe(1);

    // Logged like an upload, by the host.
    const log = await logEntries(host.organiserId);
    expect(log).toHaveLength(1);
    expect(log[0].actor_id).toBe(host.userId);

    // Picking it again writes nothing.
    expect((await pick(shown.id)).status).toBe(200);
    expect(await logEntries(host.organiserId)).toHaveLength(1);

    // The public cover is the banner's image.
    const cover = await runHandler(
      getOrganiserCover as Handler<{ organiserId: string }>,
      new Request(`${SITE_URL}/api/test`),
      { organiserId: host.organiserId },
      api.deps,
    );
    expect(cover.status).toBe(200);
  });

  it("can't pick a hidden or unknown banner", async () => {
    await addBanner();
    const [item] = (await library()).items;
    await api.call(adminUpdateLibraryCover, {
      token: admin.token,
      method: "PATCH",
      params: { coverId: item.id },
      body: { name: item.name, altText: item.altText, hidden: true },
    });
    expect((await pick(item.id)).status).toBe(404);
    expect((await pick(crypto.randomUUID())).status).toBe(404);
    expect((await pick("nope")).status).toBe(400);
    expect(await storedCover(host.organiserId)).toBeUndefined();
  });

  it("only sets the caller's own cover, and only when approved", async () => {
    await addBanner();
    const [item] = (await library()).items;
    const other = await approvedOrganiser(api, admin);
    expect((await pick(item.id, other.token)).status).toBe(200);
    expect(await storedCover(host.organiserId)).toBeUndefined();
    expect((await storedCover(other.organiserId)).library_cover_id).toBe(item.id);

    const member = await api.signUp();
    expect((await pick(item.id, member.token)).status).toBe(403);
    expect((await api.call(getMyCoverChoices, { token: member.token })).status).toBe(404);
    expect((await api.call(pickMyLibraryCover, { method: "PUT", body: { libraryCoverId: item.id } })).status).toBe(401);
  });

  it("an upload afterwards clears the choice", async () => {
    await addBanner();
    const [item] = (await library()).items;
    await pick(item.id);
    const up = await api.send(putMyOrganiserCover, rawRequest("PUT", host.token, new Uint8Array(await png(10))));
    expect(up.status).toBe(200);
    expect((await api.call(getMyCoverChoices, { token: host.token })).body.chosenId).toBeNull();
  });

  it("deleting a banner in use leaves the host's cover as it is", async () => {
    await addBanner();
    const [item] = (await library()).items;
    await pick(item.id);
    const before = await storedCover(host.organiserId);
    await api.call(adminDeleteLibraryCover, { token: admin.token, method: "DELETE", params: { coverId: item.id } });
    const after = await storedCover(host.organiserId);
    expect(Buffer.from(after.image).equals(Buffer.from(before.image))).toBe(true);
    expect(after.library_cover_id).toBeNull();
    expect((await api.call(getMyOrganiser, { token: host.token })).body.coverUrl).toBeTruthy();
  });
});

describe("admins change a host's banner", () => {
  it("sets a library banner (hidden ones too), logged as the admin's edit", async () => {
    await addBanner();
    const [item] = (await library()).items;
    await api.call(adminUpdateLibraryCover, {
      token: admin.token,
      method: "PATCH",
      params: { coverId: item.id },
      body: { name: item.name, altText: item.altText, hidden: true },
    });
    const res = await api.call(adminSetOrganiserLibraryCover, {
      token: admin.token,
      params: { organiserId: host.organiserId },
      body: { libraryCoverId: item.id },
    });
    expect(res.status).toBe(200);
    expect(res.body.coverUrl).toBeTruthy();
    const choices = await api.call(adminGetOrganiserCoverChoices, { token: admin.token, params: { organiserId: host.organiserId } });
    expect(choices.body.chosenId).toBe(item.id);
    expect(choices.body.items[0].hidden).toBe(true);
    const log = await logEntries(host.organiserId);
    expect(log.at(-1)?.actor_id).toBe(admin.userId);
    const record = (await api.call(adminListOrganisers, { token: admin.token, query: { status: "approved" } })).body.items.find(
      (o: { organiserId: string }) => o.organiserId === host.organiserId,
    );
    expect(record.recentEdits[0]).toMatchObject({ kind: "profile_edit", byStaff: true });
    expect(Object.keys(record.recentEdits[0].changes)).toEqual(["cover"]);
  });

  it("uploads one for them, replacing theirs, and can remove it", async () => {
    await api.send(putMyOrganiserCover, rawRequest("PUT", host.token, new Uint8Array(await png(10))));
    const before = await storedCover(host.organiserId);
    const res = await api.send(
      adminUploadOrganiserCover,
      rawRequest("POST", admin.token, new Uint8Array(await png(250, 200, 10))),
      { organiserId: host.organiserId },
    );
    expect(res.status).toBe(200);
    const after = await storedCover(host.organiserId);
    expect(Buffer.from(after.image).equals(Buffer.from(before.image))).toBe(false);
    expect(after.library_cover_id).toBeNull();

    const removed = await api.call(adminRemoveOrganiserCover, {
      token: admin.token,
      params: { organiserId: host.organiserId },
      body: { reason: "Changed at their request." },
    });
    expect(removed.status).toBe(200);
    expect(removed.body.coverUrl).toBeUndefined();
  });

  it("404s an unknown organiser or banner, 409s one that isn't approved", async () => {
    await addBanner();
    const [item] = (await library()).items;
    const unknown = await api.call(adminSetOrganiserLibraryCover, {
      token: admin.token,
      params: { organiserId: crypto.randomUUID() },
      body: { libraryCoverId: item.id },
    });
    expect(unknown.status).toBe(404);
    const noBanner = await api.call(adminSetOrganiserLibraryCover, {
      token: admin.token,
      params: { organiserId: host.organiserId },
      body: { libraryCoverId: crypto.randomUUID() },
    });
    expect(noBanner.status).toBe(404);
    await api.db.query(`update public.organisers set status = 'rejected' where id = $1`, [host.organiserId]);
    const rejected = await api.call(adminSetOrganiserLibraryCover, {
      token: admin.token,
      params: { organiserId: host.organiserId },
      body: { libraryCoverId: item.id },
    });
    expect(rejected.status).toBe(409);
  });
});
