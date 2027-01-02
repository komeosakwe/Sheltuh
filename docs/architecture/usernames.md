[Architecture index](README.md)

## Usernames

An optional `@username` a member sets in settings (owner decisions, 19 Nov
2026; `lib/username.ts`, `lib/server/username-input.ts`,
`lib/server/handlers/usernames.ts`,
`supabase/migrations/20261201000100_member_usernames.sql`). Called
`username` in code and "Username" in the UI (the `*_handle` columns are
organisers' and members' socials).

- **Rules** (`parseUsername`, shared by the API and the settings form): 3–20
  of a–z 0–9 `_` `.`; starts and ends with a letter, digit or `_`; no `..`;
  at least one letter; at most 4 digits; no claim words (`CLAIM_WORDS` and
  `makesAClaim`, `lib/lookalikes.ts`, shared with organisers' own words) as
  words, nor a claim or staff word (`STAFF_WORDS`: admin, administrator,
  moderator, support, official, helpdesk, security, staff, verified,
  sheltuh) run together at either end ("verifiedmia", "adminsupport",
  "support.team"; inside a longer word is fine: "badminton", and so,
  accepted, is the odd innocent prefix: "staffordshire" is refused); no
  "sheltuh" or "sheltueh" anywhere in the key; none of `RESERVED_USERNAMES`
  (every top-level page and API segment, and Sheltüh's own roles and
  mailboxes). The reserved and claim checks also try the name with leading
  and trailing digits, dots and underscores dropped ("2admin", "support_1",
  "verified1"), and these brand checks (not uniqueness) read 5/3/4/7 as
  s/e/a/t (`brandKey`: "5upport", "shel7uh"; and whole claim words too,
  "mia_v3rified_au", folded on the username path only, so organisers' own
  words keep their rule). The API also refuses anything
  that reads as a web address (`containsLink`, plus any part after a dot
  that's a TLD from `lib/contact-detail.ts`'s list or .ee/.gy: "mia.com",
  "www.mia", "is.gd", "mia.co.uk"). Input is normalised first: NFKC,
  trimmed, one leading `@` dropped, lower case ("@Latte" is `latte`). The
  database's floor is `member_username_ok` (the structural part, and the
  Sheltüh brand check), checked by a trigger on any name new to the row.
- **One name per lookalike key.** `member_username_key`: `.` and `_` dropped,
  then i/1 → l, 0 → o, rn → m (the ASCII part of `skeleton()`;
  `usernameKey` in `lib/username.ts` is the same, pinned by
  `tests/server/usernames.test.ts`). "1atte", "lat.te", "la_tte" and
  "latte" are one name. Live names and holds share the table's primary key,
  so the key decides every race.
- **Optional, from settings only.** Suggestions (`suggestUsername`) come from
  the display name only, never the email: accents dropped, every run of
  anything else one `_` ("Mia T." → `mia_t`, "Zoë" → `zoe`; nothing for an
  emoji-only name).
- **Changes.** At most one per 30 days, counted from the latest claim. The
  exception is a typo window: within 24 hours of a member's first ever claim
  they may change it any number of times. A re-spelling of the same key
  ("lat.te" for "latte") is a change. Clearing (`DELETE /me/username`)
  never resets the clock; an admin removal restarts it and closes the typo
  window, so the member waits 30 days for another. `GET /me` sends
  `usernameChangeableAt` while a change has to wait; a refused change is a
  429 `username_change_too_soon` with `changeableAt` and Retry-After.
