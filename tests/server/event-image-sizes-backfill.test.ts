import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EVENT_PHOTO_WIDTHS } from "@/lib/event-photo-sizes";
import type { Db } from "@/lib/server/db";
import { encodeEventImageSizes } from "@/lib/server/event-image";
import { crc32 } from "@/lib/server/png";
import { EVENT_IMAGE_SIZED_CACHE, getEventImage } from "@/lib/server/handlers/event-images";
import { runHandler } from "@/lib/server/route";
import { backfillEventImageSizes, sizesMain, type SizesMainDeps } from "@/scripts/event-image-sizes-backfill";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { jpegWithGps, testPng } from "./helpers/images";
import { createTestDb } from "./helpers/test-db";

// The owner's sizes backfill (scripts/event-image-sizes-backfill.ts): photos
// stored before uploads made copies are written straight into
// public.event_images, as the old upload path stored them.

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };

const FREE = { ticketTypes: [{ id: "ga", name: "General admission", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 50 }] };
const CA = "-----BEGIN CERTIFICATE-----\nMIIBplaceholder\n-----END CERTIFICATE-----";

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

/** An old-style row: no copies, written a week ago. */
async function storeRaw(eventId: string, bytes: Uint8Array, contentType: string) {
  await api.db.query(
    `insert into public.event_images (event_id, content_type, data, updated_at) values ($1, $2, $3::bytea, now() - interval '7 days')`,
    [eventId, contentType, Buffer.from(bytes)],
  );
}

async function photoRow(eventId: string) {
  const [row] = await api.db.query<{ data: Uint8Array; updated_at: string; event_updated_at: string }>(
    `select i.data, i.updated_at::text, e.updated_at::text as event_updated_at
       from public.event_images i join public.events e on e.id = i.event_id where i.event_id = $1`,
    [eventId],
  );
  return { ...row, data: Buffer.from(row.data) };
}

async function copies(eventId: string) {
  return api.db.query<{ width: number; current: boolean }>(
    `select s.width, s.source_updated_at = i.updated_at as current
       from private.event_image_sizes s join public.event_images i on i.event_id = s.event_id
      where s.event_id = $1 order by s.width`,
    [eventId],
  );
}

/** A PNG with an APNG animation control chunk (acTL) before its IDAT: sharp reports no pages for it (as in event-image-backfill.test.ts). */
async function pngWithAcTL(): Promise<Buffer> {
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#00ff00" } }).png().toBuffer();
  const data = Buffer.alloc(8);
  data.writeUInt32BE(2, 0); // frames
  const chunk = Buffer.alloc(20);
  chunk.writeUInt32BE(8, 0);
  chunk.write("acTL", 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 16)), 16);
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
}

async function animatedWebp(): Promise<Buffer> {
  const frame = (colour: string) => sharp({ create: { width: 32, height: 32, channels: 3, background: colour } }).png().toBuffer();
  return sharp([await frame("#ff0000"), await frame("#0000ff")], { join: { animated: true } }).webp().toBuffer();
}

function mainDeps(overrides: Partial<SizesMainDeps> = {}): SizesMainDeps & { out: string[]; err: string[]; connects: number } {
  const out: string[] = [];
  const err: string[] = [];
  const deps = {
    argv: [] as string[],
    env: {
      DATABASE_URL: "postgresql://postgres.abcdefgh:Sup3r-Secret-Pw@aws-0-ap-southeast-2.pooler.supabase.com:6543/postgres",
      DATABASE_CA_CERT: CA,
    } as Record<string, string | undefined>,
    connects: 0,
    out,
    err,
    connect: () => {
      deps.connects += 1;
      return { db: api.db, end: async () => {} };
    },
    print: (line: string) => out.push(line),
    printError: (line: string) => err.push(line),
    ...overrides,
  };
  return deps;
}

