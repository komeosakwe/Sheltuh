[Architecture index](README.md)

## Who's Going

A member is shown as going to an event only when all of these hold:

- They're signed in, and Supabase Auth has confirmed their email
  (`Caller.emailVerified`, from `email_confirmed_at`; `requireVerifiedCaller`
  returns 403 otherwise).
- They hold a ticket for the event (`private.member_held_tickets`): a `paid`
  order for the event (free tickets are A$0 paid orders) has a `buyer_email`
  equal, ignoring case, to that verified email, and they haven't sent all of
  its tickets to someone who accepted them; or they accepted a ticket someone
  sent them (by their account; see "Ticket transfers"). Guest checkout has
  no account, so the email is the only link between a bought ticket and a
  member. Giving away the last ticket for an event removes their opt-in.
- They've created a profile (display name plus an 18+ confirmation) that
  isn't suspended.
- They opted in for that event. It's off by default.

Who sees what:

- The public sees only a count (`{count, closed, countHidden}`), and not even
  that below 3 people: `count` is then 0 with `countHidden: true`, so 0, 1
  and 2 look the same. The feed (`GET /events`) carries the same count as an
  item's `goingCount`, only from 3 and only while open (absent otherwise), up
  to the feed's CDN window (about 3 minutes) behind.
- Verified members with a profile that isn't suspended see display names,
  paginated (at most 50 a page), with an opaque per-event `attendeeId`, and,
  only for a member who made their member profile visible, its `profileId`
  and photo thumbnail (`hasAvatar`, `avatarThumbUrl`; see "Member profiles").
  Never an email, user id or ticket type. The list is rate-limited per
  member (30 requests per 10 minutes, then 429).
- Suspended members (`private.social_suspensions`) are left out of every
  count and list, can't see names, and can't create, rename or recreate a
  profile. Deleting their profile doesn't lift the suspension.
- Responses about the caller (`/going/me`, `/going/attendees`,
  `/profiles/me`) are sent `cache-control: private, no-store`, and so is
  every error response from any route (`lib/server/route.ts`).
- Retention: opt-ins are deleted 30 days after the event ends
  (`purge_social_data`, run daily by Supabase Cron).
- Once the event ends, or `whos_going_enabled` is off, it's `closed`: the
  count is 0, the list is empty, and new opt-ins are refused. An external
  event's Who's Going is always closed (its tickets aren't ours, so nobody
  can show they hold one).
- Opting out (`DELETE …/going/me`) and deleting the profile always work,
  whatever state the event is in, and need no verified email.

An external-ticket event has a smaller, separate signal: see "Going on
external events" under "External ticketing". It shares only the threshold.

### Straight after buying

The order's page offers it too (`components/whos-going/BookedGoing.tsx`,
state in `useBookedGoing.ts`): "Who’s going", straight
after the ticket (beside it from 768), so it's what the share prompt closes
on. The same endpoints and rules as the event page, no others. With a profile
it's one tap; without one, a display name (starting from the order's buyer
name), the 18+ box (never ticked) and the button; signed out, "Sign in to show
you’re going". Nobody is added without pressing the button. Someone already on
the list is told so just after buying, and sees nothing on later visits.

- **Hidden** when it can't work: `going` is `closed`, `/going/me` says neither
  `going` nor `eligible` (another email, not verified, suspended), the event is
  external, ended or unlisted, or any of those lookups fails. The share and the
  ticket never wait for it. The faces are extra: refused or rate-limited, it
  goes without them.
- **Signing in** comes back with `/checkout/success?going=1`; the order id
  stays in the tab (`lib/ticket-transfer-return.ts`, as for sending a ticket),
  never in `next`. The page then drops `going` from the address, so a reload
  starts at the ticket. If they came back with another email than the order's
  (`lib/order-account.ts`, by what the page already shows) and that account
  isn't eligible, it says which email it needs, with Switch account. Only
  then: an ordinary visit, a suspended member or a failed lookup shows nothing.
  In a tab that kept no order (the link opened in a new one), it says to open
  the ticket from its email or My tickets.
- **Its token** is the account's the page shows (`useAccountToken`), and it's
  "on the list" only once the `PUT`'s answer says `going`.
