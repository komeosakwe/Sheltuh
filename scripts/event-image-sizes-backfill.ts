/**
 * The logic behind scripts/backfill-event-image-sizes.ts: an owner-run,
 * repeatable backfill of event photos' sized copies (private.event_image_sizes;
 * docs/architecture.md, "Event photo sizes") for photos stored before uploads
 * made them, or whose copies are missing or out of date (made for a photo
 * since replaced). Runbook: docs/supabase-setup.md, "Event photo sizes".
 *
 * - Dry run (the default): lists every photo without a current copy at every
 *   width, makes its copies in memory (so a photo that wouldn't decode shows
 *   up now) and prints what --apply would write. Writes nothing.
 * - --apply: the same, and writes each photo's copies with
 *   storeEventImageSizes (lib/server/event-image-sizes.ts), the statement the
 *   uploads use: one statement per photo (its own transaction), with the
 *   photo's row held `for share` (so a replacement or removal racing it
 *   either waits for the copies to commit or makes it re-check and skip),
 *   written only if the photo's bytes are still the ones read (SHA-256): a
 *   photo replaced or removed meanwhile is skipped, never given another's
 *   copies.
 *   The photo itself, its version (updated_at), focus and fit are never
 *   touched, and the event's updated_at isn't bumped (the copies are their
 *   own table: no trigger fires), so no URL changes and no admin's open
 *   editor goes stale.
 *
 * Idempotent: a photo whose four copies are current is never read again, so
 * a second --apply finds nothing to do. Safe to run while the site is live
 * and before or after the deploy that serves the copies (until a copy
 * exists, the photo itself is served in its place).
 *
 * Animated photos (an animated WebP or an APNG, found as the metadata
 * backfill finds them, scanImageMetadata, or a file sharp reports more than
 * one page for; only rows stored before uploads were re-encoded can be) are
 * left without copies: a copy is the first frame only, and the photo
 * itself keeps being served at every size.
 *
 * Printed: counts, and per photo the first 8 characters of its event id, its
 * status and sizes. Never image bytes, URLs, the connection string or
 * tokens: every line goes through redactConnection, and the connection rules
 * (DATABASE_URL naming one host and a database; a host off this computer only
 * with full verification against DATABASE_CA_CERT) are the metadata
 * backfill's own (scripts/event-image-backfill.ts).
 *
 * Kept free of process (env and the database are passed in) so
 * tests/server/event-image-sizes-backfill.test.ts runs it against the test
 * database directly.
 */
import sharp from "sharp";
import { EVENT_PHOTO_WIDTHS } from "../lib/event-photo-sizes";
import type { Db } from "../lib/server/db";
import { encodeEventImageSizes, type EventImageSize } from "../lib/server/event-image";
import { storeEventImageSizes } from "../lib/server/event-image-sizes";
import { HttpError } from "../lib/server/http";
import { DATABASE_URL_ENV, databaseSettingsProblem, parseArgs, redactConnection, scanImageMetadata } from "./event-image-backfill";

export type SizesRowResult =
  /** Dry run: its copies were made in memory; --apply would write them. */
  | "would_size"
  /** --apply: its copies were written. */
  | "sized"
  /** --apply: the photo was replaced or removed after it was read; nothing written. */
  | "skipped"
  /** Animated: left without copies on purpose (the photo is served as it is). */
  | "animated"
  /** Doesn't decode, or a copy came out too large: left without copies. */
  | "failed";

export interface SizesRowOutcome {
  /** The first 8 characters of the event's id. */
  event: string;
  status: string;
  result: SizesRowResult;
  /** The stored photo's size in bytes. */
  bytes: number;
  /** Each copy's size in bytes, by width (would_size, sized). */
  sizes?: { width: number; bytes: number }[];
  reason?: string;
}

export interface SizesBackfillSummary {
  apply: boolean;
  /** Every stored photo. */
  photos: number;
  /** Photos that already had a current copy at every width (not read). */
  upToDate: number;
  wouldSize: number;
  sized: number;
  skipped: number;
  animated: number;
  failed: number;
  rows: SizesRowOutcome[];
}

export interface SizesBackfillOptions {
  apply?: boolean;
  /** Each photo's line as it's done (already safe to print). */
  print?: (line: string) => void;
  /** The copier: encodeEventImageSizes, what every upload's copies are made with. */
  encodeSizes?: (stored: Uint8Array) => Promise<EventImageSize[]>;
}

function kb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Why the copies couldn't be made, in words (never the error's own text, which could quote input). */
function sizesFailure(err: unknown): string {
  if (err instanceof HttpError && err.statusCode === 400) return "doesn't decode (corrupt, over 24 megapixels, or too slow), or a copy came out over 2 MB";
  if (err instanceof HttpError && err.statusCode === 503) return "the decode queue was full";
  return "the copies couldn't be made";
}

