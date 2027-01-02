import { requireAdmin, requireCaller } from "../auth";
import { PG_UNDEFINED_COLUMN, PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "../db";
import { HttpError, okPrivate, readJson, tooManyRequests, windowSeconds } from "../http";
import { claimedVersions } from "../if-none-match";
import { parseMessageText } from "../message-input";
import { encodeCover, readCoverUpload } from "../organiser-cover";
import { isUuid } from "../pagination";
import { ADMIN_ORGANISER_SELECT, toAdminOrganiser, toOwnOrganiserView } from "../records";
import type { Handler } from "../route";
import { fail } from "../validation";
import { COVER_CACHE, COVER_UNVERSIONED_CACHE } from "./organiser-covers";
import { findOrganiserByOwner } from "./organiser-guard";

/**
 * The banner library (docs/architecture/organiser-profiles.md, "Banner library";
 * supabase/migrations/20270103000000_cover_library.sql): default cover images
 * admins upload, for hosts to pick from. Each is re-encoded exactly as a
 * host's own cover (lib/server/organiser-cover.ts). Picking one copies it into
 * the host's cover (copy-on-pick), so deleting or hiding a banner never
 * changes a host's page. Every write goes through a private.* function.
 *
 * Before the migration is applied the library reads as empty (`setUp: false`
 * for admins), and every write answers 503 `cover_library_unavailable`.
 */

/** Most banners in the library (also enforced by private.add_library_cover). */
export const MAX_LIBRARY_COVERS = 24;
/** A banner's name, shown to hosts under it. */
export const MAX_LIBRARY_COVER_NAME = 60;
/** A banner's alt text. */
export const MAX_LIBRARY_COVER_ALT = 200;

/** An admin's cover uploads (library banners and hosts' covers together) per window. Bucket `admin_cover_uploads`. */
export const ADMIN_COVER_UPLOAD_RATE_LIMIT = { hits: 200, window: "24 hours" } as const;
/** A host's banner picks per window (each copies up to 1.25 MB). Bucket `organiser_cover_picks`. */
export const COVER_PICK_RATE_LIMIT = { hits: 30, window: "24 hours" } as const;

export const LIBRARY_UNAVAILABLE_CODE = "cover_library_unavailable";
const LIBRARY_UNAVAILABLE = "Banners aren’t set up yet.";
const BANNER_NOT_FOUND = "Banner not found.";
const ORGANISER_NOT_FOUND = "Organiser not found.";
const NO_ORGANISER = "No organiser application found.";

/** What hosts see of a banner. */
export interface LibraryCover {
  id: string;
  name: string;
  altText: string;
  imageUrl: string;
  smallUrl: string;
}

/** What admins see: whether it's hidden, and how many hosts' covers are copies of it. */
export interface AdminLibraryCover extends LibraryCover {
  hidden: boolean;
  usedBy: number;
}

export interface AdminLibrary {
  /** False until the migration is applied: nothing can be added. */
  setUp: boolean;
  items: AdminLibraryCover[];
}

export interface CoverChoices {
  items: LibraryCover[];
  /** The banner the host's cover was copied from, while it still is. */
  chosenId: string | null;
}

/** Logged once per process while the database lacks the migration. */
let warned = false;

/**
 * True when `err` is an undefined table / column / function error and the
 * catalogue confirms the library's migration isn't applied (an undefined
 * function can also come from inside another function, and must be thrown).
 */
export async function coverLibraryMissing(db: Db, err: unknown): Promise<boolean> {
  const code = pgErrorCode(err);
  if (code !== PG_UNDEFINED_TABLE && code !== PG_UNDEFINED_COLUMN && code !== PG_UNDEFINED_FUNCTION) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(
      `select (to_regclass('private.cover_library') is null
               or to_regprocedure('private.pick_library_cover(uuid,uuid)') is null) as missing`,
    );
    if (row?.missing !== true) return false;
  } catch {
    return false;
  }
  if (!warned) {
    warned = true;
    console.warn("Banner library: migration 20270103000000_cover_library.sql isn't applied; the library is empty until it is.");
  }
  return true;
}

/** Runs `write`; a missing migration becomes a 503 `cover_library_unavailable`. */
async function libraryWrite<T>(db: Db, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (await coverLibraryMissing(db, err)) {
      throw new HttpError(503, LIBRARY_UNAVAILABLE, undefined, { code: LIBRARY_UNAVAILABLE_CODE });
    }
    throw err;
  }
}

