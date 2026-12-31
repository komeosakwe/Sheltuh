import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import {
  adminAddLibraryCover,
  adminGetOrganiserCoverChoices,
  adminListCoverLibrary,
  adminSetOrganiserLibraryCover,
  adminUploadOrganiserCover,
  getLibraryCoverImage,
  getMyCoverChoices,
  pickMyLibraryCover,
} from "@/lib/server/handlers/cover-library";
import { deleteMyOrganiserCover, putMyOrganiserCover } from "@/lib/server/handlers/organiser-covers";
import { SITE_URL, TestApi } from "./helpers/api";
import { approvedOrganiser, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// The new site on a database without 20270103000000_cover_library.sql (the code may be deployed first): the library
// reads as empty and not set up, host covers work as before, and every library write is a 503 with a code. Then the
// migration is applied under the running app, which picks it up. The tests run in order.

const MIGRATION = "20270103000000_cover_library.sql";

let api: TestApi;
let applyMissing: () => Promise<void>;
let admin: { token: string; userId: string };
let host: { token: string; userId: string; organiserId: string };

const png = () => sharp({ create: { width: 700, height: 200, channels: 3, background: "#336699" } }).png().toBuffer();

function raw(method: string, token: string, body: Uint8Array, query: Record<string, string> = {}) {
  const url = new URL(`${SITE_URL}/api/test`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return new Request(url, { method, headers: { authorization: `Bearer ${token}` }, body: new Uint8Array(body) });
}

beforeAll(async () => {
  const testDb = await createTestDb({ without: MIGRATION });
  applyMissing = testDb.applyMissing;
  api = new TestApi(testDb.db);
  admin = await signUpAdmin(api);
  host = await approvedOrganiser(api, admin);
});

describe("before the migration", () => {
  it("the library is empty and not set up; the host has no choices", async () => {
    expect((await api.call(adminListCoverLibrary, { token: admin.token })).body).toEqual({ setUp: false, items: [] });
    expect((await api.call(getMyCoverChoices, { token: host.token })).body).toEqual({ items: [], chosenId: null });
    expect(
      (await api.call(adminGetOrganiserCoverChoices, { token: admin.token, params: { organiserId: host.organiserId } })).body,
    ).toEqual({ items: [], chosenId: null });
    expect((await api.call(getLibraryCoverImage, { params: { coverId: crypto.randomUUID() } })).status).toBe(404);
  });

  it("a host's own cover works as before", async () => {
    expect((await api.send(putMyOrganiserCover, raw("PUT", host.token, await png()))).status).toBe(200);
    expect((await api.call(deleteMyOrganiserCover, { token: host.token, method: "DELETE" })).status).toBe(200);
  });

  it("library writes are a 503 with a code", async () => {
    const add = await api.send(adminAddLibraryCover, raw("POST", admin.token, await png(), { name: "A", altText: "B" }));
    expect([add.status, add.body.code]).toEqual([503, "cover_library_unavailable"]);
    const pick = await api.call(pickMyLibraryCover, {
      token: host.token,
      method: "PUT",
      body: { libraryCoverId: crypto.randomUUID() },
    });
    expect([pick.status, pick.body.code]).toEqual([503, "cover_library_unavailable"]);
    const set = await api.call(adminSetOrganiserLibraryCover, {
      token: admin.token,
      params: { organiserId: host.organiserId },
      body: { libraryCoverId: crypto.randomUUID() },
    });
    expect([set.status, set.body.code]).toEqual([503, "cover_library_unavailable"]);
    const upload = await api.send(adminUploadOrganiserCover, raw("POST", admin.token, await png()), {
      organiserId: host.organiserId,
    });
    expect([upload.status, upload.body.code]).toEqual([503, "cover_library_unavailable"]);
  });
});

describe("once it's applied, under the same running app", () => {
  it("banners can be added and picked", async () => {
    await applyMissing();
    const add = await api.send(adminAddLibraryCover, raw("POST", admin.token, await png(), { name: "A", altText: "B" }));
    expect(add.status).toBe(200);
    expect(add.body.setUp).toBe(true);
    const [item] = add.body.items;
    const pick = await api.call(pickMyLibraryCover, { token: host.token, method: "PUT", body: { libraryCoverId: item.id } });
    expect(pick.status).toBe(200);
    expect((await api.call(getMyCoverChoices, { token: host.token })).body.chosenId).toBe(item.id);
  });
});