/** One printed line for a photo. */
export function describeSizesRow(row: SizesRowOutcome): string {
  const head = `  ${row.event}  ${row.status.padEnd(14)} ${kb(row.bytes).padStart(8)}`;
  const copies = (row.sizes ?? []).map((s) => `${s.width}: ${kb(s.bytes)}`).join(", ");
  switch (row.result) {
    case "would_size":
      return `${head}  would add copies (${copies})`;
    case "sized":
      return `${head}  copies added (${copies})`;
    case "skipped":
      return `${head}  skipped: ${row.reason}`;
    case "animated":
      return `${head}  animated: left as it is (served without copies)`;
    default:
      return `${head}  FAILED, left without copies: ${row.reason}`;
  }
}

/**
 * Finds every photo without a current copy at every width and makes (and with
 * `apply`, writes) them, one photo at a time (never all in memory). Never
 * throws for one photo; a database error does throw.
 */
export async function backfillEventImageSizes(db: Db, options: SizesBackfillOptions = {}): Promise<SizesBackfillSummary> {
  const apply = options.apply ?? false;
  const print = options.print ?? (() => {});
  const encodeSizes = options.encodeSizes ?? encodeEventImageSizes;
  const [{ photos }] = await db.query<{ photos: number }>(`select count(*)::int as photos from public.event_images`);
  const ids = await db.query<{ event_id: string }>(
    `select i.event_id::text as event_id
       from public.event_images i
      where (select count(*) from private.event_image_sizes s
              where s.event_id = i.event_id and s.source_updated_at = i.updated_at) < $1
      order by i.event_id`,
    [EVENT_PHOTO_WIDTHS.length],
  );
  const summary: SizesBackfillSummary = {
    apply,
    photos,
    upToDate: photos - ids.length,
    wouldSize: 0,
    sized: 0,
    skipped: 0,
    animated: 0,
    failed: 0,
    rows: [],
  };

  for (const { event_id: eventId } of ids) {
    const [row] = await db.query<{ data: Uint8Array; status: string }>(
      `select i.data, e.status::text as status
         from public.event_images i join public.events e on e.id = i.event_id
        where i.event_id = $1::uuid`,
      [eventId],
    );
    if (!row) continue; // removed since the list was read: nothing to copy
    const data = new Uint8Array(row.data);
    const outcome: SizesRowOutcome = { event: eventId.slice(0, 8), status: row.status, result: "failed", bytes: data.length };
    summary.rows.push(outcome);

    // The metadata backfill's own check (a WebP's ANIM/ANMF chunks, a PNG's acTL: sharp reports no pages for an
    // APNG), plus anything sharp itself reports several pages for. A file the scan can't read goes on to the
    // encode, which reports it FAILED if it doesn't decode.
    const scan = await scanImageMetadata(data);
    const pages = await sharp(data)
      .metadata()
      .then((m) => m.pages ?? 1, () => 1);
    if ((scan.ok && scan.animated) || pages > 1) {
      outcome.result = "animated";
      summary.animated += 1;
      print(describeSizesRow(outcome));
      continue;
    }

    let sizes: EventImageSize[];
    try {
      sizes = await encodeSizes(data);
    } catch (err) {
      outcome.reason = sizesFailure(err);
      summary.failed += 1;
      print(describeSizesRow(outcome));
      continue;
    }
    outcome.sizes = sizes.map((s) => ({ width: s.width, bytes: s.bytes.length }));

    if (!apply) {
      outcome.result = "would_size";
      summary.wouldSize += 1;
    } else if ((await storeEventImageSizes(db, eventId, data, sizes)) === 0) {
      outcome.result = "skipped";
      outcome.reason = "the photo was replaced or removed after it was read (run again to check the new one)";
      summary.skipped += 1;
    } else {
      outcome.result = "sized";
      summary.sized += 1;
    }
    print(describeSizesRow(outcome));
  }
  return summary;
}