describe("backfillEventImageSizes", () => {
  it("dry run (the default) makes the copies in memory, reports them and writes nothing", async () => {
    const event = await publishedEvent(api, organiser, admin, FREE);
    await storeRaw(event.eventId, await jpegWithGps(), "image/jpeg");
    const before = await photoRow(event.eventId);
    const lines: string[] = [];
    const summary = await backfillEventImageSizes(api.db, { print: (line) => lines.push(line) });
    expect(summary).toMatchObject({ apply: false, photos: 1, upToDate: 0, wouldSize: 1, sized: 0, failed: 0 });
    expect(lines.join("\n")).toMatch(/would add copies \(320: \d+ KB, 640: \d+ KB, 1280: \d+ KB, 1920: \d+ KB\)/);
    expect(await copies(event.eventId)).toEqual([]);
    expect(await photoRow(event.eventId)).toEqual(before);
  });

  it("--apply adds every copy, leaves the photo, its version and the event's version alone, and is then served", async () => {
    const event = await publishedEvent(api, organiser, admin, FREE);
    await storeRaw(event.eventId, await jpegWithGps(), "image/jpeg");
    const before = await photoRow(event.eventId);
    const summary = await backfillEventImageSizes(api.db, { apply: true });
    expect(summary).toMatchObject({ apply: true, photos: 1, sized: 1, skipped: 0, failed: 0 });
    expect(await copies(event.eventId)).toEqual(EVENT_PHOTO_WIDTHS.map((width) => ({ width, current: true })));
    expect(await photoRow(event.eventId)).toEqual(before);

    const [{ version }] = await api.db.query<{ version: string }>(
      `select floor(extract(epoch from updated_at))::bigint::text as version from public.event_images where event_id = $1`,
      [event.eventId],
    );
    const res = await runHandler(getEventImage, new Request(`https://sheltuh.test/api/test?v=${version}&w=640`), { eventId: event.eventId }, api.deps);
    expect([res.status, res.headers.get("content-type"), res.headers.get("cache-control")]).toEqual([200, "image/webp", EVENT_IMAGE_SIZED_CACHE]);
    // 900 × 600 stored: the 640 copy is 640 wide, with nothing of the camera's.
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect([meta.width, meta.height, meta.exif, meta.icc]).toEqual([640, 427, undefined, undefined]);
  });

  it("is idempotent: a second --apply reads no photo and writes nothing", async () => {
    const [a, b] = await Promise.all([0, 1].map(() => publishedEvent(api, organiser, admin, FREE)));
    await storeRaw(a.eventId, await jpegWithGps(), "image/jpeg");
    await storeRaw(b.eventId, testPng(), "image/png");
    await backfillEventImageSizes(api.db, { apply: true });
    let encodes = 0;
    const encodeSizes = (stored: Uint8Array) => {
      encodes += 1;
      return encodeEventImageSizes(stored);
    };
    expect(await backfillEventImageSizes(api.db, { apply: true, encodeSizes })).toMatchObject({ photos: 2, upToDate: 2, sized: 0 });
    expect(encodes).toBe(0);
  });

  it("redoes copies made for a photo since replaced, and only adds what's missing elsewhere", async () => {
    const [replaced, partial] = await Promise.all([0, 1].map(() => publishedEvent(api, organiser, admin, FREE)));
    await storeRaw(replaced.eventId, await jpegWithGps(), "image/jpeg");
    await storeRaw(partial.eventId, testPng(), "image/png");
    await backfillEventImageSizes(api.db, { apply: true });
    // Replaced by a writer that makes no copies; one copy of the other photo lost.
    await api.db.query(`update public.event_images set data = $2, updated_at = now() where event_id = $1`, [replaced.eventId, Buffer.from(testPng(1))]);
    await api.db.query(`delete from private.event_image_sizes where event_id = $1 and width = 1920`, [partial.eventId]);
    expect(await backfillEventImageSizes(api.db, { apply: true })).toMatchObject({ photos: 2, upToDate: 0, sized: 2 });
    for (const event of [replaced, partial]) {
      expect(await copies(event.eventId)).toEqual(EVENT_PHOTO_WIDTHS.map((width) => ({ width, current: true })));
    }
  });

  it("skips a photo replaced while its copies were being made", async () => {
    const event = await publishedEvent(api, organiser, admin, FREE);
    await storeRaw(event.eventId, await jpegWithGps(), "image/jpeg");
    const encodeSizes = async (stored: Uint8Array) => {
      const sizes = await encodeEventImageSizes(stored);
      await api.db.query(`update public.event_images set data = $2, updated_at = now() where event_id = $1`, [event.eventId, Buffer.from(testPng(2))]);
      return sizes;
    };
    expect(await backfillEventImageSizes(api.db, { apply: true, encodeSizes })).toMatchObject({ sized: 0, skipped: 1 });
    expect(await copies(event.eventId)).toEqual([]);
  });

  it("leaves animated (WebP and APNG) and undecodable photos without copies, and carries on with the rest", async () => {
    const [animated, apng, corrupt, good] = await Promise.all([0, 1, 2, 3].map(() => publishedEvent(api, organiser, admin, FREE)));
    await storeRaw(animated.eventId, await animatedWebp(), "image/webp");
    const apngBytes = await pngWithAcTL();
    // sharp alone wouldn't know: it reports one page for an APNG.
    expect((await sharp(apngBytes).metadata()).pages ?? 1).toBe(1);
    await storeRaw(apng.eventId, apngBytes, "image/png");
    const jpeg = await jpegWithGps();
    await storeRaw(corrupt.eventId, jpeg.subarray(0, 400), "image/jpeg");
    await storeRaw(good.eventId, jpeg, "image/jpeg");
    const summary = await backfillEventImageSizes(api.db, { apply: true });
    expect(summary).toMatchObject({ photos: 4, sized: 1, animated: 2, failed: 1 });
    expect(await copies(animated.eventId)).toEqual([]);
    expect(await copies(apng.eventId)).toEqual([]);
    expect(await copies(corrupt.eventId)).toEqual([]);
    expect((await copies(good.eventId)).length).toBe(EVENT_PHOTO_WIDTHS.length);
  });
});

