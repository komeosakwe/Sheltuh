# Schedules

Everything that runs on a timer, where it's configured, and what to change
to run it more often. Linked from [`DEPLOYMENT.md`](DEPLOYMENT.md).

All cron expressions here are in **UTC**: Vercel Cron and Supabase Cron
(`pg_cron`, whose `cron.timezone` defaults to GMT) both read them that way.
Melbourne is UTC+11 in daylight time (AEDT, early October to early April) and
UTC+10 otherwise (AEST), so each job runs an hour earlier in Melbourne's
winter than in its summer. The conversions below were checked with
`Intl.DateTimeFormat` for `Australia/Melbourne` on a January and a July date.

## What runs today

### Vercel Cron (`vercel.json`)

| Job | Schedule (UTC) | Melbourne, AEDT | Melbourne, AEST | What it does |
| --- | --- | --- | --- | --- |
| `GET /api/cron/email-outbox` | `*/5 * * * *` (every 5 minutes) | every 5 min | every 5 min | Sends due outbox emails: retries of failed ticket emails, waitlist emails and follower emails that weren't sent straight after the request that queued them, follower emails held back by the one-a-day limit, and organisers' messages to ticket holders that weren't sent straight away. First it **queues the day-before event reminders** (`private.queue_event_reminders`): each run queues a reminder for every ticket holder of an event that starts today (3 hours or more away) or tomorrow in its own time zone, once per person per event; tomorrow's events wait for 8 am in the event's zone (`EVENT_REMINDER_FROM_HOUR`, below). After the drain it checks for overdue jobs and reports them to Sentry ("Email queue overdue"), then refreshes Trending. **Needs Vercel Pro.** |
| `GET /api/cron/payouts` | `30 * * * *` (hourly, at half past) | every hour | every hour | Sends the organisers' shares that are due, for orders made with `DELAYED_PAYOUTS=1`: 2 days after the event ended (`lib/server/order-transfers.ts`, docs/architecture.md "Delayed payouts"). With nothing due, or the switch off, it does nothing. **Needs Vercel Pro.** |
| `GET /api/cron/checkout-expiry` | `*/2 * * * *` (every 2 minutes) | every 2 min | every 2 min | Closes card checkouts whose 15-minute pay deadline has passed: expires each one's Stripe session (or cancels the app's payment intent: the only bound on one, which never expires itself), then fails the order and releases its seats (docs/architecture.md, "Checkout pay deadline", "App checkout"). At most 50 a run; with nothing overdue it's one indexed claim. **Needs Vercel Pro** (Hobby refuses a deploy with a cron more often than daily). |
| `GET /api/cron/sales-mail` | `*/10 * * * *` (every 10 minutes) | every 10 min | every 10 min | Reads the sales team's linked Gmail into the sales tracker (docs/architecture.md, "Sales tracker: Gmail"). Does nothing until the link is set up. **Needs Vercel Pro.** |

The email outbox's run also rebuilds the home page's Trending snapshot
(`private.refresh_trending()`) and sweeps stale event-clip objects, after it
has queued the reminders and sent its emails, so Trending is at most about 5
minutes old. Trending used to be its own cron, `GET /api/cron/trending` at
`20 17 * * *`; the payouts job took the slot when Hobby allowed two crons.
The trending route still works when called with the secret, but nothing
schedules it.

