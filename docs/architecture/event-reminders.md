[Architecture index](README.md)

## Event reminders

One email to each ticket holder the day before an event, or the morning of it
(owner request, Nov 2026;
`supabase/migrations/20261118000000_event_reminders.sql`,
`lib/server/event-reminder-email.ts`, `deliverEventReminder` in
`lib/server/email-outbox.ts`, `queueEventReminders` in
`lib/server/handlers/email-outbox.ts`). It reuses the SMTP email outbox: a new
job kind `event_reminder`, one job per recipient, no new cron route.

- **Who.** The buyer of a `paid` order of a published, Sheltüh-ticketed event
  of an approved organiser. A partly refunded order stays `paid` and is
  reminded; pending, failed, refunded and oversold orders are not; free
  member orders and confirmed guest orders are paid orders and are included;
  an unconfirmed guest order is not. External-ticket events have no orders,
  so none. One reminder per person per event: the recipient is identified by
  `private.email_recipient_hash` (SHA-256 of `private.email_key`: lower-cased,
  no `+tag`, Gmail dots folded), and of a person's orders the oldest is used
  (its ticket page is the button's link).
- **When.** `private.queue_event_reminders(p_limit, p_now, p_from_hour)` runs
  at the start of every run of the email cron route (like
  `queue_member_welcomes`). An event is eligible once it starts more than 3
  hours from now and before the end of tomorrow **in its own time zone**
  (`events.time_zone`): the end of tomorrow is local midnight of the day
  after, converted back to an instant, so it is exact across daylight-saving
  changes (a 25- or 23-hour day) and for zones like Perth (UTC+8, no
  daylight saving) and Lord Howe (UTC+10:30/+11, a 30-minute change). A 50
  hour bound on `starts_at` lets `events_status_starts_idx` prune the scan.
  An order must be at least 6 hours old (the ticket email isn't followed by a
  reminder minutes later); a buyer who comes later is reminded in a later run
  if their order is 6 hours old while the event is still more than 3 hours
  away, otherwise gets none. `p_from_hour` (`Deps.eventReminderFromHour`:
  `EVENT_REMINDER_FROM_HOUR`, default 8) holds events that are *tomorrow*
  (not today) until the event's local clock reaches that hour. With the
  5-minute runner (`vercel.json`, Pro), the reminder for a Friday-night event
  goes out from 8 am on Thursday in the event's own zone, never just after
  midnight (owner decision, Nov 2026: a morning reminder the day before). An
  event that is already today never waits: an order that turns 6 hours old
  after local midnight for an event that morning can still be reminded in the
  night (rare; docs/schedules.md).
- **Once.** `private.event_reminders (event_id, recipient_hash)` is unique and
  the outbox job hangs off it (`email_outbox.reminder_id`, unique); the row
  and its job are inserted by one statement, under a transaction-level advisory
  lock (a run that finds another in progress queues nothing). Parallel cron
  runs, repeated runs and a purge of sent jobs (90 days) cannot produce a
  second reminder; the records are deleted 12 months after the event ended
  (`purge_operational_data`).
- **Sending.** `lease_outbox_jobs` is unchanged: without a kind it leases only
  the original allowlist, so an older release never takes an `event_reminder`
  job. The drain order is ops alerts, the original kinds, the admin kinds,
  onboarding, then `event_reminder` and `holder_message`, and last
  `host_sale` (at most 20 a run). The two before it are within a shared
  sub-budget: of a run's `maxJobs` (100) they may take at most 60% (60)
  between them (`BULK_SHARE_OF_DRAIN`), so a day-before burst can never take a
  run's whole budget from ticket, waitlist, review or onboarding emails, which
  are leased first. A drain for one named kind (a message's own send) is not
  cut. At send time the data is read
  again and the job is skipped (recorded as failed, never retried, logged at
  info) if the person has no paid order for the event any more, the event was
  unpublished, has started, or moved further than 50 hours off, the organiser
  isn't approved, or the address isn't a plain one. If only the order the
  reminder was queued for was refunded, the person's oldest other paid order
  for the event (same recipient hash) is used instead, for the address and the
  ticket page: a holder who still has tickets is not left without a reminder.
  The event title, venue and address in the email are cleaned
  first (`subjectLine`: control, invisible and bidi characters become a space,
  so line breaks go too). The platform sends at most 800 reminders a day
  (bucket `event_reminders_daily`): past it a job is put back an hour without
  using an attempt. Logs carry the job id only.
- **The email.** Subject "Today: {title}" or "Tomorrow: {title}" (decided at
  send time from the event's own calendar day), on the shared layout
  (Latte's 1120 "Reminder (day before)" frame): the compact ticket card, the
  event's date and time in its zone with Google / Apple / Outlook calendar
  links, the venue and address with "Get directions", an "Open your ticket"
  button (the order's ticket page), "Need a hand?", and a footer saying why
  the reader got it ("You're getting this email because you have tickets for
  this event."). It no longer names or links the organiser. Sent with
  `Auto-Submitted: auto-generated`, no `List-Unsubscribe` and no unsubscribe
  link.
- **Spam Act 2003 (Cth).** A reminder about tickets the reader bought is
  service information, not a commercial electronic message: it carries no
  promotion and no offer. It is sent once per event with no opt-out; the
  footer says why. Anything promotional must not go through this path.
- **Deploy.** The cron tolerates `undefined_function` from
  `queue_event_reminders` (a deploy window with the new code on the old
  schema): it warns once and carries on. Any other error is logged as a fixed
  message with the SQLSTATE only and never stops a ticket email.

