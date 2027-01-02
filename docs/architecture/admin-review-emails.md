[Architecture index](README.md)

## Admin review emails

Admins get an email when something is waiting for their review, and when
an approved organiser's event went live without one
(`supabase/migrations/20261107000000_admin_review_emails.sql`,
`20261111000000_event_publish_now.sql`,
`lib/server/admin-review-email.ts`, `lib/server/email-outbox.ts`):

- **When.** An organiser's event goes to review (draft or rejected →
  `pending_review`: a submit, a publish sent to review, a resubmission):
  "Event submitted for review" (or "Event resubmitted for review" after a
  rejection or an unpublish), with the title, the
  organiser's name, when it starts (in the event's zone) and a link to
  `/admin/events?status=pending_review`. Someone applies to be an organiser,
  or resubmits a rejected application (→ `pending`): "Organiser application
  to review", with the name and a link to `/admin/organisers`. Subjects and
  inbox previews are fixed text: the organiser's title and name appear only
  in the body, under "As submitted by the organiser:", so they can't be used
  to phish admins from our own signed address. Nothing else: no
  description, contact details, venue address or buyer data; no remote
  images (the only image is the inline wordmark), no tracking. An approved organiser's event goes live on their own publish
  (`event_published`, queued by `private.publish_event`; see "Publishing
  events"): "Event published by an organiser", "It went live without review.
  Check it, and unpublish it if it shouldn't be on Sheltüh.", the same
  fields plus where its tickets are ("on Sheltüh", or "sold on {host}" for
  an external link: the host as the browser shows it, never the organiser's
  wording), and a link to the "Recently published" view
  (`/admin/events?status=published&view=recent`). An organiser link
  that makes (or approves) an organiser queues `organiser_joined`
  ("Organiser joined with a link", the name and a link to
  `/admin/organisers?status=approved`; see "Organiser links"). Saving a draft, an
  approved organiser's profile edit, and
  anything an admin creates (admin-authored events are published directly,
  platform-managed organisers are approved, and so is an organiser created by
  an accepted invite, see "Account invites") send nothing.
- **Reliable.** Deferred constraint triggers on `events` and `organisers`
  queue an `event_review` / `organiser_review` outbox job in the same
  transaction as the status change, whichever path made it, and only if it
  commits; `publish_event` queues `event_published` in its own transaction.
  The submit, publish, apply and resubmit routes then send it straight after
  the response (`Deps.defer`); the outbox cron retries it like any other job.
  As for every kind, the job holds no address or content: both are read when
  it's sent.
- **Recipients.** `ADMIN_NOTIFY_EMAILS` (optional, server-only,
  comma-separated plain addresses, at most 20; invalid entries are ignored
  and counted in one log line, never named) when it has any valid address;
  otherwise every admin account (`app_metadata.role = 'admin'`) with a
  confirmed email that isn't banned or deleted, read from `auth.users` at
  send time. `ADMIN_NOTIFY_EMAILS` should be an inbox only admins read, and
  offboarding an admin includes taking their address out of it. One email per
  recipient. `private.email_job_recipients` records (by the address's
  SHA-256, never the address) who already has a job's email, so a retry after
  a partial failure only reaches the ones it missed. All of a job's sends
  share one 2-minute lease, so before each send the worker stops (to retry
  later) once less than a minute of it is left: a slow SMTP server can't
  outlive the lease and have another worker send it again. With no recipient at
  all, the job is skipped (recorded `failed`) and the server logs it once,
  without addresses.
- **Throttle.** At most one review email waiting per event and per
  application (unique partial indexes; another submission while one waits
  adds nothing); the next one no sooner than an hour after the last was sent
  (queued for then, not dropped: on the Hobby plan's daily cron it may wait
  for the next run); at most 10 a day per account (the organiser's owner or
  the applicant; `review_emails` in `private.rate_limits`, taken first, so a
  refusal there takes no platform slot) and at most 100 a day platform-wide
  (`admin_review_emails_daily`). `event_published` emails follow the same
  rules in buckets of their own (`published_emails`,
  `admin_published_emails_daily`), so publishes never use up the review
  emails an event sent to review by the caps needs, and share the
  one-waiting-per-event index with `event_review`. Beyond either nothing is
  queued, and the queue, the "Recently published" view and the admin home's
  counts still show everything. The
  per-account limit stops one organiser creating and submitting draft after
  draft from using up the platform's day. An organiser
  can only resubmit after an admin rejects, so a submit/reject loop is paced
  by the admins anyway.
- **Stale.** A job still waiting when its event or application leaves review
  (an admin got there first) is deleted in that transaction; one a worker is
  already sending checks the status and sends nothing if it has been
  reviewed. Likewise a waiting `event_published` job is deleted when its
  event leaves `published` (trigger `events_published_email_drop`: an admin
  unpublished it first, or a takedown), and one being sent is skipped.
- **Deploy order.** The worker leases with `private.lease_outbox_jobs`
  (from the migration above). If the code deploys before the migration is
  applied, it falls back to `private.claim_email_outbox` on
  `undefined_function`, so the other kinds keep sending and review jobs wait
  (`docs/DEPLOYMENT.md`).
- **Leasing `event_published`.** Since `20261111000000_event_publish_now.sql`,
  `lease_outbox_jobs` without a kind leaves `event_published` jobs alone, as
  it does ops alerts, and `claim_email_outbox` never takes them. This app's
  drain (`drainEmailOutbox`, the cron's and the routes') asks for them by
  kind, last: ops alerts, then every other kind, then `event_published`. So
  during the deploy window the previous release's cron can't lease one and
  fail it as an unknown job; it waits for this release. `organiser_joined`
  (`20261111000500_organiser_invite_links.sql`) works the same way, drained
  after `event_published`.
- **Not in `/admin/emails`.** That list and the home page's failed and
  retrying counts are ticket emails only (jobs with an order); review emails
  are internal and never resent by hand.

