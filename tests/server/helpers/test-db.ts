import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";
import { createPostgresDb, type Db, type QueryOptions } from "@/lib/server/db";
import { BUILT_IN_ARRAYS } from "@/lib/server/postgres-arrays";

const SUPABASE_DIR = path.resolve(import.meta.dirname, "../../../supabase");

/**
 * Supabase's auth stubs, then every migration in order: what a test database is built from (also the journey harness, journey/).
 * `without`: the file names of migrations to leave out.
 */
export function setupSql(without: readonly string[] = []): string[] {
  const migrationsDir = path.join(SUPABASE_DIR, "migrations");
  return [
    readFileSync(path.join(SUPABASE_DIR, "test/supabase-stubs.sql"), "utf8"),
    ...readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql") && !without.includes(f))
      .sort()
      .map((f) => readFileSync(path.join(migrationsDir, f), "utf8")),
  ];
}

const migrationSql = (file: string) => readFileSync(path.join(SUPABASE_DIR, "migrations", file), "utf8");

const RESET_SQL = `truncate private.album_report_copies, private.event_media_deletions, private.event_photo_removals, private.event_photo_uploads, private.event_photos, private.user_report_additions, private.user_reports, private.report_photos, private.event_chat_moderation_log, private.event_chat_removals, private.event_chat_messages, private.event_chat_members, private.event_chats, public.messages, public.conversations, private.conversation_pairs, public.user_blocks,
  private.rate_limits, private.platform_rate_limits, private.client_rate_limits, private.checkout_attempts, private.checkout_expiry_checks, private.free_order_refusals, private.social_suspensions, private.member_privacy, private.member_follows, private.order_accounts, private.profile_covers, private.profile_extras, private.external_event_going, private.event_interest, public.event_attendees, public.profiles,
  public.event_favourites, public.event_view_counts, public.event_outbound_clicks, public.event_tracking_links, private.event_rate_limits, private.event_view_cap_days,
  private.trending_snapshot, private.event_curation, private.event_waitlist_tokens, private.event_waitlist,
  private.profile_avatars, private.profile_photos, private.profile_moderation_log, private.member_usernames, private.member_username_changes, private.organiser_follow_tokens, private.organiser_event_announcements,
  public.organiser_follows, private.organiser_logos, private.organiser_covers, private.event_image_sizes, private.event_clip_uploads, private.event_clips,
  private.account_invites, private.organiser_invite_links, private.email_job_recipients, private.onboarding_emails,
  private.sales_marks, private.sales_moves, private.sales_found, private.sales_mail_checks, private.sales_mailboxes, private.host_plans, private.host_plan_comps, private.host_sales, private.host_sale_email_opt_outs, private.event_reminders, private.account_deletions, private.ticket_transfer_tokens, private.ticket_transfers, private.holder_message_stop_tokens, private.holder_message_suppressions, private.holder_message_recipients, private.holder_messages, private.email_outbox, private.cron_runs, private.retention_job_watch, private.order_detail_exports, private.order_detail_views, private.order_email_changes, private.payment_exceptions,
  private.early_charge_refunds, private.refund_status_marks, private.order_transfers, private.ticket_holds, private.ticket_hold_log, private.ticket_hold_stops, private.ticket_hold_watch, private.organiser_profile_edits, public.ticket_check_ins, public.tickets, public.event_seats, public.event_seat_maps, public.orders, private.event_promo_codes, public.event_moderation_log, public.ticket_types, public.events, public.organisers,
  auth.identities, auth.users cascade;
  update private.analytics_settings set views_tracked_since = (now() at time zone 'Australia/Melbourne')::date`;

/**
 * A real Postgres with Supabase's auth stubs and every migration in
 * supabase/migrations applied, in order — so tests exercise the exact SQL
 * and plpgsql the app runs in production.
 *
 * By default that's PGlite (in-process, nothing to install). Set
 * TEST_DATABASE_URL to a Postgres server you can create databases on to run
 * the same suite through the production driver (postgres.js) instead; each
 * test file gets its own throwaway database.
 *
 * `without` leaves migrations out (a file name, or several; they're applied in
 * file-name order), for the app on a database that doesn't have them yet;
 * `applyMissing` then applies them, or only the files it's given, in the order given.
 */
