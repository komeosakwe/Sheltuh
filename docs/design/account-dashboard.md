# Customer account area: as built (1120)

Source: Latte's 1120 Figma frames (page "1120 finial-email refine and customer dashboard" for tablet and
mobile, and the older "Dashboard" page for desktop Saved / Messages / Settings). Owner rule (21 Nov 2026):
the frames win over the written handoff. Tokens and type are the existing ones (`docs/design-system.md`);
the one addition is `heading-page` (Heading/H1 40/48 at every width).

## Shell (`app/(account)/layout.tsx`, `components/account/AccountShell.tsx`)

A route group, so `/profile`, `/tickets` (and `/tickets/accept`, `/tickets/received/[id]`), `/account`,
`/saved`, `/messages`, `/messages/[id]` and `/messages/blocked` keep their URLs.

| | Phones (< 768) | Tablet (768–1023) | Desktop (≥ 1024) |
| --- | --- | --- | --- |
| Page around the panel | none: the white panel is full-bleed, no radius | surface/muted, 24 top and sides, 32 below; panel radius 16 | surface/muted, 32 above, 64 below, 32 (64 from 1280) at the sides; panel radius 16, ≥ 960 tall, ≤ 1312 wide |
| Way between pages | Account tabs row, 16 in | Account tabs row, 24 in | 264px black sidebar |
| Page padding | 24 above and below, 16 sides | 24 | 56 top, 40 right and bottom, 48 left |

The five places, in order: Profile · My tickets · Saved · Messages · Settings (`useAccountNav`). Counts:
saved (FavouritesProvider), unread (UnreadProvider, the orange pill), upcoming tickets (`GET /api/me`
`upcomingCount`). Profile goes to the member page when other members can open it (visible, not
suspended), else `/profile`; it's the current place on `/profile` either way (`aria-current="page"` when
the link goes there, `"location"` when it goes to the member page). My tickets goes to its list,
`/tickets` (`MY_TICKETS_HREF`): `aria-current="page"` there, `"location"` on the pages under it (an Accept
page, a received ticket), in the tabs, the sidebar, the avatar menu and the drawer alike. The pill's count
(`upcomingCount`: distinct published events not started) and the list's "Upcoming · N" (cards whose event
hasn't ended) count different things, on purpose.

- **Account tabs** (`AccountTabs`): a nav of links with `aria-current="page"` (not ARIA tabs). Body/S;
  current Strong in text/primary with a 2px foreground underline, others regular in text/secondary; count pill
  surface/muted with Mono/S (Plex Mono), unread pill orange with a black number. 44px tall, 1px border/subtle
  under the row. On phones the tabs share the width, at least 6 apart, so all five fit at 390 with every count showing (the
  owner, 27 December 2026); 24 apart from 768. Narrower, or with larger text, the row scrolls sideways.
- **Sidebar** (`AccountSidebar`): an ink surface; 112px photo (cream circle without one), name
  (Label/Button), "@handle · N upcoming" (Plex Mono 12/16, text/secondary), the items (8px dot, Label/Button,
  48 tall, radius 16; current: surface/muted fill, orange label and dot), "→ Log out" in orange at the foot.
  The frames' raw `#8a8a8a` / `#2b2b2b` / `#1f1f1f` are the ink scope's muted / surface-border / surface.

Each page starts with `AccountPageHead` (title + one line). Empty states, until Latte designs them: one
line and a link to Discover.

## Pages

- **Saved** (`SavedPageContent`, `SavedEventCard`): filters All · This week (next 7 days) · Free with
  counts (aria-pressed); its own grid (`SAVED_GRID`: 1 / 2 from 768 / 3 from 1280); six cards, then
  "Show 6 more". The first page (48) shows at once and the rest of the list (up to 500) loads behind
  it, so the filters count all of it: This week and Free show their numbers, and their "none" lines,
  only once it's all in; a failed page says so with Try again. The card: 144px photo with the heart, category tag (32px),
  Heading/H3 title, "Suburb · Venue" in Plex Mono, going + price. Ended events keep their Remove list.
