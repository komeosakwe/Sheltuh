# Deployment checklist

The checklist the site went live with, and the one each later release adds
its own items to. The detailed steps live in
[`supabase-setup.md`](supabase-setup.md); this is the order to do them in and
what to check. The site is live on Supabase, Stripe and Vercel, so for
anything new here, treat the first pass as **test mode** (a practice project
or a Preview deployment), and only then do it on live.

Applying a migration, rolling back a deploy, cancelling an event and
refunding everyone, and backing up and restoring:
[`runbooks.md`](runbooks.md).

## Status (as of the last push to the branch)

These notes were written while the first launch was being prepared, and are
kept as a record of it. The site has gone live since: for what's deployed
now, read `git log` on `main` and the project's deployments in Vercel, and
check the database's migrations as
[`runbooks.md`](runbooks.md#database-changes) describes.

- Built and reviewed: phone home redesign, photos, Who's Going, messaging
  (backend and screens), moderation queue, security hardening. Code, security
  and accessibility reviews were run and their findings fixed.
- Also built: an installable web app (PWA) with a bounded service worker and
  a kill switch (see `docs/pwa.md`). Merged to `main`: everything through
  PR #7 (it is live on `sheltuh.com.au`). The PWA is on the branch until
  its PR is merged.
- Local gates on the PWA commit: types, lint and 1045 unit and API tests
  pass, plus the build and 11 browser tests. CI (production build, server
  tests on Postgres 16, browser tests) was green on that exact commit;
  re-check the run for whatever commit you merge.
- Also on the branch since: external ticketing, admin event authoring,
  trending, the brand redesign, waitlist, member profiles and photos,
  organiser follows and featured video, and reserved seating (backend, UI,
  per-visitor seat-hold limits), each with code, security, accessibility
  and visual reviews and their fixes; then the Next.js 16.3.8 and sharp 0.35.5
  security upgrade (a2b46d9). Re-run the gates and check CI on the head
  commit before merging.
- **Seating has no on/off switch.** Until the owner chooses per-visitor
  protection on seat holds (Turnstile or a Vercel WAF rule), keep seating
  off for real on-sales by not approving seated events (an organiser's
  publish of a seated event always goes to the review queue). The per-visitor
  hold limit needs `RATE_LIMIT_SECRET` or `STRIPE_WEBHOOK_SECRET` set (it fails open without both).
- **Owner's report, not verified here:** the owner ran migrations 20261001
  to 20261004 in the Supabase SQL editor and saw "Success" for each, the
  first five were already present, and a retention cron is scheduled (job
  id 1; `20261231000100_retention_jobs.sql` now schedules all three by
  name). Nothing in this repo proves which migrations production has: check
  before deploying (the "Migrations" item in the Go-live checklist).
- **Not done, needs you:** legal sign-off, photo licences (see
  `public/events/README.md`), Supabase/Stripe/Vercel setup below.
- **Known gaps (deliberate):** no per-person "already talking" state on the
  Who's Going list; no browser test for the messaging journey; blocking or
  reporting straight from the Who's Going list; evidence vanishes when a
  member deletes their profile before being reported (product decision).

## Go-live checklist

The items added since the steps below were written (B1 to B4, check-in,
refunds, the brand redesign, waitlist, member profiles, follows, reserved
seating). Tick each one on the test setup first, then on
live. Details are in [`supabase-setup.md`](supabase-setup.md) and
[`architecture.md`](architecture.md).

- [ ] **Migrations, in order, up to the newest.**
      **First check what the project has**; don't assume (see Status).
      - If migrations were applied with the Supabase CLI
        (`supabase db push`), it recorded them:
        `select version from supabase_migrations.schema_migrations order by version;`
        Compare that list with the files in `supabase/migrations/`.
      - If any were run in the SQL editor (which records nothing, and is how
        the owner reports running them), that table is missing or incomplete.
        Run [`scripts/check-applied-migrations.sql`](../scripts/check-applied-migrations.sql)
        in the SQL editor instead. It's read-only and returns one row per
        migration file with `applied` true or false, judged by an object that
        file creates (`tests/server/applied-migrations-check.test.ts` checks
        each row turns true with its file and not before). The rows should be
        true up to some file and false after it; anything else (a false
        between trues) means a file was skipped, so stop and investigate.
        `missing_cron_job` names the function of a Supabase Cron job an
        applied file needs and no active job runs yet (today only
        `private.purge_account_deletions`, file 72): schedule it
        (`docs/supabase-setup.md`).

      **Run them before you merge.** Merging deploys the app, and it uses
      these six files. Event pages and checkout work without them, but:
      - `20261230000000_ga_ticket_holds.sql`: no tickets are held during
        checkout until it's applied.
      - `20261231000000_event_interest.sql`: the ticketless "I'm going" is
        closed until it's applied.
      - `20270101000000_account_deletion.sql` and
        `20270101000300_account_deletion_requests.sql`: deleting an account
        answers 503 without them, whatever `ACCOUNT_DELETION` is (below).
      - `20261231000400_member_social.sql`: the privacy switches, following
        members and their activity are closed until it's applied.
      - `20261231000500_profile_extras_event_reports.sql`: profile covers,
        interests and links, and reporting an event, are closed until it's
        applied.

      The app that's live now works with all six applied, so apply them
      first, run the check above (it says which are already in), then merge.

      Then run every file that's missing, in filename order, one SQL Editor
      query per file (or the CLI: [`runbooks.md`](runbooks.md#database-changes)),
      up to and including the newest: the last file in `supabase/migrations/`
      by name (`ls supabase/migrations | tail -1`; the list below stops
      earlier and isn't kept up to date). Never
      skip one or change the order: later files rely on earlier ones
      (`20261023000100_review_hardening.sql` stops with a list of event ids
      if a stored ticket link breaks a newer rule; fix those and re-run it).
      Re-run the check afterwards. The files on this branch that aren't on
      `main` (`git diff --name-only --diff-filter=A origin/main HEAD -- supabase/migrations`;
      PR #12 added none), in order:
      1. `20261022000000_external_ticketing.sql`
      2. `20261022000100_admin_event_authoring.sql`
      3. `20261022000200_external_ticketing_hardening.sql`
      4. `20261023000000_trending.sql`
      5. `20261023000100_review_hardening.sql`
      6. `20261023000200_trending_distinct.sql`
      7. `20261024000000_waitlist.sql`
      8. `20261024000100_member_profiles.sql`
      9. `20261024000200_organiser_follows.sql`
      10. `20261101000000_reserved_seating.sql`
      11. `20261101000100_seat_holds.sql`
      12. `20261102000000_seating_hardening.sql`
      13. `20261102000100_social_hardening.sql`
      14. `20261103000000_seat_hold_client_limits.sql`
      15. `20261103000100_refuse_ended_event_orders.sql`
      16. `20261105000000_organiser_logos.sql`
      17. `20261106000000_event_clips.sql`
      18. `20261106000100_event_clip_dimensions.sql`
      19. `20261106000200_event_clip_hardening.sql`
      20. `20261107000000_admin_review_emails.sql`
      21. `20261108000000_account_invites.sql`
      22. `20261109000000_paid_events_need_payouts.sql`
      23. `20261109000100_event_refund_policy.sql` (existing events become
          "No refunds for change of mind"; apply before the app that reads it)
      24. `20261109000200_payment_reconciliation.sql` (**apply it before
          this app deploys**: the app's Stripe webhook calls
          `private.fulfil_order_detailed`, `private.record_refund_status` and
          the 6-argument `private.record_payment_refund`, which this file
          creates, so without it every payment and refund event is a 500 and
          Stripe keeps retrying. The previous app version keeps working
          against it. It needs `20261107000000_admin_review_emails.sql` and
          `20261108000000_account_invites.sql` first: it extends their outbox
          kinds, `private.lease_outbox_jobs` and `purge_operational_data`)
      25. `20261109000300_email_outbox_health.sql` (schedules nothing:
          the admin health endpoint and the cron route's last-run record.
          Run it before deploying the app that uses it, which otherwise
          answers the cron route with a 500 after sending)
      26. `20261109000400_checkout_attempts.sql` (paid checkout
          idempotency and the general admission checkout limits. Run it
          before deploying the app that uses it: that app refuses every paid
          checkout (500) without it. The previous app keeps working against
          it. Retention rides on the existing daily
          `purge_operational_data` job: nothing new to schedule)
      27. `20261109000500_ticket_wallet_serial.sql` (every ticket gets a
          random wallet pass serial; rewrites `public.tickets` once. Apply
          before the app with wallet passes deploys: its wallet routes read
          the column, and answer 500 without it)
      28. `20261110000000_event_place_time_zone.sql` (every event gets a
          state and a time zone: existing events become VIC,
          Australia/Melbourne, which is what they meant; redefines
          `private.create_event_draft`, `edit_event_draft` and
          `admin_edit_event`. **Apply it before this app deploys**: every
          event read (`EVENT_SELECT`) selects the new columns, so without it
          every event page, list and order lookup is a 500. The previous app
          keeps working against it)
      29. `20261110000100_order_support.sql` (Support Sheltüh: the
          `orders.support_cents` column, its checks, and `private.hold_seats`
          taking the amount). **Apply it first, before the app with Support
          Sheltüh deploys.** That app reads `support_cents` everywhere an
          order is read, so shipping it without this file breaks: Stripe
          fulfilment (the webhook's `findOrder` selects `support_cents`, so
          every paid order stays pending and Stripe keeps retrying), the
          ticket emails, the ticket and payment pages, wallet passes,
          analytics, and every paid checkout, general admission and seated
          (all 500s). The previous app keeps working against it: its
          18-argument `hold_seats` call takes the new form's default, and
          its general admission insert the column's.
      30. `20261110000150_support_in_exceptions.sql` (payment exceptions
          carry the order's `supportCents`, and the new `amount_mismatch`
          kind: a paid session whose amount or currency isn't the order's.
          Needs file 29 (it reads `support_cents`). Apply it before the app
          that opens `amount_mismatch` exceptions deploys: without it that
          app's webhook fails (500, Stripe retries) on a mismatched payment,
          since `raise_payment_exception` refuses the unknown kind; matching
          payments are fulfilled as ever. The previous app keeps working against it)
      31. `20261110000200_support_ticket_refund.sql` (`charge.refunded`:
          an order with Support Sheltüh refunded by at least `total_cents −
          support_cents`, the runbook's "tickets only" recipe, is voided as a
          full refund, its tickets void and its stock released, the support
          kept. Redefines `private.record_payment_refund` only; needs file 29.
          Apply it before the app that documents the new runbook deploys; the
          previous app keeps working against it, and without it a
          tickets-only refund leaves the tickets valid, as before.
          **Superseded by file 36**, which takes the rule out again: run both,
          in order)
      32. `20261110000300_amount_mismatch_refund.sql` (creates
          `private.fail_mismatched_order`: a paid session whose amount or
          currency isn't the order's fails the order and the app refunds it.
          Needs files 29 and 30. **Apply it before this app deploys**: this
          app's webhook calls the function on a mismatched payment, and
          without it that call fails (500, Stripe retries, the order stays
          pending); matching payments are fulfilled as ever. The previous app
          keeps working against it: it never calls the function)
      33. `20261111000000_event_publish_now.sql` (approved organisers
          publish their events straight away: `private.publish_event`, the
          per-organiser review switch `organisers.event_review_required` and
          `private.set_event_review_required`, the admins' `event_published`
          outbox kind, and `queue_review_email` and `lease_outbox_jobs`
          redefined. Needs files 20, 22, 24 and 26 first: it redefines the
          outbox kind checks from 24 and 26 and the functions from 20 and
          24. **Apply it before this app deploys**: every organiser read
          (`ORGANISER_SELECT`, so `GET /api/organisers/me` and every
          organiser route) selects `event_review_required`, and the publish
          route calls `private.publish_event`, so without it those are 500s.
          The previous app keeps working against it: its `/submit` route is
          unchanged, and its cron leases without naming a kind, which now
          leaves `event_published` jobs alone, so it never takes one (and
          can't fail it as an unknown job); they wait for this app's drain)
      34. `20261111000100_event_venue_location.sql` (the venue's location:
          `events.location_source`, `venue_place_id` (a Google place id, the
          only Google Places data stored) and `venue_lat` / `venue_lng` (the
          organiser's own pin, never Google's coordinates), with their checks;
          `create_event_draft`, `edit_event_draft` and `admin_edit_event`
          redefined to save it, and `publish_event` and `submit_event` to
          refuse an event without the organiser's pin (`location_required`).
          Needs files 22, 28 and 33 first: it redefines their functions.
          **Apply it before this app deploys**: every event read selects the
          new columns, so without it every event route is a 500. The previous
          app keeps working against it, except that its `/submit` route
          answers 200 without submitting an event that has no pin (it doesn't
          know the new refusal; the event stays a draft) until file 37 is
          applied, which removes that refusal again. Set
          `GOOGLE_MAPS_API_KEY` for the venue search (`.env.example`, and
          "Google Places" below); without it organisers drop a pin instead)
      35. `20261111000200_first_paid_event_review.sql` (an organiser's first
          paid event sold on Sheltüh goes to review instead of live, and a
          publish sent to review says why: `publish_event` redefined from 34
          to return `submitted:<reason>`; and `private.admin_unpublish_event`,
          an admin's unpublish that also turns on review of the organiser's
          next events. Needs file 34 first: it redefines its `publish_event`.
          No table or column change; nothing written. **Apply it with 33 and
          34, immediately before this app deploys**: this app reads the
          publish result's reason, and its unpublish with "review their next
          events" calls the new function (a 500 without it). The previous
          app never calls either function)
      36. `20261111000300_refund_no_inference.sql` (only a full refund voids
          an order's tickets: Stripe's "refunded", or at least `total_cents`
          refunded. A tickets-only or support-only refund is partial, the
          tickets stay valid and a `partial_refund` exception opens; the same
          rule when the refund arrives before the payment. Redefines
          `private.record_payment_refund` (from file 31) and
          `private.fulfil_order_detailed` (from file 30); no table, column or
          data change. Needs files 30 and 31. Apply it before this app
          deploys (its runbook describes this rule). The previous app keeps
          working against it: the functions' signatures and results are
          unchanged)
      37. `20261111000400_submit_event_location_in_app.sql` (`private.submit_event`
          as in file 22 again, without file 34's `location_required`
          refusal: this app's `/submit` handler checks the pin itself, with
          the same 409, so the previous app's `/submit` works whatever is
          applied. Needs file 34. No table, column or data change)
      38. `20261111000500_organiser_invite_links.sql` (organiser links,
          docs/architecture.md "Organiser links": table
          `private.organiser_invite_links` (RLS on, no grants),
          `private.create_organiser_invite_link`,
          `private.join_with_organiser_invite_link`, the outbox kind
          `organiser_joined` (the admins' "an organiser joined with a link"
          email: `private.email_outbox`'s two kind checks redefined from file
          33 with it), `private.lease_outbox_jobs` redefined from file 33 so
          that without a kind it also leaves `organiser_joined` jobs alone
          (the previous app's cron never takes one), and
          `private.purge_operational_data` dropped and recreated with one more
          result column, `organiser_invite_links_deleted` (the Supabase Cron
          job `select private.purge_operational_data()` is unaffected). Needs
          file 21 (it reuses `private.account_invite_inviter_is_admin`),
          file 26 (the purge it extends) and file 33 (the outbox checks and
          lease it extends). Additive: no existing column or row changes (the
          outbox's checks are re-validated against its rows, briefly locking
          it, as file 33 did). The previous app never calls the new functions
          and keeps working against it, so it can be applied ahead of the
          deploy; this app's `/admin/invites` and `/organisers/join` need it
          (500 without). Needs no new environment variable: in particular not
          `SUPABASE_ADMIN_INVITE_KEY`. Reversible: restore the purge from
          file 26 and the lease from file 33, delete the `organiser_joined`
          jobs and restore the outbox's kind checks from file 33, then drop
          the two functions and the table)
      39. `20261111000600_pin_search_path.sql` (pins `search_path` on
          `public.set_updated_at`, `private.update_event_draft` and
          `private.transition_event`, clearing Supabase's Security Advisor
          "Function Search Path Mutable" warnings. No behaviour change: the
          bodies already name everything by schema. Safe to apply at any
          time, before or after any deploy)
      40. `20261111000700_onboarding_emails.sql` (the welcome emails,
          docs/architecture.md "Onboarding emails": table
          `private.onboarding_emails` (RLS on, no grants), the outbox column
          `onboarding_id` and kind `onboarding` (`private.email_outbox`'s two
          kind checks redefined from file 38 with it),
          `private.lease_outbox_jobs` redefined from file 38 so that without
          a kind it leases only an allowlist of the original kinds (the
          previous app's cron never takes an `onboarding` job),
          `private.queue_onboarding_email`, `private.queue_member_welcomes`,
          and deferred triggers on `public.organisers`. It also records every
          existing confirmed account and organiser as already welcomed (no
          job), so applying it sends nothing about anyone who already has an
          account. Needs `20261014000100_free_order_protection.sql`
          (`private.take_platform_rate_limit`), file 33 and file 38 (the outbox checks and lease it extends).
          Additive: no existing row changes (the outbox's checks are
          re-validated against its rows, briefly locking it). The previous
          app keeps working against it, so it can be applied ahead of the
          deploy; welcomes are only sent once this app's cron runs. Needs no
          new environment variable. Reversible, in one transaction and this
          order: drop the two triggers on `public.organisers`, delete the
          `onboarding` jobs, restore the outbox's kind checks and the lease
          from file 38 (the lease is restored, not dropped), drop the three
          new functions (`queue_onboarding_email`, `queue_member_welcomes`,
          `organisers_onboarding_email`), then the column
          `email_outbox.onboarding_id` and the table
          `private.onboarding_emails` (that forgets who was welcomed)
      41. `20261113000000_release_tickets.sql` (organisers raising a
          general admission ticket type's total on their own published
          event, docs/architecture.md "Releasing more tickets": one new
          function, `private.release_tickets`, not security definer, search_path
          pinned, execute revoked from clients. No table, column, trigger or
          grant changes: the waitlist's existing triggers notify, and the
          audit entry is an `edited` row in `event_moderation_log`.
          Needs `20261002000000_whos_going_hardening.sql`
          (`private.take_rate_limit`), `20261006000000_event_analytics.sql`
          / `20261015000000_analytics_hardening.sql`
          (`private.take_event_rate_limit`) and the waitlist file. Additive; the
          previous app keeps working against it and doesn't call it, so it
          can be applied ahead of the deploy (the Release control only works
          once both are live). Needs no new environment variable.
          Reversible: drop the function (the `edited` entries and the raised
          quantities it wrote stay)
      42. `20261114000000_external_price.sql` (an external event's optional
          "price from", docs/architecture.md "External ticketing": column
          `events.external_price_from_cents` with check
          `events_external_price_from`; `create_event_draft`,
          `edit_event_draft` and `admin_edit_event` redefined; a
          seven-argument `private.admin_set_event_ticketing`, the old form
          kept and delegating to it. search_path pinned, execute revoked from
          clients; no new table. Additive, no default, nothing to backfill.
          Apply before the app that reads the column deploys (every event
          read selects it); the previous app keeps working against it (its
          writes send no price, so a stored one is kept on edit).
          Reversible: restore the three functions from
          `20261111000100_event_venue_location.sql`, drop the seven-argument
          function (and restore the six-argument body from
          `20261101000000_reserved_seating.sql`), then the constraint and
          the column, which loses every price entered.
      43. `20261115000000_event_image_focus.sql` (the photo focus point,
          docs/architecture.md "Photo focus": nullable smallint
          `event_images.focus_x` / `focus_y` with check constraint
          `event_images_focus_check`, new `private.admin_set_event_image_focus`,
          and `private.admin_put_event_image` redefined with two trailing
          parameters that default to null, so the old four-argument call
          still works. Search_path pinned, execute revoked from clients, no
          new table, grant or index. Additive; the previous app keeps
          working against it (it sends no focus, so photos stay centred), so
          it can be applied ahead of the deploy. Needs no new environment
          variable. Reversible: drop `admin_set_event_image_focus`, drop the
          six-argument `admin_put_event_image` and recreate the
          four-argument one from file 15's successor
          (`20261023000100_review_hardening.sql`), then drop the constraint
          and the two columns (focus points are lost)
      44. `20261116000000_external_going.sql` (count-only "going" for
          external-ticket events, docs/architecture.md "Going on external
          events": table `private.external_event_going` with RLS and no
          grants; `set_external_going`, `unset_external_going` and
          `external_going_state`; `purge_social_data` redefined with the same
          signature plus one delete). search_path pinned, execute revoked from
          clients. Additive; the previous app never calls it, so it can be
          applied ahead of the deploy. Needs no new environment variable.
          Because it redefines `purge_social_data` from
          `20261102000100_social_hardening.sql`, any later file that
          redefines it must carry its delete forward. The Privacy Policy needs a line
          about this count (owner/legal).
          Reversible: restore `purge_social_data` from
          `20261102000100_social_hardening.sql`, drop the three functions,
          then the table, which loses every tap.
      45. `20261117000000_ticket_release_lock.sql` (sequential ticket
          releases, docs/architecture.md "Sequential ticket releases":
          `ticket_types.opens_after_previous` and a sticky `sold_out_at`
          (existing sold-out tiers are backfilled with now()), the checks
          `ticket_types_lock_not_first` and `ticket_types_lock_ga_only`, the
          triggers `ticket_types_sold_out_at` and `orders_tiers_open`, the
          functions `ticket_type_locks` and `set_ticket_lock`, and
          `replace_ticket_types` and `admin_edit_event` redefined to carry the
          flag). search_path
          pinned, execute revoked from clients, no new table or grant.
          Additive; the previous app never sends the flag (so a stored one
          is kept) and its reads don't select the new columns, so it can be
          applied ahead of the deploy. **Apply it before the app that uses
          it deploys:** every event read selects the new column and every
          checkout calls `ticket_type_locks`, so the new app on the old
          schema fails on every page. Needs no new environment variable.
          Reversible while no tier has the flag: drop the two triggers and
          the four functions, restore the two redefined functions from
          `20261022000000_external_ticketing.sql` and
          `20261114000000_external_price.sql`, then drop the constraints and
          the two columns (the setting and the sold-out times are lost).
      46. `20261118000000_event_reminders.sql` (the day-before reminder to
          ticket holders, docs/architecture.md "Event reminders": table
          `private.event_reminders`, `email_outbox.reminder_id` with a unique
          index, the outbox's two kind checks redefined with the new kind
          `event_reminder`, and the functions `email_recipient_hash` and
          `queue_event_reminders`). RLS on, no grants, search_path pinned,
          execute revoked from clients. Additive; an older app never
          leases the new kind (`lease_outbox_jobs` is unchanged), so it can
          be applied ahead of the deploy. The new app on the old schema
          still works (the cron warns once that `queue_event_reminders` is
          missing and queues no reminders). Needs no new environment
          variable. Nothing is sent about events that are already happening:
          the first cron run after deploy queues reminders for every event
          that is today or tomorrow with paid orders. Reversible: delete the
          `event_reminder` jobs, restore the two kind checks from
          `20261111000700_onboarding_emails.sql`, drop the two functions,
          the column and the table (that forgets whom was reminded).
      47. `20261118000100_ticket_holder_messages.sql` (organisers'
          "Message ticket holders", docs/architecture.md "Messages to ticket
          holders": tables `private.holder_messages` and
          `private.holder_message_recipients`, `email_outbox.message_recipient_id`
          with a unique index, the kind checks redefined with `holder_message`,
          the functions `holder_message_audience`, `send_holder_message` and
          `cancel_holder_message`, and `purge_operational_data` redefined with
          two more result columns, `holder_messages_deleted` and
          `event_reminders_deleted`). RLS on, no grants, search_path pinned,
          execute revoked from clients. Needs file 46 (event reminders). Additive; apply it
          ahead of the deploy (no old release calls it). If you call
          `purge_operational_data` by hand or from `pg_cron`, the daily job
          (`select private.purge_operational_data()`) is unchanged. Needs no
          new environment variable. Reversible, but dropping the tables
          loses every message and its history: delete the `holder_message`
          jobs, restore the kind checks from file 46, drop the three
          functions, the column and the two tables, and restore
          `purge_operational_data` from
          `20261111000500_organiser_invite_links.sql`.
      48. `20261119000000_delayed_payouts.sql` (organisers paid 2 days after
          their event, docs/architecture.md "Delayed payouts":
          `orders.payout_method` (default `destination`: every existing order
          stays one and is never transferred) with a trigger that freezes it
          once the order isn't pending, the table `private.order_transfers`
          (RLS on, no grants) with its guard trigger, the functions
          `due_transfer_orders`, `claim_due_transfers`,
          `begin_transfer_create`, `finish_order_transfer`,
          `flag_transfer_after_refund` and
          `admin_transfer_action`, the payment exception kinds
          `transfer_failed` and `transfer_reversal_required`
          (`raise_payment_exception` redefined) and `payouts` as a
          `cron_runs` name). search_path pinned, execute revoked from
          clients, no data changed. Additive; the previous app never reads
          the column or the table and makes `destination` orders, so it can
          be applied ahead of the deploy, and **should be**: the migration
          goes first. The new app does tolerate the old schema for the
          few reads that would otherwise break paid checkouts and refunds
          (`payout_method`, `flag_transfer_after_refund`, the admin
          summary's transfer count: it treats every order as a `destination`
          order and logs one warning), but the payouts job and the
          Payouts admin pages need the migration, and nothing is
          transferred without it. Needs no new
          environment variable to apply; the switch is `DELAYED_PAYOUTS`
          (below, and Stripe step 7). Reversible while no order is
          `transfer`: deploy the previous app, resolve the two new exception
          kinds, drop the functions, the triggers and the table, restore the
          two checks and `raise_payment_exception`
          (`20261110000150_support_in_exceptions.sql`), then drop the column.
          After a `transfer` order has been paid the table is the record of
          what was sent: export it first, and reverse those orders by hand.
      49. `20261120000000_group_tickets.sql` (group tickets,
          docs/architecture.md "Group tickets": `ticket_types.admits` with
          the checks `ticket_types_admits_range`, `ticket_types_admits_multiple`,
          `ticket_types_group_paid` and `ticket_types_admits_ga_only`,
          `tickets.group_size`, the trigger `ticket_types_admits_frozen`, the
          function `order_group_size`, and `fulfil_order_detailed`,
          `record_payment_refund`, `replace_ticket_types` and
          `admin_edit_event` redefined). search_path pinned, execute revoked
          from clients, no new table or grant. Additive and dark: every
          existing ticket type has `admits` 1, so nothing changes until a
          group ticket is made, and the previous app never sends or reads it.
          **Deploy in this order: this migration, then the app, then turn the
          feature on** with `NEXT_PUBLIC_GROUP_TICKETS=1` (Vercel, redeploy
          after changing it: it's baked in at build time). The new app on the
          old schema fails on every event page (it selects `admits`), so apply
          the file first. Switching the flag off again only hides authoring and
          refuses new group tickets (400); group tickets that exist keep
          selling, scanning and refunding. Needs file 45
          (`ticket_release_lock`, whose two functions it redefines) and
          `20261111000300_refund_no_inference.sql` (the other two). If
          `feat/delayed-payouts` (file `20261119000000_delayed_payouts.sql`) is
          merged too, it redefines none of the four functions; run it before
          this file. Reversible, not destructive, until a group ticket exists:
          restore the four functions from `20261111000300_refund_no_inference.sql`
          (the two payment ones) and `20261117000000_ticket_release_lock.sql`
          (the other two), drop the trigger, `order_group_size`, the checks and
          the two columns. After a group order exists, dropping them would turn
          its tickets into ordinary ones and lose the people count.
      50. `20261121000000_organiser_more_socials.sql` (Spotify, SoundCloud,
          YouTube and LinkedIn on an organiser's profile, shown in the Host card
          on event pages: four nullable `organisers` columns, with
          `private.edit_organiser_profile` and `private.accept_account_invite`
          redefined from their latest bodies, `20261024000200_organiser_follows.sql`
          and `20261108000000_account_invites.sql`). Additive; the previous app
          never sends or reads the columns. Apply it before the app.
          Reversible: restore those two functions, then drop the columns.
      51. `20261122000000_order_buyer_details.sql` (the buyer's name on every
          order and the organiser Orders view, docs/architecture.md "Organiser
          orders": `orders.buyer_name` and `details_notice_at`, their checks and
          triggers, `private.order_detail_exports` and `order_detail_views`,
          `take_order_detail_budget`, `record_order_export`, and the five order
          functions `hold_seats`, `place_free_order`, `place_free_seated_order`,
          `request_free_order` and `request_free_seated_order` dropped and
          recreated with a trailing `p_buyer_name` argument). Apply it before the
          app: the new app passes the argument, the previous app does not and
          keeps working (the argument defaults to null). It redefines none of the
          functions files 45 to 50 redefine. Not reversible without losing the
          names once orders carry them.
      52. `20261123000000_checkout_pay_deadline.sql` (the 15-minute card
          checkout pay deadline and its sweeper: `private.checkout_expiry_checks`,
          `claim_overdue_checkouts`, `finish_checkout_expiry` and the partial
          index `orders_pending_card_created_idx`). Additive. Apply it before
          the app; see "Checkout pay deadline" below.
      53. `20261124000000_checkout_expiry_missing.sql` (the sweeper's cap on
          sessions Stripe says don't exist: `finish_checkout_expiry` gains
          `p_max_missing`, and `checkout_expiry_checks` a `missing` outcome).
          Additive. Apply it with 52.
      54. `20261125000000_profile_photos.sql` (member photos, docs/architecture.md
          "Member photos": `private.profile_photos`, its cap trigger
          `profile_photos_cap` and `private.add_profile_photo`). Additive. Apply it
          before any app that reads profiles: profile responses query
          `private.profile_photos` whether or not `NEXT_PUBLIC_MEMBER_PHOTOS` is `1`
          (the flag gates only uploads; see `.env.example`). To roll back, first
          deploy an app version that does not read photos. Then drop the trigger,
          both functions and the table; this step loses data.
      55. `20261128000000_organiser_covers.sql` (an organiser's cover image on
          their public profile, docs/architecture.md "Organiser profiles",
          "Cover": table `private.organiser_covers`, RLS on and no grants, and
          `put_organiser_cover`, `delete_organiser_cover`,
          `admin_remove_organiser_cover`). Additive: no existing table,
          column or function changes, and the previous app never reads the
          table. Can be applied before the app. Reversible: drop the three
          functions, then the table (destructive once covers exist).
      56. `20261128000100_organiser_tags.sql` (an organiser's profile chips,
          "Organiser profiles", "Categories": nullable
          `organisers.profile_tags` and `custom_tags` (default `{}`), their
          check constraints, the trigger `organisers_custom_tags_valid` with
          `organiser_custom_tag_ok`, and `set_organiser_tags`,
          `admin_remove_organiser_custom_tags`). Additive: the previous app
          reads named columns and its inserts get the defaults; no existing
          function is redefined. Can be applied before the app. Reversible:
          drop the functions and trigger, then the two columns (destructive:
          every organiser's chosen chips).
      57. `20261129000000_event_banner_fit.sql` (how the home page's featured
          banner shows an event's photo, docs/architecture.md "Photo focus":
          `event_images.banner_fit`, text not null default `crop`, check
          constraint `event_images_banner_fit_check` (`crop` or `whole`), and
          the new `private.admin_set_event_image_display`). search_path
          pinned, execute revoked from clients, no new table, grant or index.
          **Apply it before deploying the app**: the new app selects
          `banner_fit` in every event read, so on the old schema every event
          page, list and the home fail. The previous app keeps working against
          it (it never reads or writes the column; its photos get `crop`, as
          now, and it keeps calling `admin_set_event_image_focus`, which is
          unchanged), so it can be applied ahead of the deploy. Needs no new
          environment variable. Not destructive. Reversible after deploying an
          app that doesn't select the column: drop
          `admin_set_event_image_display`, then the constraint and the column
          (every `whole` setting is lost). If `npx supabase db push` applied
          it (it's listed in `supabase_migrations.schema_migrations`), then
          also run `npx supabase migration repair --status reverted
          20261129000000` against the same database, so the next push applies
          it again; then run `npx supabase db push --dry-run` against that
          same database and confirm it lists
          `20261129000000_event_banner_fit.sql` as pending before applying it
          again. Applied in the SQL editor only, there's no entry to repair.
      58. `20261201000000_member_upcoming_index.sql` (a member's upcoming
          events count, docs/architecture.md "API", `GET /me`: index
          `orders_paid_email_event_idx` on `orders (lower(buyer_email),
          event_id)` where `status = 'paid'`). Additive: no table, column,
          function or grant changes. Can be applied before the app; without
          it `GET /me` still answers, reading paid orders without the index.
          A plain `create index` holds a SHARE lock on `orders` (order writes
          wait) while it builds: immediate pre-launch, outside peak sales
          after. Reversible, not destructive: drop the index.
      59. `20261201000100_member_usernames.sql` (members' usernames,
          docs/architecture.md "Usernames": tables
          `private.member_usernames` and `private.member_username_changes`,
          the claim, clear and state functions and two triggers;
          `admin_remove_profile_content` gains `username` (and locks the
          account before the profile),
          `purge_social_data` deletes change clocks that never completed a
          claim and expired holds; `file_profile_report` copies the username
          into a new `user_reports.reported_username`; all three with their
          signatures unchanged; the moderation log's removed-fields check
          allows `username`). Needs file 54 before it
          (filename order). Additive: the previous app never sends
          `username` to remove-content and reads none of the new objects, so
          it can be applied before the app. Reversible, with data loss: drop
          the new functions, triggers and both tables (every username and
          hold), restore `admin_remove_profile_content` from
          `20261024000100_member_profiles.sql` and `purge_social_data` from
          `20261116000000_external_going.sql` and `file_profile_report`
          from `20261102000100_social_hardening.sql`, and drop
          `user_reports.reported_username` (the reports' username copies);
          the old removed-fields check only once no log entry names
          `username`.

          **Needs the UPDATE privilege on `auth.users` for the app's
          database role.** `claim_member_username`, `clear_member_username`
          and `admin_remove_profile_content` lock the member's `auth.users`
          row (`for key share`, so an account deletion waits instead of
          deadlocking), and Postgres requires UPDATE on at least one column
          of a table to lock its rows; nothing earlier in the app does this.
          The app connects as the role in `DATABASE_URL` (Supabase's
          transaction pooler: `postgres.<project-ref>`, i.e. the `postgres`
          role, the same one the SQL editor uses). Before deploying, run in
          the SQL editor:

          ```sql
          select has_any_column_privilege('postgres', 'auth.users', 'UPDATE');
          ```

          `true`: nothing to do. `false`: don't deploy this yet (setting,
          clearing and an admin's removal of a username would fail with
          `permission denied for table users`); raise it, as granting on
          Supabase's `auth` schema isn't ours to change lightly.
      60. `20261202000000_checkout_expiry_claim_retry.sql` (the checkout
          sweeper's claim, docs/architecture.md "Checkout pay deadline":
          `private.claim_overdue_checkouts` redefined with the same
          signature and columns; a claim that picked an order another
          claim had just leased and committed retries the pick, up to 5
          times, instead of returning nothing, which stopped the sweep's
          run early). No table, column, index or grant changes; search_path
          pinned and execute still revoked from clients. Needs file 52
          before it. The previous app calls it the same way, so it can be
          applied before or after the app. Not destructive. Reversible:
          re-run the function from `20261123000000_checkout_pay_deadline.sql`.
      61. `20261204000000_event_before_you_go.sql` (the organiser's "Before
          you go" rows, docs/architecture.md "Before you go": nullable jsonb
          `events.before_you_go`, an array of 1 to 5 `{label, value}`, with
          check constraint `events_before_you_go_check` over the new
          immutable helpers `private.before_you_go_ok` and
          `private.before_you_go_text_ok`; `private.before_you_go_of` stores
          an explicit null or `[]` as SQL null; and `create_event_draft`,
          `edit_event_draft` and `admin_edit_event` redefined from their
          latest bodies, `20261114000000_external_price.sql` and
          `20261120000000_group_tickets.sql`, with the same signatures).
          search_path pinned, execute revoked from clients, no new table,
          grant or index. **Apply it before deploying the app**: the new app
          selects `before_you_go` in every event read, so on the old schema
          every event page, list and the home fail. The previous app keeps
          working against it (it never sends `beforeYouGo`: its creates
          store null and its edits keep the stored rows), so it can be
          applied ahead of the deploy. Not destructive. Reversible after
          deploying an app that doesn't select the column: restore the three
          functions from those two files, then drop the constraint, the
          column (every row is lost) and the three helpers. (This file was
          rewritten in place from an earlier free-text version before it
          was applied anywhere.)
      62. `20261203000000_ticket_transfers.sql` (sending a ticket to
          someone, docs/architecture.md "Ticket transfers": tables
          `private.ticket_transfers` and `private.ticket_transfer_tokens`,
          their guard trigger and `tickets_code_not_reissued` on
          `public.tickets`; `ticket_check_ins` gains the result
          `transferred` and the column `scanned_last4`; `email_outbox` gains
          `ticket_transfer_id` and five kinds (`transfer_offer`,
          `transfer_accepted`, `transfer_declined`, `transfer_expired`,
          `transfer_ticket`); new functions `person_name_ok`,
          `member_held_tickets`, `create_ticket_transfer`,
          `create_holder_ticket_transfer`, `cancel_ticket_transfer`,
          `accept_ticket_transfer`, `decline_ticket_transfer`,
          `expire_ticket_transfers` and their helpers; redefined, signatures
          unchanged: `check_in_ticket`, `undo_check_in`, `set_going`,
          `order_email_change_block`; `purge_operational_data` dropped and
          created with two more OUT columns, so the Supabase Cron call
          `select private.purge_operational_data()` is unaffected). Needs
          file 60 before it, and sorts before file 61
          (`20261204000000_event_before_you_go.sql`, numbered first because
          it merged first): apply the two in filename order, this one first.
          Neither touches the other's functions. **Apply it before deploying
          the app**: the new app's ticket page, wallet routes and `GET /me`
          read `private.ticket_transfers` and `member_held_tickets`, so on the
          old schema they fail. The previous app keeps working against it
          (every redefined function answers it as before while no ticket has
          been sent; nothing sends one until the new app runs with the flag
          on). The constraint swaps on `ticket_check_ins` and `email_outbox`
          take ACCESS EXCLUSIVE and check every row: immediate pre-launch,
          off-peak later. Needs the UPDATE privilege on `auth.users` (the
          accept locks the account `for key share`), as file 59 does: the
          same check, already done for file 59. Needs no new environment
          variable to apply; `NEXT_PUBLIC_TICKET_TRANSFERS` (below) turns
          sending on later. Reversible, not destructive, until the first
          offer is accepted: restore the five redefined functions and the
          two outbox checks from the files named in its header, and
          `ticket_check_ins_result_check` from
          `20261021000000_ticket_check_in.sql` (once no row is
          `transferred`), then drop the new functions, the trigger, the two
          new columns and both tables.
          **Destructive once any offer is accepted**: dropping
          `ticket_transfers` voids every recipient's code and revives the
          senders' (roll the app forward instead).
      63. `20261205000000_member_refunded_orders_index.sql` (My tickets,
          docs/architecture.md "API", `GET /me/tickets`: index
          `orders_refunded_email_idx` on `orders (lower(buyer_email))` where
          `status in ('refunded', 'oversold_refund_required')`, for a
          member's refunded and oversold orders, listed under Past). Needs
          file 62 before it for the route (`member_held_tickets`); the index
          itself needs nothing new. Additive: no table, column, function or
          grant changes. **Apply it before deploying the app**: without it
          `GET /me/tickets` still answers, but its refunded and oversold
          branch reads every order on each call. The previous app never
          uses it, so applying it early is safe. A plain `create index` holds a SHARE lock on `orders`
          (order writes wait) while it builds: immediate pre-launch, outside
          peak sales after. Reversible, not destructive: drop the index.
      64. to 69., on `main` already: `20261208000000_ticket_note_last_entry.sql`,
          `20261219000000_event_category_fashion.sql`,
          `20261219000100_event_age_sections.sql`,
          `20261219000200_event_whos_going_setting.sql`,
          `20261219000300_event_live_edit.sql` and
          `20261219000400_live_edit_log_digest.sql`; then, also on `main`,
          `20261221000300_event_image_sizes.sql` to
          `20261228000000_promo_codes.sql`.
      70. `20261230000000_ga_ticket_holds.sql` (docs/architecture.md
          "General admission holds"). **Apply it before deploying the app**;
          the previous app's calls still work, and an app deployed first
          holds nothing until it's applied.
      71. `20261231000000_event_interest.sql` (the ticketless "I'm going",
          docs/architecture.md "Interested (going without a ticket)").
          **Apply it before deploying the app**; an app deployed first
          shows interest as closed.
      72. `20270101000000_account_deletion.sql` (members deleting their own
          account, docs/architecture.md "Account deletion": table
          `private.account_deletions` (the deletion log, 35 days); functions
          `private.account_needs_support`, `private.delete_account`,
          `private.withdraw_buyer_details` (support's
          withdrawal runbook, now one call: `docs/supabase-setup.md`) and
          `private.purge_account_deletions`; indexes `orders_named_email_idx`,
          `ticket_transfers_withdrawable_email_idx`,
          `ticket_check_ins_actor_idx` and `event_moderation_log_actor_idx`).
          Files 70 to 75 are dated after every file on `main` (renamed
          from earlier dates; none was ever applied under an older
          name); needs
          file 62 (`ticket_transfers`) before it. RLS on, no grants,
          search_path pinned, execute revoked from clients, not security
          definer. Additive: the previous app calls none of it, so it can be
          applied before the app. **Apply it before deploying the app** (its
          `DELETE /api/me` and `GET /api/me/account-deletion` call the
          functions). Then schedule the log's purge (`docs/supabase-setup.md`,
          "Account deletion"). The four plain `create index` statements hold
          a SHARE lock on their tables until the file finishes, so orders,
          transfers and check-ins wait: the site is live, so run it outside
          peak sales. It waits at most 5 seconds for any lock (`lock_timeout`);
          a 55P03 error means nothing changed, so run it again. Reversible,
          not destructive to anything that existed before: drop the three functions, the
          purge's cron job, the table and the four indexes (deletions already
          made stay made).

          **Pre-deploy checks (run in the SQL editor first).** The deletion
          runs as the app's database role (`postgres`, through the pooler)
          and ends with `delete from auth.users`, so that role needs DELETE
          on it, and every foreign key into it must cascade or set null,
          except ours from `public.organisers` (which the function deletes
          itself first):

          The foreign key check follows the cascades: a key that blocks a
          delete of a table `auth.users` cascades to (Supabase's own
          `auth.*` tables included) blocks the deletion just the same. It
          is the query `tests/server/account-deletion.test.ts` runs; run it
          for `auth.users`, then again with `'public.organisers'` in its
          place:

          ```sql
          select has_table_privilege('postgres', 'auth.users', 'DELETE');
          -- expect true
          select has_table_privilege('postgres', 'auth.identities', 'SELECT');
          -- expect true (the Apple sign-in revocation reads the account's Apple identity first;
          -- without it, deletions still work and nothing is revoked)
          with recursive fks as (
            select c.conrelid, c.confrelid, c.conname, c.confdeltype::text as action from pg_constraint c where c.contype = 'f'
          ),
          reach(tbl) as (
            select 'auth.users'::regclass::oid
            union
            select f.conrelid from fks f join reach r on f.confrelid = r.tbl where f.action = 'c'
          )
          select f.conrelid::regclass::text as child, f.confrelid::regclass::text as parent, f.conname, f.action
            from fks f join reach r on f.confrelid = r.tbl
           where f.action not in ('c', 'n', 'd')
           order by 1, 3;
          -- auth.users: expect exactly one row: organisers, auth.users, organisers_owner_user_id_fkey, r
          -- public.organisers: expect exactly three: events (events_organiser_id_fkey, r), orders (orders_organiser_id_fkey, r), private.host_plans (host_plans_organiser_id_fkey, r)
          ```

          `false`, or any other row (an older project's
          `storage.objects.owner`, or a key between Supabase's own `auth`
          tables that doesn't cascade, say): don't deploy the deletion yet
          (every `DELETE /api/me` that reached such a row would fail and roll
          back, changing nothing); raise it. The fallback (the function does the data steps and bans the
          account, then Supabase Auth's admin API deletes it) needs a new
          plan. It also needs the UPDATE privilege on `auth.users`, as files
          59 and 62 do (the same check, already done).
      73. `20270101000300_account_deletion_requests.sql` (a host's request
          for support to delete their account, docs/architecture.md
          "Account deletion", "Host requests": table
          `private.account_deletion_requests` with its guard trigger
          `account_deletion_requests_guard`; functions
          `private.request_account_deletion`,
          `private.withdraw_account_deletion` and
          `private.complete_account_deletion` (support's guarded deletion);
          outbox column
          `account_deletion_request_id` and kind `account_deletion_request`,
          the admins' email; both outbox kind checks
          wrapped with the new kind, `host_sale` and the rest kept). Needs file
          72 before it (same feature) and `20261227000000_host_sale_emails.sql`. RLS on, no grants,
          search_path pinned, execute revoked from clients, not security
          definer. Additive: the previous app calls none of it, and its
          outbox cron never leases the new kind (only named kinds outside the
          allowlist are leased). **Apply it before deploying the app**:
          without it (or file 72) every account deletion route answers 503
          and the delete page says to contact support. No new environment
          variable; the admins' email goes to `ADMIN_NOTIFY_EMAILS` (else
          every admin account), like the review emails. Needs the UPDATE
          privilege on `auth.users` (the request key-share-locks the
          account), as files 62 and 72 do: the same check, already done.
          The outbox constraint swap takes ACCESS EXCLUSIVE on
          `private.email_outbox` and checks every row: the site is live, so
          run it off-peak. It waits at most 5 seconds for any lock, as file
          72 does. Reversible, not destructive before the first
          request: restore the two outbox checks as they were (once no job
          is of the new kind), then drop the column, the two functions, the
          trigger and its function, and the table. After that, dropping the
          table loses the requests: work the open ones first
          (`docs/supabase-setup.md`, "Host deletion requests").
      74. `20261231000400_member_social.sql` (docs/architecture.md "Member
          privacy", "Following members", "Been to": tables
          `private.member_privacy`, `private.member_follows` and
          `private.order_accounts`; triggers `user_blocks_end_follows` on
          `user_blocks` and `profiles_end_follows` on `profiles`; new functions
          `private.set_member_privacy`, `member_hides_going`,
          `follow_member`, `unfollow_member`, `answer_follow_request`,
          `decline_follow_requests`,
          `lock_member_pair`, `user_blocks_end_follows`,
          `profiles_end_follows` and `member_been_to`; `private.request_conversation`,
          `request_conversation_by_profile` and `create_block` redefined with
          the same signatures, and so is `private.purge_social_data`, from
          file 71's version; its schedule is unaffected). RLS on, no grants,
          search_path pinned, execute revoked from clients, not security
          definer. Needs the UPDATE privilege on `auth.users`, as files 59
          and 62 do. **Run it off-peak:** its foreign keys and triggers
          briefly block writes to `auth.users` (sign-ins and sign-ups),
          `profiles`, `user_blocks` and `orders` (checkouts), until it
          commits. It waits at most 5 seconds for any lock, then fails with
          55P03 having changed nothing (run as one query): run it again.
          Additive, and the previous app works with it. Apply it
          before deploying the app; an app deployed first works as before,
          with the new routes answering 503 until it's applied. Nobody's past events are shown
          by it (`show_been_to` starts off). **Once members use it, don't
          roll the app back past it:** the previous app would name members who
          turned "Show me as going" off.
      75. `20261231000500_profile_extras_event_reports.sql`
          (docs/architecture.md "Covers, links and interests", "Event
          reports": tables `private.profile_covers`,
          `private.profile_extras` and `private.user_report_additions`; three columns, two indexes and a check on
          `private.user_reports`, whose target and reason checks are
          widened; new functions `private.file_event_report`,
          `add_to_open_report`, `resolve_report_seen`,
          `profile_interests_ok` and `profile_links_ok`;
          `private.file_profile_report`, `admin_remove_profile_content`,
          `resolve_report` and `purge_social_data` (from file 74's version;
          its schedule is unaffected) redefined with the same signatures).
          After file 74. RLS on, no grants, search_path pinned, execute
          revoked from clients, not security definer. Needs the UPDATE
          privilege on `auth.users`, as file 74 does. Additive, not
          destructive. **Run it off-peak:** its foreign keys briefly block
          writes to `profiles`, and its checks lock `user_reports` and
          `profile_moderation_log`, until it commits. The same 5-second lock
          wait as file 74. The previous app works with it. Apply it before deploying
          the app; an app deployed first works as before, with the new parts
          answering 503. Reversible, losing covers, interests, links and
          event reports (and what was added to any report): the steps are in the file's header.

      **Files 33 to 37 can be applied ahead of this deploy, with the
      previous app still live.** "The previous app" here is the build of
      the commit before `20261111000000_event_publish_now.sql` was added
      (78c3123's parent, 62d4094: the code for files up to 32), checked
      against these files' changes: it never calls `publish_event`,
      `admin_unpublish_event` or `set_event_review_required`; its reads
      don't select the new columns, and its writes get their defaults
      (`event_review_required` false, `location_source` `legacy`); its
      create and edit calls send no `locationSource`, so they write `legacy`
      or keep the stored location; its outbox cron leases without naming a
      kind, which leaves `event_published` jobs alone; its refund webhook
      handles every result file 36's functions return; and after file 37
      its `/submit` submits an event without a pin to the review queue, as
      it always did (an admin's approval never needed a pin).
      - Run 33, 34, 35, 36 and 37 in order **in one sitting** (one SQL
        Editor query per file, back to back, then the check above: all
        five `applied`). Between 34 and 37 (the time it takes to run 35
        and 36) the previous app's `/submit` answers 200 but leaves an
        event without a pin a draft; once 37 is in, that's gone. Don't stop
        between 34 and 37.
      - Then deploy this app whenever it's ready. It needs 33, 34 and 35
        (without them every organiser and event route is a 500); 36 and 37
        aren't needed for it to run (without 37 the database refuses a
        pinless submit too; without 36 the old tickets-only rule applies),
        but apply them first anyway so the rules match the docs.
      - If production runs something older than 62d4094 (e.g. `main`), the
        earlier files' own notes above say what each needs; this check
        covers 33 to 37 only.
      - Ship this backend only together with the editor's publish button
        and venue step (search, prefill, pin check). Without them organisers
        can't add a location, so every publish and submit is a 409
        `location_required`.
      - **Support Sheltüh is paused**: leave `NEXT_PUBLIC_SUPPORT_SHELTUH`
        unset for this deploy (below). The previous app, if it offers
        Support Sheltüh, keeps offering it until this app replaces it.

      **Before merging the Australia-wide events branch, check the Supabase
      project knows every event time zone.** The public list's `onOrAfter`
      filter (`lib/server/handlers/public-events.ts`) reads each event's
      start `at time zone` its own zone in SQL, and a zone Postgres doesn't
      know makes that query fail. Run this in the SQL editor (read-only); it must return `13`:

      ```sql
      select count(*) from pg_timezone_names where name = any('{Australia/Melbourne,Australia/Sydney,Australia/Broken_Hill,Australia/Lord_Howe,Australia/Brisbane,Australia/Adelaide,Australia/Perth,Australia/Eucla,Australia/Hobart,Australia/Darwin,Indian/Christmas,Indian/Cocos,Pacific/Norfolk}');
      ```

      Anything less means a zone is missing: stop and report which
      (`select name from pg_timezone_names where name like any('{Australia/%,Indian/%,Pacific/Norfolk}') order by name`).
      The list is `ZONES_BY_STATE` in `lib/time-zones.ts`;
      `tests/server/event-place.test.ts` checks it matches, and runs every
      zone through `at time zone` on PGlite and Postgres 16.

      Files 24 to 26 were written as `20261104000000_payment_reconciliation.sql`,
      `20261104000100_email_outbox_health.sql` and
      `20261104000200_checkout_attempts.sql` on the payments audit branch and
      renamed when it was merged, so they sort after everything production
      may already have. No project has run them under either name yet. If one
      ever ran the old names, it ran them *before* files 20 and 21, which then
      replaced what 24 and 26 had defined: the outbox's kind checks (no
      `ops_alert` any more; file 20 also fails outright if an `ops_alert` job
      exists, so delete those first), `private.lease_outbox_jobs` (which
      file 20 creates without the ops-alert rule) and
      `purge_operational_data` (which file 21 recreates without the payment
      and checkout counts). Don't run 24 to 26 again whole (their
      `create table`s fail): re-run, in this order, 24's `alter table
      private.email_outbox` constraint clauses (not its `add column`), its
      `private.lease_outbox_jobs` and its grants, then 26's `email_outbox_kind_key`
      clauses and its `purge_operational_data` (drop and create) and grants.
      `scripts/check-applied-migrations.sql` checks that substance (the kind
      check allows `ops_alert`, `lease_outbox_jobs` holds alerts back, and
      `purge_operational_data` returns `checkout_attempts_deleted`), so files
      24 and 26 show `false` on such a project until that's done.

      **Apply `20261109000000_paid_events_need_payouts.sql` before the code
      that submits events deploys.** The organiser's submit calls
      `private.submit_event`, which this file creates; without it every
      submit (free events included) fails with a 500.

      **Apply `20261107000000_admin_review_emails.sql` before the code that
      sends admin review emails deploys.** That code leases outbox jobs with
      `private.lease_outbox_jobs`, which this file creates. If the code goes
      out first it falls back to the previous claimer, so ticket, waitlist
      and follower emails keep sending and only review emails wait (the
      server logs "private.lease_outbox_jobs is missing" once). Then apply
      the file and call `/api/cron/email-outbox` once (with the
      `CRON_SECRET` bearer) to send whatever waited.

      The 21 files before these are on `main`. Whether production has them
      all is also unverified: the check above covers every file.
- [ ] **`CRON_SECRET`** in Vercel (Production): a long random string
      (`openssl rand -hex 32`). Without it `/api/cron/email-outbox`,
      `/api/cron/payouts`, `/api/cron/checkout-expiry` and
      `/api/cron/sales-mail` refuse every call:
      failed ticket emails are never retried, Trending stays empty (the email
      run refreshes it), with `DELAYED_PAYOUTS=1` organisers are never paid,
      abandoned checkouts' seats stay held until their hold lapses (20
      minutes) instead of being released at the 15-minute pay deadline, and
      the sales tracker's linked Gmail is never read.
- [ ] **Checkout pay deadline** (`20261123000000_checkout_pay_deadline.sql`,
      docs/architecture.md "Checkout pay deadline"). A card checkout can be
      paid for 15 minutes from when it starts; then the payment page closes
      it and `/api/cron/checkout-expiry` (every 2 minutes, in `vercel.json`)
      sweeps up the rest. **Needs Vercel Pro**: Hobby refuses a deploy with a
      cron more often than daily, so don't deploy this commit to a Hobby
      project. Apply the migration **before** the code deploys: until it's
      there the sweeper's every run fails (500, nothing changed; the payment
      page still closes checkouts on read, and Stripe's own 31/33-minute
      expiry and the 20-minute seat hold still apply). It's additive (a new
      private table, two functions, one partial index on `orders`). Then
      check Vercel → Settings → Cron Jobs lists the new job, and its runs
      answer 200 with counts (`claimed`, `released`, …). Test mode first:
      start a checkout, leave the payment page open, and at 15 minutes it
      should say the checkout has closed; Stripe's dashboard should show the
      session expired. Apply `20261124000000_checkout_expiry_missing.sql`
      with it (also additive: the sweeper's cap on sessions Stripe says don't
      exist).
- [ ] **Buyer email checks** (`20261130000000_order_email_changes.sql`,
      docs/architecture.md "Buyer email checks"). Apply the migration
      **before** the code deploys: until it's there, email changes and
      `/admin/emails` fail (the confirmation page falls back to the masked
      email, with a warning logged once).
      It sorts after `20261128000000`, `20261128000100` (organiser profile)
      and `20261129000000` (event banner fit), which production already has
      (it was written as `20261127000000` and renamed so it doesn't sort
      before them; no project ran the old name).
      It's additive (a new private table and six functions; no existing
      table, column or function changes). To roll back, roll the code back
      and **leave the migration in place**: the previous release never reads
      it. Dropping the table is destructive once any email has changed: the
      log is what keeps a buyer to one change, keeps the paying browser out
      after a support change and hides a changed address from the order's
      link, so a re-applied empty log would undo all three for those orders.
      If it must go, export `private.order_email_changes` first and put the
      rows back after re-applying, before the code that changes emails runs
      again (the order of the drops, and putting back the ids and the identity sequence, are in the migration's header). After deploying, in test
      mode: a checkout with `fan@gmial.com` is refused with "Did you mean
      fan@gmail.com?"; a paid checkout's confirmation page shows the full
      address on the paying browser only; one change re-sends the tickets to
      the new address; `/admin/emails` finds the order by its reference
      (the `fan@gmial.com` check needs the domain checks on: leave
      `EMAIL_DOMAIN_CHECKS` unset). Lookups aren't logged (they fail open);
      if buyers report a real address refused, `EMAIL_DOMAIN_CHECKS=off` is
      the switch: it turns off every domain check (the typo list, the
      special-use names such as `.test` and `.local`, and DNS), leaving the
      format as the only one.
- [ ] **Event photo sizes** (`20261221000300_event_image_sizes.sql` and
      `20261221000400_admin_event_image_version.sql`, which makes an admin's
      photo replacement always move the version on by a second;
      docs/architecture.md "Event photo sizes"). Apply both migrations
      **before** the code deploys: every photo read joins the new table.
      It's additive (one private table, RLS on, no grants, no function); to
      roll back, roll the code back and leave the table (the previous
      release never reads it). After the deploy, run the backfill
      (`scripts/backfill-event-image-sizes.ts`, dry run first; runbook in
      `docs/supabase-setup.md`, "Event photo sizes"): until a photo has its
      copies it's served as stored, so the order doesn't matter. Check, on
      a published event: `curl -sI "https://<site>/api/events/<id>/image?v=<v>&w=640"`
      answers `content-type: image/webp` and
      `cache-control: public, max-age=86400, s-maxage=3600`,
      and a second request shows `x-vercel-cache: HIT`.
- [ ] **Host plans** (`20261229000000_host_plans.sql`; docs/architecture.md
      "Pro plan"). Additive: two private tables and two functions. It can be
      applied before or after the code: until it is, every host is on Free
      and an admin can't give free access (503). To roll back, roll the code
      back and leave the tables.
- [ ] **Selling Pro** (off until all of this is done, in test mode first,
      then live):
      1. Apply the migration above.
      2. In Stripe, make a product with an A$ monthly price of exactly
         `PRO_PRICE_CENTS` (`lib/plans.ts`), tax "inclusive" or unspecified.
      3. On the platform's webhook endpoint, add
         `customer.subscription.created`, `customer.subscription.updated` and
         `customer.subscription.deleted`.
      4. Settings → Billing → Customer portal: save it once (Stripe refuses
         to open it until then), allow cancelling at the end of the period
         and updating the card; no switching plans.
      5. Settings → Billing → Subscriptions and emails: choose what happens
         when every retry of a failed payment fails (cancel), and which
         emails Stripe sends.
      6. If `STRIPE_SECRET_KEY` is a restricted key, add write access to
         Customers, Checkout Sessions and Customer portal, and read access to
         Subscriptions, Prices and Payment Intents.
      7. Update the Terms of Use for subscriptions (price, renewal,
         cancelling): the plan page links to them beside the price.
      8. On `/pricing`: change Pro's "Coming soon" wording, and build or
         remove "Returning buyers".
      9. Set `STRIPE_PRO_PRICE_ID` and `PRO_BILLING=1`, and redeploy.
      10. Check: subscribe, see Pro; cancel in the portal, see the end date;
         resend an old event from the Dashboard, nothing changes; delete a
         test customer in the Dashboard, and that host is back on Free.
         Closing an open checkout page: open Get Pro as a test host and leave
         Stripe's page there; give that host free access as an admin; the
         page must then say it has expired and take no payment. Do it once
         more, suspending the host instead.
      11. Check a renewal with a Stripe test clock (test mode and a test
         database only). A clock can only be chosen when a customer is made,
         and the app's aren't on one, so: press Get Pro as a test host, which
         makes their `private.host_plans` row; in Stripe, make a customer on
         a new test clock with a test card, and put its id in that row's
         `stripe_customer_id`; then start a subscription to the Pro price for
         it in the Dashboard. The host has Pro. Advance the clock a month and
         a day: they must still have it, with the renewal date a month later.
         Change the card to one that fails (4000 0000 0000 0341), advance
         another month: the plan must say the payment failed.
      To stop selling, remove `PRO_BILLING` and redeploy: hosts who have Pro
      keep it and can still cancel.
- [ ] **Before go-live: Stripe test-mode check of the pay deadline**
      (unverified so far: what Stripe does when we expire a session whose
      payment is under way). In test mode, on the embedded checkout:
      1. Pay with the 3DS card **4000 0027 6000 3184** and leave its
         authentication challenge open past the 15-minute deadline (or, to
         save time, expire the session yourself while the challenge is open:
         `stripe checkout sessions expire cs_test_…`, or the API). An app
         checkout records a payment intent (`pi_…`) in the same column
         (`orders.stripe_checkout_session_id`) instead: cancel that one
         (`stripe payment_intents cancel pi_test_…`) for the same check
         from the app.
      2. Then complete the challenge.
      3. Confirm one of these, and nothing else: Stripe refused the expire
         (the payment page then says "We couldn't confirm your payment", and
         the order is paid by the webhook with tickets emailed); or the
         session expired and its PaymentIntent was cancelled (the challenge
         fails, nothing is charged, the order is `failed`, seats freed); or
         the payment still succeeded, `checkout.session.completed` arrived,
         and the order was refunded in full automatically (Stripe dashboard:
         a refund with metadata reason `paid_after_order_failed`; no tickets).
         A charge with neither tickets nor a refund is a blocker.
      4. Repeat for every delayed payment method switched on in the
         Dashboard (if any): its session completes unpaid, so the sweeper
         must leave it (`complete` in the cron's counts) and the order is
         settled by `async_payment_succeeded` or `async_payment_failed`.
      Also check the cron's `staleComplete` stays 0 and the logs have no
      `gave_up=` warning (a session Stripe says doesn't exist: usually the
      wrong Stripe key or mode on the deploy).
- [ ] **Cron schedules.** See [`schedules.md`](schedules.md) for every
      timed job (Vercel and Supabase), its time in Melbourne, and what each
      does. `vercel.json` schedules four routes: `/api/cron/email-outbox`
      every 5 minutes (it sends the queued emails, retries failed ones and
      refreshes Trending after its drain), `/api/cron/payouts` hourly at
      half past (the organisers' shares that are due),
      `/api/cron/checkout-expiry` every 2 minutes (see "Checkout pay
      deadline" above) and `/api/cron/sales-mail` every 10 minutes (the
      sales tracker's Gmail link; it does nothing until that's set up).
      (`/api/cron/trending` isn't scheduled: it still works when called.)
      These schedules **need Vercel Pro**: Hobby refuses a deploy with a cron
      more often than daily. After a deploy that changes `vercel.json`,
      confirm Vercel → Settings → Cron Jobs lists all four.
      - **If the Supabase 5-minute runner was ever scheduled** (the Hobby
        arrangement: Supabase Cron + `pg_net`, `supabase-setup.md` §3), it
        isn't needed now: `select cron.unschedule('email-outbox-retry');`
        (and `refresh-trending`) in Supabase and delete the two Vault
        secrets. Two runs at once never send an email twice.
      - **Check** `GET /api/admin/emails/health` as an admin:
        `lastCronRun.finishedAt` no more than about 10 minutes old and
        `totals.overdue` 0.
- [ ] **Stripe webhook `charge.refunded`** on the endpoint, in test **and**
      live mode (configured separately), alongside the checkout and refund
      events listed in `supabase-setup.md` §2. Without it a refund made in
      the Stripe dashboard leaves the order paid and its tickets valid at the
      door.
- [ ] **Stripe webhook `charge.refund.updated`** too (with `refund.updated`
      and `refund.failed`): how a dashboard refund that fails after its order
      was voided becomes a payment exception and an ops alert.
- [ ] **Stripe webhook `payment_intent.succeeded`,
      `payment_intent.canceled` and `payment_intent.payment_failed`** on
      the endpoint, in test **and** live mode, for the native app's
      checkout (`architecture.md`, "App checkout"). Order matters: (1)
      deploy this server with `APP_PAYMENT_SHEET` unset (below), (2) add
      the three events, and check them read-only with
      `npm run webhook-events -- --mode test` and again with a live key and
      `--mode live` (it only lists webhook endpoints; exit 0 means every
      enabled endpoint for `/api/stripe/webhook` gets all three), (3) put
      card-testing protection in place for the app path and confirm it on
      a Preview deployment (below), (4) set `APP_PAYMENT_SHEET=1`, (5) only
      then release an app build that pays in the app (`paymentUi`, sent
      with the account's token and its own email). Without `succeeded` and
      `canceled`, app payments are taken but never fulfilled (the checkout
      sweeper's `stale_complete` warning); without `payment_failed`, the
      app path's decline limits (its card-testing protection, with the
      verified sign-in the server already requires) never count anything.
      Web checkouts don't depend on them (their own payment intents' events
      are ignored). Check in test mode, on a Preview deployment with
      `APP_PAYMENT_SHEET=1`, signed in to a dev build with a verified
      account: pay with card `4242 4242 4242 4242`; the order turns paid and
      the ticket email arrives; `4000 0025 0000 3155` (3D Secure) too; then
      decline `4000 0000 0000 0002` five times on one checkout: the fifth
      closes it (the payment intent is cancelled in the Dashboard, the
      order failed) and the app has to start a new checkout.
- [ ] **Card-testing protection in place for the app path** before
      `APP_PAYMENT_SHEET=1` (`architecture.md`, "App checkout": the
      payment sheet hands out a payment intent's client secret that can be
      confirmed again and again until the pay deadline). All of these are
      in the server; confirm each on a Preview deployment in test mode,
      signed in to a dev build with a verified account:
      - a paid app checkout without a token is a 401, with an unverified
        account a 403, for another email a 400;
      - starting a second app checkout closes the first (its payment
        intent shows cancelled in the Dashboard, its order failed);
      - a sixth new app checkout within the hour is a 429
        `account_rate_limited`;
      - after ten declines on the account in a day (`4000 0000 0000 0002`
        across two checkouts), a new app checkout is a 429
        `account_declines_limited`;
      - the platform breaker: 50 declined app payments within 10 minutes
        (all accounts) send every new app checkout to the web checkout
        (503) until the window ends, with an `OPS: app payment breaker
        tripped` warning in the Vercel logs. Set up a log alert on that
        text (Vercel → Logs, or your log drain) so it reaches someone;
        it isn't emailed.
      Also decide on any custom Stripe Radar rules (Dashboard → Radar;
      Stripe's default card-testing defences are on by default).
- [ ] **`APP_PAYMENT_SHEET`: leave it unset** in Vercel (Production) for
      this deploy (server-only, never `NEXT_PUBLIC_`;
      `lib/server/payment-sheet-flag.ts`). Unset (or anything but `1`), a
      checkout asking to pay in the app (`paymentUi: "payment_sheet"`) is
      refused with a 503 ("Paying in the app isn't available yet.") before
      any order or Stripe object is made; the web's checkout and the app's
      web checkout are unaffected. Set it to `1` (then redeploy, as for any
      environment variable) only once **both**: the three
      `payment_intent.*` webhook events above are subscribed in test
      **and** live mode (`npm run webhook-events -- --mode test`, then
      `--mode live` with a live key: both exit 0), and the card-testing
      protection above is confirmed: the payment sheet hands its caller a
      payment intent's client secret that can be confirmed again and again
      until the pay deadline, and its protection (a verified member's own
      checkout, one open per account, 5 an hour, the decline limits and
      the platform breaker, all counted from
      `payment_intent.payment_failed`) is only complete with the events.
      Unsetting it later
      stops new app checkouts only; app orders already paying keep working
      until their pay deadline.
- [ ] **`RATE_LIMIT_SECRET`** (optional) in Vercel (Production): a long
      random string (`openssl rand -hex 32`), server-only. The anonymous rate
      limits store a keyed hash of the visitor's IP address (or of an order
      id), and this is the key's salt (`lib/server/client-limits.ts`
      `rateLimitSecretOf`). Unset, the salt is `STRIPE_WEBHOOK_SECRET`, as
      before the variable existed, so nothing changes until it is set; set,
      the limits no longer depend on the webhook's secret and can be rotated
      on their own. Setting or changing it restarts every visitor's counters,
      and a card checkout in progress at that moment gets a 409 and starts a
      new attempt (as a buyer who moves from wifi to mobile does), so set it
      at a quiet time and redeploy. The order links in emails are not
      affected: their tokens stay on `STRIPE_WEBHOOK_SECRET`
      (`lib/server/order-access.ts`). With neither variable set the limits
      let every request through (the site stays up) and Sentry gets one
      "Rate limits are off: RATE_LIMIT_SECRET isn't set" issue per server
      instance.
- [ ] **`OPS_ALERT_EMAIL`** (optional) in Vercel (Production): where ops
      alerts go (e.g. `support@sheltuh.com.au`). Without it, alerts are only
      logged; check `GET /api/admin/payment-exceptions` instead. Before go-live,
      in Stripe test mode, refund a payment made with card
      `4000 0000 0000 5126` (its refund fails after succeeding) and confirm an
      exception and an alert appear.
- [ ] **`NEXT_PUBLIC_SUPPORT_SHELTUH`: leave it unset** in Vercel (every
      environment) for this deploy. Support Sheltüh is paused (owner
      decision, 27 Oct 2026): unset (or anything but `1`), the checkout
      doesn't offer it and the API refuses any `supportCents` above 0 (400
      `fieldErrors.supportCents`, "Support Sheltüh isn't available right
      now"), so every new order has `support_cents = 0`. Orders that
      already carry support are still fulfilled, shown and refunded. To turn
      it on later, set it to `1` and **redeploy** (baked in at build time,
      in the server's code as well as the browser's), after running the
      refund check below in test mode.
- [ ] **Support Sheltüh refunds** (only once it's switched on; docs/supabase-setup.md, "Refunding a paid
      order"): in Stripe test mode, on a deployment with
      `NEXT_PUBLIC_SUPPORT_SHELTUH=1`, buy a ticket with A$5
      support and try each recipe: a full refund with both "reverse
      transfer" and "refund application fee" ticked; the support alone with
      neither ticked; and the tickets only (refund `total_cents −
      support_cents` with neither ticked, then reverse the transfer by the
      organiser's net, `total_cents − application_fee_cents −
      support_cents`). Confirm that the transfer object shows the order's
      `total_cents` and the application fee object `application_fee_cents +
      support_cents` (Stripe transfers the whole charge and collects the fee
      back), that the organiser's and Sheltüh's balances end where the
      runbook says (Sheltüh up by `support_cents`), that the support-only
      refund leaves the order `paid` with its `partial_refund` exception and
      alert showing `supportCents`, and that the tickets-only refund does
      too (the order stays `paid`, its ticket codes still on its page: only
      a full refund voids, file 36), until the support is refunded as well,
      which makes it `refunded` (no ticket codes, stock back on sale). Also note what the organiser's Express dashboard shows
      for the fee (docs/architecture.md, "Support Sheltüh": a known limit
      until separate charges and transfers).
- [ ] **`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`** (embedded checkout: the
      payment form is on our own page, `/checkout/pay`). In Vercel set it
      per environment, matching that environment's `STRIPE_SECRET_KEY`:
      **Production** the live key (`pk_live_…`), **Preview** the test key
      (`pk_test_…`). Then **redeploy**: it's baked in at build time. If it's
      missing or its mode differs from the secret key's, every paid checkout
      is a 503 ("Card payments aren't available right now.") and nothing is
      written; free tickets still work. A value that isn't `pk_test_…` or
      `pk_live_…` at all (a secret `sk_…` key pasted in the wrong box, say)
      fails the build (`next.config.ts`), naming the variable but not the
      value, so it never reaches the browser bundle. Before going live, run the "Owner
      sandbox checklist (embedded checkout)" in `architecture.md` in test
      mode, switch on the payment methods and register the payment method
      domain(s) for Apple Pay, Google Pay and Link (`npm run payment-domains`),
      and set Stripe's branding (`supabase-setup.md` §2, steps 4–5).
- [ ] **Email footer image.** The ticket and free-ticket confirmation emails
      link `${NEXT_PUBLIC_SITE_URL}/brand/sheltuh-email-footer.png`
      (`public/brand/sheltuh-email-footer.png`, deployed with the app;
      `emailFooterImageUrl` in `lib/server/email-layout.ts`), only when
      `NEXT_PUBLIC_SITE_URL` is `https://`. After deploying, open that URL in
      a private window to check. The old banner,
      `https://sheltuh.com.au/sheltuh_email_signature_logo.png`, is no longer
      used by any email (keep it if the Workspace signature uses it). The
      waitlist, follower, review and invite emails have no images.
- [ ] **Event images in ticket emails.** The ticket email shows the event's
      own image from `${NEXT_PUBLIC_SITE_URL}/api/events/{id}/image?v=…` (public
      for published events), only when `NEXT_PUBLIC_SITE_URL` is `https://`.
      After deploying, open one such URL for a published event in a private
      window, then send a test order to a real Gmail, Apple Mail and Outlook
      inbox and check the image, QR, button and footer.
- [ ] **Google Workspace "Append footer"** (Admin console → Apps → Google
      Workspace → Gmail → Compliance → Append footer): if it adds the
      signature logo to outgoing mail, every ticket email ends with a second,
      left-aligned logo under the template's own footer. Turn it off for the
      sending account (or exclude automated mail) if that's not wanted.
- **Email wordmark: nothing to host.** The ticket email's header wordmark
  (`lib/server/email-wordmark.ts`, from `public/brand/sheltuh-wordmark-email.png`)
  is attached to each email inline (`cid:`), like the QR codes, so it shows
  even when a mail client blocks remote images.
- [ ] **Privacy Policy wording** (owner to approve; drafts in
      `architecture.md`, "Trending" and "Check-in"):
  - Trending and favourites: saved events, Who's Going and ticket orders are
    counted together with other members' activity to rank a public
    "Trending" list; it never shows who did what or how many people saved an
    event; page views are counted without cookies or identifiers; the
    organiser's own activity is excluded; staff can boost or remove events.
  - Check-in: when a ticket is scanned at the door, the time (and the
    scanning account: the organiser, or a Sheltüh admin for platform-managed
    organisers' events) is recorded, shown with the ticket (its ticket page),
    and deleted 25 months after the event.
  - Signing in with Google or Apple: drafted on `/privacy#google-apple`
    (what each provider shares, that we use only the email and account ID,
    automatic linking by verified email, Hide My Email), worded as "if we
    offer it" while the flag is off. Still marked draft.
  - Payments: Stripe's script loads on `/checkout/pay` (even for visits
    that don't pay) and collects device and fraud-prevention signals under
    Stripe's policy; drafted in `/privacy`'s Payments section. Still marked
    draft.
  - Account invites (`architecture.md`, "Account invites"): when someone
    asks, a Sheltüh admin can set up an invite (their email address and, for
    an organiser, the organiser details they gave) and email them a link; it
    is deleted 90 days after it was accepted, withdrawn or expired. Review
    the invite email's wording alongside the Privacy Policy and, once
    drafted, link the Organiser Agreement from it.
  - Human check (Cloudflare Turnstile; `architecture.md`, "Human check"):
    once `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is set, Cloudflare's script runs
    on the email sign-in, sign-up, password reset and verify pages (and the
    "signed out, sign in again" box) and collects browser and device signals
    to tell people from bots. **List Cloudflare as a service provider
    (processor) in the Privacy Policy**, with what it collects and why, and
    link its Turnstile privacy notice. Not drafted yet: owner's legal to-do.
    The forms already say "Protected by Cloudflare Turnstile" with that link.
- [ ] **Human check on email sign-in** (optional; Cloudflare Turnstile; off
      until the key is set; `supabase-setup.md` §1, "Human check on email
      sign-in", and `architecture.md`, "Human check"). **In this order**:
      the Cloudflare widget, then the Vercel key and a redeploy, and only
      then Supabase's CAPTCHA setting. Turning Supabase's on first locks
      everyone out of email sign-in, sign-up, password reset and "Resend
      code".
- [ ] **Google and Apple sign-in** (optional; off until the flag is set;
      `supabase-setup.md` §1, "Sign in with Google and Apple", and
      `architecture.md`, same section). In order:
      - Decide which entity enrols with Apple (Apple's user IDs and relay
        addresses are per developer team; the owner's private notes).
      - Set up the Google client, and the Apple App ID, Services ID, key and
        client secret (`npm run apple-client-secret`), then Supabase's
        providers. Site URL is exactly `https://sheltuh.com.au`; **no
        Redirect URLs entries**, and **never a `*.vercel.app` wildcard**.
        "Confirm email" stays **on**; manual linking stays **off**.
      - Register the email senders as Apple email sources, or mail to Hide My
        Email addresses bounces.
      - **Apple's official logo files in `public/auth/`** (from Apple Design
        Resources, `docs/auth-logos.md`), as
        `components/auth/OAuthButtons.tsx` expects them: they aren't in the
        repo, and **the build fails without them** when the flag lists
        `apple`. No placeholder logos. Google's button images are committed.
      - `NEXT_PUBLIC_AUTH_PROVIDERS=google,apple` (or `google`) in Vercel for
        **Production only** (previews share the production Supabase project
        and can't be registered), then **redeploy**. List only providers
        enabled in Supabase, or the button leads to a raw error page.
      - Run the "Google and Apple sign-in" smoke tests below.
      - A calendar reminder to rotate the Apple client secret **every
        ~5 months** (it stops working after at most 6; Apple sign-in then
        fails for everyone).
- [ ] **Continue with Apple and Google in the app** (optional; off until
      the EAS flag is set; `supabase-setup.md` §1, "Sign in with Google and
      Apple in the app", and `architecture.md`, "In the app (native ID
      tokens)"). In order:
      - The owner decisions listed there (still pending).
      - The website's Google and Apple setup (the item above), then the
        app's Apple, Google Cloud and Supabase steps. Google's "Skip nonce
        check" goes **on**; Apple's stays **off**.
      - EAS environment variables (expo.dev → the project → Environment
        variables; plain text; never in git or `eas.json`):
        - `development`: `EXPO_PUBLIC_AUTH_PROVIDERS=google,apple`;
          `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` and
          `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` = the **test** Google
          project's web client and its iOS client for
          `au.com.sheltuh.app.dev`; `GOOGLE_PRODUCTION_WEB_CLIENT_ID` =
          the production web client's ID (not `EXPO_PUBLIC_`: only the
          build reads it, to refuse production's clients in a development
          build).
        - `preview` and `production`: `EXPO_PUBLIC_AUTH_PROVIDERS=google,apple`;
          the two client IDs = the production Google project's web client
          and its iOS client for `au.com.sheltuh.app`. So Google sign-in
          in a preview build works only against the production Supabase
          project.
        - A production build that lists `google` must list `apple` too,
          and Google needs both client IDs: the build stops otherwise.
          Never a client **secret** (`GOCSPX-…`): that's only in Supabase.
      - New builds: development, then preview, then production. The app
        has no over-the-air updates, so every change here needs a build.
        Sign-in doesn't work in Expo Go.
      - The smoke tests at the end of that `supabase-setup.md` section, on
        an iPhone and an Android phone.
      - Store privacy answers: Name when Google is on
        (`app-store-setup.md` §4).
      - **Don't submit a build that offers them until account deletion in
        the app is live.** An account made with Apple or Google has no
        password, so the app's delete screen needs a Google or Apple
        re-authentication (not built yet), and Apple needs its token
        revoked on deletion (the server side is built with account
        deletion; it needs `APPLE_SIGN_IN_APP_CLIENT_ID` and
        `APPLE_SIGN_IN_APP_CLIENT_SECRET` in Vercel). iOS waits for both.
        Android waits for the re-authentication, unless the owner accepts
        that Google-only accounts set a password before deleting.
- [ ] **Google Places** (the event editor's venue search; `architecture.md`,
      "Venue location"; `.env.example`). The browser never calls Google:
      our server does, with a server-only key. Without the key the search
      answers 503 and organisers drop a pin on our map instead, so this can
      follow the deploy. In order:
      1. Google Cloud console: create a **new project** for this alone (e.g.
         "Sheltuh Places") and link a **billing account** (Places needs one
         even within the free usage).
      2. APIs & Services → Library: enable **Places API (New)** only. Not
         the legacy Places API, the Maps JavaScript API or Geocoding.
      3. Credentials → Create credentials → API key, then edit it:
         - API restrictions: **Restrict key** → **Places API (New)** only.
         - Application restrictions: **None**. The key is used only by our
           server (Vercel functions have no fixed IP addresses, and a
           website restriction would refuse server calls).
         - Keep it in your password manager.
      4. Quotas (APIs & Services → Places API (New) → Quotas & system
         limits): cap requests per day at about **2,000 Autocomplete** and
         **500 Place Details** (the console's exact quota names are
         unverified). The app's own platform caps sit just below them (1,800
         and 450 per Google day, `PLACES_PLATFORM_DAILY_CAPS` in
         `lib/server/handlers/places.ts`): past those the search and the
         event saves' place checks answer 503 and organisers drop a pin, so
         Google's quotas are the backstop. Lowering a quota: lower the
         matching cap too (and its test). Per account: autocomplete 100 an
         hour and 400 a day, details plus checks 30 an hour and 120 a day.
      5. Billing → Budgets & alerts: a budget of **A$10 a month** with email
         alerts. An alert doesn't stop spending: the quotas do.
      6. Vercel → Settings → Environment Variables: `GOOGLE_MAPS_API_KEY`
         for **Production only** (never `NEXT_PUBLIC_`). Then **redeploy**.
      7. Smoke test on `https://sheltuh.com.au` as an approved organiser:
         in a draft, search for a venue you know. Suggestions appear with
         Google Maps attribution; picking one fills in the address, and the
         pin step opens at the suburb; confirm the pin, save and publish.
         On the event page, "Google Maps" opens that place and "Apple Maps"
         the pin; the map shows the pin exactly. In Google Cloud → APIs &
         Services → Metrics, the requests show up. Vercel's logs show no
         search text and no key.
      - **Terms and Privacy Policy wording (owner to-do; Google's Maps
        Platform terms §3.2.2(a) and §4.4)**:
        - Terms: that Sheltüh includes Google Maps features and content,
          and that their use is subject to the then-current Google Maps/Google
          Earth Additional Terms of Service
          (`https://maps.google.com/help/terms_maps/`) and the Google Privacy
          Policy (`https://policies.google.com/privacy`).
        - Privacy Policy: what an organiser types into the venue search, and
          the place they pick, is sent to Google to find the venue (Google
          may use and keep it under its Privacy Policy); we keep only
          Google's place id and the pin the organiser places, never Google's
          coordinates.
      - **Public copy: done.** The about, terms, partners, help, apply and
        home pages and the dashboard no longer say every event is reviewed
        by a person: "Every organiser is checked by a person before they
        can publish, and we review events that are reported." (the publish
        UI change, B4: `79bd472` on `feat/pp-frontend`). The Google Maps
        lines above are still to add.
- [ ] **Bootzy font files.** The licensed display face isn't in the repo;
      headlines fall back to Instrument Sans. Add
      `app/fonts/bootzy/Bootzy-Regular.woff2` and its licence file, then
      follow the three steps in `app/fonts.ts` (`brand-direction-one.md`
      §3.4). Check the licence covers web embedding.

## What is ready in the code

- Branch `claude/wizardly-darwin-v2c9n2` holds everything since PR #6:
  redesign follow-ups, phone home, Who's Going, messaging, security
  hardening, and the features listed under Status. CI (types, lint, unit +
  API tests, Postgres 16 API tests, build, browser tests) must be green on the head commit before merging.
- Demo mode (no Supabase env) still works; live mode needs the env below.

## Before you merge

- [ ] Open a pull request from the branch into `main` and check CI is green.
- [ ] Open the Vercel **preview** for that PR and click through: home (phone
      and desktop), `/events`, an event page, search, `/account`, sign-up.
- [ ] Decide the open product questions listed at the bottom.

## Supabase (test project first)

1. [ ] Create the project in **Sydney (ap-southeast-2)**.
2. [ ] Run every file in `supabase/migrations/` **in filename order**, from
       `20260925000000_init.sql` up to the newest (see "Go-live checklist").
3. [ ] Auth settings: "Confirm email" **on**. This is a security setting,
       not a nicety: Who's Going, messaging, account invites, My tickets
       and sending a ticket trust `email_confirmed_at`, and a buyer's
       tickets belong to whoever's account has the buying address. **With
       "Confirm email" off, anyone can sign up with a buyer's address and
       see and send that buyer's tickets** (Supabase then confirms every
       address itself). Also: OTP-style email templates; password policy;
       Site URL set to the real domain; custom SMTP (built-in email is
       test-only). If you enable "Secure email change", keep it on.
       **Smoke test before go-live:** sign up a fresh address and don't
       enter the code. Supabase must not give it a session (signing in says
       the email isn't confirmed). If it does, call `GET /api/me` with that
       session's access token: it must answer **403**. A 200 means the
       address was confirmed without its code, i.e. "Confirm email" is off:
       stop and turn it on. The other way to check: `GET
       {SUPABASE_URL}/auth/v1/settings` with the publishable key as the
       `apikey` header must say `"mailer_autoconfirm": false`.
       - [ ] Paste the branded "Confirm signup" and "Reset password"
             templates, and Security → "Password changed", with their
             subjects, from `supabase/templates/` (`supabase-setup.md`,
             "Auth settings"). Then sign up and reset a password on the
             test project and check all three emails arrive.
4. [ ] Schedule the daily cleanups in **Supabase Cron**: enable Cron
       (Integrations → Cron), then run
       `supabase/migrations/20261231000100_retention_jobs.sql`, which
       schedules all three purges (attendance 30 days after an event, old
       messages and reports per the retention rules, analytics and
       operational data). `select private.retention_jobs_scheduled();` then
       answers `true`. Nothing is deleted until they are scheduled; the
       hourly payouts cron emails `OPS_ALERT_EMAIL` when one is missing or
       hasn't run (`docs/schedules.md`, "Supabase Cron").
5. [ ] Promote yourself to admin: `npm run promote-admin -- you@sheltuh.com.au`.
6. [ ] Database connection: copy the **Transaction pooler** URL (port
       **6543**, not the direct connection on 5432) and add
       `?sslmode=require` for `DATABASE_URL`. Turn on **Enforce SSL**
       (Project Settings → Database → SSL Configuration), so a plain-text
       connection is refused. The app also requires TLS for any non-local
       host whatever the URL says (`lib/server/db.ts`): a missing,
       `disable`, `allow` or `prefer` `sslmode` still connects encrypted.
       Note the compute tier's pooler client limit (see
       `docs/architecture.md`, "Hosting: region, database connection, CDN").
       **Needs verification:** that Enforce SSL also covers the transaction
       pooler (Supavisor, port 6543), not just direct connections. Check:
       `psql "postgresql://postgres.REF@aws-0-ap-southeast-2.pooler.supabase.com:6543/postgres?sslmode=disable"`
       must be refused (it prompts for the password; type it there, never
       on the command line), and the same URL with `sslmode=require` must
       connect. If the pooler still accepts plain text, the app's own TLS
       rule is what protects it: note it here.
7. [ ] Optional hardening: **`DATABASE_CA_CERT`** (full certificate
       verification). `sslmode=require` encrypts but doesn't check who the
       server is, so it beats eavesdropping, not someone in the middle
       (spoofed DNS, say). Download Supabase's CA certificate (Project
       Settings → Database → SSL Configuration → Download certificate) and
       paste the whole PEM, `-----BEGIN CERTIFICATE-----` to
       `-----END CERTIFICATE-----`, into Vercel as `DATABASE_CA_CERT`
       (Production and Preview; newlines or literal `\n` both work). The app
       then verifies the server's certificate against it and its host name
       for any remote database (`lib/server/db.ts`). Not a secret (it's a
       public certificate), but a wrong value stops the app with an error
       naming the variable, so check it: after redeploying, a page that
       reads the database (the home feed) must load. **Needs
       verification:** that the pooler's certificate chains to that CA and
       names the pooler host; if the feed fails with a certificate error,
       remove the variable, redeploy, and note it here.

## Stripe

1. [ ] **Test mode:** enable Accounts v1 support (the "Something went wrong"
       at checkout came from this being off), create the webhook endpoint
       `https://YOUR-DOMAIN/api/stripe/webhook`, copy the signing secret.
       Copy the publishable key (`pk_test_…`) too, for
       `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`.
2. [ ] Branding (white background, black button): `supabase-setup.md` §2,
       step 4.
3. [ ] Payment methods (`supabase-setup.md` §2, step 5): Cards, Apple Pay,
       Google Pay and Link **on**; Afterpay, Klarna, Zip, PayPal and other
       buy-now-pay-later **off**; BECS Direct Debit, PayTo and anything else
       that takes hours or days to clear **off**; Adaptive Pricing **off** (the code pins it
       off too, so buyers pay exactly the A$ total shown).
4. [ ] Payment method domains: `npm run payment-domains -- --register
       sheltuh.com.au preview.sheltuh.com.au` with a **test** restricted
       key (`STRIPE_DOMAINS_KEY`), or Stripe → Settings → Payment method
       domains. It must exit 0: every domain enabled, Apple Pay, Google Pay
       and Link `active`. For a stable preview domain: add
       `preview.sheltuh.com.au` in Vercel and assign it to the branch you
       test on, add its CNAME in Cloudflare as **DNS only** (grey cloud), and
       give that branch's Preview environment
       `NEXT_PUBLIC_SITE_URL=https://preview.sheltuh.com.au` and the test
       keys, then redeploy. Per-deployment `*.vercel.app` URLs show cards
       only.
5. [ ] Run a full test purchase: paid ticket, free ticket, refund; then the
       "Owner sandbox checklist (embedded checkout)" in `architecture.md`,
       including the wallet, Link and Adaptive Pricing items (11–13) on real
       devices. Unverified until then: wallets and Link with `no-referrer`,
       in Instagram's in-app browser and the installed iOS app, and whether
       a domain registration covers both modes.
6. [ ] Only then repeat with **live** keys (secret, publishable and webhook
       secret all change together), steps 3–4 included: run
       `npm run payment-domains -- --register sheltuh.com.au` again with
       a **live** restricted key, then delete that key. Delete the test-mode
       webhook endpoint, or point it only at a site with its own database:
       previews share the production one unless you've set up another.
7. [ ] **Delayed payouts** (optional, owner decision: organisers paid 2 days
       after their event; `architecture.md` "Delayed payouts",
       `supabase-setup.md` "Delayed payouts"). In order, test mode first:
       apply `20261119000000_delayed_payouts.sql`; deploy with
       `DELAYED_PAYOUTS` unset; on the Preview deployment set
       `DELAYED_PAYOUTS=1`, buy a ticket with test card `4242…`, move the
       event's end back in the test database (`update public.events set
       starts_at = now() - interval '4 days', ends_at = now() - interval '3
       days'` on the **test** project only), call
       `GET /api/cron/payouts` with the cron secret, and check in the Stripe
       test dashboard that a transfer was made to the organiser's account with
       the charge as its source, the right amount (total less booking fee and
       Support Sheltüh) and the order id as its transfer group; refund
       one before and one after its transfer and check the exception
       (`transfer_reversal_required`). **Set the platform account's Stripe
       payouts to manual** (Stripe → Settings → Business → Payouts) before
       turning the switch on in Production: otherwise Stripe pays the
       platform's whole balance, the organisers' money included, to the
       platform's bank every day, and a transfer would fail with
       `balance_insufficient`. Then set `DELAYED_PAYOUTS=1` in Production and
       redeploy. Orders made before the switch stay paid at payment time. To
       stop: unset it and redeploy (existing delayed orders are still paid
       out). Unverified until this is done: that Stripe accepts
       `transfer_group` together with `source_transaction`, and copies the
       session's `payment_intent_data.metadata` onto the charge.

## Vercel

**Which branches build.** `vercel.json`'s `ignoreCommand` builds Production
(`main`) and one preview branch only; every other branch push is skipped, so
build minutes don't grow with each working branch. If Vercel's system
variables are missing (`VERCEL_ENV` empty), everything builds: it fails open,
so Production can never be skipped by mistake. The preview branch is
`PREVIEW_BRANCH` (a Vercel environment variable, Preview scope, plain text:
a branch name, e.g. `claude/member-photos`), else `claude/redesign-batch1`.
Change it there, then redeploy that branch (or push to it). It only takes effect
on branches whose `vercel.json` has the `ignoreCommand`, i.e. after this reaches
`main`; until then, the same command can go in Vercel → Project → Settings →
Git → Ignored Build Step. GitHub Actions CI is unaffected.

1. [ ] Environment variables (Production and Preview), from `.env.example`:
       `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
       `NEXT_PUBLIC_SITE_URL`, `DATABASE_URL` (transaction pooler, port 6543,
       ending `?sslmode=require`), optionally `DATABASE_CA_CERT` (see
       Supabase step 7),
       `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`,
       `STRIPE_WEBHOOK_SECRET`, `SMTP_*`, `EMAIL_FROM`. The two Stripe keys
       are a pair from one account and mode: Production live
       (`sk_live_…` + `pk_live_…`), Preview test (`sk_test_…` +
       `pk_test_…`). Redeploy after changing any `NEXT_PUBLIC_*` value.
       Optional: usage analytics (`NEXT_PUBLIC_POSTHOG_KEY`,
       `NEXT_PUBLIC_POSTHOG_HOST`): see "Usage and marketing analytics" below.
       Optional: `NEXT_PUBLIC_DISABLE_SERVICE_WORKER=1` turns the offline
       service worker off (needs a fresh build; see `docs/pwa.md`).
       Optional: `CSP_ENFORCE=off` sends the signed-in pages' Content
       Security Policy as Report-Only (nothing blocked) instead of enforcing
       it; leave it unset otherwise. See "Content Security Policy" below.
       Optional: `DELAYED_PAYOUTS=1` (server-only, never `NEXT_PUBLIC_`):
       pay organisers 2 days after their event instead of with each ticket.
       **Leave it unset** until the migration is applied, it has been tried in
       Stripe test mode on a Preview deployment, and the platform's Stripe
       payouts are set to manual (Stripe step 7). Unset = today's behaviour.

       Optional: `ADMIN_REQUIRE_MFA=1` (server-only): admins also enter a
       code from an authenticator app. **Leave it unset** until every admin
       has set up their app at `/admin/two-step`
       (`docs/supabase-setup.md`, "Two-step sign-in for admins").

       Optional: `TICKET_HOLDS_OFF=1` (server-only): new checkouts hold no
       general admission tickets, on any event (docs/architecture.md, "General
       admission holds"). Leave it unset; for one event, use Admin.
       Optional: `EMAIL_DOMAIN_CHECKS=off` (server-only, never `NEXT_PUBLIC_`)
       turns every buyer email domain check off (the typo list, the
       special-use names such as `.test`, and the DNS lookup), leaving the
       format as the only check (docs/architecture.md, "Buyer email checks").
       Leave it unset (on); set it only for a typo-list false positive or a
       DNS problem on the host, then redeploy.
       Optional: `OPS_ALERT_EMAIL` (server-only), one address for ops alerts
       about payment exceptions and checkout surges (unset = logged only).
       Optional: `RATE_LIMIT_SECRET` (server-only, never `NEXT_PUBLIC_`), a
       long random string the anonymous rate limits' keys are salted with
       (unset = `STRIPE_WEBHOOK_SECRET`, as before; see the checklist above).
       Optional: `ADMIN_NOTIFY_EMAILS` (server-only, never `NEXT_PUBLIC_`),
       a comma-separated list of the addresses that get the "event /
       organiser to review" emails (and "a host asked to delete their
       account"). Use an inbox only admins read, never a
       customer-facing one (`bookings@`, `support@`). When an admin leaves,
       remove their address from it as well as their admin role. Unset =
       every admin account's confirmed email (see `docs/architecture.md`,
       "Admin review emails"); with neither, those emails are skipped and
       logged once. Needs `SMTP_*` like every email.
       **Never** add `SUPABASE_SECRET_KEY` or `STRIPE_DOMAINS_KEY` (local
       scripts only). The one
       exception is `SUPABASE_CLIP_STORAGE_KEY`: a *separate*, separately
       revocable secret key used only by `lib/server/clip-storage.ts` for the
       private `event-clips` bucket (event clips; unset = clip routes 503).
       It is still a **full Supabase secret key** (Supabase can't scope
       them): service-role powers over the whole project, meaning the Data
       API without RLS, Supabase Auth admin (including making any account an
       admin) and every Storage bucket. Set it for **Production only**,
       unless Preview deployments point at a separate Supabase project (then
       give Preview that project's own key, never Production's). Revoke it
       at once if it may have leaked.
       The same goes for `SUPABASE_ADMIN_INVITE_KEY` (account invites; unset =
       creating invites answers 503 and invitees use the ordinary sign-up):
       a *separate* secret key (Supabase → API Keys → Create new secret key,
       `account-invites`) read only by `lib/server/auth-admin.ts`, still a
       **full Supabase secret key** with the same whole-project powers. Set
       it for **Production only**, redeploy, and revoke it at once if it may
       have leaked. No Supabase template change is needed, and **don't use
       the dashboard's "Invite user" button** (its link doesn't land in the
       app); invite from `/admin/invites`.
       Optional: `NEXT_PUBLIC_GROUP_TICKETS=1` lets organisers and admins make
       group tickets ("Group of 4", one ticket admitting several people).
       Unset (the default) they can't be made and the API refuses `admits`
       above 1; existing group tickets keep selling (the flag gates authoring
       only: to stop a live one, unpublish the event or sell out the tier,
       see supabase-setup.md "Group tickets (incident runbook)"). Turn it on
       only after file 49 is applied and the app is deployed. Once a group
       order exists, roll forward only: never redeploy a build from before
       group tickets.
       Optional: `NEXT_PUBLIC_TICKET_TRANSFERS=1` lets a ticket's buyer
       send it to someone by email (docs/architecture.md "Ticket
       transfers"). Unset (the default) the ticket page offers no Send and
       the send route is a 404; offers already made can still be accepted,
       declined or cancelled, and received tickets keep working, so turning
       it off strands no one. Turn it on only once file 62 is applied and
       the transfer emails, the organiser's Orders view, reminders to
       holders and the UI are deployed. Redeploy after changing it (it's baked in at
       build time). Once a ticket has been accepted, roll forward only:
       never redeploy a build from before ticket transfers (it would show
       the sender the dead code and offer its wallet pass).
       Optional: `NEXT_PUBLIC_EVENT_CLIPS=1` turns clip uploads on (the
       editor's clip field, the admin queue's clip row), once that key is set.
       Without it the server also refuses new uploads (503), whatever a
       browser sends; existing clips still play, and can be re-described or
       removed. Before turning it on, check in the SQL editor that
       `select policyname from pg_policies where schemaname = 'storage';`
       returns **0 rows** and that Storage → Buckets shows `event-clips` as
       **private**.
       Optional: wallet passes ("Add to Google Wallet" / "Add to Apple
       Wallet" on the ticket page and in the ticket email), server-only,
       **Production only**. Each wallet turns itself on after a redeploy once
       all of its variables are set and valid; until then it's simply off (no
       button or email link, its route 404s),
       and the function logs name any variable that's wrong, never a value.
       Google: `GOOGLE_WALLET_ISSUER_ID`, `GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL`,
       `GOOGLE_WALLET_PRIVATE_KEY`. Apple (needs the Apple Developer Program):
       `APPLE_WALLET_PASS_TYPE_ID`, `APPLE_WALLET_TEAM_ID`,
       `APPLE_WALLET_CERT_PEM`, `APPLE_WALLET_KEY_PEM`,
       `APPLE_WALLET_WWDR_PEM` (the three PEMs base64-encoded) and, only for
       an encrypted key, `APPLE_WALLET_KEY_PASSPHRASE`. Step by step:
       `docs/wallet-setup.md`. The private keys are secrets: never commit
       them, and revoke them (Google: delete the service account key; Apple:
       revoke the Pass Type ID certificate) if they may have leaked.
       Optional: app links, so the store app opens sheltuh.com.au event and
       organiser links itself (`docs/architecture.md`, "App links"). Two
       server-only variables, **Production only**, not secrets. Each file turns
       itself on after a redeploy once its variable is set and valid; until
       then it answers 404, and the function logs name a malformed variable,
       never a value.
       `APPLE_TEAM_ID` serves `/.well-known/apple-app-site-association`: the
       Team ID from developer.apple.com → Membership (10 upper-case letters
       and digits; normally the same as `APPLE_WALLET_TEAM_ID`).
       `ANDROID_APP_CERT_SHA256` serves `/.well-known/assetlinks.json`.
       **Leave it unset until the app half of B1.4 (the app's intent filters
       and its link allowlist, `docs/architecture.md`, "App links") has been
       reviewed**; until then no Android link is verified. Then set **only
       the Play App Signing key's** SHA-256 fingerprint (Play Console → App
       integrity → App signing; store installs are signed with it), 32 hex
       pairs joined by colons (`AB:CD:…:EF`, as the Console prints it). Not
       the EAS upload key: preview builds share the store package, so listing
       it would let any APK signed with that key (a leaked one included)
       verify as Sheltüh. The cost: on a preview build these links open in
       the browser, not the app (verified links there would need a separate
       package id). Keep the upload key in EAS's managed credentials and
       protected all the same: it signs every upload to Play. The variable
       takes a comma-separated list, but Production needs one entry. An entry
       in any other shape is left out; with none valid, the file stays off.
       After the redeploy, check both URLs on `https://sheltuh.com.au` answer
       **200 with no redirect** and `Content-Type: application/json`
       (`curl -sI`), and that neither Vercel's firewall nor Cloudflare
       challenges them. Apple's devices get the file through Apple's CDN
       when the app is installed or updated
       (`https://app-site-association.cdn-apple.com/a/v1/sheltuh.com.au` shows
       its copy); Android verifies at install (`adb shell pm get-app-links
       au.com.sheltuh.app` on a store install should say `verified`). The
       paths the app opens are fixed in `lib/server/handlers/app-links.ts`;
       changing them needs a web deploy and an app update.
2. [ ] Region: `vercel.json` pins functions to **Sydney (syd1)**
       (`"regions": ["syd1"]`), next to the database (`supabase-setup.md`
       §4). After the first deploy, check Settings → Functions shows syd1
       (and a function's logs show `syd1`). Checkout and the payment page's
       `GET …/payment` each make several sequential database round trips,
       so a US region would add noticeable delay before the form appears.
3. [ ] **Fluid compute** is on (Settings → Functions). One instance then
       serves many requests at once and shares its database pool (5
       connections) between them; without it, every concurrent request is
       its own instance with its own connections to the pooler.
4. [ ] Pro plan once you sell tickets (Hobby is non-commercial), and now
       required anyway: `vercel.json` schedules `/api/cron/checkout-expiry`
       every 2 minutes, the email queue every 5 minutes, the sales
       tracker's mail every 10 minutes and payouts hourly,
       which Hobby refuses to deploy (docs/schedules.md). After the deploy,
       check Settings → Cron Jobs lists all four; if the Supabase
       `email-outbox-retry` runner was ever scheduled (Hobby), unschedule it
       (`select cron.unschedule('email-outbox-retry');`).
5. [ ] Domain: attach `sheltuh.com.au` (see the owner's private notes for the
       Cloudflare setup). Keep its Cloudflare record **DNS only** (grey cloud): a
       Cloudflare proxy in front would be a second, unmanaged cache over
       the CDN windows below, and would break client-IP rate limiting. The landing page currently lives on a Cloudflare Worker; decide
       when the app replaces it.

## Error tracking (Sentry)

Server and browser errors, the cron jobs' runs and an overdue email queue go
to Sentry, so an outage is noticed before customers report it. All of it is
off until the DSN is set: without `SENTRY_DSN` the server never starts the
SDK, and without `NEXT_PUBLIC_SENTRY_DSN` the browser never downloads it
(`instrumentation.ts`, `instrumentation-client.ts`, `lib/sentry/options.ts`).

**What is reported.** A page that fails to render (Next's `onRequestError`);
an API route's 500 or 502 (`lib/server/route.ts`: never a 4xx, never a 503,
the API's designed "switched off / busy" answer), with the method, path and
status only; uncaught browser errors; each cron run as a Sentry Crons
check-in (`email-outbox` every 5 minutes, `payouts` hourly,
`checkout-expiry` every 2 minutes, `sales-mail` every 10 minutes; a missed, failed or overlong run becomes
an issue after two in a row and resolves after one good run); "Email queue
overdue" when a run leaves jobs overdue (docs/schedules.md). **Errors only:
no performance tracing**, on the server or in the browser. Tracing is off in
the SDK itself (no `tracesSampleRate`, which a rate of 0 wouldn't achieve: an
incoming `sentry-trace` header marked "sampled" would still be followed), no
tracing integration runs, `SENTRY_TRACES_SAMPLE_RATE` is ignored if set, and
no `sentry-trace` or `baggage` header is added to any outgoing request
(`tracePropagationTargets: []`). Spans would carry what the error scrubber
never sees (request headers, URLs with their query strings), so none are
recorded or sent (`tests/sentry-pipeline.test.ts`).

**Privacy** (Privacy Act; the logs' rule applies). The SDK collects nothing
about the person or the request on its own (`dataCollection`,
`lib/sentry/options.ts`: no user and so no IP address, the browser SDK
telling Sentry not to infer one either; no cookies, headers, bodies, query
strings, database query data or stack frames' variables); no session replay;
click breadcrumbs mask element labels (`aria-label`, `title`, `alt`, `name`,
ids), which can name members. Every error and breadcrumb passes
`lib/sentry/scrub.ts` before it's sent: request bodies, cookies, query
strings and environment dropped; only harmless headers kept (never
`Authorization`, `Cookie`, `Referer`, the client's IP or Vercel's location
headers); URLs cut to their path; email addresses, tokens, JWTs, API keys,
client secrets, order ids and long opaque strings replaced wherever they
appear (`tests/sentry-scrub.test.ts`). **Sentry is a
new service provider holding technical data from visitors' requests (their
browser, the page, what failed): the Privacy Policy needs to name it** (an
overseas recipient: Sentry stores data in the US or the EU, the region chosen
when the organisation is created) before the DSN is set in Production.

1. [ ] Create the Sentry organisation (sentry.io, the free Developer plan is
       enough to start) and choose its **data region** (US or EU; it can't
       be changed later). Then one project: platform **Next.js**, name e.g.
       `sheltuh-web`. Skip the setup wizard: the code is already in the repo.
2. [ ] Project → Settings → Security & Privacy: turn on **Data Scrubber**,
       **Use Default Scrubbers** and **Prevent Storing of IP Addresses**
       (belt and braces over our own scrubbing).
3. [ ] Vercel environment variables, **Production only** (Preview stays off
       unless you want its errors too; then give Preview
       `SENTRY_ENVIRONMENT=preview`):
       `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` (the same value: Project →
       Settings → Client Keys (DSN)); for source maps, `SENTRY_AUTH_TOKEN`
       (Settings → Developer Settings → Organization Tokens → create one: it
       only has the source-map upload scope; a secret, never committed),
       `SENTRY_ORG` and `SENTRY_PROJECT` (the slugs in the project's URL).
       Don't set `SENTRY_TRACES_SAMPLE_RATE`: tracing is off and the variable
       is ignored (with a warning in the logs). Redeploy (the `NEXT_PUBLIC_`
       value is baked in at build time). Without `SENTRY_AUTH_TOKEN` errors are still reported,
       but browser stack traces point at minified code.
4. [ ] Check it: after the deploy, Issues should stay empty under normal
       use; Crons should show `email-outbox`, `payouts`, `checkout-expiry`
       and `sales-mail` with green check-ins within the hour (`payouts` runs
       once an hour, the others within 10 minutes; the free plan
       may include fewer cron monitors than four: if Sentry refuses one,
       keep `email-outbox` and `checkout-expiry`). To see a test error, open
       the browser console on the site and run
       `setTimeout(() => { throw new Error("Sentry test") })`; then resolve
       the issue.
5. [ ] Alerts (Alerts → Create Alert), each emailing the owner:
       - **New issue**: "A new issue is created" (Issues alert, all
         environments = production). This covers the "Email queue overdue"
         issue and every cron monitor's failure too.
       - **Spike**: "Number of events in an issue is more than 50 in 1 hour",
         and a Metric alert on errors: "Number of errors > 100 in 5
         minutes" (an outage, a bad deploy).
       - **Email queue overdue**: an Issues alert with the filter "The
         event's tags match `alert` equals `email-queue-overdue`" and
         "The issue is seen more than 2 times in 30 minutes" (the queue has
         stayed behind across several runs), so it also re-notifies after the
         issue was resolved and comes back.
       - **Crons**: each monitor's own settings → notify on failure (on by
         default when the monitor is created by the first check-in; check the
         recipient).
6. [ ] Settings → Subscription → **Spike Protection** on, so a flood of one
       error can't use up the month's quota.

## Uptime monitoring

`GET /api/health` is the uptime check: `{"ok":true}` (200) when the database
answered `select 1` within 3 seconds, `{"ok":false}` (503) otherwise (the
query is cancelled at the limit). Public, never cached (`no-store`), nothing
else in it (`lib/server/handlers/health.ts`). Each check takes one hit on a
per-client limit, 30 a minute per IP address: past it the answer is
`{"ok":false}` (429, `Retry-After`), so the route can't be used to load the
database. A monitor checks once a minute at most and never comes near it.
Optional, on Vercel: a Firewall rate-limit rule on the path `/api/health`
(e.g. 60 requests a minute per IP, then deny) stops a flood before it reaches
the function at all.

1. [ ] Point one monitor at `https://sheltuh.com.au/api/health`, every 1 to 5
       minutes, alerting the owner by email (and SMS if offered) on a non-200
       or a timeout after 2 failures in a row. Any of: **Sentry Uptime**
       (Alerts → Uptime Monitors; the free plan includes one), **Better
       Stack** (free: 10 monitors, 3-minute checks) or **UptimeRobot** (free:
       50 monitors, 5-minute checks, commercial use needs a paid plan: check
       their terms).
2. [ ] Optional second and third monitors, if the free plan allows: the home
       feed `https://sheltuh.com.au/api/events?limit=1` (200) and the
       webhook endpoint's reachability (`POST` isn't possible from most
       monitors; a `GET https://sheltuh.com.au/api/stripe/webhook` answering
       405 means the route is up). Stripe also emails the account when
       webhook deliveries keep failing (Stripe → Developers → Webhooks).

## Usage and marketing analytics (PostHog, Vercel)

Everything here is optional and **off until you do these steps**; nothing is
needed to launch. Design and privacy rules: `architecture.md`, "Usage analytics
(PostHog)" and "Marketing analytics". Publish the updated Privacy Policy
(`/privacy#analytics`, already in the code) before or with switching it on.

Environment variables (Vercel; `.env.example` has placeholders):

| Variable | Value | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_POSTHOG_KEY` | PostHog project API key, `phc_…` | Unset = PostHog off. A different shape (a `phx_…` personal key) fails the build. **Production only** (previews share the production Supabase project). Redeploy: baked in at build time. |
| `NEXT_PUBLIC_POSTHOG_HOST` | `https://eu.i.posthog.com` (default: the EU cloud, which the Privacy Policy names) or `https://us.i.posthog.com` | The region you created the project in; a project in the US needs the policy changed too (`app/privacy/page.tsx`). The site sends to its own `/ingest`, which is proxied here. |
| `NEXT_PUBLIC_VERCEL_ANALYTICS` | `0` to turn Vercel Web Analytics and Speed Insights off | Otherwise they run on Vercel builds only. |

Owner steps:

1. [ ] **Create the PostHog project** at posthog.com in the **EU cloud**
       (the Privacy Policy says the data is kept in the European Union; the
       site's default host is the EU one, so a missing
       `NEXT_PUBLIC_POSTHOG_HOST` can't send data to the US). Project settings, **required**:
       turn **Discard client IP data ON**. The Privacy Policy says PostHog does
       not keep IP addresses, which is only true with this on. Leave session
       replay, autocapture and surveys off (the code never uses them).
       **Check GeoIP** too: PostHog may still estimate a country or city from
       the IP before discarding it (property names starting `$geoip_`). The
       policy says tools may estimate a country or city. If you want no
       location at all, switch GeoIP enrichment off in the project settings,
       and change the policy to match. This was not verified against a live
       project: look at a sample event in Live events (step 4).
2. [ ] Copy the **Project API key** (Project settings, "Project API key",
       `phc_…`; never the personal API key) and set `NEXT_PUBLIC_POSTHOG_KEY`
       and `NEXT_PUBLIC_POSTHOG_HOST` (`https://eu.i.posthog.com`, the
       default if left unset) in Vercel, Production. Redeploy.
3. [x] **Privacy Policy** (`app/privacy/page.tsx`, "Usage analytics") names
       the region: the EU cloud (chosen Nov 2026). If the project ever moves
       region, change that sentence.
4. [ ] **Check it**: visit the site, open PostHog, Activity, Live events: you
       should see `$pageview` with a clean `$current_url` (no `?` other than
       `utm_*`, never `#`). Visit `/admin` and confirm nothing appears. Open
       the site with Do Not Track on and confirm nothing is sent. Buy a free
       ticket (signed in, so no email link is needed) and confirm one
       `order_completed` (reload the success page, or open it in another
       browser: still one).
5. [ ] **Create the insights** in PostHog (project, Product analytics):
       - **Retention**: returning event `$pageview`, cohort event `$pageview`
         (weekly), and a second one for `organiser_event_published` or
         dashboard `$pageview`s if you want organiser retention.
       - **Funnel**: `$pageview` -> `event_viewed` -> `checkout_started` ->
         `order_completed` (conversion window 1 day; break down by
         `utm_source` for the marketing view).
       - Active users: Trends of unique users on `$pageview`, daily/weekly/
         monthly.
6. [ ] **Marketing dashboard** (a "Marketing" dashboard): Trends of
       `sign_up_completed` and of `order_completed`, each broken down by
       `$initial_utm_source` and by `utm_campaign`; a Trends of `order_completed`
       with **sum of property `value_aud`** broken down by `utm_source`; the
       funnel above broken down by `utm_source`; and a table of
       `$initial_referring_domain` for unlabelled traffic. Make links with
       **Admin, Campaign links** so the sources are named consistently (people
       arriving through Instagram's in-app browser also have `in_app_browser`).
7. [ ] **Vercel Web Analytics and Speed Insights**: in the Vercel project, open
       the **Analytics** tab and click **Enable** for Web Analytics, and the
       **Speed Insights** tab and **Enable** (needed once per project; the code
       is already in place and only runs on Vercel builds). Web Analytics'
       **Referrers** and **UTM Parameters** views show the same campaign tags
       with no cookies. **Hobby plan limits**: both are capped monthly (at the
       time of writing, roughly 50,000 Web Analytics events and 10,000 Speed
       Insights data points, with short history, and Hobby is non-commercial
       anyway: see the Pro plan item above); beyond the cap, collection pauses.
       Check Vercel's pricing page for the current numbers. Switch either off
       with `NEXT_PUBLIC_VERCEL_ANALYTICS=0`.
8. [ ] **Deleting someone's data**: when a person asks for their account and
       data to be deleted, also delete them in PostHog: People, search for their
       Supabase user id (the `distinct_id`; Admin, Organisers/Members or
       Supabase Auth shows it), open the person and **Delete person** (choose
       "delete all events" as well). Visits that were never signed in carry no
       account link, so cannot be found from an account.
9. [ ] Rollback: unset `NEXT_PUBLIC_POSTHOG_KEY` and redeploy (`/ingest` answers
       404, nothing sent); set `NEXT_PUBLIC_VERCEL_ANALYTICS=0` for the Vercel
       pair. The site-wide `skipTrailingSlashRedirect` (and the redirect rule
       that replaces it) are on only while PostHog is.

Notes: `organiser_event_published` counts only an organiser's own publish; an
event an admin approves after review is not counted. `order_completed` counts
the visit that checked out (the same tab), not later opens of the ticket page
from an email.

## Content Security Policy

The signed-in pages (`/admin`, `/dashboard` and `/messages` with everything
beneath them, `/account` and `/profile`) send a Content Security Policy with
a fresh nonce on every request, **enforced** (`proxy.ts`, `lib/csp.ts`;
`docs/architecture.md`, "Content Security Policy"). The payment page
(`/checkout/pay`) sends the same policy as Report-Only. Every response also
carries `X-Content-Type-Options: nosniff`, `Referrer-Policy` and
`Permissions-Policy` (`lib/security-headers.ts`).

The policy names the hosts the pages talk to. Three come from environment
variables, the same values the pages themselves use:

| Variable | What the policy allows from it |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Its origin: sign-in calls and an event clip's upload (`connect-src`), a clip's playback (`media-src`). |
| `NEXT_PUBLIC_SENTRY_DSN` | Its origin (without the key): browser error reports (`connect-src`). |
| `NEXT_PUBLIC_SITE_URL` | Its origin: the images and fonts in the admin's email preview (`img-src`, `font-src`). |

So a change to any of them (a custom Supabase domain, a Sentry project in
another region) is picked up by the policy with the same redeploy. A new
third-party host (a script, an embed, an image host) has to be added in
`lib/csp.ts`, or the signed-in pages will refuse it.

- [ ] **After each deploy that changes the policy**, check the header and a
      page:

      ```sh
      curl -sI "$SITE/dashboard" | grep -iE '^(content-security-policy|x-content-type-options|referrer-policy|permissions-policy)'
      ```

      Expect a `content-security-policy` line starting `default-src 'self'`
      with a `'nonce-…'` in `script-src` (a different one on every request),
      and no `content-security-policy-report-only` line. If the only one is
      `frame-ancestors 'none'`, the policy isn't reaching the page: report
      it. Then open `/dashboard`, `/admin` and `/profile` signed in, with the
      browser's console open: no line that names the Content Security Policy
      ("Refused to …", or "… violates the following Content Security Policy
      directive"), and the page works (the event editor's preview, the map in
      the venue step, the door scanner's camera).
- [ ] **To switch enforcement off without a code change:** in Vercel →
      Project → Settings → Environment Variables, add `CSP_ENFORCE` = `off`
      (Production), then redeploy. The same policy then goes out as
      `Content-Security-Policy-Report-Only`: the browser's console logs what
      it would have refused and nothing is blocked. Remove the variable (and
      redeploy) to enforce again. Only `off` does this.
- Vercel's toolbar on preview deployments is injected without the page's
  nonce, so it doesn't load on the signed-in pages there. Use
  `CSP_ENFORCE=off` in the Preview environment if it's needed.

## Smoke test on the deployed site (test mode)

- [ ] **CDN headers** (`docs/architecture.md`, "CDN windows"). With
      `SITE=https://preview.sheltuh.com.au` (or the production domain), a
      published event's slug, id and image version (the `v` in its
      `imageUrl`), run each of these **twice**, a few seconds apart:

      ```sh
      curl -sI "$SITE/api/events?upcoming=1&limit=40" | grep -iE '^(cache-control|x-vercel-cache|age):'
      curl -sI "$SITE/api/events/slug/$SLUG" | grep -iE '^(cache-control|x-vercel-cache|age):'
      curl -sI "$SITE/api/events/$EVENT_ID/image?v=$V" | grep -iE '^(cache-control|x-vercel-cache|age):'
      curl -sI "$SITE/api/organisers/me" | grep -iE '^(cache-control|x-vercel-cache|age):'
      ```

      Expect the second response of each public route to show
      `x-vercel-cache: HIT` (and an `age`), and `/api/organisers/me` (a
      401 without a token: `private, no-store`) **never** `HIT`. Signed in,
      the same holds with the token: copy one from the browser's network
      panel, read it into a variable without echoing it or leaving it in
      your shell history, and use the variable:

      ```sh
      read -rs TOKEN   # paste the token, then Enter
      curl -sI -H "authorization: Bearer $TOKEN" "$SITE/api/organisers/me" | grep -iE '^(cache-control|x-vercel-cache|age):'
      unset TOKEN
      ```

      It must stay `private, no-store` and never `HIT`. Also check an image
      with a wrong `v` (`?v=1`) is `private, max-age=3600` and never `HIT`,
      and a search (`$SITE/api/events?q=test&upcoming=1`) is
      `private, no-store` and never `HIT`. If public routes never `HIT`,
      the CDN isn't keeping them: note it, the site still works, just with
      more database load.
- [ ] **A 304 is never cached as an empty image** (needs verification:
      images and logos answer a matching `If-None-Match` with a 304 that
      carries the same `public` header as the 200). With `$ORG_ID` and the
      `v` in an approved organiser's `logoUrl` (`$LV`), and a URL no one has
      fetched yet (the extra `x` parameter makes a fresh cache key):

      ```sh
      X=$RANDOM
      curl -s -o /dev/null -w '%{http_code} %{size_download}\n' -H "if-none-match: \"$LV-f\"" "$SITE/api/organisers/$ORG_ID/logo?v=$LV&x=$X"
      curl -s -o /dev/null -w '%{http_code} %{size_download}\n' "$SITE/api/organisers/$ORG_ID/logo?v=$LV&x=$X"
      ```

      Both are GETs (a `curl -I` would send a HEAD, which a CDN may cache
      apart from the GET, so it wouldn't test this). The first prints
      `304 0`; the second must be `200` with a non-zero size, never `304` or
      `200 0`. Do the same for an event image (a new `X`,
      `-H "if-none-match: \"$V\""` on `/api/events/$EVENT_ID/image?v=$V&x=$X`). If an empty body comes back,
      Vercel stored the 304: purge the CDN cache and report it, since every
      visitor would see a broken image for up to an hour.
- [ ] **Story card** (`docs/architecture.md`, "Story card"). With `$SLUG` a
      published event that hasn't ended. Every probe is a GET (a `curl -I`
      HEAD is a draw of its own and may be cached apart from the GET):

      ```sh
      CARD="$SITE/events/$SLUG/story-card"
      curl -s -o /dev/null -w '%{http_code} %{content_type} %{size_download}\n' "$CARD?format=story"
      curl -s -o /dev/null -D - "$CARD?format=story" | grep -iE '^(cache-control|etag|vary|x-vercel-cache|age):'
      curl -s -o /dev/null -w '%{http_code}\n' "$CARD?format=story&x=1"
      ```

      The first is `200 image/jpeg` with a size of a few hundred KB (a 500
      here usually means the fonts didn't reach the function bundle:
      `outputFileTracingIncludes` in `next.config.ts`). The second (run it
      twice) shows `public, max-age=0, s-maxage=` at most `3600`, an `etag`,
      and `x-vercel-cache: HIT` the second time. The third is `400`.
      **`Vary`:** the handler sets none, but Next adds one: a local
      `next start` sends `vary: rsc, next-router-state-tree,
      next-router-prefetch, next-router-segment-prefetch` on the card
      (observed 24 Nov 2026). Browsers don't send those headers on an image
      request, so that's one variant in practice. Check what Vercel sends:
      a `Vary` on headers that do differ between browsers would split the
      CDN copy per variant (more draws, still correct); one on `Cookie` or
      `Authorization` would be a finding to report.

      **Other spellings of the same URL.** Next normalises the query before
      the handler sees it, so these get the card too, each under its own CDN
      key. Once the canonical URL above shows `HIT`, request each twice and
      read `x-vercel-cache`:

      ```sh
      curl -s -o /dev/null -D - "$CARD?format=story&" | grep -iE '^(x-vercel-cache|age):'
      curl -s -o /dev/null -D - "$CARD?format=st%6Fry" | grep -iE '^(x-vercel-cache|age):'
      ```

      A `MISS` then `HIT` on each means Vercel keys them apart from the
      canonical URL (one extra draw per spelling, within the rate limit:
      the accepted risk). A `HIT` on the first request means Vercel
      normalises them itself. Either is fine; note which.

      Then the 304 check, on the **square** card of an event whose square
      card no one has fetched yet (`$SLUG2`: a fresh cache key; extra
      parameters are refused, so pick another event if needed):

      ```sh
      curl -s -o /dev/null -w '%{http_code} %{size_download}\n' -H 'if-none-match: *' "$SITE/events/$SLUG2/story-card?format=square"
      curl -s -o /dev/null -w '%{http_code} %{size_download}\n' "$SITE/events/$SLUG2/story-card?format=square"
      ```

      The first prints `304 0`; the second must be `200` with a size above
      zero. An empty body means Vercel stored the 304: purge the CDN cache
      and report it (every visitor would get an empty card for up to an
      hour).
      On a demo deployment (no Supabase env), `/events/neon-static/story-card?format=story`
      is a `200 image/jpeg` with the sample photo in it (the demo photos are
      bundled the same way).
- [ ] **Optional, later (owner): a Vercel Firewall rule for the story card.**
      Only if draws from odd spellings or many clients show up in usage.
      In the project's Firewall, a custom rule: path matches
      `/events/*/story-card` **and** the raw query string is none of
      `format=story`, `format=square` and
      `format=story&template=photo|statement-photo|statement` (the three
      template links the share screens use) → Deny. Canonical URLs pass;
      `?format=story&`, `?format=st%6Fry` and every other spelling are
      refused at the edge before a function runs. **Needs confirming before
      relying on it:** that the WAF's query condition matches the raw string
      as sent (not a decoded or re-ordered form). Test it with the two
      spellings above (expect a 403) and the canonical URL (expect the card),
      in log-only mode first. The app's own pages only ever link the
      canonical form (`storyCardPath`, `lib/story-card.ts`).
- [ ] **Browser reuse of images** (`age`): the image and logo `max-age`
      equals their `s-maxage` (an hour) so a CDN copy with a large `age` is
      still fresh in the browser. On a second `curl -sI` of an image, check
      the response has an `age` header and `cache-control: public,
      max-age=3600, s-maxage=3600` (if Vercel rewrites the header sent to
      the browser, note what it sends).
- [ ] Sign up, verify email code, sign in, `/account`.
- [ ] Buy a ticket with your account email, then add yourself to Who's Going
      on that event (opt-in form, 18+ box). Withdraw.
- [ ] With a second account that also went, start a message request, reply,
      block, report; check `/admin/reports` as admin.
- [ ] Organiser flow: apply, approve as admin, submit an event with a photo,
      approve, see it on the home page.
- [ ] Check the phone layout on a real phone.
- [ ] **Account invites** (once `SUPABASE_ADMIN_INVITE_KEY` is set): the
      smoke tests in `supabase-setup.md` §1, "Account invites": a fresh
      address on a phone ends on the dashboard as an approved organiser; an
      existing account; Google from the invite page; expired and revoked
      invites.
- [ ] **Organiser links** (no key needed): on `/admin/invites`, Create
      organiser link, Copy (and Share on a phone); open it in a private
      window on a phone, create an account with a fresh address (the code
      email), come back to the join page, type a name, tick a category, Join:
      the dashboard says welcome and the organiser is approved. Opening the
      same link again says it was already used; a cancelled one too.
- [ ] **After the PKCE switch (whether or not Google and Apple are on):**
      email sign-up with the emailed code, and password reset with its code,
      both still work; so does signing in with a password.
- [ ] **Google and Apple sign-in** (once the flag is on), each on desktop
      Chrome, iPhone Safari, the **iPhone home-screen app** (the installed
      PWA: unverified whether the sign-in survives the round trip; a launch
      gate) and Android Chrome:
  - [ ] Sign in with Google and Continue with Apple from `/login` and `/signup`;
        land back where you started (e.g. an event's Who's Going, via
        `next`), signed in; `/account` shows the email.
  - [ ] Cancel on Google's and Apple's screens: our "Sign-in cancelled"
        page, nothing changed.
  - [ ] An existing email-and-password account, then Google with the same
        email: the same account (its tickets and profile), and the password
        still works.
  - [ ] Apple with Hide My Email: a separate account with the
        `@privaterelay.appleid.com` address; book a free ticket with it and
        check the ticket email arrives through the relay.
  - [ ] **Instagram's in-app browser** (open the site from a DM or bio
        link): Google shows the "open in your browser" notice instead of
        Google's error; check whether Apple works there.
  - [ ] Sign out, then Continue with Google: Google asks which account.
  - [ ] On the **test** project, start a sign-in with `redirect_to` set to
        `http://<site host>/auth/callback`, then to
        `https://<site host>:8443/auth/callback`: note whether Supabase
        sends the code there or falls back to the Site URL, and record the
        result in `architecture.md` ("`next`: no open redirect").

- [ ] **Wallet passes** (once a wallet's variables are set and redeployed):
      the checks in `docs/wallet-setup.md` ("Test a pass"): add a ticket to
      Google Wallet on an Android phone and to Apple Wallet on an iPhone,
      scan the pass's QR at `/dashboard/{event}/check-in`, and check a
      refunded order's ticket page shows no wallet buttons.

- [ ] **Account deletion is off until you turn it on: `ACCOUNT_DELETION`.**
      Leave it unset in Vercel (Production) for the merge. While it's off,
      every deletion route answers 503, and the website, the app, `/help`
      and `/privacy` send people to support. Once the check below passes, and
      **before the store build of the app** (Apple requires deleting an
      account in the app), set `ACCOUNT_DELETION=1` for Production and
      redeploy. Then `/account/delete` signed out shows Sign in instead of
      the support email. To run the check before that, set it on a Preview
      deployment (against the test project).
- [ ] **Account deletion: the token's sign-in time (BLOCKING: don't turn
      `ACCOUNT_DELETION` on in Production until every line passes).** `DELETE /api/me` needs
      this session to have signed in within 10 minutes, read from the
      access token's `amr` (docs/architecture.md, "Account deletion"); the
      tests only use tokens shaped the way we expect Supabase's to be.
  - [ ] Auth settings (`docs/supabase-setup.md`, "Auth settings"):
        Multi-Factor has every factor disabled (enrolling and verifying),
        and "Secure password change" is on.
  - [ ] From **each sign-in path** the project has on (email and password;
        the sign-up code; the password-reset code; an account invite link;
        Google; Apple; and the native app's sign-ins), sign in, copy the
        access token (the browser's network panel, an `authorization`
        header), and decode its payload **locally** (it's a credential:
        never an online decoder), without echoing it or leaving it in your
        shell history:

        ```sh
        read -rs TOKEN   # paste the token, then Enter
        node -e 'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>{const p=JSON.parse(Buffer.from(t.trim().split(".")[1],"base64url"));console.log(JSON.stringify({sub:p.sub,amr:p.amr,iat:p.iat}))})' <<<"$TOKEN"
        unset TOKEN
        ```

        Expect `amr` to be a list of `{method, timestamp}` objects, the
        `method` one of `lib/server/token-claims.ts`'s
        `SIGN_IN_AMR_METHODS`, and its `timestamp` the sign-in's time (Unix
        seconds, within a few seconds of `iat`). Record each path's method
        here. A path whose method isn't in the list can never delete (always
        403 `recent_sign_in_required`): raise it rather than widen the list
        for anything that isn't a real sign-in.
  - [ ] **After a refresh.** Keep a signed-in tab open past the access
        token's expiry (Auth settings, "JWT expiry", 3600 seconds by
        default; lowering it on the test project shortens the wait, then
        set it back), so supabase-js refreshes it, and decode the new
        token the same way: `iat` is new, but `amr` must still carry the
        **original** sign-in's `timestamp` (a refresh must not restart the
        10 minutes, and no `token_refresh` entry may be all there is). If
        the timestamp moves on refresh, the check is broken: don't launch.
  - [ ] Then, on `/account/delete` (or the app's screen) with a throwaway
        account: within 10 minutes of signing in the deletion works; after
        11 minutes `GET /api/me/account-deletion` answers
        `recentSignIn: false` and `DELETE /api/me` 403 until you sign in
        again.
- [ ] **Sign in with Apple revocation (BLOCKING for an iOS release with
      Apple sign-in).** In Vercel, Production only, server-only:
      `APPLE_SIGN_IN_APP_CLIENT_ID=au.com.sheltuh.app` and
      `APPLE_SIGN_IN_APP_CLIENT_SECRET` = a client secret made with
      `--services-id au.com.sheltuh.app` (`supabase-setup.md`, "Account
      deletion"), then redeploy. Rotation reminder with Supabase's secret.
      On an iPhone, delete a throwaway Apple account from the app: the
      function log shows "Sign in with Apple revoked" (anything else is a
      short reason: e.g. `exchange_http_400 invalid_client` (or 401) for a
      wrong secret or client id, `client_secret_expired` for an expired
      secret, also logged as an error, and as a warning from 30 days before,
      when a server instance first uses it), and Sheltüh is gone from Settings → Apple ID →
      Sign in with Apple.

## Needs your decision or sign-off before launch

- **Legal:** consent wording, the privacy policy sections for Who's Going,
  messaging and Google/Apple sign-in (still marked draft), Terms, Organiser Agreement. Check whether
  messaging brings Sheltüh under the under-16 social media minimum-age rules
  and the upcoming Children's Online Privacy Code.
- **Evidence gap:** if a member deletes their profile before being reported,
  the other person loses the conversation and cannot report it (documented
  as an accepted risk in `architecture.md`). Choose whether to keep deleted
  members' conversations reportable for a short window.
- **Real Postgres:** CI runs the server tests on Postgres 16; they have not run
  against Supabase itself.
- **Real photos:** no real event photos yet; posters stand in (`public/home/`,
  `public/events/README.md` say how to add them).
- Trademark, ASIC confirmation, and the Formspree form ID on the landing page.

## Sales pipeline

Run `20261229000500_sales_pipeline.sql` **before** deploying the code that uses
it, after `20261229000400_sales_mail_privacy.sql`: without it the sales page and
its API answer 503. If the other hasn't been run, or two people in the tracker
share one inbox written two ways, it changes nothing and says what to do first,
with a query that finds them. The code live before it carries on once it's run
(adding a second person at one inbox just fails until the deploy), and everyone
in the tracker keeps their details and history (docs/architecture.md, "Sales
tracker"). Once anyone is under venues, don't roll
back to a build from before venues: its sales page can't show them.

## Sales event timing

Run `20261230000200_sales_event_cycle.sql` after `20261229000500_sales_pipeline.sql`,
before or after the deploy: it adds three columns to `private.sales_people`.
Until it's run the sales pages work with nobody's event shown, and saving one
answers 503.

## Sales tracker's Gmail link

Optional (docs/architecture.md, "Sales tracker: Gmail"). Run
`20261229000300_sales_mail.sql` and `20261229000400_sales_mail_privacy.sql`
before the code that needs them is deployed. Without the second the
link stays off, and the sales pipeline's migration above can't be run.

1. Google Cloud, signed in to the team's Google Workspace: a project of its
   own, with the **Gmail API** enabled.
2. Google Auth Platform → Audience: **Internal**. Only the Workspace's own
   mailboxes can then be linked, and Google needs no review of the app.
3. Clients → Create client → **Web application**, with the redirect URI
   `https://<the site's domain>/admin/sales/connected`, exactly as
   `NEXT_PUBLIC_SITE_URL` spells the domain.
4. Vercel, Production only: `SALES_GOOGLE_CLIENT_ID`,
   `SALES_GOOGLE_CLIENT_SECRET`, `SALES_MAIL_KEY` (`openssl rand -base64 32`)
   and `SALES_CLAUDE_API_KEY` (Claude Console, with a monthly spend limit).
   Redeploy.
5. `/admin/sales` → Connect Gmail. Use the mailbox sales emails are
   written from and answered to. The site's own addresses (`EMAIL_FROM` and
   support) are refused. A person's mailbox that has them as aliases is fine,
   also when it's the one in `SMTP_USER`: tickets and support mail in it are
   left alone. In that one, new people are looked for only in what's sent after
   it was linked, and only emails written in Gmail's own website or app count
   as ours: from another mail app they look like the site's. `SMTP_USER` must be
   the mailbox's main address, not an alias, for it to be recognised.
   Supabase's sign-in emails should come from one of those
   addresses too, so that they are as well.

To switch it off, press Disconnect for every mailbox first, then remove the
settings: without them the site can't take back Google's permission, and
someone has to remove it at myaccount.google.com/connections.

## Account deletion

Optional, and off until you turn it on (docs/architecture.md, "Account
deletion"). While `ACCOUNT_DELETION` is unset, `/account/delete` tells
people to email support, as before, and the deletion routes answer 503.

1. Run `20270101000000_account_deletion.sql` (as one query, off-peak: its
   six plain `create index` statements hold a SHARE lock on orders, ticket
   transfers, order transfers, check-ins and the moderation log while they
   build; every lock is waited for at most 5 seconds, and a timeout changes
   nothing: run it again). Additive: a log table, five functions, six
   indexes. Reversible: drop them (deletions already made stay made).
   Then, as a second query once the first has committed, run
   `20270101000100_account_deletion_email.sql` (it locks the email outbox
   for a moment; never in the same transaction as the first, which could
   deadlock with a payment). Additive: one outbox column, the
   `account_deleted` kind and an index. Until both are in, the routes
   answer 503 as if the switch were off.
2. Run `20270101000200_retention_jobs_account_deletions.sql`: it schedules
   the log's purge with the other data retention jobs (docs/schedules.md,
   `purge-account-deletions`), and the hourly check then watches it. Needs
   the first file above (it made the function the job runs).
3. Check, in the SQL editor, that the API's database role may delete from
   `auth.users` and that nothing Supabase added blocks it. The second query
   follows the cascades, as `tests/server/account-deletion.test.ts` does:

   ```sql
   select has_table_privilege('postgres', 'auth.users', 'DELETE');
   -- expect true (use the role in DATABASE_URL if it isn't postgres)
   with recursive fks as (
     select c.conrelid, c.confrelid, c.conname, c.confdeltype::text as action from pg_constraint c where c.contype = 'f'
   ),
   reach(tbl) as (
     select 'auth.users'::regclass::oid
     union
     select f.conrelid from fks f join reach r on f.confrelid = r.tbl where f.action = 'c'
   )
   select f.conrelid::regclass::text as child, f.confrelid::regclass::text as parent, f.conname, f.action
     from fks f join reach r on f.confrelid = r.tbl
    where f.action not in ('c', 'n', 'd')
    order by 1, 3;
   -- expect exactly one row: organisers, auth.users, organisers_owner_user_id_fkey, r
   ```

   `false`, or any other row: leave the switch off (a deletion that reached
   such a row would roll back and answer 409, changing nothing).
4. Check the sign-in time the 10-minute rule reads. On the test project,
   sign in by each path that's on (password, the sign-up code, a password
   reset, Google, Apple), and decode the access token's payload locally
   (it's a credential: never an online decoder). `amr` must be a list of
   `{method, timestamp}` with the sign-in's method and time, and must keep
   that time after the token refreshes (wait past its expiry and look
   again).
5. Required before the switch goes on, because the 10-minute rule is only
   as strong as these (Supabase → Authentication). Check each one, and
   leave the switch off if any can't be set:
   - **Secure password change: on** (Sign In / Providers → Email). A
     password can't be changed from a session older than 24 hours without
     the current one.
   - **Secure email change: on** (same page). An email change must be
     confirmed from the old address as well as the new one, so a borrowed
     session can't move the account to another inbox and sign in there.
   - **Phone (SMS) provider: off** (Sign In / Providers → Phone). With it
     on, a phone number could be added to a session and used as a new
     sign-in.
   - **Multi-factor: off**, as now (a second factor's time is ignored by
     the rule, and nothing else here handles one).
6. The privacy policy and help page say what a deletion removes and keeps
   once the switch is on (`/privacy#account-deletion`, `/help`): both read
   the switch when they're built, so they change with the redeploy below.
   Read them on the Preview deployment first.
7. Set `ACCOUNT_DELETION=1` in Vercel (Production) and redeploy. Try it on a
   Preview deployment against the test project first: delete a throwaway
   member, and check a host and an admin are refused. Then check the user
   is really gone in Supabase → Authentication → Users (search the
   throwaway address: no row), that "Your Sheltüh account is deleted"
   arrived at that address, and that
   `select count(*) from private.email_outbox where account_deleted_email is not null;`
   is 0 a few minutes later.
