[Architecture index](README.md)

## Onboarding emails

Three account emails, built in
`lib/server/onboarding-email.ts`: a **member welcome** (once the account's email
is confirmed), an **organiser welcome** (when an organiser is created: the
"application received" wording while it's pending, the "you're approved"
wording once approved) and an organiser's **next steps** (one hour after
approval). Each is sent at most once per account, ever.

- **Queueing** (`20261111000700_onboarding_emails.sql`). Member welcomes are
  queued by the cron route, which calls `private.queue_member_welcomes(50)`
  before it drains (a confirmed account is a state in Supabase Auth, not an
  event we see): confirmed, not banned or deleted, with an address, no
  `member_welcome` record, oldest first, at most 300 a day platform-wide.
  Organiser emails are queued by deferred constraint triggers on
  `public.organisers` (like the review emails', so they fire only if the
  transaction commits): an insert with an owner (an application, an invite or
  an organiser link) queues `organiser_welcome` now, and `organiser_next_steps`
  an hour later when it is inserted approved; an update of `status` to
  `approved` queues `organiser_next_steps` an hour later. The trigger catches
  its own errors (a warning with the organiser id and SQLSTATE), so it never
  fails the organiser's change. An organiser with no owner is never emailed.
- **Once ever.** `private.onboarding_emails (user_id, kind)` is unique and the
  outbox job hangs off it (`email_outbox.onboarding_id`, unique): a
  resubmitted application, a second approval, a rejected-then-reinstated
  organiser, repeated or concurrent cron runs and a purge of sent jobs can't
  produce a second one. It is keyed on its own column, not `organiser_id` or
  `event_id`, whose unique indexes the review emails share and whose
  `drop_review_email` trigger deletes jobs by.
- **Backfill.** The migration inserts records (no jobs) for every account with
  a confirmed email and every organiser with an owner (and `organiser_next_steps`
  for approved ones), so deploying sends nothing about existing accounts.
- **Sending** (`deliverOnboardingEmail`, `lib/server/email-outbox.ts`). Decided
  at send time: the account must still be confirmed, not banned or deleted,
  with a plain address, else the job is skipped (recorded as failed, never
  retried, not logged as an error). An organiser's welcome is skipped if the
  organiser was rejected meanwhile, and picks its variant from the status then
  (approved before the welcome went out: the approved wording only); the next
  steps ("Before you publish") are skipped unless the organiser is still
  approved, and once they've published an event. The recipient is always the account's own address from Supabase Auth, never the organiser's
  public `contact_email`. Logs carry the job id only. After a response that
  queued one (apply, invite accept, admin approval, organiser link join) the
  app drains due `onboarding` jobs (`sendOnboardingEmailsSoon`); the next steps
  and member welcomes go out with the cron route. The organiser emails also
  share a platform allowance of 200 a day (see the limits below).
- **Draining.** `lease_outbox_jobs` without a kind leases only an allowlist of
  the original kinds, so an `onboarding` job is leased only when asked for by
  name; the app's drain asks last, after tickets, waitlist, follower and admin
  emails, so a burst of welcomes never delays a ticket. During a deploy window
  the cron tolerates `undefined_function` from `queue_member_welcomes` (it
  warns once and carries on). Any other error from it (a timeout, an account
  deleted while it ran) is logged as a fixed message with the SQLSTATE only
  and the run goes on to drain the outbox: a failure to queue welcomes never
  stops a ticket email.
- **Spam Act 2003 (Cth).** These are account emails: they confirm something the
  recipient just did (created an account, applied to be an organiser, was
  approved) and tell them how to use the service. They carry no promotion and
  no offer, so they aren't commercial electronic messages needing consent and
  an unsubscribe link; the footer says why they were sent
  (`emailFooterText`). Anything promotional added later (a re-engagement
  nudge, a newsletter) must not go through this path without consent and an
  unsubscribe.

### Accepted limits (onboarding emails)

- The member candidate query is a scan of `auth.users` against the records'
  unique index once per cron run (Supabase's table can't be indexed by us): fine
  at MVP size; watch it as accounts grow into the hundreds of thousands.
- A person who is both a member and an organiser gets both welcomes (a member
  welcome when they confirm, an organiser welcome when they apply).
- Two platform caps, both from `take_platform_rate_limit`: member welcomes are
  limited when they're queued (300 a day, bucket `onboarding_emails_daily`;
  past it the rest wait, oldest first, for the next window), and organiser
  emails (welcome and next steps) when they're sent (200 a day, bucket
  `onboarding_organiser_emails_daily`, taken just before the send). A job over
  the organiser cap isn't dropped: it's put back an hour without using one of
  its six attempts, and tries again. Each attempt that reaches the send takes a
  hit, so a send that fails and is retried takes two.
- An organiser welcome queued for an account whose email isn't confirmed when it
  is sent is skipped, not held (applying doesn't itself require a verified email; with Supabase's "Confirm email" setting on, as `docs/supabase-setup.md` asks, an account can't sign in before confirming).
- A job being sent when the process dies is sent again (at-least-once, as
  elsewhere), so a very rare second copy is possible.