- **Messages** (`MessagesFrame` in `app/(account)/messages/layout.tsx`): the cream conversation list
  (280 from 768, 360 from 1280) beside the thread panel (676 / 764 tall, the
  messages scroll between head and composer). Rows: tinted 44px avatar, name (truncates), short time
  ("2h"), one-line preview, orange unread dot; the open one is white with `aria-current`. Bubbles carry
  their time (Plex Mono) inside, max 392. The 768 frame's stacked head, zero-height avatar, stacked
  composer and 50/50 name/time split are treated as slips (figma NOTES 30). The list stays mounted
  between conversations and reloads (InboxSync) after a read, reply, accept, decline, block or unblock,
  and when you open another conversation or go back to /messages. Below 768px it's one at a time (Dec 2026; the
  frame had the list above the thread): /messages is the list, and a conversation is on its own under "← All
  messages". Opening one moves focus to that link, going back to the row it came from (or the title).
- **Profile** (`app/(account)/profile/page.tsx`, `ProfilePageContent`): "Your profile", its only
  heading, then the one place it's edited (`ProfileCard`: loading, couldn't load + Try again, create,
  edit, suspended; see "The profile editor" below), head and section in one column (max 672). "See your public
  profile" (outline) at the head's right, over the section's edge, once other members can open it. A
  sign-in back to `#member-profile` focuses the section once it loads. Signed out: sign in, back to `/profile`.
  Demo: the disabled sample. Delete your profile stays on Settings.
  The avatar menu's Profile row and the drawer's identity are `aria-current="location"` on `/profile`
  when they link to the member page, as the tabs are.
