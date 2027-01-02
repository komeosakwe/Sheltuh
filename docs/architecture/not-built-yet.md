[Architecture index](README.md)

## Not built yet

- Buyer email checks, later: requiring a paid checkout's `buyerEmail` on the
  API (optional for one release, for cached pages); re-issuing an order's
  QR codes on an email change (decision 8: they stay valid); updating
  Stripe's receipt email on a change (Q6: left as it is). The Privacy
  Policy wording (the owner's). Support can't find or
  change an order whose ticket email was sent more than 90 days ago: the
  admin search goes through the ticket email job, which the purge deletes
  then (`admin_change_order_email` is `not_found`). Open items: a notice to
  the previous address on a support change (the owner decided against it
  for now), and a separate `ORDER_ACCESS_SECRET` for the order access token.
- Account invites, later: inviting someone to take over a platform-managed
  organiser (the owner decided against it for the first version: it's a
  one-way ownership transfer, moving door check-in to the new owner), and
  any reminder emails (deliberately none: Spam Act).
- Organiser logos, later: logos
  on event cards and the Following list, and logos for platform-managed
  organisers (an admin upload; today only the organiser's own account can
  upload, and a platform-managed organiser has none).
- Reserved seating, later (plan): live block/unblock (SQL runbook for now,
  `docs/supabase-setup.md`), a move-seat tool (likewise), standing areas on
  the map, venue templates, Realtime, the Companion Card flow, and
  per-visitor protection on holds (Turnstile or a Vercel WAF rule; until
  then, admins don't approve seated events for real on-sales: an
  organiser's publish of a seated event always goes to review, so it stays
  an admin's call). There's no seating on/off switch.
- Add to calendar on `/checkout/success` (the event page has it;
  `CustomerOrder` carries no event start, end or venue).
- Drop `private.user_reports.reported_avatar` (inline photo copies, superseded
  by `private.report_photos` in `20261102000100_social_hardening.sql`) once
  no report has one (reports made before it are deleted 2 years after
  resolution), with its `user_reports_one_avatar_copy` check, and the
  `coalesce` in `adminGetReportAvatar`.
- Retire `/checkout/cancelled` (and the hosted-checkout wording in the
  cancel route's comments) once hosted Checkout Sessions created before
  embedded checkout have all expired (24 hours after that deploy). The
  cancel route itself stays: the seat page uses it.
- A strict Content Security Policy on `/checkout/pay` (see "Accepted risks
  (embedded checkout)").
- Drop `private.claim_outbox_jobs` (superseded by `claim_email_outbox` in
  `20261024000200_organiser_follows.sql`) once the deploy window is over.
- Drop `private.claim_email_outbox` (superseded by `lease_outbox_jobs` in
  `20261107000000_admin_review_emails.sql`) once that deploy window is over.
- Drop the 3-argument `private.record_payment_refund` (superseded by the
  6-argument form in `20261109000200_payment_reconciliation.sql`) once the
  deploy window is over.
- An admin page for payment exceptions (the API exists:
  `GET /api/admin/payment-exceptions`).
- Delayed payouts' pages: the organiser's per-event amounts on the Payouts panel and the admin transfer queue (`/admin/payouts`) read the APIs in "Delayed payouts"; until they ship the APIs are the interface.

- Drop `private.claim_email_jobs` (superseded by `claim_outbox_jobs` in
  `20261024000000_waitlist.sql`, kept only so a deploy still running the
  previous app version can send ticket emails) once that deploy window is over.

- Drop `private.update_event_draft` (superseded by `edit_event_draft` in
  `20261022000000_external_ticketing.sql`, kept only so a deploy still
  running the previous app version works) in a migration once that deploy
  window is over, and remove it from the unpinned list in
  `tests/server/schema-grants.test.ts`.
- Per-event door staff accounts for check-in (everyone on the door shares
  the organiser's login; see "Accepted limits (check-in)"), and an offline
  mode for the scanner.
- Analytics beyond stages A and B (see "Organiser analytics").
- Admin trending UI (F5): curation has an API (`…/admin/events/{id}/curation`),
  but there's no admin read of the ranked snapshot yet.
- Venue location, the editor's side (A-F2): the venue search (an APG
  combobox over `lib/api/places.ts`, with Google Maps attribution), prefill,
  "Can't find it on Google Maps?" and the pin step (`VenuePinMap`), and the
  admin queue's "Linked to Google Maps / Pinned / Address only" line. Until
  it ships, organisers can't add a location, so `publish` and `submit`
  answer 409 `location_required` for every event.
- Venue location, later: legacy events have no pin (no backfill; the maps
  place them at their suburb's centre); wallet passes and the calendar file
  don't carry the pin or the directions link yet.
- Retire `POST /events/{id}/submit` (and `submit_event`) once no deployed
  editor calls it: the publish route sends to review whatever needs it.
  Until then its pin check is the handler's (`refuseSubmitWithoutPin`), not
  the database's (`20261111000400_submit_event_location_in_app.sql`).
- An admin "void tickets" action for a paid order refunded in part (e.g.
  the tickets refunded in Stripe and Support Sheltüh kept): today only a
  full refund voids tickets (`20261111000300_refund_no_inference.sql`), and
  the runbook (`docs/supabase-setup.md`, "Refunding a paid order") says
  what to do meanwhile.
- Publishing, later: an email to the organiser when an admin unpublishes
  their event (B-D7; they see the reason on the draft meanwhile); a daily
  digest instead of one admin email per self-published event, at scale;
  organisers editing a published event (B-D5: not planned for now).
- Who's Going beyond increment 2: no admin UI for suspensions or the
  per-event switch (SQL only, `docs/supabase-setup.md`), and an opt-in isn't
  revisited if the member later changes their email or the order stops being
  `paid`.
- Messages: no realtime delivery or email notifications (clients poll), no
  attachments, and a declined pair can't start over (one conversation per
  pair, ever).
