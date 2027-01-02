[Architecture index](README.md)

## Publishing events

Approved organisers publish their own events straight away (owner
decision, 27 Oct 2026; `supabase/migrations/20261111000000_event_publish_now.sql`,
`lib/server/handlers/event-publish.ts`). The person check is on the
organiser: every organiser is checked by an admin before they can publish
(the application review, see "Organiser profiles"). Their events are checked
after the fact, and a few kinds go to the review queue first.

- **The status flow.**
  - An organiser's draft (or rejected) event: `POST /events/{id}/publish`
    → `published`, or → `pending_review` when an exception below applies
    (the response's `status` says which). It needs a confirmed venue
    location first (409 `location_required`; see "Venue location"), a
    profile picture (below), and, unless it has been published before,
    what a listing needs (400 `listing_incomplete`; see "Listing
    requirements").
  - `POST /events/{id}/submit` (always → `pending_review`) is kept for the
    previous editor and the deploy window, unchanged apart from
    `location_required`, the profile picture and what a listing needs (see
    "Not built yet").
  - Admins: `pending_review` → `published` (approve) or `rejected`;
    `published` → draft (unpublish, with an optional reason); an admin's
    create or edit can publish directly ("Admin authoring"); a takedown
    unpublishes the organiser's published events and rejects those waiting
    ("Organiser profiles").
- **A profile picture first** (owner decision, 21 Dec 2026;
  `lib/server/logo-refusal.ts`). An organiser's publish or submit of a
  draft or rejected event needs their logo (`private.organiser_logos`, the
  "Logo" of "Organiser profiles"; the UI calls it their profile picture):
  400 `code: "logo_required"`, `fieldErrors.logo` "Add a profile picture
  before publishing.", nothing written. Checked in the handlers, after who
  may and whose event (401, 403, 404 as before) and before the database
  call, so **no migration**: nothing already live is touched. Only a draft
  or rejected event is refused, so a repeat publish of a live event is
  still the idempotent 200 and one waiting for review still gets its 409.
  **Nobody gets round it** (owner, 25 Dec 2026): for an approved organiser
  without one every dashboard page is the picture field (`PictureRequired`,
  from `OrganiserShell`) but the door scanner and the Profile page
  (`pathNeedsPicture`). It's the dashboard's rule, not the API's: their live
  events, tickets and door carry on. A page already open stays open if the
  picture is removed meanwhile, so in the editor the picture is
  added in place, never on another page (the editor has no autosave, so
  leaving would lose an unsaved event): Check it has a Profile picture row
  to fix and the picture field (`OrganiserLogoField`) under the list, and
  Publish… says so before asking the API, with the field moved under its
  refusal. A picture added there clears the refusal and the row (the steps mark it done), and
  updates the page's organiser (`announceOrganiserChange`, so
  `organiserHasLogo` follows). A new organiser joining with
  a link adds one before the dashboard opens; an applicant is told on the
  form and adds it once approved (the logo upload is for approved
  organisers only). **Admins are exempt**: admin authoring (a
  platform-managed organiser has no owner, so no way to add a logo) and an
  admin's approval of an event waiting for review (submitted before the
  rule, or before the organiser removed their logo) are their own judgement.
  An admin who also runs an organiser publishes its events through the
  organiser routes, so the rule applies to them there. Read outside the
  publish's transaction: a logo removed from another tab in between doesn't
  stop that one publish (no invariant depends on it).
- **Logged as `approved`, by the organiser.** A publish that goes live is
  `transition_event` → `published` with action `approved` and the
  organiser's own account as the actor: not a new action. So everything that
  reads "approved before" treats it as an admin's approval: the ticketing
  freeze (`edit_event_draft`, `admin_edit_event`), the seat-map freeze,
  `ticketingLocked` (and the dashboard's "Unpublished" state), trending's
  6-hour rule and "just announced", and analytics' `everPublished`. The
  organiser's view of the log shows the entry as theirs (it's their
  account), not "Sheltüh team". Admin reads tell the two apart by comparing
  the latest approval's actor with the organiser's owner:
  `AdminEventRecord.publishedAt` and `publishedBy` (`"organiser"` or
  `"sheltuh"`), on published events only.
