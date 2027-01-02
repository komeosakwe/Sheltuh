[Architecture index](README.md)

## Trending

The home page's Trending section (`lib/server/handlers/trending.ts`,
`supabase/migrations/20261023000000_trending.sql` and
`20261023000200_trending_distinct.sql`, `lib/api/trending.ts`).
Computed in the database into a snapshot, which the public endpoint serves.

**Sheltüh-ticketed first** (owner decision, December 2026). On the home page,
events ticketed through Sheltüh (not `external`) lead the carousel, both as
Popular right now and as its Coming up fallback; everything else keeps its
order (`sheltuhFirst`, `lib/home-sections.ts`). With a saved state, every one
of ours in that state leads, but at most two from elsewhere, so the carousel
still shows events near the visitor. The snapshot and the API order are
unchanged.

**Score** `S = R · P · B`, defined only in SQL (`private.trending_*`):

- **Daily utility**, per Melbourne day:
  `u = 6·ln(1+V) + 8F + 15G + 25Op + 10Of`. V: page views (`event_view_counts`,
  all sources), capped at 300 a day, and 0 on a day the view cap was reached
  (`event_view_cap_days`: a flood day counts no views at all). F: favourites
  added that day. G: Who's Going opt-ins that day, not counting suspended
  members. Op: `paid` orders with a price; Of: `paid` A$0 (free) orders.
  F, G, Op and Of are each capped at 50 a day. Pending, failed and refunded
  orders don't count.
- **People.** Each favourite, opt-in and order belongs to a person: a
  normalised email address (`private.email_key`: lower case, trimmed, no
  `+tag`, Gmail dots and googlemail.com folded) where there is one (the
  account's email for favourites and opt-ins, the buyer email for orders),
  else the account's user id. So a member's favourite and their guest
  checkout are one person. An order without a buyer email adds to the score
  but to nobody's count.
- **The organiser's own activity is left out**: favourites and opt-ins by
  the owner account, and anything by a person whose normalised email is the
  owner account's or the organiser's contact email (so `owner+promo@` and an
  account registered with the contact email don't count either). Activity
  from other accounts the organiser controls can't be told apart (see
  "Accepted risks").
- **Decay**: `R_raw = Σ u · 0.5^(age/3)` over the last 14 Melbourne days
  (age 0 is today, 13 the oldest): a 3-day half-life.
- **Shrinkage**: `R = (n·R_raw + 2·median) / (n + 2)`, where n is the
  number of distinct people who engaged (below) and the median is over the
  eligible events' `R_raw`. An event few people engaged with is pulled
  towards the typical score, so 3 lucky favourites don't top the list.
- **Start proximity** P: 1 when the event starts within 7 days (or has
  started), falling linearly to 0.3 at 60 days.
- **Admin boost** B: 0.5 to 2, default 1.

**Eligible**: published; organiser approved; not ended; starts within 60
days; its latest approval at least 6 hours old (time for a second look, and
a re-approved event waits again; an organiser's own publish is an approval
too, so a self-published event waits 6 hours: see "Publishing events"); not excluded by an admin; and at least 3
**different people** who engaged in the window (favourite, opt-in, or a
paid order, free ones included), after the exclusions (manager decision,
21 Oct 2026). One person favouriting, opting in and buying tickets is still
one person, so nobody can make an event trend alone. Views aren't
engagement (anyone can send them without an account). At most 2 events per
organiser (their best two), then the top 24. Ties (equal score): sooner
start, then id. Days are Melbourne days (`at time zone
'Australia/Melbourne'`), so the window's midnight follows daylight saving.
External events are eligible like any other (they gain only views and
favourites).

**Refresh**: Vercel Cron's email outbox run (`GET /api/cron/email-outbox`, after its drain; `GET /api/cron/trending` still works when called, but the payouts job took its `vercel.json` slot) (`CRON_SECRET`, through
`lib/server/cron-auth.ts`) calls `private.refresh_trending()`. The project is
on Vercel Pro and `vercel.json` runs the email run every 5 minutes, so the
snapshot is refreshed every 5 minutes. The read-time checks below keep the
public list correct whatever the snapshot's age.

**Public read** (`GET /api/events/trending`): the snapshot in rank order,
re-checked at read time (published, not ended, organiser approved, not
excluded), so an unpublished, ended, taken-down or excluded event drops out
straight away. With fewer than 3 left, `items` is `[]` (the home hides the
section). Each item is `{event, label, goingCount?}`, `event` in the feed's
public shape, and the label is:

- `going`, with `goingCount`, when Who's Going is open (enabled, not ended,
  Sheltüh-ticketed: never an external event) and at least 5 members are
  going (`TRENDING_GOING_THRESHOLD`; suspended members aren't counted, as
  on the event page);
- else `just-announced` when the event was first approved within 72 hours;
- else `popular`.

It never carries a score, rank number, view count or favourite count. It's
not personalised, so the CDN caches it (`public, max-age=0, s-maxage=300,
stale-while-revalidate=600`); error responses stay `private, no-store`.

**Curation** (`PUT /api/admin/events/{id}/curation {boost, excluded,
reason}`, admin, any status): `set_event_curation` stores it in
`private.event_curation` and logs `curated` with the admin, the reason and
the old and new values. A boost applies at the next refresh; an exclusion
hides the event from the public list at once. `curated` entries are
editorial: they're left out of the event's `moderationLog` (which the
organiser sees), and admins read them, newest 20, from
`GET /api/admin/events/{id}/curation`.

**Privacy.** Favourites are an aggregate input only (owner decision, 21 Oct
2026): the refresh counts them per event and day, inside the database,
and keeps only the final score. No favourite count, per event or per
person, is stored, shown or exported, to anyone (the snapshot holds rank,
event, score and time; admins see no breakdown). The public label shows a
going count only at 5 or more, above the event page's own threshold of 3.

**Privacy Policy wording needed before go-live** (owner to approve):

- That the events a member saves (favourites), whether they've said they're
  going (Who's Going), and ticket orders are used, combined and counted
  together with other members' activity, to rank events in a "Trending"
  list; that this ranking never shows who did what or how many people saved
  an event; and that page views are counted without cookies or any
  identifier.
- That organisers' own activity on their events is excluded, and that
  Sheltüh staff can boost or remove events from Trending at their
  discretion (editorial curation), so the list isn't purely algorithmic.

### Accepted risks (trending)

- **Gaming with fake accounts.** Favourites need only a signed-in account
  (no verified email), and views need nothing. A ring of accounts can lift
  an event. Bounded, not prevented: views are logarithmic and capped at 300
  a day (and a flood day counts none), each other signal is capped at 50 a
  day, the score decays in days, shrinkage damps small numbers, at most 2
  events per organiser rank, and admins can exclude an event at once.
  Orders cost money (or a confirmed free booking under the free-ticket
  caps). Counting distinct people makes one account (or one address, with
  its `+tag` and Gmail-dot variants) count once, but three throwaway
  accounts or addresses on different domains are still three people. The
  owner exclusion only covers the organiser's own account and contact
  email (normalised).
- **Staleness.** On Hobby, scores change once a day; read-time checks still
  drop events that end, are unpublished, are taken down or are excluded,
  and labels (going count, just announced) are worked out at read time.
- **CDN window.** A change can take up to 5 minutes (plus the
  stale-while-revalidate window) to show to visitors.
- **Concurrency** of two refreshes is serialised by an advisory lock; the
  tests run refreshes sequentially (PGlite has one connection), so run the
  suite on a real Postgres before go-live.