/** A banner's image URLs. `v` (its upload time) only busts caches: a banner's image never changes. */
export function libraryCoverUrls(id: string, version: string): { imageUrl: string; smallUrl: string } {
  const base = `/api/cover-library/${id}/image`;
  const v = encodeURIComponent(version);
  return { imageUrl: `${base}?v=${v}`, smallUrl: `${base}?size=small&v=${v}` };
}

type LibraryRow = { id: string; name: string; alt_text: string; hidden: boolean; version: string; used_by: number };

const LIBRARY_SELECT = `
  select l.id, l.name, l.alt_text, l.hidden,
         floor(extract(epoch from l.created_at) * 1000)::bigint::text as version,
         (select count(*)::int from private.organiser_covers c where c.library_cover_id = l.id) as used_by
    from private.cover_library l`;

function toLibraryCover(row: LibraryRow): LibraryCover {
  return { id: row.id, name: row.name, altText: row.alt_text, ...libraryCoverUrls(row.id, row.version) };
}

function toAdminLibraryCover(row: LibraryRow): AdminLibraryCover {
  return { ...toLibraryCover(row), hidden: row.hidden, usedBy: row.used_by };
}

/** Every banner, in order; `setUp: false` before the migration. */
async function readAdminLibrary(db: Db): Promise<AdminLibrary> {
  try {
    const rows = await db.query<LibraryRow>(`${LIBRARY_SELECT} order by l.position, l.id`);
    return { setUp: true, items: rows.map(toAdminLibraryCover) };
  } catch (err) {
    if (await coverLibraryMissing(db, err)) return { setUp: false, items: [] };
    throw err;
  }
}

/**
 * The banners and which one an organiser's cover is a copy of: only visible
 * ones for a host (`includeHidden` false), every one for an admin. Empty
 * before the migration.
 */
async function readChoices(db: Db, organiserId: string, includeHidden: boolean): Promise<CoverChoices> {
  try {
    const rows = await db.query<LibraryRow>(
      `${LIBRARY_SELECT} ${includeHidden ? "" : "where not l.hidden"} order by l.position, l.id`,
    );
    const [chosen] = await db.query<{ library_cover_id: string | null }>(
      `select c.library_cover_id from private.organiser_covers c where c.organiser_id = $1`,
      [organiserId],
    );
    return {
      items: rows.map((row) => (includeHidden ? toAdminLibraryCover(row) : toLibraryCover(row))),
      chosenId: chosen?.library_cover_id ?? null,
    };
  } catch (err) {
    if (await coverLibraryMissing(db, err)) return { items: [], chosenId: null };
    throw err;
  }
}

function parseName(value: unknown, errors: Record<string, string>) {
  return parseMessageText(value, "name", errors, { allowLinks: true, label: "Names", maxLength: MAX_LIBRARY_COVER_NAME });
}

function parseAlt(value: unknown, errors: Record<string, string>) {
  return parseMessageText(value, "altText", errors, {
    allowLinks: true,
    label: "Alt text",
    maxLength: MAX_LIBRARY_COVER_ALT,
  });
}