All four routes (and `/api/cron/trending`, when called) need `CRON_SECRET` in Vercel; Vercel sends it as
`Authorization: Bearer …`, and without it the routes refuse every call
(`lib/server/cron-auth.ts`). Each run's result shows under Vercel → Project →
Settings → Cron Jobs. With `SENTRY_DSN` set, each run also checks in with
Sentry Crons (monitors `email-outbox`, `payouts`, `checkout-expiry`,
`sales-mail`;
`lib/server/monitoring.ts` `CRON_MONITORS`, kept in step with `vercel.json` by
`tests/cron-config.test.ts`): a run that is missed, fails or runs too long
becomes a Sentry issue after two in a row (docs/DEPLOYMENT.md, "Error tracking
(Sentry)").

### The email queue every 5 minutes: what it costs and why it's safe

- **Cheap when idle.** A run with nothing to send is five small queueing
  statements (welcomes, reminders and ticket transfer expiries, which skip at
  once if another run holds their advisory lock, and two for hosts' sale
  emails), one "anything due?" probe
  (`anyEmailJobDue`: two `exists` checks on the outbox's partial indexes
  `email_outbox_due_idx` and `email_outbox_leased_idx`), one upsert of the
  run record and the Trending refresh. It no longer tries a lease for each of
  the drain's thirteen phases when nothing is due. 288 runs a day.
- **Safe to overlap.** Jobs are leased one at a time with `for update skip
  locked` and a 2-minute lease, so two runs (or a run and a send straight
  after a request) never send the same job at once. Delivery is
  at-least-once: a run cut off mid-send leaves its lease to expire and the
  job is sent again later.
- **Inside its time limit.** The drain stops claiming after 30 seconds
  (`DRAIN_BUDGET_MS`); the last send can take up to 50 more (SMTP's
  timeouts), then Trending is refreshed. The route's `maxDuration` is 120
  seconds, so a run isn't cut off mid-send, and it's well under the 5-minute
  interval.
- **Throughput.** Each run sends at most 100 jobs, of which reminders and
  organisers' messages share 60 (`BULK_SHARE_OF_DRAIN`): up to about 720
  bulk emails an hour (in practice fewer: a run stops claiming after 30
  seconds, one SMTP send at a time). Hosts' sale emails go last, at most 20 a
  run. The daily caps (reminders 800, organiser messages 600, hosts' sale
  emails 200) and the mailbox's own sending limit (docs/supabase-setup.md)
  still apply.
- **Overdue alert.** When a run had something to send, it then counts what is
  still overdue: a ticket, waitlist, follower, review, onboarding or alert
  email due more than 15 minutes ago (or whose lease ran out that long ago),
  or a reminder, organiser message or host's sale email due more than 2 hours
  ago (a big event's burst takes several runs by design). Anything found is reported as
  one Sentry issue, "Email queue overdue", with the counts and the oldest
  wait. `GET /api/admin/emails/health` shows the same detail per kind.

### Event reminders: the morning, not midnight

`EVENT_REMINDER_FROM_HOUR` (server-only, `Deps.eventReminderFromHour`;
default **8**) holds an event that is *tomorrow* until that hour in the
event's own time zone, so with the 5-minute runner a Friday-night event's
reminder goes out from 8 am on Thursday, Melbourne time for a Melbourne
event, Perth time for a Perth one. Set it to `0` to send from local midnight
(the old behaviour), or another whole hour from 0 to 23; an invalid value is
ignored (8, with a warning in the logs). An event that is already *today* (3
hours or more away) never waits for the hour: a ticket bought the evening
before for a morning event whose order turns 6 hours old after midnight can
still be reminded in the night. That's rare; changing it needs a migration
(`private.queue_event_reminders` treats today's events this way by design).

Payout retries (Stripe unreachable, the platform balance too low) now come
back within the hour instead of the next day; an organiser's share becomes
due 48 hours after `ends_at` and is sent by the next hourly run.

The payouts run also ends with a look at the database's data retention jobs
("The check on them", below).

### Supabase Cron (`pg_cron`)

These run inside the database. Check what's scheduled with
`select jobname, schedule, active from cron.job;` and recent runs with
`select * from cron.job_run_details order by start_time desc limit 10;`.

#### Data retention jobs (scheduled by a migration)

`supabase/migrations/20261231000100_retention_jobs.sql` schedules the daily
purges (`20270101000200_retention_jobs_account_deletions.sql` adds the fourth,
the account deletion log's, and `20270107000100_retention_jobs_event_media.sql`
the fifth, event chats', the same way), by name, with `cron.schedule(name, schedule, command)`, which
creates the job or updates the one of that name (its id and run history are
kept). So a job made earlier by hand under the same name (the
`cron.schedule(...)` commands in `docs/supabase-setup.md`) is taken over in
place, and running the file again changes nothing. The list is
`private.retention_jobs()`; the app's copy is `RETENTION_JOBS` in
`lib/server/retention-jobs.ts`, and `tests/server/retention-jobs.test.ts`
holds the two together (and fails if a `private.purge_*` function has no
job).

| Job | Schedule (UTC) | Melbourne, AEDT | Melbourne, AEST | What it does |
| --- | --- | --- | --- | --- |
| `purge-social-data` | `17 3 * * *` (daily 03:17) | 2:17 pm | 1:17 pm | `private.purge_social_data()`: Who's Going opt-ins 30 days after the event, old conversations and resolved reports, stale rate-limit counters. |
| `purge-analytics` | `27 3 * * *` (daily 03:27) | 2:27 pm | 1:27 pm | `private.purge_analytics()`: view counters after 25 months, idle view rate limits, check-in records 25 months after the event. |
| `purge-operational-data` | `37 3 * * *` (daily 03:37) | 2:37 pm | 1:37 pm | `private.purge_operational_data()`: expired unconfirmed guest free orders, idle platform counters, old refusal counts, old outbox jobs, idle per-client counters, account invites 90 days after they were accepted, revoked or expired, early refunds and refund status marks after 35 days, checkout attempts after 2 days, resolved payment exceptions after 2 years (open ones never). |
| `purge-account-deletions` | `47 3 * * *` (daily 03:47) | 2:47 pm | 1:47 pm | `private.purge_account_deletions()`: the account deletion log (an account id and a time) after 35 days, and the outbox jobs of the notes that confirm a deletion after 7 days (sent or not, with any address still on them). Added to the list by `20270101000200_retention_jobs_account_deletions.sql`, after `20270101000000_account_deletion.sql` made the function; with account deletion switched off it deletes nothing. |
| `purge-event-media` | `57 3 * * *` (daily 03:57) | 2:57 pm | 1:57 pm | `private.purge_event_media()`: every event chat (members, messages, removal markers) 90 days after its event ends, removal markers after 2 days, the chat moderation log after 2 years. Added to the list by `20270107000100_retention_jobs_event_media.sql`, after `20270107000000_event_chat.sql` made the function; with event chat switched off there's nothing to delete. |

Daily is what the Privacy Policy's periods need (conversations 12 months
after their last message, reports 2 years after they're resolved): each run
deletes whatever is past its period that day, so nothing is kept more than a
day over. The five are ten minutes apart so they don't run at once.

- **It needs Supabase Cron.** On a database without `pg_cron` (the tests'
  PGlite, CI's Postgres, a project where Integrations → Cron hasn't been
  enabled) the migration schedules nothing and doesn't fail. Enable Cron,
  then run the file again.
- **Is it scheduled?** `select private.retention_jobs_scheduled();` answers
  `true` when every job is in `cron.job`, active, on its schedule and with its
  command (`false` without `pg_cron`).
- **A job made by hand under another name** that calls the same function is
  left alone. It only runs the same purge a second time (the purges are
  idempotent); remove it with `select cron.unschedule(<jobid>);`.
- **The jobs run as the role that scheduled them** (`cron.job.username`),
  which must be able to run the purges: the role the migration is run as.

#### The check on them (hourly, from the payouts cron)

Nothing outside the database sees a `pg_cron` job that is gone or failing,
so `GET /api/cron/payouts`, once its own work is done and recorded, looks at
`cron.job` and `cron.job_run_details` (`watchRetentionJobs`,
`lib/server/retention-jobs.ts`) and raises one ops notice, "Data retention
jobs need a look" (`lib/server/ops-notice.ts`: a log line each time, a Sentry
issue and an email to `OPS_ALERT_EMAIL` at most once a day), naming each job
that is:

- **not scheduled**, **switched off** (`active = false`), or **scheduled with
  another schedule or command** than the repo's;
- **overdue**: no `succeeded` run that ended within twice its interval (48
  hours for a daily job). A job that has never succeeded is overdue only once
  the check has seen it scheduled for that long
  (`private.retention_job_watch` records when it first saw each job, since
  `pg_cron` doesn't record when a job was made), so a job scheduled a minute
  ago isn't reported.

The fix for all but a failing job is to run the migration file again. For a
failing one, read `return_message` in `cron.job_run_details`.

The check reads only (but for its own `retention_job_watch` rows), takes at
most 3 seconds, and can't fail or delay the payouts run: an error in it is
logged by its code and the run answers as usual. It does nothing where
`pg_cron`'s tables don't exist or the server's database role can't read them
(`cron.job` shows a role only its own jobs, so the role the server connects
as must be the one that scheduled them, as it is today).

#### Other jobs (scheduled by hand, optional)

These are in the database, not the repo: `docs/supabase-setup.md` has the
commands. Nothing runs until each one is scheduled.

| Job | Schedule (UTC) | Melbourne, AEDT | Melbourne, AEST | What it does |
| --- | --- | --- | --- | --- |
| `email-outbox-retry` (Hobby) | `*/5 * * * *` | every 5 min | every 5 min | Calls `GET /api/cron/email-outbox` through `pg_net`, so failed emails are retried within minutes instead of a day: `docs/supabase-setup.md` §3, "The 5-minute runner on Hobby". |
| `refresh-trending` (optional) | `*/15 * * * *` | every 15 min | every 15 min | `private.refresh_trending()`, only if you chose to run it from the database (below). |

## Running the Vercel jobs more often

### Option 1: Vercel Pro (in place)

The site is on Pro and `vercel.json` has the sub-daily schedules above. A
schedule change needs a redeploy; check the new schedules under Settings →
Cron Jobs after it. Don't deploy them to a Hobby project: Hobby refuses
deployments with crons more often than daily.

### Option 2: stay on Hobby, schedule from Supabase

- **Payouts: call the endpoint with `pg_net`**, as for the email outbox
  (below), with the route `/api/cron/payouts` and the same Vault secret, for
  example every hour (`30 * * * *`), so a retry doesn't wait a day. The job is
  safe to call as often as you like: with nothing due it is one indexed claim,
  and two runs at once never send an order twice.
- **Trending: call the function directly.** Already described in
  `docs/supabase-setup.md` §3:
  `select cron.schedule('refresh-trending', '*/15 * * * *', $$select private.refresh_trending()$$);`
  No HTTP and no secret: it only reads and rewrites the snapshot.
  Concurrent refreshes are serialised by an advisory lock, so the daily
  Vercel run overlapping it does no harm.
- **Email outbox: call the endpoint with `pg_net`.** The sending happens in
  the app (SMTP), so the database has to call the route, with the same
  `CRON_SECRET`. The runbook is `docs/supabase-setup.md` §3, "The 5-minute
  runner on Hobby": job `email-outbox-retry` every 5 minutes, the secret and
  the route's URL in Supabase Vault (never in the job's command text, which
  `cron.job` stores in plain text), the checks that `anon` and
  `authenticated` can't read `pg_net`'s tables, how to pause, rotate and
  remove it. `pg_net` is asynchronous: the job only queues the request, and
  the outcome is in `net._http_response` (kept briefly) or Vercel's function
  logs. Whether it's working shows in `GET /api/admin/emails/health`
  (`lastCronRun`, `totals.overdue`; same section, "Is it working?"). The
  SQL hasn't been run against a Supabase project from this repo: try it on
  the test project first.

### Trade-offs

| | Vercel Pro | Supabase Cron + `pg_net` / direct SQL |
| --- | --- | --- |
| Cost | Pro's per-member monthly fee. Needed anyway once tickets are sold (Hobby is non-commercial). | Nothing extra on the existing Supabase plan. |
| Moving parts | One place (`vercel.json`), versioned with the code, deployed with it. | Schedules live in the database, outside the repo: they have to be recreated by hand for every project (test and live) and documented. |
| Secret | Vercel injects `CRON_SECRET`. | A second copy of `CRON_SECRET` in Supabase Vault, to rotate together with Vercel's. |
| Visibility | Vercel's Cron Jobs page and function logs. | `cron.job_run_details` only says the request was queued; the outcome is in `net._http_response` (kept briefly) or Vercel's logs. |
| Failure modes | Vercel's own. | A wrong URL or secret fails quietly (401 in a table nobody reads). A slow drain can hit `pg_net`'s timeout (the route may still finish). |
| Trending direct SQL | n/a | Simplest of all, no HTTP; uses database CPU every 15 minutes (small at launch volumes). |

Running both at once is safe: the outbox hands out jobs under leases, so two
drains never send the same job concurrently (delivery is at-least-once
either way), and trending refreshes are serialised. When moving to Pro,
unschedule the Supabase jobs that duplicate it
(`select cron.unschedule('email-outbox-retry');`,
`select cron.unschedule('refresh-trending');`) so there's one source of
truth.
