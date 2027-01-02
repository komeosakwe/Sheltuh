[Architecture index](README.md)

## Waitlist

People can join the waitlist of a sold-out event and are emailed when
tickets free up (`lib/server/handlers/waitlist.ts`,
`lib/server/waitlist-email.ts`,
`supabase/migrations/20261024000000_waitlist.sql`, `lib/api/waitlist.ts`;
UI states in `docs/design/brand-direction-one.md` §6.11).

- **Sold-out data.** Public event payloads (the feed, `slug`, favourites,
  organiser profiles, trending) carry, per ticket type, `soldOut` and
  `remaining` only when 10 or fewer are unsold (`REMAINING_SHOWN_AT_MOST`; 0
  when sold out), so an exact large stock (and, through it, sales) is never
  shown; and the event's `soldOut`: every ticket type sold out (false with
  no ticket types, and always for an external event). What's left is
  `quantity_available − quantity_sold`, less the people in other checkouts'
  live general admission holds (`ticket_left` in the event select; never
  below 0), so a tier can show 0 left without being `soldOut`, which stays
  sold-based ("General admission holds"). With more than 10 unsold,
  `remaining` is sent only as 0 (all of them held), never as what's free
  beside the holds. `quantityAvailable` is still the
  capacity. Organiser and admin
  records are unchanged. The server computes no "from" price; the browser's
  `lib/pricing.ts` must skip sold-out tiers.
- **Who can join.** Only a published, Sheltüh-ticketed event that hasn't
  ended and is sold out (every ticket type): an event that isn't published
  is a 404 (as everywhere); external, ended or not sold out is a 409. No
  per-tier waitlist.
- **Joining.** One entry per person per event, the person being the
  normalised address (`private.email_key`, as for free tickets). A
  signed-in member with a verified email who leaves `email` out, or sends
  that address (ignoring case), is on the list at once (201, or 200
  `alreadyJoined`), with no email. Anyone else (a guest, another address, an
  unverified account) gets `202 {status: "confirmation_sent",
  expiresInHours: 24}` and a link, `/waitlist/confirm#token=…`: the token is
  in the fragment and the page POSTs it on a button press
  (`POST /api/waitlist/confirm`), as for free tickets, so a mail scanner
  can't join anyone. Only the token's SHA-256 hash is stored. An entry made
  this way never gets a `user_id`, so nobody can see or leave someone else's
  entry from their account.
- **No enumeration.** A guest gets the same 202 whether the address is new,
  already on the list (no email sent: they have one) or over its hourly cap
  (no email sent). Refusals about the event (404, 409) don't depend on the
  address.