- **What sends it to review instead** (→ `pending_review`, logged
  `submitted`; the review email's trigger queues the admins' email, as for a
  submit). Any one of these, the caps checked last, after the checks that
  write nothing
  (`not_found` → 404; `already_published` → the API's idempotent 200;
  `in_review`, `ended`, `payouts_required`, `location_required` and `stale`
  → 409):
  1. the organiser's events are reviewed (`organisers.event_review_required`,
     an admin's switch, below);
  2. it's rejected now, or an admin's latest decision about it (the latest
     `approved` / `rejected` / `unpublished` entry) is `rejected` or
     `unpublished`: a republish after an admin removed it is an admin's call;
  3. it has a seat map (seated on-sales stay a human decision until hold
     protection exists: "Not built yet");
  4. its ticket link is on a site that isn't a known ticketing site
     (`p_force_review`, set by the API when `ticketProviderName` is null:
     anything not in `KNOWN_TICKETING_HOSTS`; see "External ticketing");
  5. **the organiser's first paid event sold on Sheltüh** (owner decision,
     27 Oct 2026; `20261111000200_first_paid_event_review.sql`): the event
     has a Sheltüh ticket type priced above 0 (`ticketing_mode` `sheltuh`),
     and the organiser has no event that is paid on Sheltüh whose latest
     admin decision (its newest `approved` / `rejected` / `unpublished`
     entry) is an `approved` logged by someone other than the organiser's
     owner. In words: "has had a paid Sheltüh event approved by Sheltüh
     before, and not since taken down". An admin's approval or publish
     counts; the organiser's own publishes never do; an approved event that
     has since ended still counts; one Sheltüh later unpublished, rejected
     or took down doesn't. Free events and events whose tickets are sold
     elsewhere always publish at once (Sheltüh takes no money for them).
     Read with the organiser's events (`events_organiser_created_idx`), their
     ticket types (primary key) and each one's latest decision
     (`event_moderation_log_event_idx`); no lock is needed: a concurrent
     admin approval not yet seen only sends this one to review;
  6. the caps: 10 self-publishes per account per 24 hours (`event_publishes`
     in `private.rate_limits`), then 100 per 24 hours platform-wide
     (`event_self_publishes_daily` in `private.platform_rate_limits`).
     Taken last, the account's first, so an event that goes to review
     anyway takes no slot and an account's refusal takes no platform slot.
     Over either, the event goes to review: a publish is never refused for
     the caps.

  Events with a clip are **not** sent to review (owner decision B-D1).
- **Why it went to review** (`PublishEventResponse.reviewReason`, only when
  this call sent it there): the first rule above that applied, as
  `publish_event` returns it (`submitted:<reason>`): `review_required` (1),
  `removed_before` (2), `seated` (3), `unknown_ticket_site` (4),
  `first_paid_event` (5), `daily_limit` (6). Absent when it went live or was
  already published; an unknown value from a newer database is dropped
  (`parsePublishResult`), so clients show a general message.
- **The review switch**
  (`POST /admin/organisers/{id}/event-review {required, reason}`,
  `private.set_event_review_required`): an admin turns
  review of one organiser's events on or off, with a reason (1–500
  characters), any organiser status. Logged on the organiser's log as a
  `profile_edit` by the admin (`changed_fields.event_review_required`, `"on"`
  / `"off"`); setting what's already set changes and logs nothing.
  `eventReviewRequired` is on `AdminOrganiserRecord` and on the organiser's
  own `OrganiserRecord` (`GET /organisers/me`), so the editor can say a
  publish will go to review.
- **Unpublishing** (`POST /admin/events/{id}/unpublish {reason?,
  reviewFuture?}`): back to draft, nothing deleted. The optional reason
  (1–500 characters, cleaned like a message; absent, null or blank: none)
  is logged with the `unpublished` entry and stored as the event's
  `rejectionReason`, which the organiser sees. Publishing it again goes to
  review (rule 2). `reviewFuture: true` also turns on the organiser's review
  switch (below), so the same content posted as a new event goes to review
  too: `private.admin_unpublish_event` locks the organiser, then unpublishes
  the event and calls `set_event_review_required` (logged as the admin's
  `profile_edit`, reason `Event unpublished: <reason>` or a fixed one), in
  one transaction; an event no longer published is a 409 with neither
  done. No email to the organiser yet ("Not built yet").