- **Holds.** Every released name (changed, cleared, removed by an admin, or
  its account deleted: the FK's `on delete set null`) is held for 30 days
  from everyone, its previous owner included, typo-window changes included.
  A held name gets exactly the same 409 `username_taken` and the same
  `available: false` as a live one. A live name never passes straight to
  another account (the hold trigger refuses it).
- **Who sees it.** The member (`GET /me`), and, exactly where their
  `profileId` is sent: their member profile for those allowed to open it
  (`member_profile_visible`: verified, with a profile, neither suspended,
  no block either way, the profile visible) and their entry on Who's Going
  lists (only when the profile is visible; blocked and suspended members
  aren't listed at all). Never for a hidden profile: a stable username would
  link a hidden member across events, which the per-event `attendeeId`
  exists to prevent. Admins see it with the profile. It's never in a URL,
  no endpoint looks a member up by username, and none resolves one.
- **Lookups.** `PUT /me/username` and `POST /me/username/check` share one
  allowance per member, taken before the lookup (30 per 10 minutes, 100 per
  24 hours; 429). `PUT` also takes one of its own (`username_changes`, 10
  per 24 hours; 429) before the claim, which bounds how many names one
  account can put on hold from its typo window. The check is a POST so the name stays out of URLs and
  access logs; the API never logs a name.
- **Races** (`claim_member_username`). Locks in one order: the account
  (`auth.users`, key share, so a deletion, which locks it first and then
  cascades, waits rather than deadlocks), the profile (admin removal only:
  the account is locked before it), the member's clock row (one member's
  saves run one at a time), then the name rows in key order (two members
  swapping names: both `taken`, no deadlock). `purge_social_data` deletes
  clock rows before name rows for the same reason. Locking `auth.users`
  rows needs the UPDATE privilege on it for the app's database role
  (`docs/DEPLOYMENT.md`, migration 59). The new name is inserted with `on
  conflict (username_key) do update … where` it's an expired hold, so
  concurrent claims of one name (or its lookalikes) leave exactly one
  winner; a failed claim's release of the old name rolls back with it.
- **Suspension.** A suspended member can't claim (403) or check (403), and
  can always clear. Their username, like their profile, is shown nowhere
  while suspended.
- **Moderation.** A profile report copies the username with the rest
  (`user_reports.reported_username`), so a quick change afterwards doesn't
  lose the evidence; the report screen shows that copy and the member's
  current username. Admins remove a username like a bio
  (`POST /admin/profiles/{profileId}/remove-content {fields: ["username"]}`):
  held, logged in `profile_moderation_log` (never the name), clock
  restarted. A member without a profile has no admin route: see
  `docs/supabase-setup.md`, "Release a username".
- **Retention.** The username lives as long as the account (deleting the
  Who's Going profile leaves it); deleting the account turns it into a
  30-day hold and deletes the clock. `purge_social_data` deletes holds once
  they've run out, and clock rows that never completed a claim. A completed
  claim's clock row (two timestamps) is kept for the account's life, so the
  typo window is only ever the first claim's.

**Privacy Policy wording needed before go-live** (owner to approve): that a
member can choose a username, shown to other signed-in members on their
member profile and next to their name on Who's Going while their profile is
visible; that a changed, cleared or removed username, and the username of a
deleted account, is kept for 30 days (held so nobody else can take it at
once); that a report about a member's profile keeps a copy of their username
with the rest of the reported content; and that Sheltüh staff may remove a
username and keep a record of the removal (not the name) for up to 2 years.

### Accepted risks (usernames)

- **Squatting.** One verified account holds one name at a time, but the
  typo window lets an account, once in its life, release (and so hold for
  30 days) up to 18 names. Every save takes one of 10 `username_changes` a
  day, a save refused as taken included, and that day's window starts at the
  first save, which can be before the first claim; so the typo window can
  span two windows: 8 changes, then 10 more after the reset. Without an early
  refusal the cap is 9. After that it's one change per 30 days, so one more
  hold a month.
  Many verified accounts can still claim many names. Reserved, claim and
  staff words cover Sheltüh's own; anything else is first come, with admin
  removal (and freeing a hold early, `docs/supabase-setup.md`) as the
  control.
- **Enumeration, limited.** Whether a name is taken can be probed (that's
  what the check is for): 30 per 10 minutes and 100 a day per verified
  member, and the answer never says whose it is or whether it's held.
- **Lookalikes beyond the key.** The uniqueness key folds only i/1/l, 0/o,
  rn/m, dots and underscores; "vv" for "w", or "m4ya" for "maya", are
  different names (the 5/3/4/7 folds apply to the brand, claim and reserved
  checks only).

