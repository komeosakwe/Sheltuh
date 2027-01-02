[Architecture index](README.md)

## Live edits

An approved organiser changes some details of their own published event
while it's on sale, saved at once with no re-review (owner decision, 19 Dec
2026): `PATCH /api/events/{id}/live` (`lib/server/handlers/live-edit.ts`,
`updateLiveEvent`; client `updateLiveEvent` in `lib/api/events.ts`, body
`LiveEventUpdateInput`; `private.organiser_edit_live_event`,
`20261219000300_event_live_edit.sql`).

- **What can change.** `description`, `category`, `beforeYouGo`,
  `ticketNote`, `ageRestriction`, `sections`, `summary` and `accessDetails`
  (the last two since `20270105000000_event_listing_fields.sql`; never the
  postcode, part of the address), each optional (absent:
  kept; null clears the optional ones), checked exactly as the editor's save
  (`parseLiveEventEdit`, sections against the event's own ticketing). Never:
  dates, venue and location, ticket types and prices (beyond the existing
  release and lock routes), the seat map, ticketing mode and link, the
  refund policy, fee policy, title or photo. Any other field in the body is a
  400 naming it (`LIVE_EDIT_LOCKED`), and the database function raises on
  any other key, so nothing else can be written through it.
- **When.** The organiser is approved and owns it (403 / 404), its events
  aren't under review (`event_review_required`), and the event is
  published, not ended, and its latest approved / rejected / unpublished
  log entry is `approved` (the gate `publish_event` uses): 409 `code`
  `event_not_published` (a draft or rejected one is edited in the editor),
  `event_ended` or `review_required`, nothing written.
- **Concurrency.** `expectedUpdatedAt` is required (the
  `EventRecord.updatedAt` read). The function share-locks the organiser,
  then locks the event (for no key update), as `publish_event`, and
  compares `updated_at` to the millisecond: of two edits of one version only
  the first is saved; the second is 409 `code: "event_changed"`
  (`fieldErrors.expectedUpdatedAt`, the editor's conflict message), as is
  any edit after another write to the event (an admin's edit, a Who's Going
  change: `PUT …/whos-going` returns the new `updatedAt`). Note the
  editor's draft save uses `event_edit_conflict` for the same situation.
- **Age.** Only relaxed (or kept) while `event_has_payable_orders`: 409
  `age_restriction_tightened` (`fieldErrors.ageRestriction`), as the
  draft and admin edits.
- **Limits.** 60 edits an hour per account and 30 a day per event
  (`take_rate_limit` / `take_event_rate_limit` bucket `live_event_edits`,
  taken last, so refusals and no-ops use none): 429 `rate_limited` or
  `event_rate_limited` with `Retry-After`.
- **Log.** One `edited` entry by the organiser's own account with each
  changed field's old and new values (`changes`, as an admin's edit), except
  that a value whose JSON text is over 1024 bytes is logged as
  `{omitted: true, bytes, sha256}` (`private.live_edit_log_value`,
  `20261219000400_live_edit_log_digest.sql`; `LoggedValueDigest`,
  `isLoggedValueDigest` in `lib/api/types.ts`): a long description or
  sections, up to 30 times a day, would otherwise grow the log by megabytes,
  and the event holds the newest value anyway. Whether anything changed is
  judged on the whole values. An admin's edit still logs whole values. An
  edit that changes nothing is a 200 with nothing written. The status
  doesn't change, so no follower, waitlist or review email.
- **Checking after the fact.** `GET /admin/events?status=published&edited=1`
  ("Recently edited", `AdminEventRecord.organiserEditedAt`): published
  events whose organiser changed them in the last 14 days (live edits and
  Who's Going changes: `edited` entries by the owner's account), newest
  first, ended ones included unless `upcoming=1`; the event's log says what
  changed. Served by `event_moderation_log_edited_idx`.