- **A guest needs an account** with the buying email: a profile and an opt-in
  belong to a member, so there's no way to add an order without one.

Tests: `tests/BookedGoing.test.tsx`, `e2e/easier-going-opt-in.spec.ts`.

### The organiser's setting

`events.whos_going_enabled` is no longer admin-only (Dec 2026,
`20261219000200_event_whos_going_setting.sql`). The organiser's "Show Who's
Going" (`PUT /api/events/{id}/whos-going {shown}`,
`lib/server/handlers/whos-going-setting.ts`, `private.set_event_whos_going`)
turns it off, or on again, for their own Sheltüh-ticketed event, at any
status; it's saved at once (not part of the edit form) and returns
`{eventId, shown, locked, updatedAt}` (the change moves `updatedAt`, so the
editor's next `expectedUpdatedAt` is that). `whos_going_locked` is an
admin's switch-off (`docs/supabase-setup.md`): turning it on is then 409
`code: "whos_going_locked"` ("Sheltüh turned this off for this event.
Contact support."); check `events_whos_going_locked_off` means locked is
always off. The migration locked every event an admin had switched off. An
external event is 409 `code: "external"`. Organiser share lock, then the
event (for no key update); asking for the current value is `unchanged`
(nothing written); then the account's allowance (30 an hour) and the
event's (10 a day), taken last; the change is logged `edited` by the
organiser's account (`changes.whosGoing`, old and new booleans). Opt-ins
are kept while it's off, so turning it on restores them.
`EventRecord.whosGoingShown` / `whosGoingLocked` are on the organiser's and
admins' records. `PublicEvent.whosGoingShown` (Dec 2026, additive) is the
same switch on every public event payload, the feed and every other list
and the single event (`toPublicEvent`: `whos_going_enabled`, so false too
while locked); never the lock or why. Always sent; absent (older payloads)
means shown. The web's cards leave their going row ("Who’s going?", a count)
out when it's false, as for ended and external events
(`lib/event-card.ts` `cardHasGoingRow`). The Expo app (`mobile/`) reads the
same payload and doesn't use it yet: its cards can read it the same way.

### Interested (going without a ticket)

Dec 2026: the app's "Are you going too?" sheet had "I'm going" for external
events (`external-going`) and Who's Going for ticket holders (`going`), and
nothing for a fan without a ticket on a Sheltüh-ticketed event. This is the
"Going on external events" design applied to them
(`20261231000000_event_interest.sql`, `lib/server/handlers/interest.ts`,
client in `lib/api/going.ts`).

- **What it is.** A signed-in member with a verified email taps "I'm going"
  (and taps again to undo). Count only: no names, faces, messages, profiles
  or ticket check, and a tap never puts anyone on the Who's Going list or in
  its `count`. No response says who tapped, and the count moves on its own
  (never in step with the names list; see "Counted separately"), but a
  small total can still be narrowed down by someone who knows who might
  have tapped: see "Accepted risks (interested)".
- **When.** The event must be published, Sheltüh-ticketed and not ended.
  Undo always works (an unpublished or ended event too). Not tied to the
  organiser's "Show Who's Going" switch: that hides names, and this has
  none.
- **Counted separately.** A ticket holder may tap it too (the API doesn't
  look up tickets for it). `interestedCount` is every live tap, with no
  exclusion, so a member on Who's Going who also tapped is in both `count`
  and `interestedCount`, and the two must never be added together. (Dec
  2026 security review: it used to leave out members counted on Who's
  Going, so when one of them left Who's Going `count` fell by one and
  `interestedCount` rose by one at the same moment, which named their tap to
  anyone watching the list.) Suspension, Who's Going being switched off and
  leaving Who's Going change `count` only.
- **Never a ranking signal.** `interestedCount` is shown on the event page
  only. It isn't part of trending (`trending.ts`), the feed's `goingCount`
  (`public-events.ts`) or any ordering, and mustn't become one: a tap needs
  no ticket. `INTERESTED_COUNT` in `going.ts` says so.
- **Data.** `private.event_interest` (see the tables above), changed only
  through `set_event_interest` and `unset_event_interest`; the caller's
  state read through `event_interest_state`; the count by `GET
  /events/{id}/going` in its one statement (`INTERESTED_COUNT`, a correlated
  count on the primary key's leading `event_id`). Deleted with the event or the account (on
  delete cascade) and by `purge_social_data` 30 days after the event ends.
- **API.**
  - `GET /events/{id}/going` adds `interestedCount: number | null`: every
    live tap (a person on Who's Going may be in it too), null below
    `GOING_COUNT_THRESHOLD` (3, the same rule as `count` and the feed's
    `goingCount`, applied by `shownCount`), and null for an external or
    ended event. It is independent of `closed`. `GET
    /events/{id}/external-going` never carries it.
  - `GET`, `PUT` and `DELETE /events/{id}/interested/me` return
    `{interested, open}` (`MyEventInterest`), `private, no-store`.
    `interested` is the caller's tap (always false once `open` is false);
    `open` is "Sheltüh-ticketed and not ended".
  - PUT: 401 signed out, 403 unverified email, 404 not published (or a
    malformed id), 409 `code: "external"` (use `external-going`) or `code:
    "ended"`, 429 over 30 an hour. Idempotent: a second PUT is 200 with the
    same body.
  - DELETE: 401 signed out, 404 malformed id, 429; otherwise 200 whatever
    the event's state (unpublished: `{interested: false, open: false}`).
    Idempotent. No verified email needed.
  - GET: 401 signed out, 404 not published.
  - PUT and DELETE share a limit of 30 an hour per member (bucket
    `event_interest`, separate from `external_going`).
- **On the website** (Dec 2026, `components/WhosGoing.tsx`). On a
  Sheltüh-ticketed event, a signed-in member whose verified email holds no
  ticket sees the same "I'm going" toggle as an external event's
  (`components/ExternalGoing.tsx`, sharing its `GoingToggle`), with a "Get
  a ticket" link beside it. Ticket holders keep Who's Going's own "Add
  yourself". Signed out: "Sign in to say you're going" with the same link
  `ExternalGoing` uses; unverified email: the same message to verify
  first. The button shows only while `GET /interested/me` says `open`, so
  an external or ended event, a failed request, or a server before the
  migration shows no button and no error. `interestedCount` is shown from
  three, as "N people said they're going", apart from Who's Going's count.
- **For the app.** On a Sheltüh-ticketed event: a ticket holder uses Who's
  Going (`PUT /going/me`); anyone else uses `PUT /interested/me`. Show the
  two numbers separately, each only when shown (null or hidden below 3):
  `count` as the ticket holders on Who's Going, `interestedCount` as the
  people who said they're going. Never add them (a person can be in both)
  or show a difference between them.
- **Deploy order.** Migration first. Until it's applied (`eventInterestReady`,
  `lib/server/schema-ready.ts`), interest reads as closed and has no count
  (`interestedCount` null; `GET` and `DELETE /interested/me`
  `{interested: false, open: false}`), and `PUT` answers 503
  `event_interest_unavailable`.
- **Privacy Policy wording needed before go-live** (owner/legal), as for
  external events: tapping "I'm going" records the member's account against
  the event and shows other people only a total, from three, never their
  name. The policy shouldn't promise more than that: a small total can
  still let someone who knows the member guess they tapped (see "Accepted
  risks (interested)"). The tap is deleted when the member undoes it,
  deletes their account, or 30 days after the event ends.

### Accepted risks (interested)

- **The threshold can be pushed over with your own taps.** The under-3 rule
  hides 0, 1 and 2 from the public, but anyone with two verified accounts
  can tap from both: once the total shows, it minus their own two is how
  many others tapped (1, or more). The same holds for Who's Going's
  `count` with tickets, and for external-going. Accepted: it reveals a
  number, never who, and a verified email per account plus the 30-an-hour
  limit make it slow to repeat across events. Don't count on the threshold
  alone to hide a single tap.
- **The count is live.** A watcher who polls the count while someone they
  know taps or undoes can link the change to them. Accepted for a count
  with no names; it's why the count is never tied to the names list (see
  "Counted separately").

