[Architecture index](README.md)

## Messages to ticket holders

An approved organiser sends one short plain-text email about their own event
to everyone holding a ticket for it, without this feature ever showing an
address (owner request, Nov 2026; the Orders view, a separate feature, shows
buyers' names and emails: see "Organiser orders";
`supabase/migrations/20261118000100_ticket_holder_messages.sql`,
`lib/server/handlers/holder-messages.ts`, `lib/server/holder-message-email.ts`,
`deliverHolderMessage`, `lib/api/holder-messages.ts`). Sheltüh sends it from
its own address with **no Reply-To** (a reply would expose the buyer's
address).

- **Routes.** `GET /api/events/{eventId}/holder-messages` (the audience size,
  whether a message can be sent now, the allowances left, and the event's
  history: never an address). `POST` the same path
  `{requestId, subject, body, attest: true, expectedRecipients}`: 201
  `{messageId, recipientCount, createdAt, replayed: false}`; a repeat of a
  `requestId` already sent for the event is 200 with `replayed: true` and
  changes nothing. 400 `fieldErrors` (`requestId`, `subject`, `body`,
  `attest`, `expectedRecipients`); 401; 403 not an approved organiser; 404
  another organiser's event, an unknown event or a malformed id; 409 with
  `code` `not_published`, `external`, `outside_window`, `no_recipients`,
  `too_many` or `audience_changed` (with `audienceCount`); 429 with `code`
  `event_day_cap`, `event_total_cap` or `rate_limited`. Admin
  (`requireAdmin`): `GET /api/admin/holder-messages?eventId&cursor&limit`
  (no bodies), `GET /api/admin/holder-messages/{id}` (text and counts) and
  `POST /api/admin/holder-messages/{id}/cancel` (stops it; 200 also when
  already stopped).
- **Holder.** Same as reminders: the buyer on a `paid` order, once per inbox
  (`private.holder_message_audience`, the single definition used by the send
  and the read). The organiser confirms the count they saw
  (`expectedRecipients`); a different count now is 409 `audience_changed`
  carrying the current one.
