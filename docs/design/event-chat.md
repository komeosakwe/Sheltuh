# Event chat and event photos: design spec

Status: for build, slices 1 to 3 of `PLAN.md` (text chat, album, Save all, Event chats list). App first, then web.
Destination in the repo: `docs/design/event-chat.md` (written in the scratch folder until the code branch exists).

Wireframes beside this file: HTML sources `chat-390`, `join-sheet-390`, `album-390`, `viewer-390` (app, 390 × 844)
and `chat-web-1440` (web, 1440 × 1000), sharing `wireframe.css`. `node render.mjs` renders each to a PNG of the same
name with the preinstalled Playwright (2× for the app frames). They show layout and tokens, not final art.

**What applies unless this spec says otherwise**
- App: `docs/design/app-fan-b1.md` (cited "fan 5.7" and so on) and `app-fan-b4.md` ("b4 6.8"). Fan screens are always
  dark, `fanLook` (the Figma look) is in force, Instrument Sans only, no Bootzy, no IBM Plex Mono.
- Web: `brand-guidelines.md`, `brand-supplement.md`, `docs/design/messaging.md` and `account-dashboard.md` (the DM
  thread: `MessageList`, `Composer`, `MessagesFrame`). This is a **new surface**, so on the web dates, times, counts
  and captions are IBM Plex Mono (`font-mono`), as the DM bubble's time already is (brand guidelines, 1 Dec 2026).
- Motion: `sheltuh-notes/motion/MOTION-DECISIONS.md` (31 Dec 2026): 04 B fade over grey, 06 D flat skeleton, 11 B
  sheets slide up, 12 D push from the right, S4 C Bootzy statement with no mark (web now, app after the licence).
  Transform and opacity only, no bounce.

**Copy rules.** Short, sentence case, Australian English, "host" (never "organiser") in every fan-facing string on
both platforms. No emoji anywhere, including in our copy and icons. Units are pt in the app and px on the web.

**Code paths** are the plan's (`PLAN.md` §2): app `mobile/src/fan/chat/*`, `mobile/src/fan/album/*`, routes
`(fan)/chat/[eventId].tsx`, `(fan)/album/[eventId].tsx`, `(fan)/album/photo.tsx`, plus `(fan)/chats/index.tsx`
(slice 3, a new route, §9); web `components/event-chat/*`, `components/event-album/*`, pages
`app/(account)/messages/events/[eventId]/page.tsx` and `…/photos/page.tsx`.

## 1. Principles

1. **The event is the frame, not the people.** Every chat and album screen is headed by the event (title, date,
   member count), never by faces. People appear as a display name and a 32 square, as on Who's Going. It reads as a
   guest list talking, not a social feed.
2. **The host is marked by the brand's mark, not by colour.** A host's messages carry the two dots and the word
   "Host". In the brand the two dots mean connection; here they mark the person running the night. Orange stays
   rare: the screen's one `signal` button (Send, Join chat, Add photos) plus the dots.
3. **Photos lead in the album, words lead in the chat.** The album is a contact sheet: square tiles edge to edge, no
   frames, no text on images. The chat has no photos in v1 (plan D5).
4. **Time is the structure.** Day breaks and the event's own moments ("Event starts", "Event ended") divide the chat
   in small tabular type, so scrolling back reads like the programme of the night.
5. **Safety is one gesture away, and never only a gesture.** Long press (app) or a More button (web) on every
   message and photo, mirrored as screen-reader actions. Blocks and hides are silent; nothing ever says who reported
   or blocked whom.
6. **Honest states, hidden not dead** (fan 1.6). Before chat opens, entry points don't show. After posting closes,
   one line where the composer was says so, with the date everything is deleted.

## 2. Tokens

No new colour, radius or type values on either platform; `tokens.test.ts` and `tests/brand-tokens.test.ts` don't
change. New icons only (§2.4). Spacing is the 4/8 scale; the only 2 is the host dots' internal gap (optical, as
fan 5.2).

### 2.1 Colour pairs used

**App (dark fan palette, `mobile/src/theme/tokens.ts` `dark`).**

| Text or mark | On | Ratio | Use |
| --- | --- | --- | --- |
| `foreground` #ffffff | `background` #000000 | 21.0 | titles, names, text on black |
| `foreground` #ffffff | `surface` #1f1e1c | 16.66 | others' bubble text |
| `muted` #a3a09a | #000000 / `card` #141413 / `surface` #1f1e1c | 8.05 / 7.07 / 6.39 | times, sender names, meta, day breaks, placeholders |
| `background` #000000 | `foreground` #ffffff | 21.0 | your bubble text |
| `light.muted` #5c5a55 | #ffffff | 6.89 | the time inside your bubble |
| #000000 | `brand.signal` #ff4800 | 6.18 | Send, Join chat, Add photos |
| `brand.signal` dots | #000000 / `surface` #1f1e1c | 6.18 / about 5.5 | the host mark (non-text, needs 3:1) |
| `danger` #ff7a90 | #000000 / `card` | 8.44 / 7.41 | "Not sent.", upload errors, Delete |
| `light.foreground` #000 / `light.muted` #5c5a55 | #ffffff (light sheet, `fanLook.sheet`) | 21.0 / 6.89 | join sheet, menus |
| `light.danger` #b0103a | #ffffff | 7.04 | Delete, Block, Leave in light sheets |
| `disabled` #5c5a55 | #000000 | 3.05 | disabled glyphs only (exempt), never the only signal |

Non-text: the composer field's edge is 1.5 `foreground` (21:1); focused, 2pt `brand.signal` under
`fanLook.focusStroke` (6.18:1 on black). Progress bars: `foreground` fill on a `surface` track (16.66:1). The hidden
placeholder's 1pt `surfaceBorder` edge is decorative (the words carry it).

**Web (light by default; both themes come from `app/globals.css`).** The bubbles are `MessageList`'s, unchanged:

| Pair | Light | Dark |
| --- | --- | --- |
| Your bubble: text on fill | `--background` #fff on `--foreground` #000, 21.0 | #000 on #fff, 21.0 |
| Your bubble's time (`--disabled`) | #a3a09a on #000, 8.05 | #5c5a55 on #fff, 6.89 |
| Others' bubble: text on `--surface` | #000 on #f2f1ee, 18.59 | #fff on #1f1e1c, 16.66 |
| Others' time and names (`--muted`) | #5c5a55 on #f2f1ee 6.10, on #fff 6.89 | #a3a09a on #1f1e1c 6.39, on #000 8.05 |
| Errors (`--danger`) | #b0103a on #fff, 7.04 | #ff7a90 on #000, 8.44 |
| Inbox list on cream (`--hover`) | #000 on #fffae7 20.08; muted 6.59 | grey-800 surface, as built |
| Host dots (`--signal`) | on #fff 3.40 (non-text, passes 3:1) | on #000 6.18 |

Orange is never small text on the web's light theme (supplement 1.1).

### 2.2 Type

**App** (`type` in `tokens.ts`):

| Role | Token | Notes |
| --- | --- | --- |
| Chat header event title | `itemTitle` 16/22 SemiBold | 1 line, tail truncation (the full title is in its label); 2 lines at large text |
| Chat header meta ("128 members · Live") | `metaS` 12/16 | `muted`, tabular |
| Message text | `body` 16/24 Regular | 16, so the composer never zooms and long reads stay easy; `selectable` |
| Sender name | `tag` 12/16 Medium | `muted`; a host's name `foreground` |
| "Host" | `tag` 12/16 Medium | `foreground` |
| Time in a bubble, day break, event moment | `metaS` 12/16 | tabular |
| Hidden placeholder | `bodyS` 14/20 | `muted` |
| Replacement bar, notices | `bodyS` 14/20 | `muted`; errors `danger` |
| Album title "Photos" | `title` 28/34 | header role |
| Album meta, viewer counter "12 of 48" | `metaM` 14/20 | tabular |
| Sheet titles | `heading` 20/26 | header role |
| Rules | `body` 16/24 | numbered, number in `metaM` |
| Empty-state titles | `heading` 20/26 | Bootzy statement once the app licence lands (S4 C) |

**Web** (`app/globals.css` utilities):