export async function createTestDb({ without: leaveOut = [] }: { without?: string | readonly string[] } = {}): Promise<{
  db: Db;
  reset: () => Promise<void>;
  /** All that was left out, or only these. */
  applyMissing: (files?: readonly string[]) => Promise<void>;
  /** The throwaway database's URL when running against a real server (TEST_DATABASE_URL), for tests that need their own connections. */
  url?: string;
}> {
  const serverUrl = process.env.TEST_DATABASE_URL;
  const without = [leaveOut].flat().sort();
  return serverUrl ? createServerTestDb(serverUrl, without) : createPgliteTestDb(without);
}

/**
 * Fails a query that returns an array type the production client doesn't know
 * (lib/server/postgres-arrays.ts: an array of an enum, say). It would get the
 * array's text there, "{a,b}", with no error; PGlite reads it as an array.
 */
function undeclaredArrays(arrays: { oid: number; type: string }[]) {
  const declared = new Set(BUILT_IN_ARRAYS.map(([, array]) => array));
  const unknown = new Map(arrays.filter(({ oid }) => !declared.has(oid)).map(({ oid, type }) => [oid, type]));
  return (columns: { name: string; type: number }[]) => {
    for (const { name, type } of columns) {
      if (unknown.has(type)) throw new Error(`Column "${name}" is ${unknown.get(type)}, which production reads as text: cast it to text[].`);
    }
  };
}
const ARRAY_TYPES = `select oid::int as oid, format_type(oid, null) as type from pg_type where typcategory = 'A'`;

async function createPgliteTestDb(without: readonly string[]) {
  const pg = new PGlite();
  for (const sql of setupSql(without)) await pg.exec(sql);
  const arrayCheck = async () => undeclaredArrays((await pg.query<{ oid: number; type: string }>(ARRAY_TYPES)).rows);
  let check = await arrayCheck();
  const db: Db = {
    async query<T>(text: string, params: unknown[] = []) {
      const { rows, fields } = await pg.query(text, params);
      check(fields.map(({ name, dataTypeID }) => ({ name, type: dataTypeID })));
      return rows as T[];
    },
  };
  return {
    db,
    reset: async () => void (await pg.exec(RESET_SQL)),
    applyMissing: async (files: readonly string[] = without) => {
      for (const file of files) await pg.exec(migrationSql(file));
      check = await arrayCheck();
    },
  };
}

async function createServerTestDb(serverUrl: string, without: readonly string[]) {
  const name = `sheltuh_test_${crypto.randomUUID().replace(/-/g, "")}`;
  const admin = postgres(serverUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${name}`);
  await admin.end();

  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  const setup = postgres(url.toString(), { max: 1, onnotice: () => {} });
  for (const sql of setupSql(without)) await setup.unsafe(sql);
  await setup.end();

  const pool = createPostgresDb(url.toString());
  const arrayCheck = async () => undeclaredArrays(await pool.query(ARRAY_TYPES));
  let check = await arrayCheck();
  const db: Db = {
    async query<T>(text: string, params?: unknown[], options?: QueryOptions) {
      const rows = await pool.query<T>(text, params, options);
      // A postgres.js result: the rows, with their columns beside them. Several statements at once are several results.
      for (const result of [rows, ...rows]) check((result as { columns?: { name: string; type: number }[] })?.columns ?? []);
      return rows;
    },
  };
  const applyMissing = async (files: readonly string[] = without) => {
    const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });
    try {
      for (const file of files) await sql.unsafe(migrationSql(file));
    } finally {
      await sql.end();
    }
    check = await arrayCheck();
  };
  return { db, reset: async () => void (await db.query(RESET_SQL)), applyMissing, url: url.toString() };
}