async function takeAdminUpload(db: Db, adminId: string) {
  const [{ allowed }] = await db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, 'admin_cover_uploads', $2, $3::interval) as allowed`,
    [adminId, ADMIN_COVER_UPLOAD_RATE_LIMIT.hits, ADMIN_COVER_UPLOAD_RATE_LIMIT.window],
  );
  if (!allowed) {
    throw tooManyRequests(
      "You’ve uploaded a lot of banners today. Try again tomorrow.",
      windowSeconds(ADMIN_COVER_UPLOAD_RATE_LIMIT.window),
    );
  }
}

function libraryCoverIdOf(body: Record<string, unknown>): string {
  const id = body.libraryCoverId;
  if (typeof id !== "string" || !isUuid(id)) fail({ libraryCoverId: "Choose a banner." });
  return id;
}

// ---------------------------------------------------------------------------
// Admin: the library
// ---------------------------------------------------------------------------

/** GET /api/admin/cover-library — every banner, in order, with whether it's hidden and how many hosts use it. 403. */
export const adminListCoverLibrary: Handler = async (req, _params, { db, verifyAccessToken }) => {
  await requireAdmin(req, verifyAccessToken);
  return okPrivate(await readAdminLibrary(db));
};

/**
 * POST /api/admin/cover-library?name=…&altText=… — the raw image (JPEG, PNG
 * or WebP, at most 4 MB), re-encoded as a cover. Name (1–60) and alt text
 * (1–200) are checked before the body is read (400 on `name` / `altText`).
 * Added last, visible. 200 with the library; 400 `fieldErrors.cover`; 403;
 * 409 `library_full` at 24; 413; 429; 503 (not set up, or the decode queue).
 */
export const adminAddLibraryCover: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const admin = await requireAdmin(req, verifyAccessToken);
  const query = new URL(req.url).searchParams;
  const errors: Record<string, string> = {};
  const name = parseName(query.get("name") ?? undefined, errors);
  const altText = parseAlt(query.get("altText") ?? undefined, errors);
  if (Object.keys(errors).length > 0) fail(errors);

  const library = await readAdminLibrary(db);
  if (!library.setUp) throw new HttpError(503, LIBRARY_UNAVAILABLE, undefined, { code: LIBRARY_UNAVAILABLE_CODE });
  if (library.items.length >= MAX_LIBRARY_COVERS) {
    throw new HttpError(409, `The library is full (${MAX_LIBRARY_COVERS} banners). Delete one first.`, undefined, {
      code: "library_full",
    });
  }

  await takeAdminUpload(db, admin.userId);
  const { image, small } = await encodeCover(await readCoverUpload(req));
  const [{ id }] = await libraryWrite(db, () =>
    db.query<{ id: string | null }>(
      `select private.add_library_cover($1, $2, $3, $4::bytea, $5::bytea) as id`,
      [admin.userId, name, altText, image, small],
    ),
  );
  if (!id) {
    throw new HttpError(409, `The library is full (${MAX_LIBRARY_COVERS} banners). Delete one first.`, undefined, {
      code: "library_full",
    });
  }
  console.info(`Banner ${id} added to the library by admin ${admin.userId}.`);
  return okPrivate(await readAdminLibrary(db));
};

/**
 * PATCH /api/admin/cover-library/[coverId] — body { name, altText, hidden }
 * (all three). 200 with the library; 400; 403; 404; 503 not set up.
 */
export const adminUpdateLibraryCover: Handler<{ coverId: string }> = async (req, { coverId }, { db, verifyAccessToken }) => {
  await requireAdmin(req, verifyAccessToken);
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  const name = parseName(body.name, errors);
  const altText = parseAlt(body.altText, errors);
  if (typeof body.hidden !== "boolean") errors.hidden = "Choose whether hosts see it.";
  if (Object.keys(errors).length > 0) fail(errors);
  if (!isUuid(coverId)) throw new HttpError(404, BANNER_NOT_FOUND);

  const [{ found }] = await libraryWrite(db, () =>
    db.query<{ found: boolean }>(`select private.update_library_cover($1, $2, $3, $4) as found`, [
      coverId,
      name,
      altText,
      body.hidden,
    ]),
  );
  if (!found) throw new HttpError(404, BANNER_NOT_FOUND);
  return okPrivate(await readAdminLibrary(db));
};

/**
 * POST /api/admin/cover-library/[coverId]/move — body { direction: "up" |
 * "down" }: swaps it with its neighbour (nothing at either end). 200 with the
 * library; 400; 403; 404; 503 not set up.
 */
export const adminMoveLibraryCover: Handler<{ coverId: string }> = async (req, { coverId }, { db, verifyAccessToken }) => {
  await requireAdmin(req, verifyAccessToken);
  const body = await readJson(req);
  if (body.direction !== "up" && body.direction !== "down") fail({ direction: "Choose up or down." });
  if (!isUuid(coverId)) throw new HttpError(404, BANNER_NOT_FOUND);
  const [{ result }] = await libraryWrite(db, () =>
    db.query<{ result: "moved" | "unchanged" | "not_found" }>(`select private.move_library_cover($1, $2) as result`, [
      coverId,
      body.direction === "up" ? -1 : 1,
    ]),
  );
  if (result === "not_found") throw new HttpError(404, BANNER_NOT_FOUND);
  return okPrivate(await readAdminLibrary(db));
};

/**
 * DELETE /api/admin/cover-library/[coverId] — deletes a banner. Hosts using
 * it keep their copy (it was copied when picked). 200 with the library; 403;
 * 404; 503 not set up.
 */
export const adminDeleteLibraryCover: Handler<{ coverId: string }> = async (req, { coverId }, { db, verifyAccessToken }) => {
  const admin = await requireAdmin(req, verifyAccessToken);
  if (!isUuid(coverId)) throw new HttpError(404, BANNER_NOT_FOUND);
  const [{ found }] = await libraryWrite(db, () =>
    db.query<{ found: boolean }>(`select private.delete_library_cover($1) as found`, [coverId]),
  );
  if (!found) throw new HttpError(404, BANNER_NOT_FOUND);
  console.info(`Banner ${coverId} deleted from the library by admin ${admin.userId}.`);
  return okPrivate(await readAdminLibrary(db));
};

// ---------------------------------------------------------------------------
// The images
// ---------------------------------------------------------------------------

/**
 * GET /api/cover-library/[coverId]/image[?size=small][&v=…] — a banner as
 * WebP (2240 × 640, or 1120 × 320). Public while it's visible, with a
 * cover's cache rules (COVER_CACHE at the current `v`); a hidden one only
 * for an admin's bearer token, never cached. Anything else, a missing
 * migration included, is the same 404. ETag and 304 as a cover.
 */
export const getLibraryCoverImage: Handler<{ coverId: string }> = async (req, { coverId }, { db, verifyAccessToken }) => {
  if (!isUuid(coverId)) throw new HttpError(404, BANNER_NOT_FOUND);
  const query = new URL(req.url).searchParams;
  const small = query.get("size") === "small";
  const claimed = claimedVersions(req, small ? "-s" : "-l");
  let row: { hidden: boolean; version: string; data: Uint8Array | null } | undefined;
  try {
    [row] = await db.query<{ hidden: boolean; version: string; data: Uint8Array | null }>(
      `select l.hidden, v.version,
              case when $3::boolean or v.version = any($4::text[]) then null
                   when $2::boolean then l.small else l.image end as data
         from private.cover_library l
        cross join lateral (select floor(extract(epoch from l.created_at) * 1000)::bigint::text as version) v
        where l.id = $1`,
      [coverId, small, claimed.any, claimed.versions],
    );
  } catch (err) {
    if (await coverLibraryMissing(db, err)) throw new HttpError(404, BANNER_NOT_FOUND);
    throw err;
  }
  if (!row) throw new HttpError(404, BANNER_NOT_FOUND);

  if (row.hidden) {
    let isAdmin = false;
    try {
      isAdmin = (await requireCaller(req, verifyAccessToken)).isAdmin;
    } catch (err) {
      if (!(err instanceof HttpError && err.statusCode === 401)) throw err;
    }
    if (!isAdmin) throw new HttpError(404, BANNER_NOT_FOUND);
  }

  const headers = {
    "content-type": "image/webp",
    "x-content-type-options": "nosniff",
    "cache-control": row.hidden
      ? "private, no-store"
      : query.get("v") === row.version
        ? COVER_CACHE
        : COVER_UNVERSIONED_CACHE,
    etag: `"${row.version}-${small ? "s" : "l"}"`,
  };
  if (row.data === null) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(row.data), { status: 200, headers });
};

// ---------------------------------------------------------------------------
// Hosts
// ---------------------------------------------------------------------------

/**
 * GET /api/organisers/me/cover-choices — the visible banners, in order, and
 * which one the caller's cover is a copy of. Empty before the migration.
 * 404 with no organiser.
 */
export const getMyCoverChoices: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const organiser = await findOrganiserByOwner(db, caller.userId);
  if (!organiser) throw new HttpError(404, NO_ORGANISER);
  return okPrivate(await readChoices(db, organiser.organiserId, false));
};

/**
 * PUT /api/organisers/me/cover/library — body { libraryCoverId }: the
 * caller's cover becomes a copy of that visible banner. Approved hosts only
 * (403), 30 picks a day (429). 404 for a banner that doesn't exist or is
 * hidden; 409 if they stopped being approved; 503 not set up. 200 with the
 * caller's organiser record (picking the one they have changes nothing).
 */
export const pickMyLibraryCover: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const body = await readJson(req);
  const libraryCoverId = libraryCoverIdOf(body);
  const organiser = await findOrganiserByOwner(db, caller.userId);
  if (!organiser || organiser.status !== "approved") {
    throw new HttpError(403, "Your organiser application must be approved before you can add a banner.");
  }

  const [{ allowed }] = await db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, 'organiser_cover_picks', $2, $3::interval) as allowed`,
    [caller.userId, COVER_PICK_RATE_LIMIT.hits, COVER_PICK_RATE_LIMIT.window],
  );
  if (!allowed) {
    throw tooManyRequests("You’ve changed your banner a lot today. Try again tomorrow.", windowSeconds(COVER_PICK_RATE_LIMIT.window));
  }

  const [{ result }] = await libraryWrite(db, () =>
    db.query<{ result: "updated" | "unchanged" | "no_such_cover" | "not_approved" | "not_found" }>(
      `select private.pick_library_cover($1, $2) as result`,
      [caller.userId, libraryCoverId],
    ),
  );
  if (result === "not_found") throw new HttpError(404, NO_ORGANISER);
  if (result === "no_such_cover") throw new HttpError(404, "That banner isn’t available any more.");
  if (result === "not_approved") throw new HttpError(409, "Your organiser account changed while the banner was saving.");
  const record = await findOrganiserByOwner(db, caller.userId);
  if (!record) throw new HttpError(404, NO_ORGANISER);
  return okPrivate(toOwnOrganiserView(record));
};

