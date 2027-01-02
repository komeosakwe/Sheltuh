[Architecture index](README.md)

## Formatted text

An event's description and an organiser's bio can have **bold**, *italic*
and underlined words (owner request, Dec 2026). They're stored as plain
text with Markdown-style markers, exactly as typed: no HTML, no migration,
no change to the API's shapes. The syntax is part of the description and
bio contract (`lib/formatted-text.ts`, pure, used in the browser and on the
server):

- `*x*` italic, `**x**` bold, `***x***` both (four or more stars are
  literal); `__x__` underline (exactly two underscores; one or three or more
  are literal). Nothing else: `~`, `#`, links, lists and backslash escapes
  are all text.
- Per line: a span never crosses a line break (`\n`, a lone `\r` or `\r\n`).
- An opening marker is followed by a non-space and not preceded by a letter,
  digit or combining mark; a closing one mirrors that. So nothing formats
  inside a word (`M*A*S*H`, `2*3*4`, `snake__case`, `5* hotel`, `* bullet`
  stay as typed). A closer pairs with the nearest open marker of its kind;
  markers opened after that one, and unpaired ones, are literal. One pass,
  linear in the text, never throws (`tests/formatted-text.test.ts` checks
  100,000-character adversarial inputs).
- **Rendering**: `components/ui/FormattedText.tsx` turns the runs into React
  elements (`<strong>`, `<em>`, and a `<span>` for underline) and text nodes:
  never `dangerouslySetInnerHTML`, so typed markup stays text (a source scan
  in `tests/FormattedText.test.tsx`). Text with nothing formatted is the
  original string. Used on the event page's About this event, the organiser
  profile's bio and the admin event and organiser queues (admins see what
  the public sees). The underline is a double line in the text's colour
  (`decoration-double underline-offset-2`); every link on Sheltüh is a
  single line (`underline-offset-4` or `-2`, thicker on hover) and nothing
  else uses the double line (`tests/FormattedText.test.tsx` checks), so
  underlined words don't read as links. Italic is the browser's
  synthesised slant (Instrument Sans has no italic file); bold is the variable
  font's 700.
- **Plain text everywhere else** (`plainText`, before any excerpt is
  measured): link previews (`eventShareDescription`, `organiserMetadata`),
  calendar entries (`firstSentence`: the .ics, Google and Outlook links, and
  so the ticket and reminder emails' calendar links), the Organiser card's
  `organiserBio` (`bioExcerpt`) and the demo's Host card. Edit and
  moderation logs keep the raw text, markers included. **Accepted**: search
  (`components/EventBrowser.tsx`) matches the raw text, markers included (the
  words are all still there; a phrase typed across a marker, `four bands`
  against `four **bands**`, doesn't match).
- **Limits** count the stored text, markers included (4000 for a
  description, 2000 for a bio), as the database does.
- **Editing**: `components/dashboard/FormattingToolbar.tsx`, a group "Format
  text" of three 44px buttons (B, I, U; names Bold, Italic, Underline;
  tooltips with the shortcut) above the textarea, on the event editor's
  Description (organiser and admin) and the dashboard's Bio. Shortcuts:
  Ctrl+B, I, U, or ⌘ on Apple devices (one or the other, never both; the
  hint, tooltips and `aria-keyshortcuts` say which), in the textarea and on
  the buttons, matched by the key typed or, on non-Latin layouts, by its
  place (`KeyB`…). Each press is said in a polite live region ("Bold on",
  "Bold off").
  `toggleFormat` works on what the text shows, not on its markers: each
  line the selection touches is read with the parser (so literal and in-word
  stars and underscores stay text), the selection is trimmed and widened to
  whole words, and if every visible character selected (spaces aside)
  already has the kind it's turned off, otherwise on for all of it, so a word
  in a bold phrase comes out of it (`**big** red **dog**`). The line is then
  written again, trying each order of the three kinds (and bold with italic
  as one run of stars, which splits a bold span where italic begins:
  `***Time Out*** **says**`); only a version the parser reads back exactly
  as intended is used, the shortest. When none is (a literal star or
  underscore right beside the selection, as in `5*` or `snake_case`, would
  join the new markers) nothing changes and the live region says why. A
  caret formats the word it's on or touching and otherwise does nothing (no
  stray `****`). The change goes in with
  `document.execCommand("insertText")`, as the smallest replacement, where
  the browser has it, so the browser's own undo takes it back; otherwise the
  value is set directly. The buttons don't take focus on press (the
  selection stays). The bio form puts its error straight under the field,
  then the hint and count, then a "Show preview" button (closed by default)
  once something is formatted; the event editor's live preview is the event
  page itself. The organiser application and admin-created organiser forms
  have no toolbar, but what they save is shown formatted the same way.

### Text direction in event text

Text-direction (bidi) controls change the order text is shown in without
being seen, so a title or description could read differently from what it is
("Trojan Source"). `lib/text-direction.ts` (pure) defines them once: U+061C,
U+200E, U+200F, U+202A–U+202E and U+2066–U+2069. Not the zero-width joiners
U+200C / U+200D (emoji sequences and several scripts need them), nor U+200B
(a word break in Thai, Khmer, Lao and Burmese) or U+FEFF: neither reorders
text.

- **Saving**: `parseEventInput` removes them from the title, description,
  venue name and address, suburb, and each ticket type's name and description
  (`requireTicketTypes`) before the other checks, so every event write
  (organiser create and edit, admin create and edit) saves text without them.
  Removed, not refused: event text is often pasted from elsewhere, and none of
  these fields refused anything before. A field of nothing else is blank (the
  usual required error); lengths count the text without them. Organiser names
  and bios, custom tags, clip descriptions, "Before you go" and the line on
  the ticket keep their own, stricter rule: control, invisible and
  text-direction characters are refused (400).
- **Reading**: `mapEvent` and `toPublicOrganiserProfile`
  (`lib/server/records.ts`) remove them too (event text, ticket types, the
  organiser's name and bio, the Host card's excerpt), so a row saved before
  this shows safely in every API response built from `EVENT_SELECT` (public
  list and page, organiser profile, favourites, trending, the organiser's and
  admin's views, follower emails). The stored row isn't changed until it's
  next saved, and the moderation log keeps what was saved. **Not covered** for
  such older rows: reads that select event text themselves, such as the
  calendar file (`handlers/event-calendar.ts`), share metadata
  (`share-metadata.ts`), the story card (`story-card-data.ts`), the wallet
  pass and an order's `event_title` snapshot; email subjects (and the
  reminder's title and venue) are cleaned anyway (`subjectLine`).

