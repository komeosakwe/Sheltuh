[Architecture index](README.md)

## Following organisers

Members follow organisers (owner request, 21 Oct 2026;
`lib/server/handlers/follows.ts`, `lib/server/follower-email.ts`,
`supabase/migrations/20261024000200_organiser_follows.sql`, `lib/api/follows.ts`).

- **Following** (`POST /organisers/{id}/follow {notifyNewEvents?}`):
  signed-in members with a verified email, approved organisers only (404),
  not their own (400). `notifyNewEvents` must be a boolean if sent (null or
  anything else is a 400); a new follow's emails are off unless it's `true`.
  Idempotent (201 new, 200 again; sending `notifyNewEvents` again changes
  it, leaving it out keeps the choice). At most 500 follows per account (409)
  and 60 new follows an hour (429). `DELETE` unfollows (204, idempotent,
  whatever the organiser's state). Keyed on the account, like favourites.
- **Who sees what.** Nobody sees who follows whom. The public profile shows
  `followerCount` only from 10 (`FOLLOWER_COUNT_THRESHOLD`; null below, as
  Who's Going hides small counts); the organiser's analytics overview shows
  the exact `followerCount`.
- **The home's "From organisers you follow"**: `GET /me/following/events` (published, upcoming events of
  followed approved organisers, soonest first, paginated, public event
  shape); `GET /me/following` lists the organisers (taken-down ones drop out;
  the follow is kept), and `GET /me/following/ids` just their ids (`{organiserIds}`,
  newest follow first, at most 500; what `GET /favourites/ids` is for hearts,
  for Follow buttons).
- **New-event emails.** Off unless the member ticks them: beside Follow on
  the event page, or in the "Following" panel once they follow on the
  organiser's profile (where Follow itself never asks for them). Sent only
  to an account whose email Supabase Auth has confirmed
  (`email_confirmed_at`: checked when queueing and again when sending). When an event is
  published for the first time (an approval, an organiser's own publish, an
  admin's create or edit, any path: a deferred constraint trigger,
  `notify_followers`), each follower
  with emails on gets one `organiser_new_events` outbox job, at most one per
  organiser per 24 hours: a follower with an email already waiting gets the
  new event in it, and one emailed in the last 24 hours gets the next 24
  hours after it. The email ("New from {organiser}", Brand Direction One) is
  built when it's sent, listing every event announced since their last that's
  still published and upcoming (at most 6, then "and N more"); none left, it's
  skipped. Publishing an event again (after an unpublish) emails nobody.
  At most 500 queued a day platform-wide (shared SMTP quota). Sent straight
  after the publishing response (`sendPublishEmailsSoon`, sharing the 30-second
  budget with the waitlist's; after an organiser's own publish,
  `sendSelfPublishEmailsSoon`, sharing it with the admins' `event_published`
  email) and by the outbox cron.
- **Unsubscribing.** Every email has its own link,
  `/following/unsubscribe#token=…` (a page that POSTs the fragment's token on a
  button press, `POST /follows/unsubscribe`), also sent as `List-Unsubscribe`.
  It turns that organiser's emails off and keeps the follow. Only the token's
  SHA-256 hash is stored; links work for 90 days (Spam Act 2003: at least 30),
  or until unfollowing.
- **Retention.** Follows go with the account or the organiser; tokens with the
  follow or after 90 days; queued emails with the follow.

**Privacy Policy wording needed before go-live** (owner to approve):

- That members can follow organisers; that organisers see only how many
  people follow them (the public sees the number from 10), never who.
- That followers who choose to are emailed when an organiser they follow
  publishes new events (at most one email a day per organiser), and every
  email has a link to stop them.

### Accepted risks (follows)

- **Counts can be inflated** with verified throwaway accounts (60 an hour
  each). It's a display number only; nothing is paid on it.
- **Not everyone is told** past 500 emails a day platform-wide; the rest see
  the event in their home's "From organisers you follow". A skipped email (event unpublished first)
  still counts as that day's email.
- **One-click unsubscribe (RFC 8058)** isn't offered (the link is a page);
  Gmail and Yahoo require it only from 5,000 messages a day.
- **Concurrency** (the cap, two publishes at once) is enforced in the
  database (advisory locks per account and per organiser, the unique active
  job per follow); run the suite on a real Postgres before go-live.