// ---------------------------------------------------------------------------
// Admin: a host's banner
// ---------------------------------------------------------------------------

async function adminOrganiserOr404(db: Db, organiserId: string) {
  const [row] = isUuid(organiserId) ? await db.query(`${ADMIN_ORGANISER_SELECT} where o.id = $1`, [organiserId]) : [];
  if (!row) throw new HttpError(404, ORGANISER_NOT_FOUND);
  return toAdminOrganiser(row);
}

/**
 * GET /api/admin/organisers/[organiserId]/cover-choices — every banner
 * (hidden ones marked) and which one the organiser's cover is a copy of. 403; 404.
 */
export const adminGetOrganiserCoverChoices: Handler<{ organiserId: string }> = async (
  req,
  { organiserId },
  { db, verifyAccessToken },
) => {
  await requireAdmin(req, verifyAccessToken);
  const organiser = await adminOrganiserOr404(db, organiserId);
  return okPrivate(await readChoices(db, organiser.organiserId, true));
};

/**
 * POST /api/admin/organisers/[organiserId]/cover/library — body {
 * libraryCoverId }: an approved organiser's cover becomes a copy of that
 * banner (hidden ones too), replacing theirs, logged on their log as the
 * Sheltüh team's edit. 200 with the admin record; 400; 403; 404 (organiser or
 * banner); 409 not approved; 503 not set up.
 */