- **Caps** (`WAITLIST_LIMITS`): 3 confirmation links per address per hour
  (any event, normalised); 30 an hour and 200 per 24 hours platform-wide
  (503 for everyone, checked before anything about the address and taken
  only for a link that's about to be sent). The link is emailed straight
  after the response (`Deps.defer`), so the 202 never waits on SMTP; one
  that can't be sent is dropped (it doesn't use the address's cap) and
  logged, with no address. Guest joins are also capped per visitor, 15 an
  hour and 65 per 24 hours (429 with `Retry-After`), so one visitor can't
  use up everyone's. Members joining with their own verified email
  send nothing and aren't capped.
- **Status and leaving.** `GET …/waitlist/status` (signed in): on the list by
  account, or by exactly their verified email, ignoring case (a guest link
  they confirmed counts); never by the normalised key, which folds `+tags`
  and Gmail dots, so `fan+x@…` can't see or leave `fan@…`'s entry.
  `DELETE …/waitlist` (signed in) leaves, idempotently, whatever the
  event's state. Every notification email has its own leave link,
  `/waitlist/leave#token=…` (a page that POSTs the token,
  `POST /api/waitlist/leave`), also sent as `List-Unsubscribe`; it works
  until the entry is deleted, and answers with the event's title only while
  it's published. Leaving sets `unsubscribed_at`; a queued email
  to someone who has left isn't sent. Joining again puts them at the back.
- **Notification** (`private.notify_waitlist`): run at commit by deferred
  constraint triggers whenever a transaction leaves an event with more
  tickets than before (a full refund in Stripe releasing inventory, an admin
  raising capacity or adding a ticket type on a published event, an event
  published again with tickets left, e.g. after the organiser raised
  capacity on a draft), whichever path did it. It queues
  `waitlist_available` outbox jobs: up to 3 people per ticket left, at most
  100 per event within a 12-hour window, each person at most once per 12
  hours (people told in the window count towards the target, so repeated
  calls, several triggers in one transaction and redelivered webhooks queue
  nothing more), people never told first and then in join order, skipping
  anyone with a paid order for the event (normalised address) and anyone
  whose email is still waiting, and at most 500 a day platform-wide (they
  share the mail quota). An expired or abandoned checkout frees nothing:
  pending orders hold no tickets. Routes that can free tickets (the Stripe
  webhook after a full refund, an admin's event edit, an approval) send the
  queued emails straight after the response (`sendWaitlistEmailsSoon`, up to
  100, 30 seconds; `maxDuration = 60` on those routes); the cron route sends
  the rest and retries failures like ticket emails.
- **The email** ("Tickets are available again", `buildWaitlistAvailableEmail`):
  the event, when and where, a "Buy tickets" link to
  `/events/{slug}#tickets`, that it's first come, first served and nothing is
  held, why they're getting it, and the leave link. Brand Direction One
  colours (black on white, Signal Orange only as the button, with
  black text). The subject (here and on the confirmation email) has control,
  invisible and text-direction characters of the title replaced by a space
  (`subjectLine`, `lib/server/email.ts`: every email's subject goes through
  it, the ticket, free-confirmation and follower emails' too, and
  `mailOptions` applies it again before sending). Rebuilt at send time; skipped (not retried) if the person has
  left, the event is no longer open, or it has sold out again since.
  Transactional (about one event the person asked to hear about), with a
  functional unsubscribe (Spam Act 2003).
- **Privacy.** Waitlist addresses are personal data. Organisers never see
  them: their event analytics show only `waitlistCount` (people on the list
  now). Admins see no waitlist emails at `/admin/emails` (ticket emails
  only). Logs name a job by id only. Retention (`purge_social_data`, daily):
  entries 30 days after the event ends, unconfirmed entries 8 days after
  their last link was requested, entries 30 days after their person left;
  an account's own entries go with the account. Every response is
  `private, no-store`.

**Privacy Policy wording needed before go-live** (owner to approve):

- That when someone joins an event's waitlist, Sheltüh keeps their email
  address (and, if signed in, links it to their account) to email them,
  about that event only, if tickets become available; that guests confirm
  by email first; and that every such email has a link to leave the
  waitlist.
- That the organiser sees only how many people are on the waitlist, never
  who, and that waitlist details are deleted 30 days after the event ends
  (sooner if the person leaves the waitlist or never confirms).
- That joining doesn't reserve a ticket: tickets that come up are first
  come, first served, and not everyone on the waitlist is emailed at once.

### Accepted risks (waitlist)

- **Not everyone is told.** At most 3 people per ticket freed (100 per
  window per event, 500 a day platform-wide) are emailed, so a long list
  hears in turns, and if nobody buys, nobody else is told until more tickets
  free up or the 12-hour window passes and another freeing happens. A ticket
  freed with no further change never re-runs the round on its own (there's
  no periodic sweep).
- **No reservation.** The email is a heads-up; someone not on the list can
  buy the freed ticket first. The email says so.
- **Delay on Hobby.** Emails the after-response run doesn't send within 30
  seconds wait for the cron, which is daily on Vercel's Hobby plan unless
  the Supabase 5-minute runner is set up (every 5 minutes on Pro). A burst
  of 100 is normally sent in that time.
- **Cooldown without an email.** A queued email that's skipped (sold out
  again, or the event closed) still counts as the person's notification for
  the 12-hour window.
- **Mail quota.** Waitlist confirmations (200 a day) and notifications (500
  a day) share the Workspace SMTP quota (about 2,000 a day) with ticket
  emails and free-ticket links (400 a day). Move to a transactional email
  provider before volume approaches it.
- **Timing.** The link is emailed after the response, so no answer waits on
  SMTP. A guest's 202 for an address already on the list, or over its cap,
  can still come back a few milliseconds faster (less database work); as
  for free tickets, telling them apart needs many repeated timing
  measurements. A link that can't be sent is no longer a 503: the guest
  sees the usual 202 and no email arrives.
- **The count.** An organiser sees the exact number on the list, so with a
  tiny list they could correlate a change with someone they know. It's a
  count only, with no identity.
- **Concurrency** is enforced in the database (an advisory lock per event for
  rounds, per address for guest links, the unique `(event, person)` key);
  the race tests run only on a real Postgres (`TEST_DATABASE_URL`).

