-- Which of supabase/migrations/ a database has, judged by an object each
-- file creates (or, for a file that only redefines functions or changes
-- grants, something only that file's version has). Read-only: run it in the
-- Supabase SQL editor on any project, whether or not the CLI applied the
-- migrations (only the CLI records them in supabase_migrations.schema_migrations;
-- running files in the SQL editor doesn't).
--
-- `applied = false` means that file's marker is missing: apply it, and every
-- later file, in filename order (docs/DEPLOYMENT.md, "Migrations"). A `true`
-- is strong evidence, not proof, that the whole file ran: each file runs in
-- one transaction in the SQL editor only if it's run as a single query.
--
-- tests/server/applied-migrations-check.test.ts applies the migrations one by
-- one and checks each row turns true exactly when its file is applied, and
-- that every file has a row: add one here with every new migration.
--
-- `missing_cron_job`: for an applied file whose data needs a Supabase Cron
-- job scheduled by hand (docs/schedules.md), the job's function when no
-- active job calls it (schedule it: docs/supabase-setup.md); null otherwise,
-- and always null for a file that isn't applied. Without pg_cron (no
-- cron.job) every such job counts as missing.

with fn as (
  select p.proname, p.prosrc, p.proargnames
    from pg_proc p
   where p.pronamespace = to_regnamespace('private')
),
col as (
  select a.attrelid, a.attname
    from pg_attribute a
   where a.attnum > 0 and not a.attisdropped
),
-- The outbox's constraints as Postgres prints them (the kinds and their keys).
outbox_check as (
  select c.conname, pg_get_constraintdef(c.oid) as def
    from pg_constraint c
   where c.conrelid = to_regclass('private.email_outbox')
),
-- The commands of Supabase Cron's active jobs. Read through query_to_xml, and only when cron.job exists: naming it
-- directly would fail the whole query on a database without pg_cron.
cron_command as (
  select x::text as command
    from unnest(xpath('/table/row/command/text()',
           case when to_regclass('cron.job') is not null
                then query_to_xml('select command from cron.job where active', false, false, '') end)) as x
),
-- The jobs a file's data needs, by the function each runs (the name a job was scheduled under doesn't matter).
needs_cron(version, fn) as (
  values ('20270101000000', 'private.purge_account_deletions')
)
select version, file, coalesce(applied, false) as applied,
       case when applied then
         (select string_agg(n.fn, ', ' order by n.fn) from needs_cron n
           where n.version = m.version and not exists (select 1 from cron_command c where c.command like '%' || n.fn || '%'))
       end as missing_cron_job
  from (values
    ('20260925000000', 'init', to_regclass('public.events') is not null),
    ('20260926000000', 'refunds_and_emails',
      exists (select 1 from col where attrelid = to_regclass('public.orders') and attname = 'tickets_emailed_at')),
    ('20260927000000', 'review_fixes',
      exists (select 1 from col where attrelid = to_regclass('public.orders') and attname = 'stripe_refund_id')),
    ('20260929000000', 'event_images', to_regclass('public.event_images') is not null),
    ('20260930000000', 'event_images_lockdown',
      not has_table_privilege('anon', to_regclass('public.event_images'), 'select')),
    ('20261001000000', 'whos_going', to_regclass('public.event_attendees') is not null),
    ('20261002000000', 'whos_going_hardening', to_regclass('private.social_suspensions') is not null),
    ('20261003000000', 'messages', to_regclass('public.messages') is not null),
    ('20261004000000', 'messaging_hardening', to_regclass('private.conversation_pairs') is not null),
    ('20261005000000', 'favourites', to_regclass('public.event_favourites') is not null),
    ('20261006000000', 'event_analytics', to_regclass('public.event_view_counts') is not null),
    ('20261014000000', 'email_outbox', to_regclass('private.email_outbox') is not null),
    ('20261014000100', 'free_order_protection', to_regclass('private.free_order_refusals') is not null),
    ('20261015000000', 'analytics_hardening', to_regclass('private.event_view_cap_days') is not null),
    ('20261016000000', 'organiser_public_profile',
      exists (select 1 from col where attrelid = to_regclass('public.organisers') and attname = 'instagram_handle')),
    ('20261017000000', 'free_order_caps', exists (select 1 from fn where proname = 'platform_rate_limit_used_up')),
    ('20261018000000', 'organiser_profile_moderation', to_regclass('private.organiser_profile_edits') is not null),
    ('20261020000000', 'payment_refunds', exists (select 1 from fn where proname = 'record_payment_refund')),
    ('20261021000000', 'ticket_check_in', to_regclass('public.ticket_check_ins') is not null),
    ('20261021120000', 'listing_fixes', to_regclass('public.events_status_ends_idx') is not null),
    ('20261021130000', 'check_in_followups',
      exists (select 1 from col where attrelid = to_regclass('public.ticket_check_ins') and attname = 'public_id')),
    ('20261022000000', 'external_ticketing', exists (select 1 from fn where proname = 'external_ticket_url_ok')),
    ('20261022000100', 'admin_event_authoring', exists (select 1 from fn where proname = 'orders_platform_free_only')),
    ('20261022000200', 'external_ticketing_hardening',
      exists (select 1 from fn where proname = 'external_ticket_url_ok' and strpos(prosrc, 'linktr\.ee') > 0)),
    ('20261023000000', 'trending', to_regclass('private.trending_snapshot') is not null),
    ('20261023000100', 'review_hardening', exists (select 1 from fn where proname = 'event_images_touch_event')),
    ('20261023000200', 'trending_distinct', to_regclass('public.orders_event_paid_created_idx') is not null),
    ('20261024000000', 'waitlist', to_regclass('private.event_waitlist') is not null),
    ('20261024000100', 'member_profiles', to_regclass('private.profile_avatars') is not null),
    ('20261024000200', 'organiser_follows', to_regclass('public.organiser_follows') is not null),
    ('20261101000000', 'reserved_seating', to_regclass('public.event_seat_maps') is not null),
    ('20261101000100', 'seat_holds', exists (select 1 from fn where proname = 'hold_seats')),
    ('20261102000000', 'seating_hardening',
      exists (select 1 from fn where proname = 'write_seat_map' and prosrc like '%event_seat_maps_no_orders%')),
    ('20261102000100', 'social_hardening', to_regclass('private.report_photos') is not null),
    ('20261103000000', 'seat_hold_client_limits', to_regclass('private.client_rate_limits') is not null),
    ('20261103000100', 'refuse_ended_event_orders', exists (select 1 from fn where proname = 'orders_not_ended')),
    ('20261105000000', 'organiser_logos', to_regclass('private.organiser_logos') is not null),
    ('20261106000000', 'event_clips', to_regclass('private.event_clips') is not null),
    ('20261106000100', 'event_clip_dimensions',
      exists (select 1 from col where attrelid = to_regclass('private.event_clips') and attname = 'width')),
    ('20261106000200', 'event_clip_hardening', to_regclass('private.event_clip_uploads') is not null),
    ('20261107000000', 'admin_review_emails', to_regclass('private.email_job_recipients') is not null),
    ('20261108000000', 'account_invites', to_regclass('private.account_invites') is not null),
    ('20261109000000', 'paid_events_need_payouts', exists (select 1 from fn where proname = 'submit_event')),
    ('20261109000100', 'event_refund_policy',
      exists (select 1 from fn where proname = 'refund_policy_tightens')
      and exists (select 1 from fn where proname = 'event_has_payable_orders')),
    -- 24 to 26 were 20261104000000/…100/…200 on the payments audit branch. Judged by their substance, not
    -- just their tables: a project that ran the old names before 20261107000000 and 20261108000000 has the
    -- tables, but those two files then replaced the outbox's kind check, lease_outbox_jobs and the purge
    -- (docs/DEPLOYMENT.md, "Migrations").
    ('20261109000200', 'payment_reconciliation',
      to_regclass('private.payment_exceptions') is not null
      and exists (select 1 from outbox_check where conname = 'email_outbox_kind_check'
                   and def like '%ops_alert%' and def like '%event_review%')
      and exists (select 1 from fn where proname = 'lease_outbox_jobs' and prosrc like '%ops_alert%')
      and exists (select 1 from fn where proname = 'purge_operational_data'
                   and 'early_charge_refunds_deleted' = any(proargnames) and 'account_invites_deleted' = any(proargnames))),
    ('20261109000300', 'email_outbox_health',
      to_regclass('private.cron_runs') is not null and exists (select 1 from fn where proname = 'email_outbox_health')),
    ('20261109000400', 'checkout_attempts',
      to_regclass('private.checkout_attempts') is not null
      and exists (select 1 from outbox_check where conname = 'email_outbox_kind_key'
                   and def like '%ops_event_id%' and def like '%organiser_id%')
      and exists (select 1 from fn where proname = 'purge_operational_data'
                   and 'checkout_attempts_deleted' = any(proargnames) and 'account_invites_deleted' = any(proargnames))),
    ('20261109000500', 'ticket_wallet_serial',
      exists (select 1 from col where attrelid = to_regclass('public.tickets') and attname = 'wallet_serial')),
    ('20261110000000', 'event_place_time_zone',
      exists (select 1 from col where attrelid = to_regclass('public.events') and attname = 'time_zone')
      and exists (select 1 from fn where proname = 'admin_edit_event' and prosrc like '%v_time_zone%')),
    ('20261110000100', 'order_support',
      exists (select 1 from col where attrelid = to_regclass('public.orders') and attname = 'support_cents')
      and exists (select 1 from fn where proname = 'hold_seats' and 'p_support_cents' = any(proargnames))),
    ('20261110000150', 'support_in_exceptions',
      exists (select 1 from pg_constraint c
               where c.conrelid = to_regclass('private.payment_exceptions') and c.conname = 'payment_exceptions_kind_check'
                 and pg_get_constraintdef(c.oid) like '%amount_mismatch%')
      and exists (select 1 from fn where proname = 'raise_payment_exception' and prosrc like '%amount_mismatch%')
      and exists (select 1 from fn where proname = 'record_refund_status' and prosrc like '%supportCents%')
      and exists (select 1 from fn where proname = 'fulfil_order_detailed' and prosrc like '%supportCents%')),
    -- 20261111000300 redefines this file's only function (without supportKeptCents): its marker counts too.
    ('20261110000200', 'support_ticket_refund',
      exists (select 1 from fn where proname = 'record_payment_refund'
                and (prosrc like '%supportKeptCents%' or prosrc like '%refund_no_inference%'))),
    ('20261110000300', 'amount_mismatch_refund',
      exists (select 1 from fn where proname = 'fail_mismatched_order')),
    ('20261111000000', 'event_publish_now',
      exists (select 1 from col where attrelid = to_regclass('public.organisers') and attname = 'event_review_required')
      and exists (select 1 from fn where proname = 'publish_event')
      and exists (select 1 from outbox_check where conname = 'email_outbox_kind_check' and def like '%event_published%')
      and exists (select 1 from fn where proname = 'lease_outbox_jobs' and prosrc like '%event_published%')),
    ('20261111000100', 'event_venue_location',
      exists (select 1 from col where attrelid = to_regclass('public.events') and attname = 'venue_place_id')
      and exists (select 1 from fn where proname = 'event_location_json')
      and exists (select 1 from fn where proname = 'publish_event' and prosrc like '%location_required%')
      -- 20261111000400 takes the pin check back out of submit_event: its marker counts too.
      and exists (select 1 from fn where proname = 'submit_event'
                    and (prosrc like '%location_required%' or prosrc like '%submit_location_in_app%'))),
    ('20261111000200', 'first_paid_event_review',
      exists (select 1 from fn where proname = 'publish_event' and prosrc like '%first_paid_event%')
      and exists (select 1 from fn where proname = 'admin_unpublish_event')),
    ('20261111000300', 'refund_no_inference',
      exists (select 1 from fn where proname = 'record_payment_refund' and prosrc like '%refund_no_inference%')
      and exists (select 1 from fn where proname = 'fulfil_order_detailed' and prosrc like '%refund_no_inference%')),
    ('20261111000400', 'submit_event_location_in_app',
      exists (select 1 from fn where proname = 'submit_event' and prosrc like '%submit_location_in_app%')),
    ('20261111000500', 'organiser_invite_links',
      to_regclass('private.organiser_invite_links') is not null
      and exists (select 1 from fn where proname = 'join_with_organiser_invite_link'
                   and prosrc like '%organiser_joined%' and prosrc like '%suspended%')
      -- 20261111000700 redefines lease_outbox_jobs with an allowlist (no organiser_joined): its marker counts too.
      and exists (select 1 from fn where proname = 'lease_outbox_jobs'
                   and (prosrc like '%organiser_joined%'
                     or prosrc like '%o.kind in (''ticket_email'', ''waitlist_available'', ''organiser_new_events'', ''event_review'', ''organiser_review'')%'))
      and exists (select 1 from fn where proname = 'purge_operational_data'
                   and 'organiser_invite_links_deleted' = any(proargnames))),
    ('20261111000600', 'pin_search_path',
      exists (select 1 from pg_proc p
               where p.oid = to_regprocedure('public.set_updated_at()')
                 and 'search_path=""' = any (coalesce(p.proconfig, '{}')))
      and exists (select 1 from pg_proc p
                   where p.pronamespace = to_regnamespace('private') and p.proname = 'transition_event'
                     and 'search_path=""' = any (coalesce(p.proconfig, '{}')))),
    ('20261111000700', 'onboarding_emails',
      to_regclass('private.onboarding_emails') is not null
      and exists (select 1 from col where attrelid = to_regclass('private.email_outbox') and attname = 'onboarding_id')
      and exists (select 1 from outbox_check where conname = 'email_outbox_kind_check' and def like '%onboarding%')
      and exists (select 1 from fn where proname = 'queue_onboarding_email')
      and exists (select 1 from fn where proname = 'queue_member_welcomes')
      -- The allowlist's code (not its comment) and the two triggers.
      and exists (select 1 from fn where proname = 'lease_outbox_jobs'
                   and prosrc like '%o.kind in (''ticket_email'', ''waitlist_available'', ''organiser_new_events'', ''event_review'', ''organiser_review'')%')
      and (select count(*) from pg_trigger t
            where t.tgrelid = to_regclass('public.organisers')
              and t.tgname in ('organisers_onboarding_email_insert', 'organisers_onboarding_email_approved')) = 2),
    ('20261113000000', 'release_tickets', exists (select 1 from fn where proname = 'release_tickets')),
    ('20261114000000', 'external_price',
      exists (select 1 from col where attrelid = to_regclass('public.events') and attname = 'external_price_from_cents')
      and exists (select 1 from pg_constraint where conname = 'events_external_price_from')
      and (select count(*) from pg_proc p
            where p.pronamespace = to_regnamespace('private') and p.proname = 'admin_set_event_ticketing') = 2),
    ('20261115000000', 'event_image_focus',
      exists (select 1 from col where attrelid = to_regclass('public.event_images') and attname = 'focus_x')
      and exists (select 1 from fn where proname = 'admin_set_event_image_focus')),
    ('20261116000000', 'external_going',
      to_regclass('private.external_event_going') is not null
      and exists (select 1 from fn where proname = 'set_external_going')
      and exists (select 1 from fn where proname = 'external_going_state')
      and exists (select 1 from fn where proname = 'unset_external_going')),
    ('20261117000000', 'ticket_release_lock',
      exists (select 1 from col where attrelid = to_regclass('public.ticket_types') and attname = 'opens_after_previous')
      and exists (select 1 from col where attrelid = to_regclass('public.ticket_types') and attname = 'sold_out_at')
      and exists (select 1 from fn where proname = 'ticket_type_locks')
      and exists (select 1 from fn where proname = 'set_ticket_lock')),
    ('20261118000000', 'event_reminders',
      to_regclass('private.event_reminders') is not null
      and exists (select 1 from col where attrelid = to_regclass('private.email_outbox') and attname = 'reminder_id')
      and exists (select 1 from outbox_check where conname = 'email_outbox_kind_check' and def like '%event_reminder%')
      and exists (select 1 from fn where proname = 'queue_event_reminders')
      and exists (select 1 from fn where proname = 'email_recipient_hash')),
    ('20261118000100', 'ticket_holder_messages',
      to_regclass('private.holder_messages') is not null
      and to_regclass('private.holder_message_recipients') is not null
      and to_regclass('private.holder_message_suppressions') is not null
      and to_regclass('private.holder_message_stop_tokens') is not null
      and exists (select 1 from col where attrelid = to_regclass('private.email_outbox') and attname = 'message_recipient_id')
      and exists (select 1 from outbox_check where conname = 'email_outbox_kind_check' and def like '%holder_message%')
      and exists (select 1 from fn where proname = 'send_holder_message')
      and exists (select 1 from fn where proname = 'cancel_holder_message')
      and exists (select 1 from fn where proname = 'stop_holder_messages')
      and exists (select 1 from fn where proname = 'purge_operational_data'
                   and 'holder_messages_deleted' = any(proargnames))),
    ('20261119000000', 'delayed_payouts',
      to_regclass('private.order_transfers') is not null
      and exists (select 1 from col where attrelid = to_regclass('public.orders') and attname = 'payout_method')
      and exists (select 1 from fn where proname = 'claim_due_transfers')
      and exists (select 1 from fn where proname = 'finish_order_transfer')
      and exists (select 1 from fn where proname = 'flag_transfer_after_refund')
      and exists (select 1 from fn where proname = 'admin_transfer_action')
      -- The widened checks and the redefined raise_payment_exception.
      and exists (select 1 from pg_constraint where conname = 'payment_exceptions_kind_check'
                   and pg_get_constraintdef(oid) like '%transfer_reversal_required%')
      and exists (select 1 from pg_constraint where conname = 'cron_runs_name_check'
                   and pg_get_constraintdef(oid) like '%payouts%')
      and exists (select 1 from fn where proname = 'raise_payment_exception' and prosrc like '%transfer_failed%')),
    ('20261120000000', 'group_tickets',
      exists (select 1 from col where attrelid = to_regclass('public.ticket_types') and attname = 'admits')
      and exists (select 1 from col where attrelid = to_regclass('public.tickets') and attname = 'group_size')
      and exists (select 1 from fn where proname = 'ticket_types_admits_frozen')
      and exists (select 1 from fn where proname = 'order_group_size')
      and exists (select 1 from fn where proname = 'fulfil_order_detailed' and prosrc like '%order_group_size%')),
    ('20261121000000', 'organiser_more_socials',
      (select count(*) from col
        where attrelid = to_regclass('public.organisers')
          and attname in ('spotify_path', 'soundcloud_handle', 'youtube_channel', 'linkedin_path')) = 4
      and exists (select 1 from fn where proname = 'edit_organiser_profile' and prosrc like '%linkedin_path%')
      and exists (select 1 from fn where proname = 'accept_account_invite' and prosrc like '%linkedin_path%')),
    ('20261122000000', 'order_buyer_details',
      exists (select 1 from col where attrelid = to_regclass('public.orders') and attname = 'buyer_name')
      and exists (select 1 from col where attrelid = to_regclass('public.orders') and attname = 'details_notice_at')
      and to_regclass('private.order_detail_exports') is not null
      and to_regclass('private.order_detail_views') is not null
      and exists (select 1 from fn where proname = 'take_order_detail_budget')
      and exists (select 1 from pg_trigger where tgname = 'orders_details_immutable' and not tgisinternal)
      and exists (select 1 from fn where proname = 'record_order_export')
      and exists (select 1 from fn where proname = 'hold_seats' and 'p_buyer_name' = any(proargnames))),
    ('20261123000000', 'checkout_pay_deadline',
      to_regclass('private.checkout_expiry_checks') is not null
      and to_regclass('public.orders_pending_card_created_idx') is not null
      and exists (select 1 from fn where proname = 'claim_overdue_checkouts')
      and exists (select 1 from fn where proname = 'finish_checkout_expiry')),
    ('20261124000000', 'checkout_expiry_missing',
      exists (select 1 from fn where proname = 'finish_checkout_expiry' and 'p_max_missing' = any(proargnames))
      and exists (select 1 from pg_constraint where conname = 'checkout_expiry_checks_last_outcome_check'
                   and pg_get_constraintdef(oid) like '%missing%')),
    ('20261125000000', 'profile_photos',
      to_regclass('private.profile_photos') is not null
      and exists (select 1 from fn where proname = 'add_profile_photo')
      and exists (select 1 from pg_trigger where tgname = 'profile_photos_cap' and not tgisinternal)),
    ('20261128000000', 'organiser_covers',
      to_regclass('private.organiser_covers') is not null
      and exists (select 1 from fn where proname = 'put_organiser_cover')
      and exists (select 1 from fn where proname = 'delete_organiser_cover')
      and exists (select 1 from fn where proname = 'admin_remove_organiser_cover')),
    ('20261128000100', 'organiser_tags',
      exists (select 1 from col where attrelid = to_regclass('public.organisers') and attname = 'profile_tags')
      and exists (select 1 from col where attrelid = to_regclass('public.organisers') and attname = 'custom_tags')
      and exists (select 1 from fn where proname = 'organiser_custom_tag_ok')
      and exists (select 1 from fn where proname = 'set_organiser_tags')
      and exists (select 1 from fn where proname = 'admin_remove_organiser_custom_tags')
      and exists (select 1 from pg_trigger where tgname = 'organisers_custom_tags_valid' and not tgisinternal)),
    ('20261129000000', 'event_banner_fit',
      exists (select 1 from col where attrelid = to_regclass('public.event_images') and attname = 'banner_fit')
      and exists (select 1 from fn where proname = 'admin_set_event_image_display')),
    ('20261130000000', 'order_email_changes',
      to_regclass('private.order_email_changes') is not null
      and to_regclass('private.order_email_changes_one_buyer_change') is not null
      and exists (select 1 from fn where proname = 'mask_email')
      and exists (select 1 from fn where proname = 'order_email_change_block')
      and exists (select 1 from fn where proname = 'buyer_change_order_email')
      and exists (select 1 from fn where proname = 'admin_change_order_email')),
    ('20261201000000', 'member_upcoming_index',
      to_regclass('public.orders_paid_email_event_idx') is not null),
    ('20261201000100', 'member_usernames',
      to_regclass('private.member_usernames') is not null
      and to_regclass('private.member_username_changes') is not null
      and exists (select 1 from fn where proname = 'claim_member_username')
      and exists (select 1 from fn where proname = 'clear_member_username')
      and exists (select 1 from fn where proname = 'member_username_state')
      and exists (select 1 from pg_trigger where tgname = 'member_usernames_hold' and not tgisinternal)
      and exists (select 1 from pg_trigger where tgname = 'member_usernames_valid' and not tgisinternal)
      and exists (select 1 from fn where proname = 'admin_remove_profile_content' and prosrc like '%member_usernames%')
      and exists (select 1 from fn where proname = 'purge_social_data' and prosrc like '%member_username_changes%')
      and exists (select 1 from col where attrelid = to_regclass('private.user_reports') and attname = 'reported_username')
      and exists (select 1 from fn where proname = 'file_profile_report' and prosrc like '%reported_username%')
      and exists (select 1 from pg_constraint where conname = 'profile_moderation_log_removed_check'
                   and pg_get_constraintdef(oid) like '%username%')),
    ('20261202000000', 'checkout_expiry_claim_retry',
      exists (select 1 from fn where proname = 'claim_overdue_checkouts' and prosrc like '%c_max_retries%')),
    ('20261203000000', 'ticket_transfers',
      to_regclass('private.ticket_transfers') is not null
      and to_regclass('private.ticket_transfer_tokens') is not null
      and exists (select 1 from fn where proname = 'accept_ticket_transfer')
      and exists (select 1 from fn where proname = 'member_held_tickets')
      and exists (select 1 from fn where proname = 'check_in_ticket' and prosrc like '%transferred%')
      and exists (select 1 from fn where proname = 'set_going' and prosrc like '%member_held_tickets%')
      and exists (select 1 from fn where proname = 'purge_operational_data' and prosrc like '%ticket_transfer_tokens%')
      and exists (select 1 from col where attrelid = to_regclass('private.email_outbox') and attname = 'ticket_transfer_id')
      and exists (select 1 from col where attrelid = to_regclass('public.ticket_check_ins') and attname = 'scanned_last4')
      and exists (select 1 from pg_trigger where tgname = 'tickets_code_not_reissued' and not tgisinternal)),
    ('20261204000000', 'event_before_you_go',
      exists (select 1 from pg_attribute where attrelid = to_regclass('public.events') and attname = 'before_you_go'
                 and not attisdropped and atttypid = 'jsonb'::regtype)
      and exists (select 1 from fn where proname = 'before_you_go_ok')
      and exists (select 1 from pg_constraint where conname = 'events_before_you_go_check'
                   and pg_get_constraintdef(oid) like '%before_you_go_ok%')
      and exists (select 1 from fn where proname = 'create_event_draft' and prosrc like '%before_you_go_of%')
      and exists (select 1 from fn where proname = 'edit_event_draft' and prosrc like '%before_you_go_of%')
      and exists (select 1 from fn where proname = 'admin_edit_event' and prosrc like '%before_you_go_of%')),
    ('20261205000000', 'member_refunded_orders_index',
      to_regclass('public.orders_refunded_email_idx') is not null),
    ('20261208000000', 'ticket_note_last_entry',
      exists (select 1 from pg_attribute where attrelid = to_regclass('public.events') and attname = 'ticket_note'
                 and not attisdropped and atttypid = 'text'::regtype)
      and exists (select 1 from pg_attribute where attrelid = to_regclass('public.events') and attname = 'last_entry_at'
                     and not attisdropped and atttypid = 'timestamptz'::regtype)
      and exists (select 1 from pg_constraint where conname = 'events_ticket_note_check'
                   and pg_get_constraintdef(oid) like '%before_you_go_text_ok%')
      and exists (select 1 from pg_constraint where conname = 'events_last_entry_check'
                   and pg_get_constraintdef(oid) like '%last_entry_at%')
      and exists (select 1 from fn where proname = 'create_event_draft' and prosrc like '%lastEntryAt%')
      and exists (select 1 from fn where proname = 'edit_event_draft' and prosrc like '%lastEntryAt%')
      and exists (select 1 from fn where proname = 'admin_edit_event' and prosrc like '%lastEntryAt%')),
    ('20261219000000', 'event_category_fashion',
      exists (select 1 from pg_enum where enumtypid = to_regtype('public.event_category') and enumlabel = 'fashion')),
    ('20261219000100', 'event_age_sections',
      exists (select 1 from pg_attribute where attrelid = to_regclass('public.events') and attname = 'age_restriction'
                 and not attisdropped and atttypid = 'text'::regtype)
      and exists (select 1 from pg_attribute where attrelid = to_regclass('public.events') and attname = 'sections'
                     and not attisdropped and atttypid = 'jsonb'::regtype)
      and exists (select 1 from pg_constraint where conname = 'events_sections_check'
                   and pg_get_constraintdef(oid) like '%event_sections_ok%')
      and exists (select 1 from pg_constraint where conname = 'events_age_restriction_check')
      and exists (select 1 from fn where proname = 'create_event_draft' and prosrc like '%event_sections_of%')
      and exists (select 1 from fn where proname = 'edit_event_draft' and prosrc like '%age_restriction_tightened%')
      and exists (select 1 from fn where proname = 'admin_edit_event' and prosrc like '%age_restriction_tightened%')),
    ('20261219000200', 'event_whos_going_setting',
      exists (select 1 from pg_attribute where attrelid = to_regclass('public.events') and attname = 'whos_going_locked'
                 and not attisdropped and atttypid = 'boolean'::regtype)
      and exists (select 1 from pg_constraint where conname = 'events_whos_going_locked_off')
      and exists (select 1 from fn where proname = 'set_event_whos_going')),
    ('20261219000300', 'event_live_edit',
      exists (select 1 from fn where proname = 'organiser_edit_live_event')
      and to_regclass('public.event_moderation_log_edited_idx') is not null),
    ('20261219000400', 'live_edit_log_digest',
      exists (select 1 from fn where proname = 'live_edit_log_value')
      and exists (select 1 from fn where proname = 'organiser_edit_live_event' and prosrc like '%live_edit_log_value%')),
    ('20261221000300', 'event_image_sizes',
      exists (select 1 from pg_attribute where attrelid = to_regclass('private.event_image_sizes') and attname = 'source_updated_at'
                 and not attisdropped and atttypid = 'timestamptz'::regtype)),
    ('20261221000400', 'admin_event_image_version',
      exists (select 1 from fn where proname = 'admin_put_event_image' and prosrc like '%i.updated_at + interval ''1 second''%')),
    ('20261224000000', 'event_extra_photos',
      to_regclass('private.event_extra_photos') is not null
      and exists (select 1 from fn where proname = 'admin_add_event_photo')
      and exists (select 1 from fn where proname = 'admin_remove_event_photo')),
    ('20261225000000', 'free_order_keys',
      exists (select 1 from col where attrelid = to_regclass('private.checkout_attempts') and attname = 'free_answer')
      and exists (select 1 from col where attrelid = to_regclass('private.checkout_attempts') and attname = 'member_id')
      and exists (select 1 from col where attrelid = to_regclass('private.checkout_attempts') and attname = 'link_sent_at')
      and exists (select 1 from pg_constraint where conname = 'checkout_attempts_free')
      and to_regprocedure('private.place_free_order_once(uuid, text, text, uuid, uuid, text, jsonb, text, text, uuid, jsonb, integer, integer, interval, text[], text)') is not null
      and to_regprocedure('private.request_free_order_once(uuid, text, text, uuid, uuid, text, jsonb, text, text, text, interval, integer, interval, integer, interval, integer, interval, text[], text, text, integer, interval)') is not null
      and to_regprocedure('private.renew_free_order_link(uuid, text, interval)') is not null
      and to_regprocedure('private.claim_free_order_link(uuid, text)') is not null),
    ('20261226000000', 'payment_disputes',
      exists (select 1 from fn where proname = 'record_payment_dispute')
      and exists (select 1 from pg_constraint where conname = 'payment_exceptions_kind_check'
                   and pg_get_constraintdef(oid) like '%payment_dispute%')),
    ('20261226000100', 'unpaid_order_details',
      exists (select 1 from fn where proname = 'clear_unpaid_order_details')
      and to_regclass('public.orders_unpaid_details_idx') is not null),
    ('20261227000000', 'host_sale_emails',
      exists (select 1 from col where attrelid = to_regclass('private.email_outbox') and attname = 'host_sale_event_id')
      and exists (select 1 from pg_constraint where conname = 'email_outbox_kind_check'
                   and pg_get_constraintdef(oid) like '%host_sale%')
      and to_regclass('private.email_outbox_host_sale_event_idx') is not null),
    ('20261227000100', 'host_sales',
      to_regclass('private.host_sales') is not null
      and to_regclass('private.host_sale_email_opt_outs') is not null
      and exists (select 1 from pg_trigger where tgname = 'orders_host_sale' and not tgisinternal)
      and exists (select 1 from fn where proname = 'queue_host_sale_emails')
      and exists (select 1 from fn where proname = 'lease_host_sale_job')
      and exists (select 1 from fn where proname = 'claim_host_sales')
      and exists (select 1 from fn where proname = 'take_host_sale_allowance')
      and exists (select 1 from fn where proname = 'start_host_sale_email')
      and exists (select 1 from fn where proname = 'release_host_sale_email')
      and exists (select 1 from fn where proname = 'set_host_sale_emails')),
    ('20261228000000', 'promo_codes',
      to_regclass('private.event_promo_codes') is not null
      and exists (select 1 from col where attrelid = to_regclass('public.orders') and attname = 'promo_code_id')
      and to_regclass('public.orders_promo_code_idx') is not null
      and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.orders') and tgname = 'orders_promo_code')
      and to_regclass('private.checkout_attempts_order_idx') is not null
      and exists (select 1 from fn where proname = 'create_promo_code')
      and exists (select 1 from fn where proname = 'confirm_free_order' and prosrc like '%promo_code_used_up%')),
    ('20261229000000', 'host_plans',
      to_regclass('private.host_plans') is not null
      and to_regclass('private.host_plan_comps') is not null
      and exists (select 1 from fn where proname = 'grant_host_plan_comp')
      and exists (select 1 from fn where proname = 'end_host_plan_comp')),
    ('20261229000100', 'admin_add_organiser_logo',
      exists (select 1 from fn where proname = 'admin_add_organiser_logo')),
    ('20261229000200', 'sales_crm',
      to_regclass('private.sales_people') is not null
      and to_regclass('private.sales_log') is not null
      and to_regclass('private.sales_targets') is not null),
    ('20261229000300', 'sales_mail',
      to_regclass('private.sales_mailboxes') is not null
      and to_regclass('private.sales_mail_checks') is not null
      and to_regclass('private.sales_found') is not null
      and exists (select 1 from fn where proname = 'log_sales_mail')
      and exists (select 1 from fn where proname = 'sort_sales_reply')),
    ('20261229000400', 'sales_mail_privacy',
      to_regclass('private.sales_hash_key') is not null
      and exists (select 1 from col where attrelid = to_regclass('private.sales_found') and attname = 'stopped')
      and to_regclass('private.sales_found_mailbox_idx') is not null
      and exists (select 1 from col where attrelid = to_regclass('private.sales_mailboxes') and attname = 'sorting_failed_since')
      and exists (select 1 from fn where proname = 'sales_address_hash')
      and exists (select 1 from fn where proname = 'delete_sales_person')
      and exists (select 1 from pg_trigger where tgrelid = to_regclass('private.sales_people') and tgname = 'sales_people_address_changed')),
    ('20261229000500', 'sales_pipeline',
      to_regclass('private.sales_moves') is not null
      and exists (select 1 from col where attrelid = to_regclass('private.sales_people') and attname = 'organiser_id')
      and to_regclass('private.sales_marks') is not null
      and to_regclass('private.sales_people_inbox_key') is not null
      and exists (select 1 from pg_trigger where tgrelid = to_regclass('private.sales_people') and tgname = 'sales_people_rules')
      and exists (select 1 from pg_trigger where tgrelid = to_regclass('private.sales_people') and tgname = 'sales_people_stopped')
      and exists (select 1 from fn where proname = 'stop_sales_address')
      and exists (select 1 from fn where proname = 'log_sales_mail' and prosrc like '%ask_again_on%')
      and exists (select 1 from fn where proname = 'sort_sales_reply' and prosrc like '%p.step =%')),
    ('20261230000000', 'ga_ticket_holds',
      to_regclass('private.ticket_holds') is not null
      and exists (select 1 from fn where proname = 'create_ga_order')
      and exists (select 1 from fn where proname = 'hold_seats' and prosrc like '%hold_order_tickets%')
      and exists (select 1 from fn where proname = 'fulfil_order_detailed' and prosrc like '%ticket_type_held%')
      and exists (select 1 from fn where proname = 'confirm_free_order' and prosrc like '%tickets_held%')
      and exists (select 1 from pg_trigger where tgname = 'orders_release_ticket_holds')
      and exists (select 1 from fn where proname = 'hold_order_tickets' and prosrc like '%unheld%')
      and exists (select 1 from fn where proname = 'purge_operational_data' and prosrc like '%private.ticket_holds%')
      and to_regclass('private.ticket_hold_log') is not null
      and to_regclass('private.ticket_hold_stops') is not null
      and to_regclass('private.ticket_hold_watch') is not null
      and exists (select 1 from fn where proname = 'extend_order_hold')
      and exists (select 1 from pg_trigger where tgname = 'orders_extend_ticket_holds')
      and exists (select 1 from fn where proname = 'ticket_type_locks' and prosrc like '%ticket_type_held%')
      and exists (select 1 from fn where proname = 'watch_ticket_holds')
      and exists (select 1 from fn where proname = 'admin_release_ticket_holds')
      and exists (select 1 from pg_enum where enumtypid = to_regtype('public.moderation_action') and enumlabel = 'holds_released')),
    ('20261230000200', 'sales_event_cycle',
      exists (select 1 from col where attrelid = to_regclass('private.sales_people') and attname = 'event_on')
      and exists (select 1 from col where attrelid = to_regclass('private.sales_people') and attname = 'event_link')),
    ('20261231000000', 'event_interest',
      to_regclass('private.event_interest') is not null
      and exists (select 1 from fn where proname = 'set_event_interest')
      and exists (select 1 from fn where proname = 'unset_event_interest')
      and exists (select 1 from fn where proname = 'event_interest_state')
      and exists (select 1 from fn where proname = 'purge_social_data' and prosrc like '%private.event_interest%')),
    -- Applied, not "scheduled": whether the jobs are in pg_cron is `select private.retention_jobs_scheduled();`.
    ('20261231000100', 'retention_jobs',
      to_regclass('private.retention_job_watch') is not null
      and exists (select 1 from fn where proname = 'retention_jobs')
      and exists (select 1 from fn where proname = 'retention_jobs_scheduled')),
    ('20261231000400', 'member_social',
      to_regclass('private.member_privacy') is not null
      and to_regclass('private.member_follows') is not null
      and to_regclass('private.member_follows_followed_idx') is not null
      and exists (select 1 from fn where proname = 'set_member_privacy')
      and exists (select 1 from fn where proname = 'follow_member')
      and exists (select 1 from fn where proname = 'unfollow_member')
      and exists (select 1 from fn where proname = 'answer_follow_request')
      and exists (select 1 from fn where proname = 'decline_follow_requests')
      and exists (select 1 from fn where proname = 'member_been_to')
      and exists (select 1 from pg_trigger where tgname = 'user_blocks_end_follows' and not tgisinternal)
      and exists (select 1 from pg_trigger where tgname = 'profiles_end_follows' and not tgisinternal)
      and to_regclass('private.order_accounts') is not null
      and exists (select 1 from fn where proname = 'purge_social_data' and prosrc like '%private.member_follows%')
      and exists (select 1 from fn where proname = 'request_conversation' and prosrc like '%member_hides_going%')
      and exists (select 1 from fn where proname = 'request_conversation_by_profile' and prosrc like '%member_hides_going%')
      and exists (select 1 from fn where proname = 'create_block' and prosrc like '%member_hides_going%')),
    ('20261231000500', 'profile_extras_event_reports',
      to_regclass('private.profile_covers') is not null
      and to_regclass('private.profile_extras') is not null
      and to_regclass('private.user_report_additions') is not null
      and to_regclass('private.user_reports_open_event_key') is not null
      and to_regclass('private.user_reports_cover_sha256_idx') is not null
      and exists (select 1 from fn where proname = 'file_event_report')
      and exists (select 1 from fn where proname = 'file_profile_report' and prosrc like '%add_to_open_report%')
      and exists (select 1 from fn where proname = 'admin_remove_profile_content' and prosrc like '%private.profile_covers%')
      and exists (select 1 from fn where proname = 'resolve_report_seen')
      and exists (select 1 from fn where proname = 'purge_social_data' and prosrc like '%reported_cover_sha256%')),
    ('20270101000000', 'account_deletion',
      to_regclass('private.account_deletions') is not null
      and exists (select 1 from fn where proname = 'delete_account')
      and exists (select 1 from fn where proname = 'account_needs_support')
      and exists (select 1 from fn where proname = 'account_closed_by_support')
      and exists (select 1 from fn where proname = 'withdraw_buyer_details')
      and exists (select 1 from fn where proname = 'purge_account_deletions')
      and to_regclass('public.orders_named_email_idx') is not null
      and to_regclass('private.ticket_transfers_withdrawable_email_idx') is not null
      and to_regclass('public.ticket_check_ins_actor_idx') is not null
      and to_regclass('public.event_moderation_log_actor_idx') is not null
      and to_regclass('private.order_transfers_last_admin_idx') is not null
      and to_regclass('private.ticket_transfers_cancel_admin_idx') is not null),
    ('20270101000100', 'account_deletion_email',
      exists (select 1 from col where attrelid = to_regclass('private.email_outbox') and attname = 'account_deleted_email')
      and exists (select 1 from pg_constraint where conrelid = to_regclass('private.email_outbox') and conname = 'email_outbox_kind_check'
                   and pg_get_constraintdef(oid) like '%account_deleted%')
      and to_regclass('private.email_outbox_account_deleted_idx') is not null),
    -- Applied, not "scheduled" (as for retention_jobs above).
    ('20270101000200', 'retention_jobs_account_deletions',
      exists (select 1 from fn where proname = 'retention_jobs' and prosrc like '%purge-account-deletions%')),
    ('20270101000300', 'account_deletion_requests',
      to_regclass('private.account_deletion_requests') is not null
      and to_regclass('private.account_deletion_requests_open_key') is not null
      and exists (select 1 from fn where proname = 'request_account_deletion')
      and exists (select 1 from fn where proname = 'withdraw_account_deletion')
      and exists (select 1 from fn where proname = 'complete_account_deletion')
      and exists (select 1 from pg_trigger where tgname = 'account_deletion_requests_guard' and not tgisinternal)
      and exists (select 1 from col where attrelid = to_regclass('private.email_outbox')
                     and attname = 'account_deletion_request_id')
      and exists (select 1 from outbox_check where conname = 'email_outbox_kind_check'
                     and def like '%account_deletion_request%')),
    ('20270107000000', 'event_chat',
      to_regclass('private.event_chats') is not null
      and to_regclass('private.event_chat_members') is not null
      and to_regclass('private.event_chat_messages') is not null
      and to_regclass('private.event_chat_removals') is not null
      and to_regclass('private.event_chat_moderation_log') is not null
      and to_regclass('private.user_reports_open_chat_message_key') is not null
      and exists (select 1 from col where attrelid = to_regclass('private.user_reports') and attname = 'chat_message_id')
      and exists (select 1 from fn where proname = 'send_event_chat_message')
      and exists (select 1 from fn where proname = 'file_event_chat_report')
      and exists (select 1 from fn where proname = 'create_block_by_chat_member')
      and exists (select 1 from fn where proname = 'purge_event_media')
      and exists (select 1 from fn where proname = 'account_closed_by_support' and prosrc like '%event_chat_moderation_log%')
      and exists (select 1 from pg_trigger where tgname = 'event_chat_messages_removed' and not tgisinternal)
      and exists (select 1 from pg_trigger where tgname = 'profiles_end_event_chats' and not tgisinternal)),
    ('20270107000100', 'retention_jobs_event_media',
      exists (select 1 from fn where proname = 'retention_jobs' and prosrc like '%purge-event-media%')),
    ('20270108000000', 'event_album',
      to_regclass('private.event_photo_uploads') is not null
      and to_regclass('private.event_photos') is not null
      and to_regclass('private.event_photo_removals') is not null
      and to_regclass('private.event_media_deletions') is not null
      and to_regclass('private.album_report_copies') is not null
      and to_regclass('private.user_reports_open_album_photo_key') is not null
      and exists (select 1 from col where attrelid = to_regclass('private.user_reports') and attname = 'album_photo_id')
      and exists (select 1 from col where attrelid = to_regclass('private.event_chats') and attname = 'album_enabled')
      and exists (select 1 from col where attrelid = to_regclass('private.event_chat_moderation_log') and attname = 'photo_id')
      and exists (select 1 from fn where proname = 'claim_event_photo_upload')
      and exists (select 1 from fn where proname = 'add_event_photo')
      and exists (select 1 from fn where proname = 'file_event_photo_report')
      and exists (select 1 from fn where proname = 'purge_event_media' and prosrc like '%event_photos%')
      and exists (select 1 from pg_trigger where tgname = 'event_photos_removed' and not tgisinternal)
      and exists (select 1 from pg_trigger where tgname = 'event_photos_cap' and not tgisinternal))
  ) as m(version, file, applied)
 order by version;
