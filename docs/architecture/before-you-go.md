[Architecture index](README.md)

## Before you go

Short rows the organiser writes for the people going to their event (owner
request, Nov 2026; the owner's "Editorial minimal" reference): a label and a
value each, "Entry": "7:30 pm – 10:30 pm", "Age": "18+ · Photo ID required",
"Extras": "Free earplugs at the bar". The event page shows them as the
reference draws them (`components/events/BeforeYouGo.tsx`): "The essentials."
before Location, then a `<dl>` of ruled rows, "01 / ENTRY" (the number
decorative, the label uppercased by CSS in the small-text orange,
`--signal-text`) beside its right-aligned value. The editor
(`components/dashboard/editor/BeforeYouGoFields.tsx`) starts with three empty
rows (Entry, Access, Extras as placeholders), adds up to 5 and checks the rows as
typed on save, each input showing its own error. They're also for the ticket email, the
reminder, the free-ticket confirmation, the event-changed email and the
buyer's ticket page, whose displays come separately. Migration
`20261204000000_event_before_you_go.sql`; rules in `lib/before-you-go.ts`
(client-safe: the limits, `BEFORE_YOU_GO_SUGGESTED_LABELS` (Entry, Access,
Extras), `normaliseBeforeYouGo`, and `validateBeforeYouGo`, which returns
each row's errors at its index for the editor), parsed by `parseBeforeYouGo`
in `lib/server/event-input.ts`.

- **Shape.** `beforeYouGo` is an array of up to 5 `{ label: string; value:
  string }`, or absent. The API takes it on the organiser's `POST /events` and
  `PATCH /events/{id}` and on the admin's create and edit: absent keeps the
  stored rows on an edit (none on a create), so a client that predates the
  field never clears them; null, `[]`, or rows that are all blank clear them
  (stored as SQL null, never an empty array).
- **Cleaning and checks, per label and value.** NFC; every whitespace run
  (line breaks and tabs too) collapsed to one space; trimmed. Then a label is
  1 to 20 and a value 1 to 80 characters (code points after NFC, as the
  database's `char_length` counts them: NFC can lengthen text), one line, with
  no control, invisible or text-direction characters (checked on the raw
  text, before cleaning and the blank check, so a part made only of them is
  refused, not dropped: `\p{Cf}` and every other
  Default_Ignorable_Code_Point, the Hangul fillers and variation selectors
  included, and U+2800 BRAILLE PATTERN BLANK; the zero-width joiners, VS16
  right after an emoji and emoji flag tags are allowed), no ill-formed text
  (a lone surrogate, which raw JSON can carry: "Row 1's value can't contain
  incomplete characters. Type it again."), no stacked marks, and no web or email addresses
  (`lib/contact-detail.ts`, which folds fullwidth forms and other full stops
  and undoes "[.]", " dot ", "hxxp://"-style disguises before looking). The
  label is stored as typed (the display uppercases it). Rows with both parts
  blank are dropped; a row with only one is refused. 400
  `fieldErrors.beforeYouGo` with the first problem, naming the row by its
  place in the list sent ("Row 2 needs a label and a value.", "Row 1's value
  can't include links or web addresses.", "Keep it to 5 rows or fewer.").
  Anything HTML-like is stored as typed: it's plain text, and every display
  escapes it. `events_before_you_go_check` holds the shape and limits
  whatever is sent.
- **Review.** Nothing new: an organiser edits only a draft or rejected
  event, so the rows go through the same publish or review as the
  description; an admin's edit of a published event is logged in its
  `edited` entry (`changes.beforeYouGo`, the old and new arrays) like the
  other fields.
- **Read.** On `EventRecord` (the organiser's and admins' records, the review
  queue included), on `PublicEvent` (public like the description, so only
  ever for a published event), and on `CustomerOrder` (the ticket page and
  wallet passes' lookup) only for a paid order of a published event, like the
  date and venue. Absent everywhere when there are none. The ticket email, the
  reminder and the free-ticket confirmation get them on the `EventRecord` they
  are built from (`findEventById`, `EVENT_SELECT`). No organiser-private
  data travels with them.