- **Checking after the fact.** Admins get an `event_published` email per
  self-published event ("Admin review emails");
  `GET /admin/events?status=published&recent=1` lists events that went live (their
  latest approval, by an admin or the organiser) in the last 14 days, newest
  first, ended ones included unless `upcoming=1` (the email links to the
  admin UI's "Recently published" view, `/admin/events?status=published&view=recent`);
  and `GET /admin/summary`'s `eventsPublishedByOrganisers {count,
  windowHours: 72}` counts events still published whose latest approval in
  the last 72 hours was the organiser's own. Both are served by the partial
  index `event_moderation_log_approved_idx`.
- **After the response** (`Deps.defer`, the route's `maxDuration` 60 s):
  live, the followers' emails (`notify_followers`, first publish only, as
  any publish) then the admins' `event_published` email, sharing one 30-second
  budget (`sendSelfPublishEmailsSoon`); to review, the review email
  (`sendReviewEmailsSoon`). Whatever doesn't fit waits for the outbox cron.
- **Locks.** `publish_event` share-locks the organiser, then locks the event
  (for no key update), as `submit_event`, an admin's approval and
  `suspend_organiser` (organiser, then events) do, so none of them can
  deadlock with it, and a takedown, a payouts change or the review switch
  either waits for the publish or is seen by it. Then the rate-limit rows,
  then (`queue_review_email`) the per-event advisory lock and the email
  limits. The API passes the ticket link it judged; a different stored link
  is `stale` (409 `event_changed`), closing the gap between the API's check
  and the write.
- **The route's module stays light**: `event-publish.ts` doesn't import
  `lib/server/event-input.ts` or `handlers/events.ts` (the 290 kB suburb
  table); `tests/server/event-publish.test.ts` checks the import graph.

### Accepted risks (publishing)

- **Anything an approved organiser publishes is live until an admin acts.**
  Misleading or offensive content, a wrong date or a bad ticket link on a
  known ticketing site goes live at once; the controls are the organiser
  check before they can publish, the admins' email, the "Recently
  published" view and count, unpublishing (with a reason, and optionally
  review of the organiser's next events), the per-organiser review switch
  and the takedown.
- **Paid events go live without a check once Sheltüh has approved one.**
  An organiser's first paid Sheltüh event is reviewed (rule 5), so a fake
  paid listing from a new organiser can't take money unchecked. After that,
  their paid events go live at once and destination charges pay the
  organiser at payment time, before any admin has looked; refunds with
  `reverse_transfer` can't recover money already paid out, and disputes are
  manual. With delayed payouts on (`DELAYED_PAYOUTS=1`, see "Delayed
  payouts") new orders are paid out 2 days after the event ends instead,
  which gives an admin the window to unpublish a fake event before any money
  moves (an unpublished event's orders are held); orders made before the
  switch, and while it is off, are still paid at payment time. The rule
  reads the current ticket prices, so an event that was free when Sheltüh
  approved it and was later made paid (by an admin's edit) counts as an
  approved paid event.
- **Recreating an unpublished event** gets around rule 2 (it's per event)
  unless the admin ticks "review their next events" (`reviewFuture`) or
  turns on the review switch. Trending waits 6 hours after the latest
  approval, so a self-published event isn't in the home's Popular right now before
  admins have had a chance to look.
- **Followers are emailed at once** (owner decision B-D4), before any admin
  has looked; an email sent can't be recalled. One per follower per
  organiser per 24 hours, as for any publish ("Following organisers").
- **After an unpublish, CDN windows still apply**: up to about 3 minutes
  for the feed, about a minute for the event's page, up to an hour for its
  image ("CDN windows").
- **The platform cap is shared.** Ten accounts at their own cap could use
  up the day's 100, after which everyone's publishes go to review (nothing
  is refused or lost; admins see them in the queue).
- **Admin emails are throttled** (10 a day per account, 100 a day
  platform-wide, at most one waiting per event); past that no email is
  queued, but the "Recently published" view and the summary count still show
  every event. One email per event will get noisy at scale; a daily digest
  is the next step.
- **Organisers still can't edit a published event** (owner decision B-D5):
  an admin edits it, or unpublishes it so the organiser can, and it then goes
  through review. The one exception: raising a general admission ticket
  type's total (owner-approved; "Releasing more tickets").
- **Concurrency** (the caps, a publish racing a takedown, the review switch
  or a payouts change) is enforced by row locks and rate-limit rows, but
  PGlite runs on one connection: run `tests/server` on a real Postgres
  (`TEST_DATABASE_URL`) before relying on it.

