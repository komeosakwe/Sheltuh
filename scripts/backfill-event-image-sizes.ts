/**
 * Adds the sized copies (320, 640, 1280 and 1920 px WebP) of event photos
 * stored before uploads made them, or whose copies are missing or out of
 * date. Owner-run, from your own computer, against the database whose
 * connection string you give it. Idempotent; the photos themselves are never
 * changed. Run it after the migration 20261221000300_event_image_sizes.sql,
 * before or after the deploy that serves the copies (until a copy exists the
 * photo itself is served in its place).
 *
 * Usage: set DATABASE_URL (the connection string from Supabase → Project
 * Settings → Database) and DATABASE_CA_CERT (that page's CA certificate,
 * PEM, under SSL Configuration) in the terminal first, exactly as the
 * runbook shows: the connection string typed at a hidden prompt
 * (`read -rs DATABASE_URL && export DATABASE_URL`), never on the command
 * line, and both cleared afterwards (`unset DATABASE_URL DATABASE_CA_CERT`).
 * Never pass either as an argument. Then:
 *   npx tsx scripts/backfill-event-image-sizes.ts           # dry run
 *   npx tsx scripts/backfill-event-image-sizes.ts --apply   # add copies
 *
 * Runbook: docs/supabase-setup.md, "Event photo sizes". The logic, and its
 * tests, live in scripts/event-image-sizes-backfill.ts and
 * tests/server/event-image-sizes-backfill.test.ts.
 */
import { connectBackfillDatabase } from "./event-image-backfill";
import { sizesMain } from "./event-image-sizes-backfill";

sizesMain({
  argv: process.argv.slice(2),
  env: process.env,
  // One connection, no prepared statements, notices not printed; a host off this computer only with full
  // certificate verification against DATABASE_CA_CERT (the metadata backfill's own rule).
  connect: connectBackfillDatabase,
  print: (line) => console.log(line),
  printError: (line) => console.error(line),
})
  // exitCode, not exit(): Node exits once the report has been written out.
  .then((code) => {
    process.exitCode = code;
  })
  .catch(() => {
    // sizesMain catches and redacts every error itself; this is only a last resort, so it prints no details.
    console.error("The event photo sizes backfill failed unexpectedly.");
    process.exitCode = 1;
  });
