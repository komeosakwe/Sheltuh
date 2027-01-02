[Architecture index](README.md)

## Ticket note and last entry

Two optional event fields for the people going (owner request, Dec 2026;
migration `20261208000000_ticket_note_last_entry.sql`).

- **The line on the ticket** (`ticketNote`; the editor's "Line on the
  ticket", in step 2 for Sheltüh-ticketed events): one short line on every
  ticket, under the event's name ("Be here. Be now. Phones stay in the
  pouch."). Rules in `lib/ticket-note.ts` (client-safe:
  `TICKET_NOTE_MAX_LENGTH` 60, `cleanTicketNote`, `normaliseTicketNote`,
  `validateTicketNote`), built on `checkShortText` in `lib/before-you-go.ts`,
  the same per-text check as a "Before you go" value: NFC, whitespace runs
  collapsed, trimmed, then 1 to 60 code points, one line, no control,
  invisible or text-direction characters, no ill-formed text, no stacked
  marks, no web or email addresses. Parsed by `parseTicketNote`
  (`lib/server/event-input.ts`): absent keeps the stored line on an edit
  (none on a create); null or blank text clears it; anything else that
  fails is 400 `fieldErrors.ticketNote`. `events_ticket_note_check`
  (`private.before_you_go_text_ok(ticket_note, 60)`) holds the same whatever
  is sent; tightening that function now governs both columns.
- **Last entry** (`lastEntry` in, `lastEntryAt` out; `lib/last-entry.ts`):
  the latest time people can arrive. The API takes a local `{date, time}`
  read in the event's zone exactly like `start` and `end`
  (`requireLocalDateTime`: a time the zone skips is a 400), and requires it
  at or after the start and before the end (400 `fieldErrors.lastEntry`,
  "Last entry must be between the start and the end."; checked only once the
  start and end are valid). Stored as an instant (`events.last_entry_at`,
  `events_last_entry_check`). The editor asks only for a clock time:
  `lastEntryDate` / `lastEntryInput` put it on the first day that time comes
  round at or after the start (the next day for "1 am" after an 8 pm
  start), and `lastEntryLocalProblem` checks the range on wall-clock times.
  Absent keeps the stored value on an edit, unless the edit's new start and
  end no longer hold it: then the database clears it (in
  `edit_event_draft` and `admin_edit_event`, under the event's row lock)
  rather than refusing the edit with the check's 500. null clears it.
- **Review.** Nothing new: an organiser edits only a draft or rejected
  event; an admin's edit compares and logs both (`changes.ticketNote`,
  `changes.lastEntryAt`, old and new, in its `edited` entry; a last entry
  cleared by moved times is logged too), and an edit that sends the stored
  values is `unchanged`.
- **Read.** Both on `EventRecord` (the organiser's and admins' records, the
  review queue included). `lastEntryAt` on `PublicEvent` too (public like
  the start and end). `ticketNote` never on `PublicEvent`
  (`toPublicEvent` is an allowlist): only ticket holders see it, on
  `CustomerOrder` (`ticketNote`, `eventLastEntryAt`), `TicketOffer` and
  `ReceivedTicket` (both through `eventShape` in
  `lib/server/handlers/ticket-transfers.ts`), each only for a paid order (a
  valid received ticket) of a published event, like the date and venue.
  Absent everywhere when there is none. The ticket email shows both on
  each poster ticket (Dec 2026, Figma "Ticket email v3"; listed events
  only), and so does the recipient's ticket email after a transfer; the
  offer email's locked ticket leaves the ticket note out (it's for
  holders). The reminder and the wallet passes don't show them (owner
  decision).