export const adminSetOrganiserLibraryCover: Handler<{ organiserId: string }> = async (
  req,
  { organiserId },
  { db, verifyAccessToken },
) => {
  const admin = await requireAdmin(req, verifyAccessToken);
  const body = await readJson(req);
  const libraryCoverId = libraryCoverIdOf(body);
  if (!isUuid(organiserId)) throw new HttpError(404, ORGANISER_NOT_FOUND);
  const [{ result }] = await libraryWrite(db, () =>
    db.query<{ result: "updated" | "unchanged" | "no_such_cover" | "not_approved" | "not_found" }>(
      `select private.admin_set_library_cover($1, $2, $3) as result`,
      [organiserId, admin.userId, libraryCoverId],
    ),
  );
  if (result === "not_found") throw new HttpError(404, ORGANISER_NOT_FOUND);
  if (result === "no_such_cover") throw new HttpError(404, "That banner isn’t in the library any more.");
  if (result === "not_approved") throw new HttpError(409, "Only an approved organiser can have a banner.");
  return okPrivate(await adminOrganiserOr404(db, organiserId));
};

/**
 * POST /api/admin/organisers/[organiserId]/cover — the raw image, as the
 * host's own PUT takes it: an approved organiser's cover, replacing theirs,
 * logged as the Sheltüh team's edit. 200 with the admin record; 400
 * `fieldErrors.cover`; 403; 404; 409 not approved; 413; 429; 503 (not set
 * up, or the decode queue).
 */
export const adminUploadOrganiserCover: Handler<{ organiserId: string }> = async (
  req,
  { organiserId },
  { db, verifyAccessToken },
) => {
  const admin = await requireAdmin(req, verifyAccessToken);
  const organiser = await adminOrganiserOr404(db, organiserId);
  if (organiser.status !== "approved") throw new HttpError(409, "Only an approved organiser can have a banner.");
  await takeAdminUpload(db, admin.userId);
  const { image, small } = await encodeCover(await readCoverUpload(req));
  const [{ result }] = await libraryWrite(db, () =>
    db.query<{ result: "updated" | "not_approved" | "not_found" }>(
      `select private.admin_put_organiser_cover($1, $2, $3::bytea, $4::bytea) as result`,
      [organiserId, admin.userId, image, small],
    ),
  );
  if (result === "not_found") throw new HttpError(404, ORGANISER_NOT_FOUND);
  if (result === "not_approved") throw new HttpError(409, "Only an approved organiser can have a banner.");
  return okPrivate(await adminOrganiserOr404(db, organiserId));
};