/** The summary's lines. */
export function describeSizesSummary(summary: SizesBackfillSummary): string[] {
  const lines = [
    "",
    "Summary",
    `  Photos:                 ${summary.photos}`,
    `  Copies already current: ${summary.upToDate}`,
  ];
  if (summary.apply) {
    lines.push(`  Copies added:           ${summary.sized}`);
    lines.push(`  Skipped (changed):      ${summary.skipped}`);
  } else {
    lines.push(`  Would add copies:       ${summary.wouldSize}`);
  }
  lines.push(`  Animated (left as is):  ${summary.animated}`);
  lines.push(`  Failed (left as is):    ${summary.failed}`);
  lines.push("");
  if (summary.failed > 0) {
    lines.push("Some photos couldn't be copied (listed above as FAILED). They keep being served as stored.");
    lines.push("Replacing one (the admin event editor) makes its copies; then run this again.");
  }
  if (!summary.apply) {
    lines.push(
      summary.wouldSize > 0
        ? "Dry run: nothing was changed. Run again with --apply to add the copies listed above."
        : "Dry run: nothing was changed, and there's nothing to add.",
    );
  } else if (summary.skipped > 0) {
    lines.push("Skipped photos were changed by someone while this ran. Run --apply again to copy them.");
  } else if (summary.sized === 0) {
    lines.push(summary.failed === 0 ? "Nothing to do: every photo has its copies." : "No copies were added.");
  } else {
    lines.push("Done. Running it again should find nothing to add.");
  }
  return lines;
}

export const SIZES_USAGE = [
  "Usage:",
  "  npx tsx scripts/backfill-event-image-sizes.ts            dry run: report, change nothing",
  "  npx tsx scripts/backfill-event-image-sizes.ts --apply    add the missing copies",
  "",
  `Set ${DATABASE_URL_ENV} and DATABASE_CA_CERT in this terminal first, as docs/supabase-setup.md shows: the connection`,
  "string typed at a hidden prompt (read -rs), never on the command line where your shell history keeps it, and both",
  "cleared afterwards (unset).",
  `The database's connection string comes from ${DATABASE_URL_ENV} only (never an argument), and for a database that`,
  "isn't on this computer, the Supabase CA certificate (PEM) from DATABASE_CA_CERT, so the server is verified.",
  "Exits non-zero if any photo couldn't be copied. See docs/supabase-setup.md, \"Event photo sizes\".",
].join("\n");

export interface SizesMainDeps {
  argv: readonly string[];
  env: Record<string, string | undefined>;
  /** Opens the database (not connecting until the first query; may throw); `end` closes it. */
  connect: (databaseUrl: string, env: Record<string, string | undefined>) => { db: Db; end: () => Promise<void> };
  print: (line: string) => void;
  printError: (line: string) => void;
  encodeSizes?: (stored: Uint8Array) => Promise<EventImageSize[]>;
}

/** The whole run; returns the exit code (0 nothing failed, 1 a photo failed or the run did, 2 bad arguments or settings). */
export async function sizesMain(deps: SizesMainDeps): Promise<number> {
  const databaseUrl = deps.env[DATABASE_URL_ENV]?.trim() || undefined;
  const print = (line: string) => deps.print(redactConnection(line, databaseUrl));
  const printError = (line: string) => deps.printError(redactConnection(line, databaseUrl));

  const parsed = parseArgs(deps.argv);
  if (!parsed.ok) {
    for (const error of parsed.errors) printError(error);
    printError("");
    printError(SIZES_USAGE);
    return 2;
  }
  if (parsed.action === "help") {
    print(SIZES_USAGE);
    return 0;
  }
  if (!databaseUrl) {
    printError(`Missing ${DATABASE_URL_ENV}: the database's connection string (Supabase → Project Settings → Database). See docs/supabase-setup.md.`);
    return 2;
  }
  const problem = databaseSettingsProblem(databaseUrl, deps.env);
  if (problem) {
    printError(problem);
    return 2;
  }

  const apply = parsed.action === "apply";
  print(
    apply
      ? "Event photo sizes backfill: APPLY. Missing copies are added, one photo at a time."
      : "Event photo sizes backfill: DRY RUN. Nothing will be changed.",
  );
  print("Photos without all their copies (event id's first 8 characters, status, stored size, copies):");
  let connection: { db: Db; end: () => Promise<void> } | undefined;
  try {
    try {
      connection = deps.connect(databaseUrl, deps.env);
    } catch (err) {
      const message = err instanceof Error ? err.message : "unknown error";
      printError(`The backfill couldn't set up the database connection: ${message}. Nothing was read or changed.`);
      return 2;
    }
    const summary = await backfillEventImageSizes(connection.db, { apply, print, encodeSizes: deps.encodeSizes });
    for (const line of describeSizesSummary(summary)) print(line);
    return summary.failed > 0 ? 1 : 0;
  } catch (err) {
    // Database errors only (a photo's own failure never throws). Redacted; never the stack or query.
    const message = err instanceof Error ? err.message : "unknown error";
    printError(`The backfill stopped: ${message}`);
    if (apply) printError("Copies already added stay added (each photo was its own transaction); running it again carries on.");
    return 1;
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}
