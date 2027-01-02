[Architecture index](README.md)

## Admin authoring

Admins create events themselves, for any organiser
(`lib/server/handlers/admin-authoring.ts`,
`supabase/migrations/20261022000100_admin_event_authoring.sql`; UI at
`/admin/events/new` and `/admin/events/[eventId]/edit`, the organiser's
`EventEditor` with `mode="admin"`).

- **Platform-managed organisers** (`POST /admin/organisers`): no owner
  account, approved straight away with the admin as reviewer. The fields and
  rules are an organiser application's (same parser); the contact email
  should be a Sheltüh alias (`docs/supabase-setup.md`). Their profile is public
  like any approved organiser's. Nobody can edit them through the API yet.
- **What they can't do.** No paid Sheltüh tickets: only free ones, or
  external ticketing. Enforced by the database whatever the code does: a
  ticket type with a price (`ticket_types_platform_free_only`), an order with
  a price (`orders_platform_free_only`), a Stripe account or payouts
  (`organisers_platform_no_payouts`), moving an event with paid ticket types
  to such an organiser or removing an organiser's owner while it has some
  (`events_platform_free_only`, `organisers_platform_free_only`). The API
  refuses first: 400 with `fieldErrors.ticketTypes` on admin create and edit,
  and checkout is a 409 for a paid line. Check-in is by admins only, there
  being no owner to sign in (see "Check-in"); the admin editor
  (`AdminEditEvent`) links such an event, when Sheltüh-ticketed, to its door
  check-in, `/dashboard/{eventId}/check-in`. Paid ticket types stored before
  the migration (dev seed data) are left, but checkout refuses them and they
  can't be saved again with a price; `npm run seed-dev-data` now skips the
  paid sample events.
- **Creating** (`POST /admin/events`): the organiser's event body and rules
  (`parseEventInput`, external ticketing included), plus `organiserId` (any
  approved organiser) and optional `publish`. Logged `created` by the admin;
  `publish: true` also publishes it in the same transaction through
  `transition_event` (`approved`, so its ticketing is then frozen for the
  organiser, as after a review). An organiser's own events list shows events
  an admin created for them, and they can edit them while they're drafts.
- **Editing** (`PATCH /admin/events/{id}`): the whole event, any status
  (published events change live), with `ticketingMode` required (as on
  `PATCH …/ticketing`) and `expectedUpdatedAt`, the `updatedAt` the admin
  loaded. Optimistic concurrency: the event row is locked and its
  `updated_at` compared to the millisecond; a different version (another
  admin, the organiser, a ticketing change) is a 409 with
  `fieldErrors.expectedUpdatedAt`, and nothing is saved. The editor then says
  so and offers to reload (discarding what was typed). Ticketing changes go
  through `admin_set_event_ticketing` (logged `ticketing_changed`, same
  `has_orders` rule; `PATCH …/ticketing` is unchanged and still works); a
  change of mode or link on an event approved before needs a `reason`
  (400 otherwise), like that endpoint. Every other changed field goes in one
  `edited` entry (`changes`: old and new values; dates as ISO instants with
  an offset, ticket types as the whole list before and after), with the
  optional `reason`. Removing a sold ticket type or cutting it below what's
  sold is a 409, as for organisers. `publish: true` publishes a draft,
  pending or rejected event in the same step (409 if the organiser isn't
  approved); unpublishing stays `POST …/unpublish`. The event's organiser
  can't be changed. Saving nothing new is a 200 with nothing logged.
- **Photos** (`PUT` / `DELETE /admin/events/{id}/image`): the organiser
  upload's rules (2 MB, JPEG/PNG/WebP sniffed from the bytes), any status,
  logged `edited` with `changes.image`. Any photo change (the organiser's
  too) bumps the event's `updatedAt` in the same transaction, so a PATCH made
  from a version loaded before it is stale (409): an admin can't publish a
  photo they haven't seen. The photo routes answer with the event, and the
  editor takes its next `expectedUpdatedAt` from that answer.
- **Extra event photos** (`POST /admin/events/{id}/photos?description=`,
  `DELETE …/photos/{photoId}`; `lib/server/handlers/event-extra-photos.ts`):
  an event has one main photo; admins can add up to 6 more, any event, any
  status, by the main photo's upload rules (errors under
  `fieldErrors.extraPhotos`), 409 past 6. The same image again adds nothing,
  so a retried upload is safe; with a different description it's a 409
  rather than quietly keeping the saved one. Logged `edited` with `changes.extraPhotos`,
  and a new version of the event, like any photo change. `extraPhotos` is on
  single-event reads only (the event page's `GET /events/slug/{slug}` and the
  admin's), never in lists. `GET /events/{id}/photos/{photoId}`
  (`handlers/event-extra-photo-view.ts`, apart from the admin code) serves one
  under the main photo's access rule and cache. The admin editor sends them
  one at a time after the event and its main photo are saved. If a photo or
  clip request then gets no answer (or a 5xx), the event may have a version
  the editor hasn't seen, so the next save reads it again first: with the same
  details it goes on from the photos (saving the details only if they were
  edited here), and with different ones it's refused as stale. The event page
  shows them under "More photos", leaving out any that don't load. No reordering, and organisers can't add
  their own yet. **Before the migration** no event has any: the event page,
  the lists, the admin editor and its saves answer as before, and only adding
  one is refused (503). `lib/server/event-extra-photos.ts` runs the read again
  without the photos, only for an undefined-table or -function error that the
  catalogue confirms; the answer isn't remembered, so the first read after
  the migration finds the table.
- **Photo focus and banner fit** (`PATCH /admin/events/{id}/image`,
  `PUT …/image?fx=&fy=`): see "Photo focus"; logged `edited` with
  `changes.imageFocus` (`{x, y}` or null, each side) and/or
  `changes.bannerFit` (`crop` / `whole`). On a published event only an admin
  can change either.
- **Audit.** `created`, `edited` and `ticketing_changed` entries carry the
  admin's user id, which admin routes show; the event's organiser sees the
  entries in their event's `moderationLog` with `by: "Sheltüh team"` instead
  (an admin's account id isn't theirs to know; the public never sees the
  log). `curated` entries (trending
  curation, see "Trending") are the exception: only admins see them.
- **Responses** are `AdminEventRecord`: an `EventRecord` plus
  `organiserPlatformManaged` and `curation: { boost, excluded }` (the
  event's trending curation from `private.event_curation`, by a primary-key
  join; boost 1 and not excluded when an admin never curated it), and, for
  a published event, `publishedAt` and `publishedBy` (its latest approval:
  `"organiser"` for the organiser's own publish, `"sheltuh"` for an admin's;
  see "Publishing events").
- **Venue location.** The event body's optional `location`, as the
  organiser's (see "Venue location"): a new Google place is checked with
  Google, a change is logged as `changes.location`. An admin's create,
  approval or publish doesn't need one.

### Accepted limits (admin authoring)

- **Millisecond versions.** `updatedAt` is sent to the millisecond, so two
  saves whose transactions start within the same millisecond, the second
  made from the first's version, can't be told apart. Not a practical risk
  for human edits.
- **Photo writes aren't checked against a version.** A photo change makes
  any edit from an earlier version stale, but the photo upload itself takes
  no `expectedUpdatedAt`: two photo changes at once, last write wins (each
  logged for admins).
- **Admin edits to a published event aren't reviewed again.** The admin is
  the reviewer; the `edited` entry is the record.

