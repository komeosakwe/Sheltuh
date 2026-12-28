# Runbooks

Written steps for things worth having ready before they're needed:
[cancelling an event and refunding everyone](#cancelling-an-event-and-refunding-everyone),
[paid orders that were never confirmed](#paid-orders-that-were-never-confirmed),
[backing up and restoring the database](#backing-up-and-restoring),
[database changes](#database-changes) (applying a migration)
and [rolling back a deploy](#rolling-back-a-deploy).
Try each once on a [practice project](#a-practice-project), not on the preview
site: previews use the same database as the live site.

### A practice project

A separate Supabase project made for the exercise and deleted after it:

- its own `DATABASE_URL` and Supabase variables, in a `.env.local` on your
  computer, never in Vercel;
- Stripe **test** keys only (`sk_test_…`), so nothing can be charged or
  refunded for real;
- no `SMTP_*` variables, so nobody is emailed;
- no scheduled jobs: `select jobname from cron.job;` should return nothing
  (an error that `cron` doesn't exist is fine too). If a restored copy brought
  some, `select cron.unschedule(jobid) from cron.job;` before anything else.

If it holds a copy of real data, treat it like an export: only you open it,
and delete the project the same day.

## Cancelling an event and refunding everyone

The app has no "cancel event" button. Cancelling is: tell the buyers, take
the event down, refund every payment in Stripe, check nobody was missed.

1. **Agree it in writing with the organiser**, and note who decided and when.
   Buyers of a cancelled event are owed a full refund, booking fee included.

2. **Tell the ticket holders, while the event is still published.** The
   organiser's dashboard → the event → "Message ticket holders". Say it's cancelled, that
   everyone is refunded in full to the card they paid with, and that banks
   usually take 5 to 10 business days. One message a day per event, three in
   all, so write it carefully. Wait until the event's message history shows
   it sent: unpublishing stops any not yet sent. Buyers who turned off that
   organiser's messages don't get it: email those from the event's Orders tab
   (about the cancellation only).
   - If sales have to stop at once, do step 3 first and email the buyers from
     the event's Orders tab instead (about the cancellation only).

3. **Unpublish the event.** Admin → Events → the event → Unpublish, with
   "Event cancelled" as the reason. Sales stop straight away, the page can
   take a few minutes to go. A payment already under way is refunded
   automatically and its buyer is emailed.

4. **List what to refund** (Supabase → SQL Editor; it only reads):

   ```sql
   select o.id, o.stripe_payment_intent_id, o.total_cents, o.amount_refunded_cents, o.payout_method
     from public.orders o
    where o.event_id = 'THE-EVENT-ID' and o.status = 'paid' and o.total_cents > 0
    order by o.created_at;
   ```

   Keep the result with your notes. Free tickets have nothing to refund.

5. **Refund each payment in full, in Stripe** (Payments → search the
   `pi_…` → Refund):
   - `payout_method` is `destination`: tick **both** "Reverse transfer" and
     "Refund application fee", so the organiser's share comes back from them;
   - `payout_method` is `transfer`: tick neither. If the organiser has
     already been paid for the event, follow "Delayed payouts" in
     [`supabase-setup.md`](supabase-setup.md) to reverse their transfer.

   For more than a few, the [Stripe CLI](https://docs.stripe.com/stripe-cli)
   does the same, one line per payment. The key makes a repeated line refund
   once, not twice (keep the same key; Stripe remembers it for a day):

   ```sh
   # destination
   stripe refunds create --live --idempotency "cancel-pi_123" -d payment_intent=pi_123 -d reverse_transfer=true -d refund_application_fee=true
   # transfer
   stripe refunds create --live --idempotency "cancel-pi_123" -d payment_intent=pi_123
   ```

   Do one, check it in Stripe and in the app, then the rest. Refund from the
   list, not from memory. A refund needs the money to be there: if Stripe
   says the balance is too low, top it up (Stripe → Balances) and carry on.

6. **Check.** Each full refund marks its order refunded and voids its
   tickets by itself, usually within a minute. Run step 4 again: it should
   return nothing. Then Admin → payment exceptions
   (`GET /api/admin/payment-exceptions`): settle anything open for this event.
   A refund that fails, or that Stripe refuses, opens one and emails the
   admins.

7. **Afterwards.** Stripe keeps its processing fee on a refunded payment:
   record the cost. Keep the list, the message and the dates with the event's
   notes.

A postponed event is different: buyers who can't make the new date are
refunded one at a time (step 5), the rest keep their tickets.

## Paid orders that were never confirmed

An order is confirmed when Stripe tells the site it was paid. If that message
is lost, the site finds the payment itself, within about an hour, for two
weeks after the order: it issues the tickets and emails them, and emails the
admins. Some it leaves to a person. This lists every one still waiting
(Supabase → SQL Editor; it only reads):

```sql
select o.id, o.created_at, o.event_title, e.ends_at <= now() as event_ended,
       o.created_at < now() - interval '14 days' as too_old_to_settle_itself,
       o.total_cents, o.stripe_checkout_session_id,
       (select string_agg(x.details ->> 'reason', ', ') from private.payment_exceptions x
         where x.order_id = o.id and x.status = 'open') as waiting_for_a_person
  from private.checkout_expiry_checks c
  join public.orders o on o.id = c.order_id
  join public.events e on e.id = o.event_id
 where c.last_outcome = 'complete' and c.next_check_at is null and o.status = 'pending'
 order by o.created_at;
```

Run it before the first deploy of the version that settles these by itself,
after an outage, and in step 6 of a restore. For each row, look the payment up
in Stripe (search the `cs_…` or `pi_…`), and take the first line that fits:

| In Stripe, or in the row | What to do |
|---|---|
| Not paid | Nothing |
| Refunded in full | Nothing. Under two weeks old, the site marks it refunded; older, resend its `charge.refunded` and then its payment event |
| Disputed, still open | Don't refund it. Accept or answer the dispute in Stripe by its date |
| Disputed, closed in our favour | The buyer has paid and has no tickets, and the site won't settle it by itself: resend the payment's event to issue them, or refund it in full if they're no use now |
| `event_ended` is true | Ask the organiser whether the buyer got in. If not, refund it in full in Stripe and email the buyer |
| `too_old_to_settle_itself` is true, event still to come | Email the buyer first. If they still want to go, resend the payment's event (Developers → Webhooks → the endpoint → the event → Resend); if not, or Stripe no longer has the event, refund it in full |
| Anything else | Nothing: it settles by itself within about an hour. If it's still here after two, look at Admin → payment exceptions and the logs |

Refund only in Stripe, never by bank transfer or cash: the site can only see
Stripe's refunds. Once a row's exception is settled, resolve it with a note
saying what was done. Resolving it ends automatic refunds of that payment: any
refund after that is yours to make in Stripe.

## Backing up and restoring

### What is kept where

| What | Where | Backed up by |
|---|---|---|
| Accounts, events, orders, tickets, photos | Supabase Postgres | Supabase's own backups, and your exports |
| Event clips (video files) | Supabase Storage | **Not** in a database backup: keep the originals |
| Payments, refunds, payouts | Stripe | Stripe |
| Code and migrations | GitHub | Every clone |
| Settings and secrets | Vercel, and your password manager | The password manager |

### Setting it up

1. Supabase → the project → Database → Backups: see what the plan includes
   and how far back it goes. Daily backups need a paid plan; point-in-time
   recovery is an add-on that narrows what can be lost from a day to minutes.
   Decide how much you can afford to lose once tickets are on sale.
2. Once a month, and before any large migration, take an export too, so a
   copy exists outside Supabase. Use the **session** connection string
   (Connect → Session pooler), typed at the prompt, never saved in a file.
   Exports go in a folder of their own in your home folder, outside the code:

   ```sh
   mkdir -p ~/sheltuh-backups && chmod 700 ~/sheltuh-backups
   read -rs DB_URL
   pg_dump "$DB_URL" --format=custom --no-owner --file ~/sheltuh-backups/sheltuh-$(date +%F-%H%M).dump
   unset DB_URL
   ```

   It holds personal information: store it encrypted, limit who can open it,
   and delete it after 90 days.
3. Twice a year, restore one into a [practice project](#a-practice-project)
   and open the site against it on your computer. A backup nobody has restored
   isn't known to work.

### Restoring

1. **Stop and write down the time** it went wrong, and what's wrong. If only
   a few rows are wrong, don't restore everything: restore a copy to a new
   project and copy those rows back.
2. **Stop new orders** while you work: pause the project in Vercel (its docs,
   "Pausing a project"). Don't delete anything.
3. **Take an export of the database as it is now** (above), even if it's
   damaged: it has the newest orders.
4. **Restore**: Supabase → Database → Backups → the last good backup, or the
   minute before the problem → Restore. The project is offline while it
   runs. Prefer restoring to a new project when that's offered: the old one
   stays as it was. Then `DATABASE_URL` and the Supabase variables in Vercel
   have to point at the new one, and the site be redeployed.
5. **Check the schema matches the code**:
   `npx supabase migration list --remote`
   ([Database changes](#database-changes)). If the backup is older than the
   last migration, run the missing ones, in order, before the site is back.
6. **Bring back what happened since the backup.** Stripe still has it:
   - in Stripe → Payments, filter from the backup's time to now;
   - an order that's in the database but not paid settles when its event is
     sent again: Developers → Webhooks → the endpoint → the event → Resend
     (Stripe keeps recent events only). If it's under two weeks old it also
     settles by itself once the site is back, usually within about an hour.
     Run the list in
     [Paid orders that were never confirmed](#paid-orders-that-were-never-confirmed)
     when the site has been back for two hours, and work through what's left;
   - tickets issued again have new codes, and are emailed again. The codes
     from the first email won't scan, so tell those buyers to use the newest
     one;
   - a payment whose order isn't in the database at all can't be settled by
     resending. Copy the order from step 3's export, or refund the payment in
     Stripe and tell the buyer;
   - refunds since the backup: resend their `charge.refunded` events, or the
     tickets still work at the door.
7. **Bring back what people decided since the backup**, before anyone can use
   the site. Restore step 3's export into a second project (with no scheduled
   jobs, as for a practice project) and compare the two, from the backup's
   time on:

   | What | Where it is |
   |---|---|
   | Admins added or removed (*) | `auth.users`, `raw_app_meta_data ->> 'role'` |
   | Passwords and emails changed (*) | `auth.users`, `encrypted_password` and `email`, by `updated_at` |
   | Accounts deleted | in the restored `auth.users`, not in the export's |
   | Invites cancelled | `private.account_invites` (`status` `revoked`), `private.organiser_invite_links` (`status` `cancelled`) |
   | Profile photos, bios and handles removed | `private.profile_moderation_log` says which, for whom: take them out of `profiles`, `private.profile_avatars` and `private.profile_photos` again |
   | Buyers' and holders' details withdrawn | `orders.buyer_name`, `private.ticket_transfers.holder_details_withdrawn_at`: run "Withdrawing someone's details" ([`supabase-setup.md`](supabase-setup.md)) again for each address |
   | Emails people turned off | `private.holder_message_suppressions`, `private.event_waitlist.unsubscribed_at`, `organiser_follows` (rows gone, and `notify_new_events`) |
   | People no longer shown as going, blocks, suspensions | `event_attendees` (rows gone), `user_blocks`, `private.social_suspensions` |
   | Events and organisers taken down | `events.status`, `organisers.status`, and why in `event_moderation_log` |
   | Tickets already scanned | `ticket_check_ins` and `tickets.checked_in_at` |
   | Tickets sent to someone else | `private.ticket_transfers`, and the `tickets` rows they changed |
   | Buyers' emails corrected | `private.order_email_changes`: make each change again in `/admin/emails` |

   (*) If someone who shouldn't have may have had access, don't copy these
   three across from the export: admins, passwords and emails. Set the admins
   from your own list (`scripts/promote-admin.ts`), and let people choose a
   new password with "Forgot password". Anyone who changed their email since
   the backup asks support, who checks it's them. Read the other rows before
   copying them too, and change the keys and passwords kept in Vercel before
   reopening.

   Copy rows across with their ids. Removals matter as much as additions: take
   out what the export no longer has. If the export couldn't be restored, use
   your own records and the support inbox, and say so in step 10.

   Then sign everyone out, so only sign-ins made from now on count:

   ```sql
   delete from auth.sessions;
   ```

8. **If it's a new project, set up again what a backup doesn't carry**:
   - Auth settings, email templates and SMTP, the sign-in providers and the
     CAPTCHA ([`supabase-setup.md`](supabase-setup.md), "Auth settings"), the
     scheduled jobs and their Vault secrets, and the clips bucket;
   - the site reads the database only through its own server. This should
     return nothing:

   ```sql
   select grantee, table_schema, table_name, privilege_type
     from information_schema.role_table_grants
    where grantee in ('anon', 'authenticated') and table_schema in ('public', 'private');
   ```

   If it returns rows, revoke them before going on:
   `revoke all on all tables in schema public, private from anon, authenticated;`

9. **Check before reopening**: sign in, open an event, open a recent order's
   tickets, scan one, and look at Admin → payment exceptions. Then resume the
   project and watch the next real order go through.
10. **Afterwards**: write down what was lost and for how long, and delete the
    second project. If personal information was exposed or lost, check whether
    it has to be reported under the Notifiable Data Breaches scheme: an
    assessment has to be finished within 30 days.

## Database changes

Every schema change is a new file in `supabase/migrations/`, applied to the
live database **before** the deploy that needs it. Migrations are written so
the app that's already running keeps working once they're in (new tables,
columns and functions; nothing the old code reads is removed), which is what
makes that order safe. The newest is the last file by name:
`ls supabase/migrations | tail -1`.

Apply them with the Supabase CLI rather than by pasting files into the SQL
editor. The CLI runs the files that are missing, in order, and records each
one in `supabase_migrations.schema_migrations`, so the database itself says
what it has. The SQL editor records nothing.

The commands below are the Supabase CLI's as of version 3 (`npx supabase
--version`), where a command works on a local database unless it's given
`--remote`. Older versions used the linked project by default and have no
`--remote`: check `npx supabase db push --help` for the one you have.

### Once: link the project

```sh
npx supabase login
npx supabase link --project-ref <ref>
```

`<ref>` is the 20 letters in the project's URL (`https://<ref>.supabase.co`).
The CLI asks for the database password when a command needs it; type it at
the prompt, and don't put it in a file or on the command line.

### Which migrations production has

```sh
npx supabase migration list --remote
```

It lists every file beside the database's record of it: a version with no
remote entry hasn't been applied (or wasn't recorded). The same record, in
the SQL editor:

```sql
select version from supabase_migrations.schema_migrations order by version;
```

**If some files were run in the SQL editor**, that record is missing them
though the database has them, and a push would try to run them a second
time. Settle it once:

1. Run [`scripts/check-applied-migrations.sql`](../scripts/check-applied-migrations.sql)
   in the SQL editor. It's read-only, and judges each file by an object the
   file creates: one row per file, `applied` true or false. The rows should
   be true up to some file and false after it. A false between trues means a
   file was skipped: stop and work out why before going on.
2. For each file it shows as applied that `migration list` doesn't, record
   it without running it (the version is the number at the start of the
   filename; several can be given at once):

   ```sh
   npx supabase migration repair --remote --status applied 20261205000000
   ```

3. `npx supabase migration list --remote` again: the two columns should now
   agree up to the last applied file.

### Applying a migration

1. Take an export first if the migration changes or removes existing data
   ([Backing up and restoring](#backing-up-and-restoring)). Most only add.
2. Try it on a [practice project](#a-practice-project) when it does more
   than add a table, column or function.
3. See what would run, then run it:

   ```sh
   npx supabase db push --remote --dry-run
   npx supabase db push --remote
   ```

   The dry run should list exactly the new files. If it lists an old one,
   stop: the record is behind (above). If it refuses because a file is
   older than one already applied, the file was named out of order: rename
   it to sort last rather than reaching for `--include-all`.
4. `npx supabase migration list --remote` should show nothing pending.
   Add the file's row to `scripts/check-applied-migrations.sql` in the same
   pull request as the migration (its test fails without it).
5. Only now merge or deploy the code that uses it. Vercel deploys `main` on
   merge, so the migration goes in before the pull request is merged. Where
   a release's notes in [`DEPLOYMENT.md`](DEPLOYMENT.md) say a different
   order for a particular file, follow those.

## Rolling back a deploy

When a deploy is misbehaving and the cause isn't a one-line fix, put the
previous one back first and work out why afterwards.

1. **If one feature is the problem and it has a switch, use the switch.**
   The variables that turn things off are listed in
   [`DEPLOYMENT.md`](DEPLOYMENT.md) under "Vercel" and in `.env.example`
   (for example `TICKET_HOLDS_OFF=1`, `EMAIL_DOMAIN_CHECKS=off`,
   `NEXT_PUBLIC_DISABLE_SERVICE_WORKER=1`, or unsetting a feature's
   `…=1` flag). A server-only variable takes effect on the next deployment
   or redeploy; a `NEXT_PUBLIC_` one needs a fresh build.
2. **Otherwise roll back in Vercel**: the project → Deployments → the last
   production deployment that was good → the `⋯` menu → **Instant
   Rollback** (or `vercel rollback <deployment-url>` from the CLI). The
   live domain points at that build again within seconds; nothing is
   rebuilt. It runs with the environment variables it was built with, so a
   variable changed since isn't seen by it.
3. **Production then stays on that deployment.** After a rollback Vercel
   stops putting new pushes to `main` live by themselves. When the fix is
   merged and its deployment is ready, promote it (Deployments → the
   deployment → **Promote**), after which pushes to `main` should go live
   by themselves again: confirm it with the next one. Vercel's page on
   Instant Rollback has the current wording of these buttons.
4. **Check after either**: the home page and an event page load,
   `GET /api/admin/emails/health` as an admin shows a recent
   `lastCronRun`, Vercel → Settings → Cron Jobs still lists the four jobs
   (`docs/schedules.md`), and Sentry is quiet.

### When the deploy came with a migration

Roll back the **code only**, and leave the database as it is. Migrations
here are written to add, not remove (the notes for each in
[`DEPLOYMENT.md`](DEPLOYMENT.md) say when one isn't), so the previous build
runs against the newer schema: that's the same state production was in
between applying the migration and deploying.

Don't drop what a migration added while tickets are on sale. If a
migration itself has to be undone:

- read its notes in [`DEPLOYMENT.md`](DEPLOYMENT.md) (many say whether
  they're reversible and how) and the comment at the top of the file;
- take an export first ([Backing up and restoring](#backing-up-and-restoring));
- write the undo as a **new** migration and apply it the usual way, after
  the code that used the old one is no longer live;
- only if the undo was done by hand in the SQL editor, tell the record so
  that a later push can apply the file again:
  `npx supabase migration repair --remote --status reverted <version>`.

If data is wrong rather than the schema, that's a restore, not a rollback:
[Restoring](#restoring).
