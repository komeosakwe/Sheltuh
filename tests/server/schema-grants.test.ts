import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/server/db";
import { createTestDb } from "./helpers/test-db";

let db: Db;

beforeAll(async () => {
  db = (await createTestDb()).db;
});

interface FunctionLockdown {
  fn: string;
  /** Overloads with this name. */
  forms: number;
  /** Every overload sets `search_path = ''`. */
  pinned: boolean;
  /** Any overload is executable by anon, authenticated or PUBLIC. */
  client: boolean;
}

/** Per name, the `private` functions' lock-down as stored in the catalogue (names that don't exist are missing). */
function privateFunctions(names: string[]): Promise<FunctionLockdown[]> {
  return db.query<FunctionLockdown>(
    `select p.proname as fn, count(*)::int as forms,
            bool_and(exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""')) as pinned,
            bool_or(has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
              or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                          where a.grantee = 0 and a.privilege_type = 'EXECUTE')) as client
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'private' and p.proname = any($1::text[]) group by p.proname order by 1`,
    [names],
  );
}

/** What privateFunctions should return for `names` (sorted): pinned, not client-executable, one form unless `forms` says otherwise. */
function locked(names: string[], forms: Record<string, number> = {}): FunctionLockdown[] {
  return [...names].sort().map((fn) => ({ fn, forms: forms[fn] ?? 1, pinned: true, client: false }));
}

/**
 * docs/architecture.md: the browser never talks to the database. Supabase's
 * Data API is shut out by RLS *and* by having no grants for the anon and
 * authenticated roles. Supabase grants new tables to those roles by default
 * (mirrored in supabase/test/supabase-stubs.sql), so every table must revoke —
 * this fails for any table added without doing so.
 */