- **My tickets** (`app/(account)/tickets/(list)/page.tsx`, `components/tickets/MyTicketsList.tsx`, words in
  `lib/my-tickets.ts`): "My tickets", "Tickets you've bought or been sent.", then "Upcoming · N" and "Past ·
  N" (h2, 48 apart) over `SAVED_GRID` of compact `TicketCard`s, in the API's order (`GET /api/me/tickets`).
  One card per order (by the verified email) or received ticket. Upcoming cards have "Show ticket →"; past
  ones "View order" / "View ticket" in their bar; each action's name adds the event for screen readers. The
  bar and button sit in the card's foot (`mt-auto`), so buttons line up along a row; under 16rem of card (a
  phone at large text) the image goes above the words, and the date wraps.
  Order cards have counts only, so generic words: "Waiting to be accepted" ("1 sent, waiting for them to
  accept" for several), "· 2 sent" on the holder row, "✓ Checked in" ("✓ 1 of 2 checked in"), "2 sent. These
  QR codes no longer work.", "Refunded A$25.94" (the all-inclusive total), "Tickets not reserved. A$25.94
  refund on its way."; received cards "From Alex" and "This ticket is no longer valid" when void. An unlisted
  event: "No longer listed" in place of the date, no venue or image. Never a ticket code.
  "Show N more" (the next cursor page, deduped by id) sits under the list the last loaded card is in (not
  decided by the counts, which can drift); until a past card is in, Past shows "Show all your upcoming
  tickets to see these.". Focus goes to the first new card; a page that adds nothing says "No more
  tickets." and keeps focus on the button (or the heading once it's gone). Back on the tab after 30s, or
  from the back-forward cache, the first page is read again quietly, but only while just the first page is
  in (it would take Show more's cards away): when it changed, "Your tickets were updated.", and focus stays
  on its card (found in its new list) or goes to that list's heading; a failure keeps the cards with a note
  and Try again (then focus on Upcoming, "Tickets updated."); a 401 / 403 swaps in that state with its
  title focused. One polite status line, always there and outside the busy skeletons, says loading, the
  counts when the list arrives, and the above. States: three card skeletons; "Couldn't load your tickets.
  Check your connection, then try again." + Try again (focus to Upcoming after); "No tickets yet." + Find
  an event; signed out (h2, sign in back to `/tickets`, "Bought without an account? Check your email…");
  401 (sign in again); 403 ("Verify your email to see your tickets" → `/verify`). Demo: `sampleMyTickets(now)`
  (`lib/sample-order.ts`, dated from now), drawn in the browser only (the page is static). The order page
  and a received ticket have "← My tickets" above them when signed in (not when the order says another
  account is signed in), as do the demo ticket and the demo's received-ticket notice. No frame for the
  list at 1440 yet (three columns from 1280, as Saved).
- **Settings** (`AccountContent`): flat, as the owner's picture (27 Dec 2026), which replaces the 1120 frames' two
  columns of outlined cards. One column at every width (max 672, `SETTINGS_COLUMN`), no boxes: each section
  (`settingsSectionClass`, both in `account-heads.ts`) has a 1px border/subtle line above it, 16 to its title
  (`heading-section`, 22/28 on phones) and 24 below. In order:
  - **Your profile**: one row, to `/profile`, with no title of its own (Dec 2026; the picture had the editor here).
  - **Privacy**: Blocked members, How we handle your information, then Delete your profile, the same size as the
    rows, Medium, `--danger`, with a down chevron: it opens in place, then asks to confirm. "Profile deleted." takes
    its place; if the profile couldn't be loaded, that and Try again are here.
  - **Sign-in**: "Signed in as …", then the ways it signs in on a line of their own ("Email and password · Google"),
    and Sign out (outline, 44): the only log-out below 1024.
  - **Events**: Your events / Organise events, Organisers you follow.
  - Last, under its own line, how to delete the account. A Delete account section or row goes here, as another
    `settingsSectionClass` section.

  Rows (`AccountLinks`): Body/S Strong over an optional regular 12/16 line, a right chevron, at least 44 tall, 1px
  border/subtle between them.

### The profile editor (Profile)

`MemberProfileSettings`, `AvatarField`, and `ProfileCard`'s create form. Regular weight for labels, hints and
counts; bold for headings, the photo action, the switch's label and Save.

- **Photo:** a 64px circle; beside it "Change photo" (Body/S Strong) in orange, "Remove photo" once there's one, and
  "JPEG, PNG or WebP · Max 5 MB. Camera and location data removed." Each action is a 44px target around its line of
  text, with the focus ring on the words. The orange is the account menu's Log out: `--signal-text` in Light (4.80:1 on
  white; signal orange is 3.40:1, too low for small text) and signal orange in Dark (6.18:1 on black).
- **Fields** (`flatFieldClass`, `components/ui/Field.tsx`): 44 tall, a 1px grey-500 edge on `--card`, radius 8. Grey-500
  is the quietest grey that still marks a control (at least 3:1) in both themes: 4.46:1 on white, 4.70:1 on black.
  border/subtle and grey-400 don't in Light (1.28 and 2.61). Error: the edge turns `--danger`, with an icon and words
  under the field. Focus: the site's ring. Only these pages use it; every other form keeps the 1.5px foreground edge.
- **Counts** (`CharacterCount`): "11/40", "0/200", at the right under the field, read as "11 of 40 characters" with the
  field and never announced while typing; red past the limit. Spaces around the words don't count.
- **Instagram:** the @ is drawn inside the field, not part of the value; "username" is the placeholder. A pasted
  "@name" or instagram.com link becomes the name when the field is left, and is sent that way in any case.
- **Save changes:** full width below 640. Off (`aria-disabled`, so it keeps focus) until something would be sent:
  spaces around the words, or the same username as a link, don't count. Off again when the edit is undone or saved; a
  failed save keeps the edits and leaves it on. A field edited while a save is on its way keeps the edit, for the next
  save. The photo and the form save apart: neither's reply changes the other's part of the profile. Create profile is never off: pressing it says what's missing.

## Not done / differences kept

- Live Saved cards show no "N going" (list payloads carry no attendance), and the saved heart stays the
  site's orange one.
- No "Today" divider in a thread; Report / Block stand where the frame has "View ticket".
- Dark mode uses the dark token values throughout; Latte to check on staging.