describe("sizesMain", () => {
  it("dry-runs by default, exits 0, and never prints the connection string or a full event id", async () => {
    const event = await publishedEvent(api, organiser, admin, FREE);
    await storeRaw(event.eventId, await jpegWithGps(), "image/jpeg");
    const deps = mainDeps();
    expect(await sizesMain(deps)).toBe(0);
    expect(await copies(event.eventId)).toEqual([]);
    const printed = [...deps.out, ...deps.err].join("\n");
    expect(printed).toMatch(/DRY RUN/);
    expect(printed).toMatch(/Would add copies: +1/);
    expect(printed).not.toContain(event.eventId);
    expect(printed).not.toContain("Sup3r-Secret-Pw");
    expect(printed).not.toContain("pooler.supabase.com");
  });

  it("--apply adds the copies; a failed photo exits 1", async () => {
    const [good, corrupt] = await Promise.all([0, 1].map(() => publishedEvent(api, organiser, admin, FREE)));
    await storeRaw(good.eventId, await jpegWithGps(), "image/jpeg");
    expect(await sizesMain(mainDeps({ argv: ["--apply"] }))).toBe(0);
    expect((await copies(good.eventId)).length).toBe(EVENT_PHOTO_WIDTHS.length);
    await storeRaw(corrupt.eventId, (await jpegWithGps()).subarray(0, 400), "image/jpeg");
    const deps = mainDeps({ argv: ["--apply"] });
    expect(await sizesMain(deps)).toBe(1);
    expect(deps.out.join("\n")).toMatch(/FAILED, left without copies/);
  });

  it("refuses unknown arguments and a missing or unverifiable DATABASE_URL without connecting", async () => {
    const unknown = mainDeps({ argv: ["--aply"] });
    expect(await sizesMain(unknown)).toBe(2);
    expect(unknown.err[0]).toBe('Unknown argument "--aply".');
    const missing = mainDeps({ env: {} });
    expect(await sizesMain(missing)).toBe(2);
    expect(missing.err[0]).toMatch(/^Missing DATABASE_URL/);
    const noCa = mainDeps({ env: { DATABASE_URL: "postgresql://postgres:Sup3r-Secret-Pw@db.example.supabase.co:5432/postgres" } });
    expect(await sizesMain(noCa)).toBe(2);
    expect(noCa.err.join("\n")).not.toContain("Sup3r-Secret-Pw");
    for (const deps of [unknown, missing, noCa]) expect(deps.connects).toBe(0);
    const help = mainDeps({ argv: ["--help"] });
    expect(await sizesMain(help)).toBe(0);
    expect(help.out.join("\n")).toMatch(/^Usage:/);
  });

  it("a database error stops the run (exit 1), redacted", async () => {
    const failing: Db = { query: () => Promise.reject(new Error("connection to aws-0-ap-southeast-2.pooler.supabase.com failed (Sup3r-Secret-Pw)")) };
    const deps = mainDeps({ argv: ["--apply"], connect: () => ({ db: failing, end: async () => {} }) });
    expect(await sizesMain(deps)).toBe(1);
    const printed = deps.err.join("\n");
    expect(printed).toMatch(/The backfill stopped/);
    expect(printed).not.toContain("Sup3r-Secret-Pw");
  });
});