| Role | Utility | Size/line, tracking |
| --- | --- | --- |
| Album page h1 "Photos" | `heading-page` | 40/48, −0.015em, Bold |
| Chat panel h1 (the event title) | `heading-h4` | 18/24, 20/28 from 768, −0.01em, SemiBold |
| Message text | `body-s` | 14/20, 0 (as `MessageList`) |
| Sender name, "Host" | `label-tag` | 12/16, 500 |
| Times, day breaks, counts, photo meta | `font-mono text-xs leading-4` (Plex Mono 12/16, 0) | as the DM bubble's time |
| Panel and rail meta | `font-mono text-sm leading-5` (Plex Mono 14/20) | |
| Rail heads | `heading-h4` | |
| Empty states | `display-m` (Bootzy 40/48, 56/64 from 768, uppercase, +0.02em) | at most 7 words, no digits (S4 C); the Bootzy line `aria-hidden`, the plain line `sr-only` |
| Buttons | `.btn` (`label-button` 16/24, −0.005em) | the chat's own small buttons use `THREAD_ACTION_CLASS` (`label-tag`) as the DM |

### 2.3 Spacing, sizes, radii

| Item | App | Web |
| --- | --- | --- |
| Screen margin | 16 (fan §3), column at most 560 | `page-container` (16 / 32 / 64) |
| Bubble padding | 12 vertical, 16 horizontal | `px-4 py-3` |
| Bubble radius | 16 (`radius.card`) | `rounded-card` |
| Bubble max width, others | column − 88 (270 at 390, 200 at 320) | `max-w-[min(100%,24.5rem)]` (392) |
| Bubble max width, yours | column − 64 (294 at 390, 224 at 320) | 392 |
| Avatar square (others, on a run's last bubble) | 32 × 32, radius 8, 8 to the bubble | `size-8 rounded-control`, `gap-2` |
| Gap inside a run | 4 | `gap-1` |
| Gap between runs | 16 | `mt-4` |
| Day break / event moment | 24 above, 8 below (plus the next run's 16) | `mt-6 mb-2` |
| Text to time, inside a bubble | 4 | `gap-1` |
| Composer bar | 8 top, 16 sides, `insets.bottom + 8` bottom (8 with the keyboard up) | `px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:px-6 md:pb-4` (the DM's `COMPOSER_BAR_CLASS`) |
| Composer field | `minHeight` 48, grows to 5 lines (136), then scrolls | `MessageField` autoGrow, `max-h-40` |
| Album grid gap | 4 | 4 below 768, 8 from 768 |
| Targets | 48 × 48 (`TARGET_MIN`) | 44 below 1024 or on a coarse pointer; 40 from 1024 with a fine pointer (supplement 1.4) |
| Radii | 8 tap, 16 look, **0 for album tiles** (§4.2) | same |
| Dividers | 1pt `surfaceBorder` | 1px `border-surface-border` |

No shadows anywhere. Elevation is a 1px border.

### 2.4 New icons

**App** (`mobile/src/ui/Icon.tsx`, fan 5.1 rules: 24 grid, 1.5 stroke, square caps, miter joins, hidden from screen
readers):

| name | Drawing | Used in |
| --- | --- | --- |
| `chat` | rectangle x 3–21, y 4–17, its bottom edge opening into a square tail (7,17) → (7,21) → (11,17) | entry rows, Event chats |
| `photos` | rectangle x 3–21, y 5–19; circle r 2.5 at (16,9.5); polyline (3,17) (9,11) (14,16) (16,14) (21,19) | entry rows, chat header |
| `more` | three 2 × 2 filled squares at x 5, 11, 17, y 11 (the dots, extended) | message More, menus, headers |
| `download` | line (12,3) → (12,15); chevron (7,10) → (12,15) → (17,10); line (4,20) → (20,20) | Save, Save all |
| `flag` | pole (5,3) → (5,21); flag (5,4) → (19,4) → (16,8.5) → (19,13) → (5,13) | Report |
| `block` | circle r 9 at (12,12); diagonal (5.6,5.6) → (18.4,18.4) | Block |
| `hide` | eye (arcs from (3,12) to (21,12) through y 6 and y 18, circle r 3) plus slash (4,4) → (20,20) | Hide, hidden tile |
| `eye` | the eye without the slash | Unhide |
| `trash` | lid (4,6) → (20,6); handle (9,6) → (9,3) → (15,3) → (15,6); can (6,6) → (7,21) → (17,21) → (18,6) | Delete |

Reused: `back`, `close`, `chevronLeft`, `chevronRight`, `chevronDown`, `share`, `copy`, `check`, `alert`, `recent`
(Time out, busy), `plus`.

**Web:** the same drawings as inline SVG in `components/event-chat/ChatIcons.tsx` (the web has no shared icon
module), `viewBox="0 0 24 24"`, `stroke="currentColor"`, `aria-hidden`.

## 3. Grid and layout

### 3.1 App (390 × 844 reference; 320 minimum; the column caps at 560 on tablets)

Chat and album screens are stack screens over the tabs; the tab bar is hidden, as on the event page. Status bar
`light`.

**Chat** (`(fan)/chat/[eventId].tsx`, wireframe `chat-390`): a `KeyboardAvoidingView` (`padding` on iOS, `height` on
Android) around:
1. **ChatHeader** (§5.3): 56 below `insets.top`, `background`, 8 side padding, a 1pt `surfaceBorder` line under it
   always (the list scrolls under it).
2. **Message list**: a `FlatList`, newest at the foot and the foot in view on open, `paddingHorizontal` 16,
   `paddingVertical` 16, column at most 560, centred.
3. **Composer bar** (§5.6) or the bar that replaces it (§5.7), at the foot.

At 390 with the keyboard closed the list gets 844 − 47 (status) − 57 (header and line) − 98 (composer: 8 + 48 + 8 +
34) = 642.

**Album** (`(fan)/album/[eventId].tsx`, wireframe `album-390`): FanHeader (Back, More), then one `FlatList` whose
header is the title block (16 margins) and whose body is the grid, **full bleed** (no side margins), 3 columns. Tile
= (window width − 8) / 3: **127.33 at 390**, 104 at 320. Tablets: 4 columns from 600 wide, 5 from 900.

**Viewer** (`(fan)/album/photo.tsx`, wireframe `viewer-390`): `presentation: "fullScreenModal"`, black, three bands:
top bar 56 (below `insets.top`), the image area (flex), the bottom block (caption, meta, 64 action row,
`insets.bottom`). Nothing sits on the image.

**Event chats** (`(fan)/chats/index.tsx`, slice 3): FanHeader (Back), 24 top, h1 `title` "Event chats", rows (§5.13).

### 3.2 Web

| Width | Chat | Album |
| --- | --- | --- |
| 320–767 | `MessagesFrame` one at a time: "All messages" back link, then the chat panel full width; the page scrolls and the composer sticks to the foot (as the DM thread on phones). The rail is absent | `page-container` (16 margins); the grid **bleeds** to the screen edges (`-mx-4`), 3 columns, gap 4 |
| 768–1023 | List 280 beside the panel; panel 676 tall (`md:h-169`), messages scroll inside | 4 columns, gap 8, inside the 32 margins |
| 1024–1279 | List 280; panel 764 tall (`lg:h-191`) | 5 columns, gap 8 |
| ≥ 1280 | List 360 (`xl:w-90`); panel 764 tall and **split**: the messages column (flex) and a 320 event rail (§5.3) with a 1px `border-surface-border` on its left | 6 columns, gap 8 |

At **1440** (wireframe `chat-web-1440`): content 1312 (64 margins) = list 360 + gap 16 + panel 936; inside the panel,
the messages column is 615 and the rail 320 + 1. At **390** the panel is 358 wide.

`MessagesFrame` today takes any segment other than `blocked` as a conversation id. It must render the `events`
segment as a page beside the list, and the album page (`…/photos`) **full width without the list**, as `blocked` is,
because a contact sheet needs the width (§9).

## 4. Imagery

### 4.1 Event images in chat surfaces

| Context | Box | Radius | Source |
| --- | --- | --- | --- |
| App chat header | none: text only, the header is 56 | | |
| App Event chats row (§5.13) | 56 × 56 | 8 | `EventImage` (fan 4.1), `cover`, `imageFocus` |
| Web Inbox "Event chats" row | 44 × 44 | 8 | `EventArt`, `cover` |
| Web panel header | 48 × 48 | 8 | `EventArt` |
| Web rail (≥ 1280) | 272 × 153 (16:9) | 16 | `EventArt` with `imageFocus`; the 16:9 crop is one the host's safe area already covers (supplement 5.3) |

**Fallback** everywhere: the generated poster (`EventArt` on the web, `PosterArt` in the app), seeded by
`assignPoster(slug ?? title)`. On the web it's S1 C's repeated scene word; the app keeps its patterns until the Bootzy
licence covers the app. Nothing is drawn on an event image.

### 4.2 Album photos

| Context | Ratio and crop | Source | Radius |
| --- | --- | --- | --- |
| Grid tile (app and web) | 1:1, `cover`, centred (member photos have no focal point) | `thumb.webp` (480 px) | **0**: tiles touch each other and the screen edge, a contact sheet. The alternative `albumGrid: "inset"` (16 margins, radius 8 tiles) is a constant in `mobile/src/fan/album/options.ts` and `components/event-album/options.ts` (§9 proposal 4) |
| Upload tray thumb | 56 × 56, `cover` | the local file | 8 |
| Review sheet thumb | 72 × 72, `cover` | the local file | 8 |
| Viewer | `contain`: the whole photo, letterboxed on black | `full.jpg` (2048 px); the thumb is shown scaled first | 0 |
| Web rail strip | 3 × 2, 88 square ((272 − 8) / 3), gap 4 | thumb | 0 |
| Web lightbox | `contain` in the viewport between the bars | full | 0 |

- **Loading:** the tile is `surface` (#1f1e1c; web `--surface`) and the image fades in over 150 ms when it arrives
  after first paint (04 B). Cached images show at once.
- **Failed load:** the tile stays `surface` with `alert` 20 `muted` centred; a tap retries.
- **Text on images:** never. Captions, counts, names and states go above, below or beside.
- **Hidden photos (host and admin view only):** the tile shows no image: `surface`, `hide` 24 `muted` centred and
  `metaS` `muted` "Hidden" 4 under it. Opening it shows the photo in the viewer with the hidden notice (§5.11).
- **Cache keys:** `{photoId}-thumb` and `{photoId}-full` (plan), so fresh signed links never re-download.
- **Backend dependencies:** the two server sizes (plan §1); `width` and `height` per photo, so tiles and the viewer
  reserve their boxes; the uploader's display name and the upload time on each photo item (§9).
- Member photos are never used outside the album: no feed, cards, OG images or marketing.

## 5. Components

App pressed fills, the keyboard focus ring (2pt `foreground`, offset 2), and disabled and busy rules are fan §5's.
Web focus is the global 2px ring at 3px offset (never orange); on photos, the two-tone ring (`photoMarkClass`).

### 5.1 Entry points

**App: `CommunityCard`** (`mobile/src/fan/chat/CommunityCard.tsx`, new). One bordered group of up to two rows:
- Box: 1.5 `foreground` stroke, radius 16, no fill. Rows `minHeight` 72, padding 16, a 1pt `surfaceBorder` line
  between them.
- Row: icon 24 `foreground` (`chat` or `photos`), 16 gap, a text column (`flex: 1`, `rowGap` 2: title `itemTitle`,
  line `metaM` `muted`), `chevronRight` 24 `muted`. A Pressable link; pressed `hover` (clipped to the box's radius).

| State (from `GET /events/{id}/chat`) | Chat row: title / line | Photos row: title / line |
| --- | --- | --- |
| Eligible, not joined | "Event chat" / "Join to talk with people going" | "Photos" / "{n} photos", or "Add the first photos" while uploads are open |
| Member, posting open | "Event chat" / "{n} members" then, in `foreground`, " · {k} new" | "Photos" / "{n} photos" |
| Read-only | "Event chat" / "Read-only · deleted {14 Feb}" | "Photos" / "{n} photos · save them by {14 Feb}" |
| Album off | chat row only | absent |
| Chat off, album on | absent | photos row only |
| Not eligible, signed out, before chat opens, outside ticketing, demo mode | **the whole card is absent** (hidden, not dead) | |

Under 3 members the API hides the count: the line stays "Join to talk with people going" or reads "Members only".
Label "Event chat, 128 members, 3 new", hint "Opens the chat"; "Photos, 48 photos", hint "Opens the photos".

Placement:
- **Event page** (fan 6.3): between item 6 (the going count) and item 7 (About), 24 above, 32 below.
- **Ticket screen** (b4 6.8): between item 5 ("Show this at the door…") and item 6 (Order), 32 above.
- **Me** (b4 6.6): a `MenuRow` "Event chats" under "Tickets", detail "{k} unread" or "{n} chats"; absent when the
  account has none (slice 3).
- **Push** (slice 3): opens the chat, or the album for "Photos are up".

**Web.**
- **Event page:** under the Who's Going panel (inside `#whos-going`'s column), a `nav aria-label="Event community"`
  with the same two rows: each a `min-h-12` (48) link, `body-m`, `border-t border-surface-border`, a 16 chevron, the
  line in `font-mono text-sm text-muted`. Same visibility rules; absent in demo mode.
- **`/checkout/success`:** after "Add yourself to Who's Going", a link "Join the event chat" (`tallInlineLinkClass`).
- **`/tickets`:** each upcoming ticket's card gets a text link "Event chat" beside its other actions (`label-tag
  min-h-11`).
- **Inbox** (`components/messages/Inbox.tsx`): an "Event chats" group above the conversations (§5.13).

### 5.2 Join sheet (`mobile/src/fan/chat/JoinSheet.tsx`; web `components/event-chat/JoinDialog.tsx`)

Opens when a non-member taps the chat entry or opens the chat route, and from the album's "Join to add photos". App:
`Sheet` (fan 5.7) in its palette (light under `fanLook.sheet`), the content scrolling inside and **the button pinned
as the sheet's footer**. Web: a native `<dialog>`, a bottom sheet below 640 (`border-t border-foreground`, as
`ReportDialog`), centred `sm:max-w-lg` (512) from 640, padding 20 / 32, the button at the end of the content.

Anatomy (wireframe `join-sheet-390`; web values in brackets):
1. Header row (48): `heading` "Join the chat" (header role) [`heading-h3`], `close` 48 [a 44 "Close" button].
2. 4 gap. `metaM` `muted` "{Event title} · {Sat 14 Nov}" [`font-mono text-sm text-muted`].
3. 24 gap. `label` `muted` "You'll show as", 8 gap, a row (`minHeight` 48, gap 12): avatar 40 square radius 8 (photo,
   or initials on `surface`), display name `itemTitle` (`flex: 1`), a text action "Change" (48 target; opens the
   profile editor and returns here). No profile yet: Who's Going's create form in its place (`AddYourself`: Display
   name, "I'm 18 or older", its consent line), exactly as built there.
4. 24 gap. `label` `muted` "Community rules", 8 gap, a numbered list (`accessibilityRole="list"` [`<ol>`]): rows
   `paddingVertical` 8 (the first 0 on top), a 1pt divider between, the number `metaM` `muted` in a 24 column, the
   rule `body`:
   1. "Be kind. No harassment, hate or threats."
   2. "Keep it about the event."
   3. "No selling tickets or advertising."
   4. "Only post photos you took. Ask before you post someone."
   5. "Nothing sexual, and nothing involving anyone under 18."
5. 16 gap. `bodyS` `muted` "The host and Sheltüh can hide messages and photos. Others see your display name, never
   your email or ticket."
6. 8 gap. `bodyS` `muted` "Chat is read-only from {Mon 16 Nov} and deleted on {Sun 14 Feb}." (from the API's timing;
   with the year when it isn't this year.)
7. 8 gap. `TextLink`s, underlined, black on the light sheet: "Community rules" and "Privacy Policy" (the browser, as
   fan 1.7 allows for legal pages).
8. **Footer:** a 1pt divider (`surfaceBorder` of the sheet's palette), padding 16 top, 16 sides, `insets.bottom + 16`
   bottom; a full-width `signal` "Join chat", busy "Joining…" [`.btn-signal .btn-lg w-full`, 24 above]. With the
   create form, "Join chat" creates the profile first, then joins. Never disabled: a missing name or tick shows the
   field errors.

States:
- **Join error:** `bodyS` `danger` (role alert) above the button. 403 email unconfirmed: "Confirm your email to join.
  We'll send you a code." with "Send code" (fan 5.10's ConfirmEmailPrompt flow). 403 suspended: "Your profile can't
  join chats right now." 404: the sheet closes and the screen shows "This chat isn't available" (§5.14). 429: "Too
  many tries. Wait a minute, then try again." Offline: "You're offline. Check your connection, then try again."
- **Success:** the sheet closes, the chat shows with focus on its header title, and "You've joined the chat." is said.

Fit: at 390 × 844 the panel is capped at 90% (760). The content above the footer runs about 610 and the footer 114,
so everything shows without scrolling, the top at about 84. At 320 × 568 and at large text the content scrolls under
the fixed header row, and the footer stays in view.

### 5.3 ChatHeader and the web rail (`mobile/src/fan/chat/ChatHeader.tsx`; web `components/event-chat/ChatPanel.tsx`, `EventRail.tsx`)

**App:** a row, `minHeight` 56, 8 side padding:
- Left: `back` 48, label "Back".
- Middle (`flex: 1`, 4 left padding): a Pressable link to the event page (`minHeight` 48): the event title
  `itemTitle`, 1 line; under it `metaS` `muted` "{n} members · {status}". Status: "Live" between the start and the
  end, "{Sat 8:00 pm}" before the start, "Read-only" once posting has closed. Label "{title}, {n} members, {status}",
  hint "Opens the event".
- Right: `photos` 48, label "Photos" (pushes the album; absent when the album is off), then `more` 48, label "Chat
  options".

**Chat options** (a `Sheet` of rows in the §5.8 row style):
- Host only, first: "Chat settings", a step with two switch rows (`accessibilityRole="switch"`, `minHeight` 56):
  "Chat on", "Photos on". Each applies at once, with its own busy state and a role-alert error ("Couldn't change
  that. Try again.") on failure.
- "Community rules": the rules (§5.2 items 4 and 7), read-only, no button.
- "Notifications" (slice 3): a switch row "Host updates".
- "Leave chat" (`light.danger` label): a confirm step "Leave the chat?" / "Your messages stay. You can join again
  while the chat is open." / danger outline "Leave", busy "Leaving…", and outline "Cancel". Done: back to the screen
  that opened the chat; "You've left the chat." said.

**Web panel header** (`THREAD_HEADER_CLASS`): left the event thumb 48 radius 8, 12 gap, a column: the h1 event title
`heading-h4` (a link to the event page, underlined on hover), then `font-mono text-sm text-muted` "128 members · Sat
14 Nov, 8:00 pm" ("· Read-only" after posting closes). Right, `THREAD_ACTION_CLASS` outline buttons: "Photos" (below
1280 only; the rail has it from 1280) and "More" (`more` 16 + the word), which opens the same options as a menu
(`role="menu"`) from 640, a bottom `<dialog>` below.

**Web rail** (≥ 1280 only, `aside aria-label="About this event"`, 320 wide, padding 24, its own scroll if needed):
1. The event image 272 × 153, radius 16 (§4.1).
2. 16 gap. The title `heading-h4`. 4 gap. `font-mono text-sm text-muted`, two lines: "Sat 14 Nov, 8:00 pm" and the
   venue and suburb.
3. 24 gap. A row: "Photos" `heading-h4` and the count `font-mono text-sm text-muted` at the right.
4. 12 gap. The 3 × 2 strip (§4.2), each tile a button opening the lightbox; with fewer than 6 photos, only those; with
   none, `body-s text-muted` "No photos yet." instead.
5. 16 gap. Link rows, `min-h-10` (40, a fine pointer here), `border-t border-surface-border`, `body-m` underlined,
   16 chevron: "See all photos", "Community rules", then "Leave chat" (no chevron).

### 5.4 Message (`mobile/src/fan/chat/MessageItem.tsx`; web `components/event-chat/ChatMessageList.tsx`)

**Runs.** Consecutive messages from one sender less than 5 minutes apart are a run. The first carries the name line;
the last carries the time and (others only) the avatar beside it. Gap 4 inside a run, 16 between runs.

**Others' message** (a row, `alignItems: "flex-end"`):
- Avatar column, 32 wide: the square beside the run's last bubble; empty above it. A member's photo thumbnail
  (`cover`), else initials (`tag` 12/16 `foreground` on `surface`, `initialsFor`). **A host's avatar is their host
  logo**, round under `fanLook.thumbShape` (fan 4.2), and their name is the host name. Avatars are decorative.
- 8 gap, then a column (gap 4):
  - Name line (first of a run): the name in `tag` `muted` (a host's in `foreground`). For a host, after the name, 8
    gap, the **host mark**: the two dots (`ui/Dots.tsx`: two 4 × 4 `brand.signal` squares, radius 1, 2 apart), 4 gap,
    "Host" in `tag` `foreground`.
  - Bubble: `surface` fill, radius 16, padding 12 / 16, `body` 16/24 `foreground`, `selectable`, plain text. No
    auto-linking, except a host's https links (plan D4), shown underlined in `foreground`, role "link".
  - Time (last of a run): inside the bubble, 4 under the text, `metaS` `muted`, start-aligned: "8:05 pm".

**Your message** (right-aligned column, no name, no avatar): bubble `foreground` (#fff) fill, `background` (#000)
text, the time inside it in `light.muted` #5c5a55, end-aligned. States:

| State | Time slot | Under the bubble (on black, end-aligned, 4 gap) | Label ends with |
| --- | --- | --- | --- |
| Sending (request out) | "Sending…" | | ", sending" |
| Waiting for a connection (offline queue) | "Waiting for connection" | | ", waiting to send" |
| Waiting out a busy room (§5.7) | "Waiting to send" | | ", waiting to send" |
| Sent | "8:07 pm" | | |
| Failed (any error except 429 and field errors) | empty | `alert` 16 `danger`, 4, `bodyS` `danger` "Not sent.", then text buttons "Try again" and "Delete" (48 targets) | ", not sent"; actions Try again, Delete |
| Refused (a field error: a link, too long, a filtered word) | empty | `bodyS` `danger` the API's sentence ("Links can't be posted here."), then "Edit" (puts the text back in the composer) and "Delete" | ", not sent" |

Retries reuse the same `clientId` (plan). The bubble's colours never change with its state.

**Hidden and removed:**
- Placeholder (member view): transparent, 1pt `surfaceBorder`, radius 16, padding 12 / 16, hugging its text in
  `bodyS` `muted`: "Message hidden" (the host or Sheltüh hid it; no reason given) or "Message removed" (Sheltüh
  removed it). Not tappable. Your own deleted messages just go.
- The author of a hidden message sees the placeholder too, with `metaS` `muted` under it: "Only the host and Sheltüh
  can see what it said." (§9, API item 5.)
- **Host and admin view:** the original text in a bubble with no fill, a 1pt `surfaceBorder` edge, text `muted`;
  under it `metaS` `muted` "Hidden by you" / "Hidden by the host" / "Hidden by Sheltüh" and the text button "Unhide"
  (48). Hosts don't see what Sheltüh removed.
- Messages from people you blocked or who blocked you, and from suspended members, are **absent**, never a
  placeholder (blocks are silent).

**Web:** `MessageList`'s `li` (`rounded-card px-4 py-3`, `body-s`, the Plex Mono time) plus the name line
(`label-tag text-muted`; a host `text-foreground` with the dots as two `size-1 rounded-[1px] bg-signal` squares in a
`gap-0.5` row, then "Host"), the `size-8 rounded-control` avatar, and the states above. Each row (`group/message`)
has a **More** button beside the bubble's outer edge (others: to its right; yours: to its left), `size-10` from 1024
with a fine pointer, `size-11` otherwise, `more` 20 in `text-muted`, label "More actions for {name}'s message" or
"More actions for your message". On `(hover: hover)` it shows while the row is hovered or has focus inside
(`opacity-0 group-hover/message:opacity-100 group-focus-within/message:opacity-100`); on `(hover: none)` it's always
shown. It's always in the tab order and always visible when focused.

### 5.5 Day breaks and event moments (`DayBreak.tsx`)

A row, `alignItems: "center"`, `columnGap` 12: a 1pt `surfaceBorder` line each side (`flex: 1`, decorative), the
words in `metaS` `muted` between, 24 above, 8 below. Not focusable; read in order.
- Day: "Today", "Yesterday", else "Sat 14 Nov" (with the year when it isn't this year).
- Event moments, inserted by the client from the event's times when there are messages on both sides: "Event starts ·
  8:00 pm", "Event ended · 11:30 pm" (§9 proposal 3).
- Web: the same in `font-mono text-xs text-muted`, `role="separator"` with an `aria-label` of the words.

### 5.6 Composer (`mobile/src/fan/chat/ChatComposer.tsx`; web `components/event-chat/ChatComposer.tsx` on the DM `Composer`'s patterns)

**App.** Bar: `background`, 1pt `surfaceBorder` on top, padding per §2.3. A row, `alignItems: "flex-end"`, gap 8:
- **Field** (`flex: 1`): `minHeight` 48, radius 8, `card` fill, 1.5 `foreground` stroke (2pt focused, the
  `fieldStroke` helper), `paddingHorizontal` 12, `paddingVertical` 10.5 (12 less the stroke, so the resting box is
  48), `body` 16/24, `multiline`, growing to 5 lines (136) then scrolling. Placeholder "Write a message" in `muted`.
  Accessibility label "Message the {event title} chat". `maxLength` 520 (the API refuses over 500; the counter says
  why).
- **Send:** `Button signal` "Send", `minHeight` 48, `paddingHorizontal` 16. Never busy and never disabled: a send is
  optimistic (the bubble shows "Sending…" at once and the field clears). An empty field: the tap does nothing but say
  "Write a message first." (polite).
- **Counter:** from 450 characters, `metaS` `muted` "468/500" above the field, end-aligned, 4 gap. Over 500 it's
  `danger`: "520/500. Shorten it to send." A send over 500 makes that the field's error and keeps the text.
- **Notice slot** above the row (8 gap), one line at most: the busy lines (§5.7) and the poll notices (§5.14).

**Web.** `MessageField` (`rows={1}`, `autoGrow`, `filled`, `labelHidden`, label "Message the {event} chat",
placeholder "Write a message…") with the trailing `Button variant="signal" size="sm" className="label-tag min-h-11
shrink-0 px-5"` "Send" (as the DM). Ctrl/Cmd+Enter sends, Enter is a new line, as the DM (§9 proposal 1). The
counter as above in `font-mono text-xs`. After a send, focus stays in the box.

**New messages button** (both): when the reader is more than 200 from the end and messages arrive, a button shows
centred, 8 above the composer bar: white fill and black label in the app (`solid`; web `.btn-solid`), radius 8,
`minHeight` 40 with a `hitSlop` of 4 (48 to touch; web `min-h-11`), padding 0 16, `button` "{k} new messages" ("New
message" for one) and `chevronDown` 16. A tap scrolls to the first new message and focuses it. It fades in and out
over 150 ms.

### 5.7 Bars that replace the composer (`ChatClosedBar.tsx`) and the busy line

The bar keeps the composer bar's box (padding, top line, `minHeight` 48 inside) so the list doesn't jump. `bodyS`
`muted`, start-aligned; an action, when there is one, is a text button at the end (48 target).

| State | Words | Action |
| --- | --- | --- |
| Read-only (posting closed) | "Chat closed on {Sun 15 Nov}. You can read it until {Sun 14 Feb}." | "Photos" (the album) |
| Chat off by the host (if the API still returns the messages) | "The host has turned chat off." | none |
| Paused by Sheltüh (admin lock) | "This chat is paused by Sheltüh." | none |
| Timed out (you) | "The host has timed you out until {9:40 pm}." or "…until the event ends." | none; the composer comes back at that time without a reload |
| Ticket refunded or sent on | "Only ticket holders can post. You can still read." | none |
| Email unconfirmed (403 on send) | "Confirm your email to post." | "Send code" |
| Suspended | "Your profile can't post right now." | none |
| Demo (web) | `DemoNotice` "Chat isn't available in this demo." above the DM demo's disabled composer | |

**Busy (429)** keeps the composer and fills the notice slot, `bodyS` `foreground` after a `recent` 16:
- **The room** (60 a minute per event): "Lots of messages right now. Try again in {12} s." The seconds count down
  from `Retry-After` (tabular). The unsent bubble reads "Waiting to send" and **sends itself** when the count ends
  (same `clientId`). Said once (polite), not every second.
- **You** (10 a minute, 120 an hour): "You're sending fast. Wait a minute, then try again." The bubble takes the
  Failed state, with Try again.

### 5.8 Message menu (`MessageMenu.tsx`): long press in the app, More on the web

**App:** a 400 ms long press on a bubble (with a selection haptic) opens a `Sheet`. Its header is the quoted message:
the name in `tag`, then the text in `bodyS` `muted`, 2 lines. Then rows: `minHeight` 56, icon 24, 16 gap, `body`
label, 1pt dividers, pressed `hover`, `accessibilityRole="button"`.

| Whose message | Rows, in order |
| --- | --- |
| Others' (member viewing) | Copy text (`copy`), Report message (`flag`), Block {name} (`block`) |
| Others' (host viewing) | Copy text, Hide message (`hide`), Time out {name} (`recent`), Report message, Block {name} |
| The host's (member viewing) | Copy text, Report message (no Block for the host in their own event; Report stays) |
| Hidden (host viewing) | Unhide message (`eye`), Time out {name} |
| Yours, sent | Copy text, Delete message (`trash`, `danger` label) |
| Yours, failed | Try again, Edit, Delete message |

**Web:** a menu (`role="menu"`, `menuitem`s, arrow keys, Esc closes and returns focus to More), anchored to More from
640: `bg-card border border-foreground rounded-control p-1`, items `min-h-11 lg:min-h-10 px-3 body-s` with their 20
icon, hover `bg-hover`. Below 640: a bottom `<dialog>` with the same rows.

**Steps inside the sheet** (the content swaps; focus goes to the new title):
- **Delete:** "Delete this message?" / "It's removed for everyone." / `danger` outline "Delete", outline "Cancel".
  Done: the bubble goes; "Message deleted." said.
- **Block:** "Block {name}?" / "You won't see each other's messages or photos in any event chat. We won't tell
  them." / `danger` outline "Block", outline "Cancel". Done: the sheet closes, their messages leave the list, "{name}
  blocked." said. A 404 closes it silently. 429: "You've blocked a lot of people today. Contact
  support@sheltuh.com.au if you need help." in the sheet.
- **Report:** "Report message" / `label` "Why are you reporting it?" / a radio group of the existing
  `REPORT_REASONS` (Harassment or bullying; Spam or a scam; Sexual or offensive content; Pretending to be someone
  else; Something else) / "Details (optional)", multiline, 500 / `bodyS` `muted` "We won't tell {name}. If someone is
  in danger, call 000." / a full-width `solid` "Send report", busy "Sending…". Done step: "Thanks for reporting it" /
  "We'll review it. You can also block {name}." / `outline` "Block {name}" and `solid` "Done". Errors in the sheet,
  role alert: no reason, "Choose a reason."; 429, "You've sent a lot of reports today. Try again tomorrow."; other,
  "Couldn't send the report. Try again."
- **Hide (host):** at once, no confirm, because it can be undone. The bubble takes the host-view hidden look with
  "Unhide". "Message hidden." said.
- **Time out (host):** "Time out {name}?" / "They can still read, but can't post in this chat." / radios "10
  minutes" (default), "1 hour", "Until the event ends" / `solid` "Time out", busy "Timing out…". Done: "{name} is
  timed out until 9:40 pm." said (§9, API item 3).

### 5.9 Album screen (`mobile/src/fan/album/AlbumScreen.tsx`; web `components/event-album/AlbumPage.tsx`)

**App** (wireframe `album-390`). FanHeader: Back; at the right `more` 48 "Album options" (host: "Album settings", the
"Photos on" switch; everyone: "Community rules"). The list header, 16 margins:
1. 8 top. h1 `title` "Photos" (header role). 4 gap. `metaM` `muted` "{Event title} · {n} photos".
2. 16 gap. The actions pair (fan 5.8: gap 16, `flexBasis` 144, so 171 each at 390; stacked at 320 and at large
   text): `signal` "Add photos" with `plus` 20 (members, while uploads are open) and `outline` "Save all" with
   `download` 20 (from 1 photo). With only one of them, it hugs the start. Not a member yet: `signal` "Join to add
   photos" opens the join sheet.
3. 12 gap. `bodyS` `muted` "For people at this event. Ask before you post someone. Deleted on {14 Feb}." After
   uploads close: "Adding photos closed on {Tue 17 Nov}. Deleted on {14 Feb}."
4. 16 gap. The upload tray (§5.10) and the Save all strip (§5.12) when active, 16 apart.
5. 16 gap. The grid (§3.1, §4.2), full bleed. While the next page loads: a static `metaS` `muted` "Loading more
   photos" row, 48 tall, centred. At the end: "That's every photo."

Tile: a Pressable, role "imagebutton" (iOS) / "button", labelled by the caption if there is one, else "Photo {i} of
{n}", then ", added by {name}" (", added by you"); hint "Opens the photo". Pressed: the tile at opacity 0.85 (a press
cue only; photos at rest are never dimmed or filtered).

**Web.** `page-container`; a `BackLink` "Back to the chat" (or "Back to {event}" from the event page); 24 gap; the
h1 `heading-page` "Photos"; 8 gap; `font-mono text-sm text-muted` "{Event} · Sat 14 Nov · 48 photos". From 768 the
actions sit at the right of the title block (`flex items-end justify-between`); below 768 they stack under it, full
width, 12 apart. "Add photos" `.btn-signal`, "Download all" `.btn-outline`. 16 gap, the notice line, 24 gap, the
grid: a `ul`, each `li` a `<button>` holding the `img` with its `alt`.

### 5.10 Upload flow (`mobile/src/fan/album/useUploads.ts`, `UploadTray.tsx`, `ReviewSheet.tsx`; web `components/event-album/Uploads.tsx`)

1. **Pick.** "Add photos" opens the system picker (`expo-image-picker`, `allowsMultipleSelection`, `selectionLimit` =
   the least of 10, 30 − yours and 1000 − the album's). Web: `<input type="file" multiple
   accept="image/jpeg,image/png,image/webp">`. More than the limit back: keep the first, say "Only the first {10} are
   added. Add the rest after these." A limit of 0: no picker; the tap says "You've added 30 photos, the most for one
   event." or "This album is full."
2. **Review** (`Sheet`, scrolling, inside a `KeyboardAvoidingView`; web `<dialog>`, 640 wide at most): title "Add {7}
   photos", then rows (`paddingVertical` 12, dividers): the 72 thumb, 12 gap, a column of a `TextField` "Caption
   (optional)" (`multiline`, 200, hint "Helps people using screen readers.") and a "Remove" text button (48). Then
   `bodyS` `muted` "People at this event can see and save these. Only add photos you took." (D14, pending legal).
   Pinned footer as §5.2 item 8: full-width `signal` "Add {7} photos". Removing the last row closes the sheet.
3. **Upload.** The sheet closes and the **upload tray** shows at the top of the album (the album opens if Add was
   started elsewhere):
   - Box: 1pt `surfaceBorder`, radius 16, `card` fill, padding 16, 16 margins.
   - Line 1: `itemTitle` "Adding {7} photos", and `metaM` `muted` "{3} done" at the right. 8 gap. A 4pt bar, radius 2:
     `surface` track, `foreground` fill drawn as `scaleX` of the bytes sent across the batch; `accessibilityRole=
     "progressbar"` with now/max and the text "3 of 7".
   - 12 gap. The thumbs, 56 radius 8, gap 8, scrolling sideways; under each, 4 gap, a 16 status glyph: none (waiting),
     `check` (done), `alert` `danger` (failed). Nothing is drawn on the thumbs.
   - 4 gap. Text buttons "Cancel" (stops the rest; finished ones stay), "Details" once something failed, and "Try
     again" after failures.
   - Each photo is shrunk to 2048 px and re-encoded on the device first (HEIC converted), then uploaded, two at a
     time at most.
   - Done: "{7} photos added" with `check` for 4 s, then the tray folds away; the new tiles lead the grid. Said once.
   - Errors per photo (listed by "Details"): "Too large to add." (over 8 MB after shrinking), "This file isn't a photo
     we can use." (type, failed conversion, image bomb), "The album is full.", "You've added 30 photos, the most for
     one event.", "Adding photos has closed.", "Couldn't upload. Check your connection." (network, timeout), "Too many
     uploads today. Try again tomorrow." (429). Summary: "{2} couldn't be added." in `bodyS` `danger`, role alert.
   - Leaving the album screen keeps the uploads going while the app is in front; going to the background pauses them;
     coming back resumes. An expired upload address (15 min) is asked for again silently.
4. **The same image twice:** counted as done, no message.

### 5.11 Viewer (`mobile/src/fan/album/PhotoViewer.tsx`; web `components/event-album/Lightbox.tsx`)

**App** (wireframe `viewer-390`). Black.
- **Top bar** (56): `close` 48 at the left ("Close"); `metaM` `foreground` "12 of 48" centred; `more` 48 at the right
  ("Photo options": Report photo; Hide photo for the host; Delete photo for yours).
- **Image area:** a horizontal paging `FlatList`, a photo `contain` on each page (the thumb scaled first, then
  `full.jpg`). Pinch zooms up to 3×; a double tap toggles 2×; panning while zoomed doesn't page.
- **Bottom block**, padding 16:
  - The caption in `body` `foreground`, 3 lines, then a "More" text button that opens it in full; absent when none.
  - 4 gap. `metaS` `muted` "Added by {Mia T.} · {Sat 14 Nov, 11:02 pm}" ("by you").
  - 12 gap. The action row: 4 equal cells, each `minHeight` 64, an icon 24 over a `metaS` label 4 below: "Previous"
    (`chevronLeft`), "Save" (`download`), "Share" (`share`), "Next" (`chevronRight`). At the ends Previous and Next
    take the `disabled` glyph, stay focusable and say "First photo" or "Last photo".
  - Then `insets.bottom`.
- **Save:** busy ("Saving…" under the glyph, which turns `disabled`), then `check` and "Saved" for 2 s; "Saved to
  Photos." said. Refused permission: an alert "Sheltüh can't save to your Photos" / "Allow it in Settings, then try
  again." / "Open Settings", "Cancel". Failure: "Couldn't save. Try again." (alert).
- **Share:** the native share sheet with the downloaded file. Never a link: there are no public links.
- **Hidden (host view):** above the caption, `hide` 16 and `bodyS` `foreground` "Hidden from members.", then an
  "Unhide" text button.
- **Removed while open** (the next list read drops it): that page shows `bodyS` `muted` "This photo isn't available
  any more." centred, and the counter updates.
- **Delete (yours):** an alert "Delete this photo?" / "It's removed for everyone." / "Delete" (destructive),
  "Cancel". The viewer then shows the next photo, or closes after the last.
- **Report reasons for photos:** "I'm in it and want it removed", "Involves someone under 18", "Nudity or sexual
  content", "Harassment or bullying", "Spam or a scam", "Something else". After either of the first two, the done
  step says "Thanks. The photo is hidden while we review it."

**Web.** A full-viewport `<dialog>` on black in both themes: the same three bands; the top bar `h-14`, buttons 44
(40 from 1024 with a fine pointer); the image `object-contain` in the space between the bars. Keyboard: ← and →
page, Esc closes; focus stays inside and returns to the tile on close. "Download" (`download` icon) is an `<a
href="…/download" download>` styled as the button. Share shows only where `navigator.share` takes files. Captions
`body-s`, meta `font-mono text-xs`.

### 5.12 Save all (app) and Download all (web)

**App** (`SaveAllStrip.tsx`, `expo-media-library`, add-only permission):
- "Save all" opens a `Sheet`: "Save all {48} photos?" / "About {40} MB. They go into your Photos one at a time, so keep
  Sheltüh open. Wi-Fi is best." / a full-width `solid` "Save all" (not orange: the album already has Add photos).
- **Strip** (the upload tray's box, under the actions): `itemTitle` "Saving to Photos" with `metaM` `muted` "{12} of
  {48}" at the right; the 4pt bar; text buttons "Pause" (or "Resume") and "Cancel".
- In the background it pauses; back in front it reads "Paused · {12} of {48} saved" with "Resume". The place is kept
  per event, so a later visit shows "Pick up where you left off · {12} of {48} saved" with "Resume" and "Start over".
- Done: "{48} photos saved to Photos." with `check` and a close button (48). Said once.
- Partly failed: "{46} saved. {2} couldn't be saved." in `danger`, with "Try again" (the failed ones only).
- Photos removed meanwhile are skipped silently.

**Web** (`DownloadAll.tsx`):
- Chromium (`showSaveFilePicker`): the system save dialog with `sheltuh-{slug}-photos.zip`, then a panel under the
  actions (`border border-surface-border rounded-card p-4`): "Downloading" (`body-m font-semibold`), `font-mono
  text-sm text-muted` "{12} of {48} · {9} of {40} MB", a 4px bar (`role="progressbar"`, `aria-valuenow`), and
  `.btn-outline` "Cancel". Done: `check` and "Saved {sheltuh-neon-static-photos.zip}".
- Other browsers: one part downloads straight away; more than one lists parts in the panel, "Part 1 · photos 1–300",
  "Part 2 · photos 301–480" (`.btn-outline min-h-11` each), each with the same progress while zipping.
- Errors: "Couldn't finish the download. {12} photos were saved. Try again." and "Try again" (from the failed photo,
  into a new file).

### 5.13 Event chats list (app `(fan)/chats/index.tsx`, slice 3; web Inbox group)

**App** rows: Pressable links, `minHeight` 88, `paddingVertical` 16, dividers. The event image 56 radius 8, 12 gap,
then a column: a top row of the title `itemTitle` (1 line, `flex: 1`) and the time `metaS` `muted` ("8:05 pm", "Sat",
"14 Nov"); under it the preview `bodyS` `muted`, 1 line: "{Mia T.}: {text}", "You: {text}" or "Message hidden".
Unread: an 8 × 8 `brand.signal` square (radius 1) before the time, and the label starts "Unread." Sections
"Active" and "Read-only" (`heading`, header role, 32 between). With no chats the Me row isn't shown, so there's no
empty state.

**Web**: in `Inbox.tsx`, above the conversations: the group label `eyebrow text-muted` "Event chats" (8 below), rows
as the DM rows with the 44 event thumb (radius 8) for the avatar, the title, the Plex Mono time, a one-line `body-s
text-muted` preview, the DM's orange unread mark and "Unread:" prefix. Then "Messages" labels the DM group. The open
chat's row is white with `aria-current="page"`.

### 5.14 Screen states (chat and album)

| State | App | Web |
| --- | --- | --- |
| Loading, nothing cached | **Flat skeleton** (06 D), static, no shimmer. Chat: three others' rows (a 32 square, then `surface` boxes radius 16 of 180 × 48, 220 × 72, 140 × 48) and two of yours (200 × 48, 120 × 48), alternating, 16 apart, from the foot. Album: 12 `surface` tiles. Container label "Loading the chat" or "Loading photos", `busy` | the same shapes in `bg-surface`, `aria-busy="true"`, sr-only "Loading the chat" |
| Cached (app) | the cached page at once, then the first poll | n/a |
| Empty chat | 64 above, centred column: `heading` "Be the first to say hi", 8 gap, `bodyS` `muted` "Messages here are for people going to {event}." | `display-m` "BE THE FIRST TO SAY HI" (`aria-hidden`) with sr-only "Be the first to say hi", 16 gap, the `body-s text-muted` line |
| Empty album | `heading` "No photos yet", `bodyS` `muted` "Add yours during or after the event." (uploads open) or "No one added photos." (closed) | `display-m` "NO PHOTOS YET", same lines |
| Error, nothing shown | `StateMessage alert` "Couldn't load the chat" / "Couldn't load the photos", the error's message, "Try again" | the same in a `THREAD_STATE_CLASS` panel, `Notice tone="danger"` |
| A poll failed (content shown) | the notice slot: `recent` 16 + `metaS` `muted` "Can't reach Sheltüh. Trying again." (polite, said once); clears on the next success | `text-xs text-muted` line at the end of the list, as the DM |
| Offline | the notice slot: "You're offline. Messages send when you're back."; sends queue (§5.4) | the same line |
| Not available (404) | `StateMessage` "This chat isn't available", "It may have closed, or you no longer have a ticket.", "Back to the event" | the same, in the panel |
| Chat off (no messages returned) | `StateMessage` "Chat is off for this event", "The host has turned it off." | the same |
| Deleted (after retention) | entry points gone; an old link shows "This chat has been deleted", "Chats and photos are deleted 90 days after the event." | the same |
| 429 on load | "Lots of people are here right now. Try again in a minute." and "Try again" | the same |

## 6. Copy (all new strings)

Sentence case; {braces} are values; curly apostrophes in code, as the existing files use.

| Where | Copy |
| --- | --- |
| Entry, chat | "Event chat"; "Join to talk with people going"; "{n} members · {k} new"; "Members only"; "Read-only · deleted {d MMM}" |
| Entry, photos | "Photos"; "{n} photos"; "Add the first photos"; "{n} photos · save them by {d MMM}" |
| Join sheet | "Join the chat"; "You'll show as"; "Change"; "Community rules"; the five rules (§5.2); "The host and Sheltüh can hide messages and photos. Others see your display name, never your email or ticket."; "Chat is read-only from {date} and deleted on {date}."; "Join chat"; "Joining…"; "You've joined the chat." |
| Composer | "Write a message"; "Send"; "Write a message first."; "{n}/500"; "{n}/500. Shorten it to send." |
| Message states | "Sending…"; "Waiting for connection"; "Waiting to send"; "Not sent."; "Try again"; "Edit"; "Delete" |
| Placeholders | "Message hidden"; "Message removed"; "Only the host and Sheltüh can see what it said."; "Hidden by you"; "Hidden by the host"; "Hidden by Sheltüh"; "Unhide" |
| Host mark | "Host" |
| Breaks | "Today"; "Yesterday"; "Event starts · {time}"; "Event ended · {time}" |
| Bars | "Chat closed on {date}. You can read it until {date}."; "The host has turned chat off."; "This chat is paused by Sheltüh."; "The host has timed you out until {time}."; "…until the event ends."; "Only ticket holders can post. You can still read."; "Confirm your email to post."; "Your profile can't post right now." |
| Busy | "Lots of messages right now. Try again in {n} s."; "You're sending fast. Wait a minute, then try again." |
| New messages | "{k} new messages"; "New message" |
| Menus | "Copy text"; "Report message"; "Block {name}"; "Hide message"; "Time out {name}"; "Unhide message"; "Delete message"; "Chat options"; "Chat settings"; "Chat on"; "Photos on"; "Notifications"; "Host updates"; "Leave chat"; "Album options"; "Album settings" |
| Confirms | "Delete this message?" / "It's removed for everyone."; "Block {name}?" / "You won't see each other's messages or photos in any event chat. We won't tell them."; "Leave the chat?" / "Your messages stay. You can join again while the chat is open."; "Time out {name}?" / "They can still read, but can't post in this chat." / "10 minutes", "1 hour", "Until the event ends"; "Time out"; "Timing out…"; "Leave"; "Leaving…" |
| Results said | "Message deleted."; "{name} blocked."; "Message hidden."; "{name} is timed out until {time}."; "You've left the chat."; "Couldn't change that. Try again." |
| Report | "Report message"; "Report photo"; "Why are you reporting it?"; message reasons (§5.8); photo reasons (§5.11); "Details (optional)"; "We won't tell {name}. If someone is in danger, call 000."; "Send report"; "Sending…"; "Thanks for reporting it"; "We'll review it. You can also block {name}."; "Thanks. The photo is hidden while we review it."; "Choose a reason."; "You've sent a lot of reports today. Try again tomorrow."; "Couldn't send the report. Try again." |
| Album | "Photos"; "{Event} · {n} photos"; "Add photos"; "Join to add photos"; "Save all"; "Download all"; "For people at this event. Ask before you post someone. Deleted on {date}."; "Adding photos closed on {date}. Deleted on {date}."; "Loading more photos"; "That's every photo."; "Hidden" |
| Upload | "Add {n} photos"; "Caption (optional)"; "Helps people using screen readers."; "Remove"; "People at this event can see and save these. Only add photos you took."; "Adding {n} photos"; "{k} done"; "{n} photos added"; "{k} couldn't be added."; "Details"; "Cancel"; the per-photo errors (§5.10); "Only the first {n} are added. Add the rest after these."; "You've added 30 photos, the most for one event."; "This album is full."; "Adding photos has closed." |
| Viewer | "{i} of {n}"; "Added by {name} · {when}"; "Previous"; "Next"; "Save"; "Saving…"; "Saved"; "Share"; "Download"; "First photo"; "Last photo"; "Saved to Photos."; "Sheltüh can't save to your Photos" / "Allow it in Settings, then try again." / "Open Settings"; "Couldn't save. Try again."; "Hidden from members."; "This photo isn't available any more."; "Delete this photo?" |
| Save all | "Save all {n} photos?"; "About {m} MB. They go into your Photos one at a time, so keep Sheltüh open. Wi-Fi is best."; "Saving to Photos"; "{k} of {n}"; "Pause"; "Resume"; "Paused · {k} of {n} saved"; "Pick up where you left off · {k} of {n} saved"; "Start over"; "{n} photos saved to Photos."; "{k} saved. {f} couldn't be saved." |
| Download all (web) | "Downloading"; "{k} of {n} · {a} of {b} MB"; "Saved {filename}"; "Part {i} · photos {a}–{b}"; "Couldn't finish the download. {k} photos were saved. Try again." |
| Event chats | "Event chats"; "Active"; "Read-only"; "You: {text}" |
| States | §5.14 |
| Push (slice 3; D11 pending) | "The host posted in the {event} chat."; "Photos from {event} are up."; "Photos from {event} are deleted in 7 days. Save the ones you want." No message text and no names |

## 7. Accessibility (WCAG 2.2 AA)

**Structure and names.**
- **App:** each message is **one element**: "{Mia T.}, {8:05 pm}: {text}", "{Here & Now}, host, {8:05 pm}: {text}",
  "You, {8:07 pm}: {text}, not sent". Messages in a run each carry the sender and time in their label, even where the
  name or time isn't drawn. Day breaks are text elements. Reading order is oldest to newest: if the list is built
  inverted, check the order with VoiceOver and TalkBack (Android reverses inverted lists); otherwise build it
  non-inverted with `maintainVisibleContentPosition`.
- **Web:** a `<section aria-labelledby>` with an sr-only h2 "Messages"; an `<ol aria-label="Messages in the {event}
  chat">`; each `li tabIndex={-1}` with the sr-only "{name}:" (and ", host") prefix, as `MessageList`. **No
  `role="log"`**: it would read every poll.
- **Long press is never the only way.** App messages and tiles carry `accessibilityActions` (the §5.8 rows for that
  message: Copy text, Report, Block, Hide, Time out, Delete, Try again) handled in `onAccessibilityAction`; Voice
  Control's "long press" works too. Web: the visible, focusable More button.
- The host mark's dots are decorative; "host" is in the label.
- Every icon button is labelled; every tile has alt text (§5.9).

**Announcements** (app `announceQueued`; web the page's single `role="status"` region):
- New messages, only while the chat is on screen and the reader is at the end: at most **one every 10 s**, names only,
  never the text: "New message from Mia T.", "3 new messages.", "New message from the host." Scrolled up, the New
  messages button says it instead.
- A send: nothing on success (focus stays in the field and the bubble is in view); "Message not sent." as an alert on
  failure.
- Busy: once per occurrence. Joins, leaves, deletes, blocks, hides and time-outs: their result lines (§6).
- Uploads: "Adding {n} photos." at the start, "{n} photos added." or "{k} couldn't be added." at the end. Progress is
  never announced step by step; the progress bar's value can be read at any time. Save all the same.

**Focus.**

| Event | Focus goes to |
| --- | --- |
| Chat opens | the header title (app), the panel's h1 (web) |
| Join succeeds | the chat's header title |
| Send | stays in the field |
| Send failed | stays in the field (the failure is said); Try again follows the bubble in the focus order |
| A menu or sheet opens / closes | its title / the message (or tile) it came from |
| Report or block done | the done step's title; on close, the message, or, if it's gone, the next message, else the composer |
| Load earlier | the first message loaded. With a screen reader on, older pages load only by a "Load earlier messages" button (48) at the top, never by scrolling alone |
| Viewer opens / closes | the counter "12 of 48" / the tile that opened it |
| Previous / Next in the viewer | stays on the button; the new "13 of 48" is said |
| Uploads finish | doesn't move |

**Other.**
- Targets: 48 in the app; 44, or 40 with a fine pointer from 1024, on the web (§2.3).
- Large text (`fontScale >= 1.35`): bubbles widen to column − 48; names wrap; the header title wraps to 2 lines; the
  album's actions stack; the viewer's labels wrap. Nothing truncates except the header title and list previews,
  whose full text is in their labels.
- Colour is never the only signal: a failed send has an icon and words; unread has the word in the label; hidden
  states have words; the host has the word "Host".
- Timing: the busy countdown is a server limit (exempt) and sends by itself; the read-only and deletion dates are
  stated in advance.
- Swiping in the viewer has Previous and Next buttons (2.5.7); pinch zoom has double tap, and nothing needs zoom to
  be read.
- Web at 320 px and 400% zoom: the panel stacks, the rail is gone, nothing scrolls sideways.
- Nothing depends on Reduce Transparency or Bold Text.

## 8. Motion

| What | How | Reduced motion |
| --- | --- | --- |
| Chat, album and Event chats screens opening | push from the right (12 D), the platform's stack transition | none (`animation: "none"`); web pages swap |
| Sheets (join, menus, report, review, Save all) | slide up from 100% over 200 ms while the scrim fades in over 150 ms; close in 150 ms (11 B) | appear and go at once |
| Incoming messages | opacity 0 → 1 over 150 ms (web `.fade-in`; app native driver), only when the reader is at the end | instant |
| Your sent message | instant (optimistic), no slide | same |
| Message states, hide and unhide, removals | instant swap | same |
| New messages button | fade in and out, 150 ms | instant |
| Album tiles and viewer images arriving late | fade in over grey, 150 ms (04 B) | instant |
| Viewer open and close (app) | fullScreenModal fade, 150 ms; no zoom from the tile | none |
| Viewer paging and zoom | native paging and pinch, moved by the person's finger | Previous and Next page without animation; gestures unchanged |
| Upload and Save all bars | `scaleX` from the left, 150 ms per update (transform only) | jumps |
| Loading | flat skeleton, static (06 D) | same |
| "Saved", check marks | instant swap | same |

Nothing loops, pulses or shimmers. No typing indicators, no confetti, no bounce. Haptics (app): a selection haptic on
long press and on Save, kept under reduced motion.

## 9. Dependencies, proposals and out of scope

**What the UI needs from the API** (backend; check against the plan's routes):
1. Message items: `messageId`, `seq`, `body`, `sentAt`, `clientId` (yours), `sender { chatMemberId, displayName,
   avatarThumbUrl | null, role: "member" | "host" | "admin", isYou }`, `hidden: null | { by: "host" | "admin" }`,
   and the hidden body for hosts and admins only. A host sender carries the **host name and logo**, not a member
   profile.
2. `GET …/chat`: the timing (`opensAt`, `postingClosesAt`, `deletesAt`, `uploadsOpenAt`, `uploadsCloseAt`), the state
   (`open | read_only | off | locked`), `me { joined, role, mutedUntil, canPost, reason }`, the member count (hidden
   under 3), the unread count and the photo count, so the entry points render from one call.
3. Time out takes a duration or "until the end".
4. Photo items: `photoId`, `width`, `height`, `caption`, `uploader { displayName, isYou }`, `addedAt`, `thumbUrl`,
   `fullUrl`, `hidden`.
5. What the author of a hidden message gets: the placeholder (recommended, §5.4) or their own text.

**Frontend changes outside the new folders:** `MessagesFrame` (the `events` segment; the album page without the
list), `Inbox` (the Event chats group), `WhosGoing`'s column (the community links), `/checkout/success`, `/tickets`;
in the app, the event page, the ticket screen, Me and `Icon.tsx` (nine icons); the admin `ReportQueue` labels "Event
chat message" and "Event photo".

**New libraries (owner, D13):** `expo-image-picker` (check whether it's already in), `expo-media-library` (Save,
Save all), and `client-zip` or a hand-written zip on the web.

**Proposals for the manager (behaviour, not decided here):**
1. Enter sends on fine-pointer devices, in both event chats and DMs (Shift+Enter for a new line). Today the DM uses
   Ctrl/Cmd+Enter, and this spec keeps that until decided.
2. Show the hidden-message placeholder to its author with the §5.4 line, rather than hiding the hide from them.
3. The event moments ("Event starts", "Event ended"), inserted by the client.
4. `albumGrid: "bleed"` (radius-0 contact sheet) as the default, against fan rule 4's radius 16 for things you look
   at. The switch keeps the inset look one constant away.
5. The web album page full width, without the conversation list.
6. A `?photo={photoId}` query on the web album, so Back closes the lightbox and a member can copy a link to a photo
   (members only, never public).
7. A new app route, `(fan)/chats/index.tsx`, for Event chats (slice 3).

**Out of scope (hidden, not dead):** photos inside the chat, reactions, replies and threads, typing indicators, read
receipts, mentions, pinned host posts, slow mode, the host dashboard's community tab, staff moderators, push settings
beyond "Host updates", video, GIFs, original-resolution downloads, public share links, face recognition.

**Image pipeline (backend):** the two server sizes, CORS and the CSP entries for the storage host, and small event
thumbnails for the 56 and 44 list images (fan 4.1).