- **One atomic step.** `private.send_holder_message` locks the organiser (share),
  then the event (no key update), as `release_tickets` does; proves ownership
  (a null actor, another organiser's event: `not_found`, a 404), returns a
  repeat of the `requestId` as it is, then rechecks under the locks:
  approved, published, Sheltüh-ticketed, now before the event's end plus 2
  days (it may be sent before the event starts), 1 to 1000 recipients, the
  expected count, and the caps; then inserts the message, its recipients
  (`holder_message_recipients`, a hash per address, never the address) and
  their outbox jobs. The caps (counted under the event's lock, so racing sends
  can't exceed them): 1 per event per rolling 24 hours, 3 per event in all
  (cancelled messages count), and 2 per organiser account per 24 hours
  (`take_rate_limit 'holder_messages'`, taken last so a refusal costs nothing).
- **Text.** Subject 5 to 100 characters, on one line; body 20 to 1500; plain
  text; no links or web addresses, no email addresses (an `@handle` is fine),
  no control, invisible or text-direction characters, no stacked marks
  (`parseMessageText`); checked in the handler and again by the table's
  constraints. Links and addresses are found by `lib/contact-detail.ts`
  (`containsWebAddress`, `containsEmailAddress`), the single definition used by
  the handler and by the compose form (`lib/holder-message-rules.ts`; there is
  no client copy to drift). Unlike the profile and bio filter in
  `lib/server/profile-input.ts` (a closed list of common TLDs, unchanged), it is
  open: after folding fullwidth forms, zero-width and other invisible
  characters and ideographic full stops, and undoing "[dot]", "(dot)", "{dot}",
  "<dot>", "[.]", "name . com", "name .ru", "name dot com" (the last two spaced
  forms only for a list of common TLDs, because " dot " and " . " are ordinary
  prose) and "[at]" / "(at)", it refuses a URL scheme, `www.`, any
  `label(.label)*.tld` with a TLD of two or more letters (or punycode `xn--`),
  any IPv4 address, and `a@b`. Times, prices and abbreviations are not matched
  (a digit or a lone letter after the dot, or a space: "Doors 7.30pm", "8.00",
  "A$12.50", "Level 2.5", "St. Kilda", "e.g.", "i.e.", "a.m."). A sentence run
  together without a space ("tonight.Bring ID") looks like a domain and is
  refused; that is the known false positive. IPv6 literals are not checked. The organiser also ticks "this is about the event, no
  promotion" (`attest`, stored as `attested_at`).
- **Sending.** One `holder_message` job per recipient, leased by name only
  (older releases never take one). The POST defers a drain of up to 100
  (`sendHolderMessagesSoon`); the rest go with the cron route. At send time
  everything is read again; the job is skipped, and the reason recorded on the
  recipient (`skip_reason`), if an admin stopped the message, the holder opted
  out of this organiser (see "Stopping messages"), they have no paid order for
  the event any more (another paid order of theirs is used if only the queued
  one was refunded), the event isn't published, the organiser isn't approved or
  the address isn't plain. A recipient already marked sent is not sent a
  second copy. The platform sends at most 600 a day (bucket
  `holder_messages_daily`): past it a job waits an hour without using an
  attempt. Logs carry the job id only, never an address or the text.
- **The email.** Subject "{event}: {subject}", the text escaped in a labelled
  block ("A message from {organiser}"), links to the organiser's page and a
  mailto Report link naming the message, and a footer: "Sheltüh sent this for
  {organiser}. You’re getting it because you have tickets for {event} on
  Sheltüh." (The footer used to say the organiser "can’t see your address":
  no longer true, since organisers see buyers' names and emails in Orders.)
  `Auto-Submitted: auto-generated`,
  no Reply-To. The event title and the organiser's name are cleaned
  (`subjectLine`) before they go into the subject, the heading, the labels and
  the Report link. Every message carries "Stop messages from {organiser}" (see
  below) and the `List-Unsubscribe` / `List-Unsubscribe-Post` headers; the
  reminder, which is service information with no organiser text, has neither.
- **Stopping messages.** Every message email has a per-recipient, per-organiser
  opt-out. The link in the body is `/holder-messages/stop#token=…` (a page
  under `app/holder-messages/stop` with a button, `components/holder-messages/StopHolderMessages.tsx`;
  the token is in the fragment, which browsers and mail scanners' fetches
  never send, and the page does nothing until the button is pressed).
  **Token scheme:** 32 random bytes, base64url (43 characters), made fresh
  for each email sent; only its SHA-256 is stored, in
  `private.holder_message_stop_tokens` (token hash → the recipient row), before
  the email is sent, as the waitlist and follower links do. No server secret is
  involved (there is none used for links), so nothing to rotate, and an
  earlier copy's link (a resend) keeps working. `POST /api/holder-messages/stop`
  `{token}` (public; the token is the credential) calls
  `private.stop_holder_messages`: it inserts `(organiser_id, recipient_hash)`
  into `private.holder_message_suppressions` (idempotent) and marks the inbox's
  unsent rows for that organiser skipped. 200 `{status: "stopped",
  organiserName?}`; 400 a malformed or missing token; 404 unknown. The same
  endpoint accepts the token in the query string with a form body
  (`List-Unsubscribe=One-Click`, RFC 8058) for mail clients' one-click button;
  that is what `List-Unsubscribe: <…/api/holder-messages/stop?token=…>` points
  to. `GET /api/holder-messages/stop?token=…` changes nothing: it answers 303
  to the confirm page with the token moved into the fragment (a malformed token
  is never echoed). A suppressed inbox is left out of
  `private.holder_message_audience`, so out of the audience count the organiser
  sees (a count that shrinks by one, nothing more), out of the next send (a
  stale `expectedRecipients` is 409 `audience_changed`) and out of any message
  already queued (`deliverHolderMessage` checks at send time). It applies to
  all of the organiser's events and to no other organiser. The suppression is
  kept as long as the organiser exists. The stop page is `noindex` with
  `Referrer-Policy: no-referrer`. Your tickets and Sheltüh's own reminders are
  not affected.
- **Organiser names.** The name an organiser gives (application, resubmission,
  an organiser link's join) can't contain control, invisible or bidi
  characters, and can't be one only Sheltüh may use: the member display-name
  skeleton check (`isReserved`: "Sheltüh", "Admin", "Support", "Moderator",
  with accents, lookalikes and spacing folded) is applied through
  `checkOrganiserDisplayName` (`lib/server/profile-input.ts`). A
  platform-managed organiser created by an admin (`POST /admin/organisers`) and
  an admin-written organiser invite get the invisible-character rule but not
  the reserved-name rule, because the platform's own organiser ("Sheltüh
  Presents") is made that way. Existing organisers are not rechecked. Names
  such as "Support Act" are caught by the word rule; an admin can create them.
- **Retention.** A message is deleted 12 months after it was sent, with its
  recipients and jobs.
- **Accepted risks.** An organiser could write something misleading in 1500
  characters of plain text: no links or addresses, the "from the organiser"
  label and the report link are the mitigation, and an admin can read and stop
  any message. A refund racing a send is rechecked per recipient at send time.
  The recipient rows' foreign key takes a key-share lock on each order that
  waits only for a transaction holding that order `for update` (a fulfilment
  or refund); those lock the order and then the event, a send the event and
  then the orders, so a cycle needs both on one paid order at once: Postgres
  aborts one (a plain 500; a retry works). The admin list has no search.