describe("Data API lock-out", () => {
  it("no table or view in `public` grants anything to anon or authenticated", async () => {
    const grants = await db.query(
      `select table_name, grantee, privilege_type from information_schema.role_table_grants
        where table_schema = 'public' and grantee in ('anon', 'authenticated')
        order by table_name, grantee, privilege_type`,
    );
    expect(grants).toEqual([]);
  });

  it("no column of any table in `public` or `private` is granted to anon, authenticated or PUBLIC", async () => {
    // A column-level grant (`grant select (display_name) on public.organisers
    // to anon`) doesn't show in role_table_grants, but exposes the column
    // through the Data API all the same.
    const viaInformationSchema = await db.query(
      `select table_schema, table_name, column_name, grantee, privilege_type from information_schema.role_column_grants
        where table_schema in ('public', 'private') and grantee in ('anon', 'authenticated', 'PUBLIC')
        order by 1, 2, 3, 4, 5`,
    );
    expect(viaInformationSchema).toEqual([]);
    // The same from the catalogue, which doesn't depend on which roles the
    // test connection is a member of.
    const viaCatalogue = await db.query(
      `select n.nspname as schema, c.relname as table_name, a.attname as column_name, x.privilege_type
         from pg_attribute a
         join pg_class c on c.oid = a.attrelid
         join pg_namespace n on n.oid = c.relnamespace,
              aclexplode(a.attacl) x
        where n.nspname in ('public', 'private') and a.attacl is not null
          and (x.grantee = 0 or x.grantee in ('anon'::regrole, 'authenticated'::regrole))
        order by 1, 2, 3, 4`,
    );
    expect(viaCatalogue).toEqual([]);
  });

  it("row-level security is on for every table in `public`", async () => {
    const open = await db.query(
      `select c.relname as table_name from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity order by 1`,
    );
    expect(open).toEqual([]);
  });

  it("the messaging, favourites, analytics, outbound-click, check-in and seating tables exist in `public` with RLS on, no policies and no client grants", async () => {
    const tables = [
      "conversations",
      "event_favourites",
      "event_outbound_clicks",
      "event_seat_maps",
      "event_seats",
      "event_tracking_links",
      "event_view_counts",
      "messages",
      "organiser_follows",
      "ticket_check_ins",
      "user_blocks",
    ];
    const rows = await db.query<{ table_name: string; rls: boolean; policies: number; grants: number }>(
      `select c.relname as table_name, c.relrowsecurity as rls,
              (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              (select count(*)::int from information_schema.role_table_grants g
                where g.table_schema = 'public' and g.table_name = c.relname
                  and g.grantee in ('anon', 'authenticated', 'PUBLIC')) as grants
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = any($1::text[]) order by 1`,
      [tables],
    );
    expect(rows).toEqual(tables.map((table_name) => ({ table_name, rls: true, policies: 0, grants: 0 })));
  });

  it("no sequence in `public` or `private` grants anything to anon, authenticated or PUBLIC", async () => {
    // Supabase grants new sequences (identity columns' included) to anon and
    // authenticated by default, like tables (mirrored in supabase-stubs.sql).
    const sequences = await db.query<{ seq: string }>(
      `select n.nspname || '.' || c.relname as seq from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind = 'S' and n.nspname in ('public', 'private') order by 1`,
    );
    expect(sequences.length).toBeGreaterThan(0);
    const granted = await db.query(
      `select n.nspname || '.' || c.relname as seq, a.grantee::regrole::text as grantee, a.privilege_type
         from pg_class c join pg_namespace n on n.oid = c.relnamespace,
              aclexplode(coalesce(c.relacl, acldefault('s', c.relowner))) a
        where c.relkind = 'S' and n.nspname in ('public', 'private')
          and (a.grantee = 0 or a.grantee in ('anon'::regrole, 'authenticated'::regrole))
        order by 1, 2, 3`,
    );
    expect(granted).toEqual([]);
  });

  it("tables in `private` have RLS on and grant nothing to anon, authenticated or PUBLIC", async () => {
    const tables = await db.query<{ table_name: string; rls: boolean }>(
      `select c.relname as table_name, c.relrowsecurity as rls from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'private' and c.relkind = 'r' order by 1`,
    );
    expect(tables).toEqual([
      { table_name: "account_deletion_requests", rls: true },
      { table_name: "account_deletions", rls: true },
      { table_name: "account_invites", rls: true },
      { table_name: "album_report_copies", rls: true },
      { table_name: "analytics_settings", rls: true },
      { table_name: "checkout_attempts", rls: true },
      { table_name: "checkout_expiry_checks", rls: true },
      { table_name: "client_rate_limits", rls: true },
      { table_name: "conversation_pairs", rls: true },
      { table_name: "cron_runs", rls: true },
      { table_name: "early_charge_refunds", rls: true },
      { table_name: "email_job_recipients", rls: true },
      { table_name: "email_outbox", rls: true },
      { table_name: "event_chat_members", rls: true },
      { table_name: "event_chat_messages", rls: true },
      { table_name: "event_chat_moderation_log", rls: true },
      { table_name: "event_chat_removals", rls: true },
      { table_name: "event_chats", rls: true },
      { table_name: "event_clip_uploads", rls: true },
      { table_name: "event_clips", rls: true },
      { table_name: "event_curation", rls: true },
      { table_name: "event_extra_photos", rls: true },
      { table_name: "event_image_sizes", rls: true },
      { table_name: "event_interest", rls: true },
      { table_name: "event_media_deletions", rls: true },
      { table_name: "event_photo_removals", rls: true },
      { table_name: "event_photo_uploads", rls: true },
      { table_name: "event_photos", rls: true },
      { table_name: "event_promo_codes", rls: true },
      { table_name: "event_rate_limits", rls: true },
      { table_name: "event_reminders", rls: true },
      { table_name: "event_view_cap_days", rls: true },
      { table_name: "event_waitlist", rls: true },
      { table_name: "event_waitlist_tokens", rls: true },
      { table_name: "external_event_going", rls: true },
      { table_name: "free_order_refusals", rls: true },
      { table_name: "holder_message_recipients", rls: true },
      { table_name: "holder_message_stop_tokens", rls: true },
      { table_name: "holder_message_suppressions", rls: true },
      { table_name: "holder_messages", rls: true },
      { table_name: "host_plan_comps", rls: true },
      { table_name: "host_plans", rls: true },
      { table_name: "host_sale_email_opt_outs", rls: true },
      { table_name: "host_sales", rls: true },
      { table_name: "member_follows", rls: true },
      { table_name: "member_privacy", rls: true },
      { table_name: "member_username_changes", rls: true },
      { table_name: "member_usernames", rls: true },
      { table_name: "onboarding_emails", rls: true },
      { table_name: "order_accounts", rls: true },
      { table_name: "order_detail_exports", rls: true },
      { table_name: "order_detail_views", rls: true },
      { table_name: "order_email_changes", rls: true },
      { table_name: "order_transfers", rls: true },
      { table_name: "organiser_covers", rls: true },
      { table_name: "organiser_event_announcements", rls: true },
      { table_name: "organiser_follow_tokens", rls: true },
      { table_name: "organiser_invite_links", rls: true },
      { table_name: "organiser_logos", rls: true },
      { table_name: "organiser_profile_edits", rls: true },
      { table_name: "payment_exceptions", rls: true },
      { table_name: "platform_rate_limits", rls: true },
      { table_name: "profile_avatars", rls: true },
      { table_name: "profile_covers", rls: true },
      { table_name: "profile_extras", rls: true },
      { table_name: "profile_moderation_log", rls: true },
      { table_name: "profile_photos", rls: true },
      { table_name: "rate_limits", rls: true },
      { table_name: "refund_status_marks", rls: true },
      { table_name: "report_photos", rls: true },
      { table_name: "retention_job_watch", rls: true },
      { table_name: "sales_found", rls: true },
      { table_name: "sales_hash_key", rls: true },
      { table_name: "sales_log", rls: true },
      { table_name: "sales_mail_checks", rls: true },
      { table_name: "sales_mailboxes", rls: true },
      { table_name: "sales_marks", rls: true },
      { table_name: "sales_moves", rls: true },
      { table_name: "sales_people", rls: true },
      { table_name: "sales_targets", rls: true },
      { table_name: "social_suspensions", rls: true },
      { table_name: "ticket_hold_log", rls: true },
      { table_name: "ticket_hold_stops", rls: true },
      { table_name: "ticket_hold_watch", rls: true },
      { table_name: "ticket_holds", rls: true },
      { table_name: "ticket_transfer_tokens", rls: true },
      { table_name: "ticket_transfers", rls: true },
      { table_name: "trending_snapshot", rls: true },
      { table_name: "user_report_additions", rls: true },
      { table_name: "user_reports", rls: true },
    ]);
    const grants = await db.query(
      `select table_name, grantee, privilege_type from information_schema.role_table_grants
        where table_schema = 'private' and grantee in ('anon', 'authenticated', 'PUBLIC')`,
    );
    expect(grants).toEqual([]);
  });

  it("no function in `private` is executable by anon, authenticated or PUBLIC", async () => {
    // New functions are executable by PUBLIC by default, so each migration
    // that adds one must revoke it (the schema's usage is revoked too, but
    // this keeps a mistaken grant on the schema from exposing them).
    const executable = await db.query(
      `select p.oid::regprocedure::text as fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private'
          and (has_function_privilege('anon', p.oid, 'execute')
            or has_function_privilege('authenticated', p.oid, 'execute')
            or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                        where a.grantee = 0 and a.privilege_type = 'EXECUTE'))
        order by 1`,
    );
    expect(executable).toEqual([]);
  });

  it("the admin authoring functions and platform-managed and review-hardening guards exist, pin search_path and aren't client-executable", async () => {
    const names = [
      "admin_add_event_photo",
      "admin_create_event",
      "admin_delete_event_image",
      "admin_edit_event",
      "admin_put_event_image",
      "admin_remove_event_photo",
      "admin_set_event_image_display",
      "admin_set_event_image_focus",
      "event_images_touch_event",
      "events_external_ticket_url_valid",
      "events_platform_free_only",
      "orders_platform_free_only",
      "organisers_platform_free_only",
      "ticket_check_ins_guard",
      "ticket_types_platform_free_only",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
  });

  it("the onboarding email functions and trigger exist, pin search_path and aren't client-executable", async () => {
    const names = ["lease_outbox_jobs", "organisers_onboarding_email", "queue_member_welcomes", "queue_onboarding_email"];
    expect(await privateFunctions(names)).toEqual(locked(names));
  });

  it("the delayed payouts functions and triggers exist, pin search_path, aren't security definer and aren't client-executable", async () => {
    const names = [
      "admin_transfer_action",
      "begin_transfer_create",
      "claim_due_transfers",
      "due_transfer_orders",
      "finish_order_transfer",
      "flag_transfer_after_refund",
      "order_transfers_guard",
      "orders_payout_method_frozen",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    // The transfer table has RLS on, no policies and nothing granted (the generic checks above also list it).
    const [table] = await db.query<{ rls: boolean; policies: number }>(
      `select c.relrowsecurity as rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
         from pg_class c where c.oid = to_regclass('private.order_transfers')`,
    );
    expect(table).toEqual({ rls: true, policies: 0 });
  });

  it("release_tickets exists, pins search_path, isn't security definer and isn't client-executable", async () => {
    const names = ["release_tickets"];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const rows = await db.query<{ definer: boolean }>(
      `select p.prosecdef as definer from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = 'release_tickets'`,
    );
    expect(rows).toEqual([{ definer: false }]);
  });

  it("the trending functions exist, pin search_path and aren't client-executable", async () => {
    const names = [
      "refresh_trending",
      "set_event_curation",
      "trending_day_utility",
      "trending_decay",
      "trending_proximity",
      "trending_shrink",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
  });

  it("the waitlist functions and triggers exist, pin search_path and aren't client-executable", async () => {
    const names = [
      "claim_outbox_jobs",
      "confirm_waitlist_join",
      "events_waitlist_release",
      "join_waitlist",
      "leave_waitlist",
      "notify_waitlist",
      "request_waitlist_join",
      "ticket_types_waitlist_release",
      "waitlist_join_state",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    // The waitlist's personal data has no policies (RLS on, nothing allowed to the Data API).
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p join pg_class c on c.oid = p.polrelid
         join pg_namespace s on s.oid = c.relnamespace
        where s.nspname = 'private' and c.relname in ('event_waitlist', 'event_waitlist_tokens')`,
    );
    expect(policies.n).toBe(0);
  });

  it("the reserved seating functions and triggers (and the per-client hold limit's) exist, pin search_path and aren't client-executable", async () => {
    const names = [
      "admin_replace_seat_map",
      "admin_set_event_ticketing",
      "check_in_ticket",
      "clear_seat_map",
      "confirm_free_order",
      "delete_seat_map",
      "edit_event_draft",
      "event_seat_maps_sheltuh_only",
      "event_seat_maps_touch_event",
      "fulfil_order",
      "hold_seats",
      "lock_event_seats",
      "order_seats_match",
      "place_free_seated_order",
      "purge_operational_data",
      "record_payment_refund",
      "release_seat_holds",
      "replace_seat_map",
      "request_free_seated_order",
      "seat_map_summary",
      "take_client_rate_limit",
      "take_seat_hold_attempt",
      "ticket_types_seated_capacity",
      "unavailable_seats",
      "write_seat_map",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names, { record_payment_refund: 2, admin_set_event_ticketing: 2 }));
    // The version sequence isn't the Data API's either.
    const [seq] = await db.query<{ granted: number }>(
      `select count(*)::int as granted from pg_class c, aclexplode(coalesce(c.relacl, acldefault('s', c.relowner))) a
        where c.oid = 'private.seat_map_versions'::regclass and (a.grantee = 0 or a.grantee in ('anon'::regrole, 'authenticated'::regrole))`,
    );
    expect(seq.granted).toBe(0);
  });

  it("Support Sheltüh: orders.support_cents is checked in the database, and hold_seats keeps one locked-down form taking it", async () => {
    const constraints = await db.query<{ conname: string }>(
      `select conname from pg_constraint where conrelid = 'public.orders'::regclass and contype = 'c' and conname like 'orders_support%' order by 1`,
    );
    expect(constraints.map((c) => c.conname)).toEqual([
      "orders_support_cents_check",
      "orders_support_in_total",
      "orders_support_paid_only",
    ]);
    expect(await privateFunctions(["hold_seats"])).toEqual(locked(["hold_seats"]));
    const [hold] = await db.query<{ defaults: number; names: string[] }>(
      `select p.pronargdefaults::int as defaults, p.proargnames as names
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname = 'hold_seats'`,
    );
    // p_support_cents and p_buyer_name (20261122000000_order_buyer_details.sql), then p_hold_tickets,
    // p_client_key and p_limits (20261230000000_ga_ticket_holds.sql): the previous app's 20-argument call still works.
    expect(hold.defaults).toBe(5);
    expect(hold.names).toContain("p_support_cents");
    expect(hold.names).toContain("p_buyer_name");
    expect(hold.names).toContain("p_hold_tickets");
  });

  it("general admission holds: the table has RLS, no policies and no grants; the functions and trigger are locked down", async () => {
    const names = [
      "ticket_type_held",
      "orders_release_ticket_holds",
      "orders_extend_ticket_holds",
      "extend_order_hold",
      "ticket_type_locks",
      "hold_order_tickets",
      "create_ga_order",
      "fulfil_order_detailed",
      "watch_ticket_holds",
      "admin_release_ticket_holds",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query<{ proname: string }>(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    for (const name of ["ticket_holds", "ticket_hold_log", "ticket_hold_stops", "ticket_hold_watch"]) {
      const [table] = await db.query<{ rls: boolean; policies: number; granted: number }>(
        `select c.relrowsecurity as rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
                (select count(*)::int from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
                  where a.grantee = 0 or a.grantee in ('anon'::regrole, 'authenticated'::regrole)) as granted
           from pg_class c where c.oid = to_regclass('private.' || $1)`,
        [name],
      );
      expect(table, name).toEqual({ rls: true, policies: 0, granted: 0 });
    }
    const triggers = await db.query<{ tgname: string }>(
      `select tgname from pg_trigger where tgrelid = 'public.orders'::regclass and tgname in ('orders_release_ticket_holds', 'orders_extend_ticket_holds')`,
    );
    expect(triggers).toHaveLength(2);
  });

  it("buyer details: the order-creating functions take a trailing p_buyer_name, and the audit helpers are locked down", async () => {
    const names = [
      "hold_seats",
      "place_free_order",
      "place_free_seated_order",
      "request_free_order",
      "request_free_seated_order",
      "record_order_export",
      "take_order_detail_budget",
      "orders_details_notice",
      "orders_details_immutable",
    ];
    // request_free_order keeps its 13-argument delegating form for the previous release.
    expect(await privateFunctions(names)).toEqual(locked(names, { request_free_order: 2 }));
    // Every overload that takes a name (all but request_free_order's 13-argument form) has it as a defaulted argument.
    const rows = await db.query<{ fn: string; args: number; named: boolean }>(
      `select p.proname as fn, p.pronargs::int as args, 'p_buyer_name' = any(p.proargnames) as named
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname = any($1::text[]) and p.pronargdefaults > 0
          and 'p_buyer_name' = any(p.proargnames) order by 1`,
      [["hold_seats", "place_free_order", "place_free_seated_order", "request_free_order", "request_free_seated_order"]],
    );
    expect(rows.map((r) => r.fn)).toEqual([
      "hold_seats",
      "place_free_order",
      "place_free_seated_order",
      "request_free_order",
      "request_free_seated_order",
    ]);
    const [audit] = await db.query<{ columns: string[] }>(
      `select array_agg(column_name::text order by ordinal_position) as columns
         from information_schema.columns where table_schema = 'private' and table_name = 'order_detail_exports'`,
    );
    // No buyer data in the audit log.
    expect(audit.columns).toEqual(["id", "event_id", "organiser_id", "actor_id", "row_count", "created_at"]);
  });

  it("the member profile and organiser follow functions and triggers exist, pin search_path and aren't client-executable", async () => {
    const names = [
      "admin_remove_featured_video",
      "admin_remove_profile_content",
      "claim_email_outbox",
      "create_block_by_profile",
      "edit_organiser_profile",
      "events_followers_announce",
      "file_profile_report",
      "follow_organiser",
      "member_profile_visible",
      "notify_followers",
      "request_conversation_by_profile",
      "unsubscribe_follow",
      "user_reports_target_type",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    // Photos, follows, tokens and the moderation log: RLS on, no policies.
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p join pg_class c on c.oid = p.polrelid
        where c.relname in ('profile_avatars', 'profile_moderation_log', 'organiser_follows',
                            'organiser_follow_tokens', 'organiser_event_announcements')`,
    );
    expect(policies.n).toBe(0);
  });

  it("the member photo functions exist, pin search_path, aren't security definer or client-executable; the table has RLS, no policies and no grants", async () => {
    const names = ["add_profile_photo", "profile_photos_cap"];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query<{ fn: string; definer: boolean }>(
      `select p.proname as fn, p.prosecdef as definer from pg_proc p
        where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) order by 1`,
      [names],
    );
    expect(definers).toEqual(names.map((fn) => ({ fn, definer: false })));
    const [table] = await db.query<{ rls: boolean; policies: number; grants: number }>(
      `select c.relrowsecurity as rls,
              (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              (select count(*)::int from information_schema.role_table_grants g
                where g.table_schema = 'private' and g.table_name = c.relname
                  and g.grantee in ('anon', 'authenticated', 'PUBLIC')) as grants
         from pg_class c where c.oid = 'private.profile_photos'::regclass`,
    );
    expect(table).toEqual({ rls: true, policies: 0, grants: 0 });
  });

  it("the organiser logo functions exist, pin search_path and aren't client-executable", async () => {
    const names = ["admin_remove_organiser_logo", "delete_organiser_logo", "put_organiser_logo"];
    const rows = await db.query<{ fn: string; pinned: boolean; client: boolean }>(
      `select p.proname as fn,
              exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""') as pinned,
              has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            where a.grantee = 0 and a.privilege_type = 'EXECUTE') as client
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname = any($1::text[]) order by 1`,
      [names],
    );
    expect(rows).toEqual(names.map((fn) => ({ fn, pinned: true, client: false })));
    // The logos: RLS on, no policies.
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p join pg_class c on c.oid = p.polrelid
         join pg_namespace s on s.oid = c.relnamespace
        where s.nspname = 'private' and c.relname = 'organiser_logos'`,
    );
    expect(policies.n).toBe(0);
  });

  it("the organiser cover functions exist, pin search_path and aren't client-executable", async () => {
    const names = ["admin_remove_organiser_cover", "delete_organiser_cover", "put_organiser_cover"];
    const rows = await db.query<{ fn: string; pinned: boolean; client: boolean }>(
      `select p.proname as fn,
              exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""') as pinned,
              has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            where a.grantee = 0 and a.privilege_type = 'EXECUTE') as client
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname = any($1::text[]) order by 1`,
      [names],
    );
    expect(rows).toEqual(names.map((fn) => ({ fn, pinned: true, client: false })));
    // The covers: RLS on, no policies.
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p join pg_class c on c.oid = p.polrelid
         join pg_namespace s on s.oid = c.relnamespace
        where s.nspname = 'private' and c.relname = 'organiser_covers'`,
    );
    expect(policies.n).toBe(0);
  });

  it("the organiser tag functions and trigger exist, pin search_path and aren't client-executable", async () => {
    const names = [
      "admin_remove_organiser_custom_tags",
      "organiser_custom_tag_ok",
      "organisers_custom_tags_valid",
      "set_organiser_tags",
    ];
    const rows = await db.query<{ fn: string; pinned: boolean; client: boolean }>(
      `select p.proname as fn,
              exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""') as pinned,
              has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            where a.grantee = 0 and a.privilege_type = 'EXECUTE') as client
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname = any($1::text[]) order by 1`,
      [names],
    );
    expect(rows).toEqual(names.map((fn) => ({ fn, pinned: true, client: false })));
    const [trigger] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_trigger
        where tgname = 'organisers_custom_tags_valid' and tgrelid = 'public.organisers'::regclass and not tgisinternal`,
    );
    expect(trigger.n).toBe(1);
  });

  it("the username functions and triggers exist, pin search_path, aren't security definer and aren't client-executable", async () => {
    const names = [
      "admin_remove_profile_content",
      "claim_member_username",
      "clear_member_username",
      "file_profile_report",
      "member_username_key",
      "member_username_ok",
      "member_username_state",
      "member_usernames_hold",
      "member_usernames_valid",
      "purge_social_data",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const [definer] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definer.n).toBe(0);
    const triggers = await db.query<{ tgname: string }>(
      `select tgname from pg_trigger where tgrelid = 'private.member_usernames'::regclass and not tgisinternal order by 1`,
    );
    expect(triggers.map((t) => t.tgname)).toEqual(["member_usernames_hold", "member_usernames_valid"]);
    // Both tables: RLS on, no policies, no grants.
    const tables = await db.query<{ table_name: string; rls: boolean; policies: number; grants: number }>(
      `select c.relname as table_name, c.relrowsecurity as rls,
              (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              (select count(*)::int from information_schema.role_table_grants g
                where g.table_schema = 'private' and g.table_name = c.relname
                  and g.grantee in ('anon', 'authenticated', 'PUBLIC')) as grants
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'private' and c.relname in ('member_usernames', 'member_username_changes') order by 1`,
    );
    expect(tables).toEqual([
      { table_name: "member_username_changes", rls: true, policies: 0, grants: 0 },
      { table_name: "member_usernames", rls: true, policies: 0, grants: 0 },
    ]);
  });

  it("the ticket transfer functions and triggers exist, pin search_path, aren't security definer and aren't client-executable", async () => {
    const names = [
      "accept_ticket_transfer",
      "cancel_ticket_transfer",
      "check_in_ticket",
      "create_holder_ticket_transfer",
      "create_ticket_transfer",
      "decline_ticket_transfer",
      "expire_overdue_ticket_offer",
      "expire_ticket_transfers",
      "insert_ticket_offer",
      "member_held_tickets",
      "order_email_change_block",
      "person_name_ok",
      "purge_operational_data",
      "set_going",
      "ticket_offer_refusal",
      "ticket_transfers_guard",
      "tickets_code_not_reissued",
      "undo_check_in",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const [definer] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definer.n).toBe(0);
    const triggers = await db.query<{ tgname: string; table: string }>(
      `select tgname, tgrelid::regclass::text as table from pg_trigger
        where tgname in ('ticket_transfers_guard', 'tickets_code_not_reissued') and not tgisinternal order by 1`,
    );
    expect(triggers).toEqual([
      { tgname: "ticket_transfers_guard", table: "private.ticket_transfers" },
      { tgname: "tickets_code_not_reissued", table: "tickets" },
    ]);
    const tables = await db.query<{ table_name: string; rls: boolean; policies: number; grants: number }>(
      `select c.relname as table_name, c.relrowsecurity as rls,
              (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              (select count(*)::int from information_schema.role_table_grants g
                where g.table_schema = 'private' and g.table_name = c.relname
                  and g.grantee in ('anon', 'authenticated', 'PUBLIC')) as grants
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'private' and c.relname in ('ticket_transfers', 'ticket_transfer_tokens') order by 1`,
    );
    expect(tables).toEqual([
      { table_name: "ticket_transfer_tokens", rls: true, policies: 0, grants: 0 },
      { table_name: "ticket_transfers", rls: true, policies: 0, grants: 0 },
    ]);
  });

  it("the event clip functions and trigger exist, pin search_path and aren't client-executable", async () => {
    const names = ["delete_event_clip", "event_clips_touch_event", "lock_event_for_clip", "put_event_clip"];
    const rows = await db.query<{ fn: string; pinned: boolean; client: boolean }>(
      `select p.proname as fn,
              exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""') as pinned,
              has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            where a.grantee = 0 and a.privilege_type = 'EXECUTE') as client
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname = any($1::text[]) order by 1`,
      [names],
    );
    expect(rows).toEqual(names.map((fn) => ({ fn, pinned: true, client: false })));
    // The clips' details and the issued upload ids: RLS on, no policies.
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p join pg_class c on c.oid = p.polrelid
         join pg_namespace s on s.oid = c.relnamespace
        where s.nspname = 'private' and c.relname in ('event_clips', 'event_clip_uploads')`,
    );
    expect(policies.n).toBe(0);
    // The bytes: a private bucket, and no storage.objects policy lets a
    // client at it (or at anything else).
    const buckets = await db.query(
      `select id, public, file_size_limit::int as "fileSizeLimit", allowed_mime_types as "allowedMimeTypes"
         from storage.buckets where id = 'event-clips'`,
    );
    expect(buckets).toEqual([
      { id: "event-clips", public: false, fileSizeLimit: 10485760, allowedMimeTypes: ["video/mp4", "video/quicktime"] },
    ]);
    const [storagePolicies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p join pg_class c on c.oid = p.polrelid
         join pg_namespace s on s.oid = c.relnamespace
        where s.nspname = 'storage'`,
    );
    expect(storagePolicies.n).toBe(0);
  });

  it("the account invite functions exist, pin search_path, aren't security definer and aren't client-executable", async () => {
    const names = [
      "accept_account_invite",
      "account_invite_inviter_is_admin",
      "create_account_invite",
      "issue_invite_account_link",
      "purge_operational_data",
      "resend_account_invite",
    ];
    const rows = await db.query<{ fn: string; pinned: boolean; definer: boolean; client: boolean }>(
      `select p.proname as fn,
              exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""') as pinned,
              p.prosecdef as definer,
              has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            where a.grantee = 0 and a.privilege_type = 'EXECUTE') as client
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname = any($1::text[]) order by 1`,
      [names],
    );
    expect(rows).toEqual(names.map((fn) => ({ fn, pinned: true, definer: false, client: false })));
    // The invites (addresses, token hashes): RLS on, no policies, no client grants.
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p join pg_class c on c.oid = p.polrelid
         join pg_namespace s on s.oid = c.relnamespace
        where s.nspname = 'private' and c.relname = 'account_invites'`,
    );
    expect(policies.n).toBe(0);
    const grants = await db.query(
      `select grantee, privilege_type from information_schema.role_table_grants
        where table_schema = 'private' and table_name = 'account_invites' and grantee in ('anon', 'authenticated', 'PUBLIC')`,
    );
    expect(grants).toEqual([]);
  });

  it("the refund policy's functions pin search_path, aren't security definer and aren't client-executable", async () => {
    const names = ["admin_edit_event", "create_event_draft", "edit_event_draft", "refund_policy_tightens"];
    const rows = await db.query<{ fn: string; pinned: boolean; definer: boolean; client: boolean }>(
      `select p.proname as fn,
              exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""') as pinned,
              p.prosecdef as definer,
              has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            where a.grantee = 0 and a.privilege_type = 'EXECUTE') as client
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname = any($1::text[]) order by 1`,
      [names],
    );
    expect(rows).toEqual(names.map((fn) => ({ fn, pinned: true, definer: false, client: false })));
    // The columns carry no grants of their own (the table's lock-out covers them; checked above for every column).
    const columns = await db.query<{ column_name: string; is_nullable: string; column_default: string | null }>(
      `select column_name, is_nullable, column_default from information_schema.columns
        where table_schema = 'public' and table_name = 'events' and column_name in ('refund_policy', 'refund_days')
        order by 1`,
    );
    expect(columns).toEqual([
      { column_name: "refund_days", is_nullable: "YES", column_default: null },
      { column_name: "refund_policy", is_nullable: "NO", column_default: "'no_change_of_mind'::text" },
    ]);
  });

  it("the event place functions pin search_path, aren't security definer or client-executable; the columns have their defaults", async () => {
    // 20261110000000_event_place_time_zone.sql redefines these three.
    const names = ["admin_edit_event", "create_event_draft", "edit_event_draft"];
    const rows = await db.query<{ fn: string; pinned: boolean; definer: boolean; client: boolean }>(
      `select p.proname as fn,
              exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""') as pinned,
              p.prosecdef as definer,
              has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            where a.grantee = 0 and a.privilege_type = 'EXECUTE') as client
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname = any($1::text[]) order by 1`,
      [names],
    );
    expect(rows).toEqual(names.map((fn) => ({ fn, pinned: true, definer: false, client: false })));
    // No grants of their own (the table's lock-out covers them; checked above for every column).
    const columns = await db.query<{ column_name: string; is_nullable: string; column_default: string | null }>(
      `select column_name, is_nullable, column_default from information_schema.columns
        where table_schema = 'public' and table_name = 'events' and column_name in ('state', 'time_zone')
        order by 1`,
    );
    expect(columns).toEqual([
      { column_name: "state", is_nullable: "NO", column_default: "'VIC'::text" },
      { column_name: "time_zone", is_nullable: "NO", column_default: "'Australia/Melbourne'::text" },
    ]);
  });

  it("the payment reconciliation functions exist (both record_payment_refund forms), pin search_path and aren't client-executable", async () => {
    const names = [
      "claim_email_outbox",
      "fulfil_order",
      "fulfil_order_detailed",
      "lease_outbox_jobs",
      "lock_payment_intent",
      "purge_operational_data",
      "raise_payment_exception",
      "record_payment_refund",
      "record_refund_status",
      "resolve_payment_exception",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names, { record_payment_refund: 2 }));
    // The new tables: RLS on, no policies.
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p join pg_class c on c.oid = p.polrelid
         join pg_namespace s on s.oid = c.relnamespace
        where s.nspname = 'private' and c.relname in ('payment_exceptions', 'early_charge_refunds', 'refund_status_marks')`,
    );
    expect(policies.n).toBe(0);
  });

  it("the dispute record and unpaid order clearing functions pin search_path and aren't client-executable", async () => {
    const names = ["clear_unpaid_order_details", "record_payment_dispute"];
    expect(await privateFunctions(names)).toEqual(locked(names));
  });

  it("the sale email functions pin search_path, aren't security definer or client-executable; their tables have no policies", async () => {
    const names = [
      "claim_host_sales",
      "lease_host_sale_job",
      "queue_host_sale_emails",
      "record_host_sale",
      "release_host_sale_email",
      "set_host_sale_emails",
      "start_host_sale_email",
      "take_host_sale_allowance",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p where p.polrelid in ('private.host_sales'::regclass, 'private.host_sale_email_opt_outs'::regclass)`,
    );
    expect(policies.n).toBe(0);
  });

  it("the promo code functions pin search_path, aren't security definer or client-executable; event_promo_codes has no policies", async () => {
    const names = ["confirm_free_order", "create_promo_code", "lock_promo_code", "orders_promo_code", "promo_code_state", "promo_code_uses"];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p where p.polrelid = 'private.event_promo_codes'::regclass`,
    );
    expect(policies.n).toBe(0);
  });

  it("the free Pro access functions pin search_path, aren't security definer or client-executable; the plan tables have no policies", async () => {
    const names = ["end_host_plan_comp", "grant_host_plan_comp"];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p where p.polrelid in ('private.host_plans'::regclass, 'private.host_plan_comps'::regclass)`,
    );
    expect(policies.n).toBe(0);
  });

  it("the email outbox health function exists, pins search_path and isn't client-executable; cron_runs has no policies", async () => {
    expect(await privateFunctions(["email_outbox_health"])).toEqual(locked(["email_outbox_health"]));
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p where p.polrelid = 'private.cron_runs'::regclass`,
    );
    expect(policies.n).toBe(0);
  });

  it("the checkout attempt functions exist, pin search_path and aren't client-executable; checkout_attempts has no policies", async () => {
    const names = [
      "begin_checkout_attempt",
      "checkout_attempt_state",
      "claim_free_order_link",
      "fail_checkout_attempt",
      "finish_checkout_attempt",
      "place_free_order_once",
      "purge_operational_data",
      "queue_checkout_surge_alert",
      "release_checkout_order",
      "renew_free_order_link",
      "request_free_order_once",
      "take_checkout_attempt",
      "take_checkout_limits",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p where p.polrelid = 'private.checkout_attempts'::regclass`,
    );
    expect(policies.n).toBe(0);
  });

  it("the checkout pay deadline's functions exist, pin search_path, aren't security definer or client-executable; checkout_expiry_checks has no policies", async () => {
    const names = ["claim_overdue_checkouts", "finish_checkout_expiry"];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    const [table] = await db.query<{ rls: boolean; policies: number }>(
      `select c.relrowsecurity as rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
         from pg_class c where c.oid = to_regclass('private.checkout_expiry_checks')`,
    );
    expect(table).toEqual({ rls: true, policies: 0 });
  });

  it("the external going functions exist, pin search_path and aren't client-executable; external_event_going has no policies", async () => {
    const names = ["external_going_state", "set_external_going", "unset_external_going"];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p where p.polrelid = 'private.external_event_going'::regclass`,
    );
    expect(policies.n).toBe(0);
  });

  it("the event interest functions exist, pin search_path and aren't client-executable; event_interest has no policies", async () => {
    const names = ["event_interest_state", "set_event_interest", "unset_event_interest"];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p where p.polrelid = 'private.event_interest'::regclass`,
    );
    expect(policies.n).toBe(0);
  });

  it("the member privacy, follow and Been to functions and trigger exist, pin search_path, aren't security definer or client-executable; their tables have no policies", async () => {
    const names = [
      "answer_follow_request",
      "decline_follow_requests",
      "create_block",
      "follow_member",
      "lock_member_pair",
      "member_been_to",
      "member_hides_going",
      "profiles_end_follows",
      "request_conversation",
      "request_conversation_by_profile",
      "set_member_privacy",
      "unfollow_member",
      "user_blocks_end_follows",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p
        where p.polrelid in ('private.member_privacy'::regclass, 'private.member_follows'::regclass, 'private.order_accounts'::regclass)`,
    );
    expect(policies.n).toBe(0);
  });

  it("the profile extras and event report functions exist, pin search_path, aren't security definer or client-executable; the tables have no policies", async () => {
    const names = [
      "add_to_open_report",
      "admin_remove_profile_content",
      "file_event_report",
      "file_profile_report",
      "profile_interests_ok",
      "profile_links_ok",
      "purge_social_data",
      "resolve_report",
      "resolve_report_seen",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    const [policies] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_policy p
        where p.polrelid in ('private.profile_covers'::regclass, 'private.profile_extras'::regclass, 'private.user_report_additions'::regclass)`,
    );
    expect(policies.n).toBe(0);
  });

  it("the group ticket functions and triggers exist, pin search_path, aren't security definer or client-executable; the constraints and columns exist", async () => {
    const names = ["fulfil_order_detailed", "order_group_size", "record_payment_refund", "ticket_types_admits_frozen"];
    // record_payment_refund has two forms: the 6-argument one, and the previous app version's 3-argument wrapper of it.
    expect(await privateFunctions(names)).toEqual(locked(names, { record_payment_refund: 2 }));
    const definers = await db.query<{ fn: string; definer: boolean }>(
      `select p.proname as fn, p.prosecdef as definer from pg_proc p
        where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) order by 1`,
      [names],
    );
    expect(definers.every((r) => !r.definer)).toBe(true);
    const triggers = await db.query<{ tgname: string }>(
      `select t.tgname from pg_trigger t where not t.tgisinternal and t.tgname = 'ticket_types_admits_frozen'`,
    );
    expect(triggers).toEqual([{ tgname: "ticket_types_admits_frozen" }]);
    const constraints = await db.query<{ conname: string }>(
      `select conname from pg_constraint
        where conrelid in ('public.ticket_types'::regclass, 'public.tickets'::regclass)
          and conname in ('ticket_types_admits_range', 'ticket_types_admits_multiple', 'ticket_types_group_paid',
                          'ticket_types_admits_ga_only', 'tickets_group_size_range') order by 1`,
    );
    expect(constraints.map((c) => c.conname)).toEqual([
      "ticket_types_admits_ga_only",
      "ticket_types_admits_multiple",
      "ticket_types_admits_range",
      "ticket_types_group_paid",
      "tickets_group_size_range",
    ]);
    // Existing rows are single tickets.
    const [columns] = await db.query<{ admits: string; group_size: string }>(
      `select (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'ticket_types' and column_name = 'admits') as admits,
              (select is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'tickets' and column_name = 'group_size') as group_size`,
    );
    expect(columns).toEqual({ admits: "1", group_size: "YES" });
  });

  it("the sequential release functions and triggers exist, pin search_path, aren't security definer or client-executable; the constraints exist", async () => {
    const names = ["orders_tiers_open", "replace_ticket_types", "set_ticket_lock", "ticket_type_locks", "ticket_types_sold_out_at"];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query<{ fn: string; definer: boolean }>(
      `select p.proname as fn, p.prosecdef as definer from pg_proc p
        where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) order by 1`,
      [names],
    );
    expect(definers.every((r) => !r.definer)).toBe(true);
    const triggers = await db.query<{ tgname: string }>(
      `select t.tgname from pg_trigger t
        where not t.tgisinternal and t.tgname in ('orders_tiers_open', 'ticket_types_sold_out_at') order by 1`,
    );
    expect(triggers).toEqual([{ tgname: "orders_tiers_open" }, { tgname: "ticket_types_sold_out_at" }]);
    const constraints = await db.query<{ conname: string }>(
      `select conname from pg_constraint
        where conrelid = 'public.ticket_types'::regclass and conname in ('ticket_types_lock_not_first', 'ticket_types_lock_ga_only') order by 1`,
    );
    expect(constraints).toEqual([{ conname: "ticket_types_lock_ga_only" }, { conname: "ticket_types_lock_not_first" }]);
  });

  it("the reminder and ticket-holder message functions exist, pin search_path, aren't security definer or client-executable; their tables have RLS, no policies and no grants", async () => {
    const names = [
      "cancel_holder_message",
      "email_recipient_hash",
      "holder_message_audience",
      "purge_operational_data",
      "queue_event_reminders",
      "send_holder_message",
      "stop_holder_messages",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query<{ fn: string; definer: boolean }>(
      `select p.proname as fn, p.prosecdef as definer from pg_proc p
        where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) order by 1`,
      [names],
    );
    expect(definers.every((r) => !r.definer)).toBe(true);
    const tables = [
      "event_reminders",
      "holder_message_recipients",
      "holder_message_stop_tokens",
      "holder_message_suppressions",
      "holder_messages",
    ];
    const rows = await db.query<{ table_name: string; rls: boolean; policies: number; grants: number }>(
      `select c.relname as table_name, c.relrowsecurity as rls,
              (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              (select count(*)::int from information_schema.role_table_grants g
                where g.table_schema = 'private' and g.table_name = c.relname
                  and g.grantee in ('anon', 'authenticated', 'PUBLIC')) as grants
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'private' and c.relname = any($1::text[]) order by 1`,
      [tables],
    );
    expect(rows).toEqual(tables.map((table_name) => ({ table_name, rls: true, policies: 0, grants: 0 })));
    // The outbox accepts the two new kinds, each with its own key and no other.
    const kinds = await db.query<{ def: string }>(
      `select pg_get_constraintdef(c.oid) as def from pg_constraint c
        where c.conrelid = 'private.email_outbox'::regclass and c.conname = 'email_outbox_kind_check'`,
    );
    expect(kinds[0].def).toContain("event_reminder");
    expect(kinds[0].def).toContain("holder_message");
  });

  it("the order email change functions and trigger exist, pin search_path, aren't security definer or client-executable; the log has RLS, no policies and no grants", async () => {
    const names = [
      "admin_change_order_email",
      "buyer_change_order_email",
      "change_order_email",
      "mask_email",
      "order_email_change_block",
      "order_email_changes_append_only",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    const [table] = await db.query<{ rls: boolean; policies: number; grants: number }>(
      `select c.relrowsecurity as rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              -- The table's ACL itself (grantee 0 is PUBLIC, which role_table_grants can leave out).
              (select count(*)::int from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
                where a.grantee = 0 or a.grantee in ('anon'::regrole, 'authenticated'::regrole)) as grants
         from pg_class c where c.oid = to_regclass('private.order_email_changes')`,
    );
    expect(table).toEqual({ rls: true, policies: 0, grants: 0 });
    // The masked addresses only: never a column that could hold a full address or a token.
    const [log] = await db.query<{ columns: string[] }>(
      `select array_agg(column_name::text order by ordinal_position) as columns
         from information_schema.columns where table_schema = 'private' and table_name = 'order_email_changes'`,
    );
    expect(log.columns).toEqual([
      "id",
      "order_id",
      "changed_by",
      "admin_id",
      "reason",
      "old_email_masked",
      "new_email_masked",
      "created_at",
    ]);
  });

  it("the age restriction, section, Who's Going setting and live edit functions exist, pin search_path, aren't security definer or client-executable", async () => {
    const names = [
      "age_restriction_rank",
      "event_playlist_url_ok",
      "event_section_body_ok",
      "event_section_ok",
      "event_sections_of",
      "event_sections_ok",
      "set_event_whos_going",
      "organiser_edit_live_event",
      "live_edit_log_value",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    const checks = await db.query<{ conname: string }>(
      `select conname from pg_constraint where conrelid = 'public.events'::regclass
          and conname in ('events_age_restriction_check', 'events_sections_check') order by 1`,
    );
    expect(checks.map((c) => c.conname)).toEqual(["events_age_restriction_check", "events_sections_check"]);
  });

  it("the account deletion functions exist, pin search_path, aren't security definer or client-executable; the log has RLS, no policies and no grants", async () => {
    const names = ["account_closed_by_support", "account_needs_support", "delete_account", "purge_account_deletions", "withdraw_buyer_details"];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    const [table] = await db.query<{ rls: boolean; policies: number; grants: number }>(
      `select c.relrowsecurity as rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              (select count(*)::int from information_schema.role_table_grants g
                where g.table_schema = 'private' and g.table_name = c.relname
                  and g.grantee in ('anon', 'authenticated', 'PUBLIC')) as grants
         from pg_class c where c.oid = 'private.account_deletions'::regclass`,
    );
    expect(table).toEqual({ rls: true, policies: 0, grants: 0 });
    // The outbox accepts the note's kind, with the address as its only key; no other kind may carry one.
    const [checks] = await db.query<{ kinds: string; keys: string }>(
      `select (select pg_get_constraintdef(c.oid) from pg_constraint c
                where c.conrelid = 'private.email_outbox'::regclass and c.conname = 'email_outbox_kind_check') as kinds,
              (select pg_get_constraintdef(c.oid) from pg_constraint c
                where c.conrelid = 'private.email_outbox'::regclass and c.conname = 'email_outbox_kind_key') as keys`,
    );
    for (const kind of ["account_deleted", "host_sale", "ticket_email"]) expect(checks.kinds).toContain(kind);
    expect(checks.keys).toContain("account_deleted_email IS NULL");
    await expect(
      db.query(`insert into private.email_outbox (kind, order_id, account_deleted_email) values ('account_deleted', 'x', 'a@example.com')`),
    ).rejects.toThrow();
    await expect(
      db.query(`insert into private.email_outbox (kind, host_sale_event_id, account_deleted_email) values ('host_sale', gen_random_uuid(), 'a@example.com')`),
    ).rejects.toThrow();
  });

  it("the host deletion request functions and trigger pin search_path, aren't security definer or client-executable; the table has RLS, no policies and no grants", async () => {
    const names = ["account_deletion_requests_guard", "complete_account_deletion", "request_account_deletion", "withdraw_account_deletion"];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    const [table] = await db.query<{ rls: boolean; policies: number; grants: number; sequence_grants: number }>(
      `select c.relrowsecurity as rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              -- The table's ACL itself (grantee 0 is PUBLIC, which role_table_grants can leave out).
              (select count(*)::int from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
                where a.grantee = 0 or a.grantee in ('anon'::regrole, 'authenticated'::regrole)) as grants,
              (select count(*)::int from pg_class s, aclexplode(coalesce(s.relacl, acldefault('S', s.relowner))) a
                where s.oid = 'private.account_deletion_requests_id_seq'::regclass
                  and (a.grantee = 0 or a.grantee in ('anon'::regrole, 'authenticated'::regrole))) as sequence_grants
         from pg_class c where c.oid = 'private.account_deletion_requests'::regclass`,
    );
    expect(table).toEqual({ rls: true, policies: 0, grants: 0, sequence_grants: 0 });
    // No email, name or free text: support reads them from the account and the organiser.
    const [columns] = await db.query<{ columns: string[] }>(
      `select array_agg(column_name::text order by ordinal_position) as columns
         from information_schema.columns where table_schema = 'private' and table_name = 'account_deletion_requests'`,
    );
    expect(columns.columns).toEqual(["id", "user_id", "status", "requested_at", "resolved_at"]);
  });

  it("the event chat functions and triggers exist, pin search_path, aren't security definer or client-executable; the tables have RLS, no policies and no grants", async () => {
    const names = [
      "create_block_by_chat_member",
      "event_chat_display_name",
      "event_chat_messages_removed",
      "file_event_chat_report",
      "is_event_chat_host",
      "join_event_chat",
      "leave_event_chat",
      "mute_event_chat_member",
      "profiles_end_event_chats",
      "purge_event_media",
      "send_event_chat_message",
      "set_event_chat_lock",
      "set_event_chat_message_hidden",
      "set_event_chat_settings",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    const tables = ["event_chat_members", "event_chat_messages", "event_chat_moderation_log", "event_chat_removals", "event_chats"];
    const rows = await db.query<{ table_name: string; rls: boolean; policies: number; grants: number }>(
      `select c.relname as table_name, c.relrowsecurity as rls,
              (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              (select count(*)::int from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
                where a.grantee = 0 or a.grantee in ('anon'::regrole, 'authenticated'::regrole)) as grants
         from pg_class c where c.relnamespace = to_regnamespace('private') and c.relname = any($1::text[]) order by 1`,
      [tables],
    );
    expect(rows).toEqual(tables.map((table_name) => ({ table_name, rls: true, policies: 0, grants: 0 })));
    const [triggers] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_trigger
        where tgname in ('event_chat_messages_removed', 'profiles_end_event_chats') and not tgisinternal`,
    );
    expect(triggers.n).toBe(2);
  });

  it("the event album functions and triggers exist, pin search_path, aren't security definer or client-executable; the tables have RLS, no policies and no grants", async () => {
    const names = [
      "add_event_photo",
      "claim_event_photo_upload",
      "create_event_photo_upload",
      "event_photos_cap",
      "event_photos_removed",
      "file_event_photo_report",
      "purge_event_media",
      "remove_event_photo",
      "save_album_report_copy",
      "set_event_album_settings",
      "set_event_photo_hidden",
    ];
    expect(await privateFunctions(names)).toEqual(locked(names));
    const definers = await db.query(
      `select p.proname from pg_proc p where p.pronamespace = to_regnamespace('private') and p.proname = any($1::text[]) and p.prosecdef`,
      [names],
    );
    expect(definers).toEqual([]);
    const tables = ["album_report_copies", "event_media_deletions", "event_photo_removals", "event_photo_uploads", "event_photos"];
    const rows = await db.query<{ table_name: string; rls: boolean; policies: number; grants: number }>(
      `select c.relname as table_name, c.relrowsecurity as rls,
              (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              (select count(*)::int from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
                where a.grantee = 0 or a.grantee in ('anon'::regrole, 'authenticated'::regrole)) as grants
         from pg_class c where c.relnamespace = to_regnamespace('private') and c.relname = any($1::text[]) order by 1`,
      [tables],
    );
    expect(rows).toEqual(tables.map((table_name) => ({ table_name, rls: true, policies: 0, grants: 0 })));
    const [triggers] = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_trigger
        where tgname in ('event_photos_cap', 'event_photos_removed') and not tgisinternal`,
    );
    expect(triggers.n).toBe(2);
  });

  it("every `public` and `private` function pins its search_path", async () => {
    // A function without a pinned search_path resolves names through the
    // caller's (Supabase's Security Advisor: "Function Search Path Mutable").
    // New ones must set it (`set search_path = ''`); the last three from the
    // init migration were pinned by 20261111000600_pin_search_path.sql.
    // Extensions' own functions are theirs to manage, so they're left out.
    const unpinned = await db.query<{ fn: string }>(
      `select p.oid::regprocedure::text as fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'private')
          and not exists (select 1 from pg_depend d
                           where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
          and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""')
        order by 1`,
    );
    expect(unpinned.map((r) => r.fn)).toEqual([]);
  });
});
