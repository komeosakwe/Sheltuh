# App, fan side, milestone B1: design spec

Status: for build. Covers B1.1 to B1.3 of the B1 plan (shell, feed, event page, location sheet, host page, search,
filters, Me). Source frames: Figma "App v5" A3, A6, A7, A8, B1, F1, F2, F5, G1, G2, G3. Where the frames and the brand
rules (`docs/design-system.md`, `mobile/src/theme/tokens.ts`) disagree, this spec follows the brand rules; every
override is listed in section 9 so the owner can reverse it.

Units are points (pt). `space(n)` is `n × 8`. All colours are tokens, never literals in components.

## 1. Principles

1. **The photo leads, the words sit beside it.** Nothing is ever drawn on an event image: tags, titles and prices go
   below or beside it. So every image can be cropped freely and contrast never depends on a photo.
2. **Scale contrast, not colour, makes hierarchy.** A 32pt title against 14pt facts on black does the work. Facts
   are white or grey, never orange.
3. **One orange thing per screen.** Signal Orange is the event page's Get tickets button and the two-dot "selected"
   mark. Everything else is black, white and greys. Orange keeps its meaning because it is rare.
4. **Tap shapes are radius 8, look shapes radius 16, people are round.** No pills. Small thumbnails (96pt or less)
   use 8, because 16 on a small square reads as a blob.
5. **Every tappable thing is at least 48pt in both directions, and every layout grows with the text.** Heights are
   minimums, never fixed; rows reflow at large text instead of truncating.
6. **Hidden, not dead.** Anything B1 can't do (Save, Follow, map, bell, "+", Saved, distance, friends) is absent,
   never a disabled placeholder.

## 2. Tokens (`mobile/src/theme/tokens.ts`)

Fan screens are always dark: `(fan)/_layout.tsx` wraps in `<PaletteScope palette={dark}>`. Existing `dark` values
are unchanged.

### 2.1 Colour

Add to `Palette` (and `PALETTE_CSS_VARS`): `hover` → `--hover`. Light `#fffae7`, Dark `#1a1a1a`, door `#1a1a1a`
(the web's dark value; door doesn't use it). Use: pressed fill of cards, rows and unselected chips only.

Add `tag` (each with `TAG_CSS_VARS` mapping to the `[data-tag]` block's `--tag-tint-dark` / `--tag-ink-dark`):

| key | tint (fill) | ink (text) |
| --- | --- | --- |
| `liveMusic` | #2a2340 | #c9b8ff |
| `art` | #1b2a3a | #a8cdf2 |
| `workshop` | #3a2a1a | #f3c48e |
| `popUp` | #1b3022 | #a3d9ae |
| `theatre` | #3a1e25 | #f0afbf |
| `fashion` | #3a3014 | #f0d27a |
| `neutral` (also free, sold out, ended, reserved seating) | #171715 | #d6d3cc |

`soon` is not used in B1.

Text pairs used (WCAG 2.2 AA; all text pairs at least 4.5:1):

| Text | On | Ratio | Use |
| --- | --- | --- | --- |
| `foreground` #fff | `background` #000 | 21:1 | titles, body, facts |
| `muted` #a3a3a3 | #000 / `card` #141414 / `surface` #1f1f1f | 8.3 / 7.3 / 6.5:1 | secondary facts, group labels |
| #fff | `hover` #1a1a1a | 17:1 | pressed rows |
| #000 | `brand.signal` #ff4800 | 6.18:1 | Get tickets only |
| #000 | #fff (selected chip) | 21:1 | selected chips, day cells |
| `danger` #ff6b5e | #000 / #141414 | above 4.5:1 | inline errors |
| tag ink | tag tint | at least 4.5:1 | `tests/tag-contrast.test.ts` pins the web values |
| `disabled` #5c5c5c | #000 | 3.1:1 | disabled labels only (exempt) |

Non-text: control boundaries use `foreground` (21:1). `surfaceBorder` #333 is for 1pt dividers only, never as the
only edge of something tappable.

### 2.2 Type (Instrument Sans only; no Bootzy in the app)

Existing styles stay. Add these to `type` (RN `letterSpacing` is in pt):

| Token | Family | Size/line | Tracking | Case | Use |
| --- | --- | --- | --- | --- | --- |
| `display` | `fonts.bold` | 32/40 | -0.5 (web heading-h1, -0.015em) | as entered | event title, host name |
| `title` (exists) | bold | 28/34 | 0 | sentence | tab screen h1 (For you, Me) |
| `heading` (exists) | bold | 20/26 | 0 | sentence | card title, section heads, sheet titles |
| `itemTitle` | `fonts.semibold` | 16/22 | 0 | as entered | EventRow title, ticket name, venue name, list rows |
| `body` (exists) | regular | 16/24 | 0 | sentence | About, bio, rows' labels |
| `bodyS` (exists) | regular | 14/20 | 0 | sentence | notes, empty-state lines |
| `label` (exists) | medium | 14/20 | 0 | sentence | group labels, price |
| `button` (exists) | semibold | 16/20 | 0 | sentence | buttons, chips |
| `metaM` | `fonts.regular` | 14/20, `fontVariant: ["tabular-nums"]` | 0 | as written | dates, times, places, counts |
| `metaS` | regular | 12/16, tabular | 0 | as written | Good to know labels, weekday in DayStrip, version |
| `tag` | `fonts.medium` | 12/16 | 0 | sentence | CategoryTag |

`metaM` / `metaS` equal the web's `mono-m` / `mono-s` (Instrument Sans with tabular figures, owner decision 13 Nov
2026); `tokens.test.ts` checks their sizes. IBM Plex Mono is not used on fan screens. Never `textTransform:
"uppercase"` on titles, venues or addresses.

**Dynamic type.** Every `Text` keeps `allowFontScaling`. Caps (`maxFontSizeMultiplier`): `display` and `title` 1.6;
`tag` and chip labels 2.0; everything else uncapped. Read `useWindowDimensions().fontScale`; **large text** below
means `fontScale >= 1.35`. Under large text, the layouts reflow as each component says (stacking, more lines).

### 2.3 Spacing, radius, stroke, size

- Spacing: `space()` steps only: 4, 8, 12, 16, 24, 32, 40, 48, 64. Screen margin 16. Section gap 32. Group gap 24.
- Radius: `radius.control` 8 (chips, buttons, inputs, tags, day cells, thumbnails at 96pt or less, host logos);
  `radius.card` 16 (event images on cards and the event page, host cover, location card, sheet top corners).
  Circles: none in B1 (no people's faces yet).
- Stroke: `strokeControl` 1.5 in `foreground` on inputs, unselected chips, outline buttons. 2 on a focused input.
- Divider: 1pt (`StyleSheet.hairlineWidth` is too faint on 3x screens) in `surfaceBorder`.
- `TARGET_MIN` 48 for every target (the 44pt requirement is met with margin).
- Icon sizes: 24 (tab bar, header, rows), 20 (inside inputs and links), 16 (chips' trailing marks).

## 3. Layout and grid

- One column at every width. Content column: full width minus 16 + 16 margins, at most 560 wide, centred (as
  `Screen`). At 320 wide the column is 288; at 390, 358; on tablets, 560.
- Safe areas: tab screens pad the top by `insets.top + 8`. The tab bar adds `insets.bottom`. Stack screens (event,
  host) put their header below `insets.top`. The buy bar adds `insets.bottom`. Sheets add `insets.bottom + 16`.
  Landscape: horizontal insets are added to the 16 margins (`insets.left`, `insets.right`).
- Status bar: `light` on every fan screen.
- Lists are `FlatList`s; the column's max width applies to `contentContainerStyle`.

## 4. Imagery

### 4.1 `EventImage` (`mobile/src/fan/EventImage.tsx`)

Props: `event`, `aspect`, `radius`, `dimmed?`. Decorative: `accessible={false}`, the words carry meaning.

| Context | Box | Radius |
| --- | --- | --- |
| EventCard (feed) | 2:1, column width | 16 |
| Event page | 4:3, column width | 16 |
| EventRow | 80 × 80 | 8 |
| Search suggestion (event) | 48 × 48 | 8 |

- **Landscape or square photo** (source width ≥ height, read from expo-image `onLoad`): `contentFit="cover"`,
  `contentPosition={{ left: \`${focus.x}%\`, top: \`${focus.y}%\` }}` from `imageFocus`, centre when absent.
- **Portrait photo in a box that isn't portrait** (cards, event page): shown whole. Back layer: the same source,
  `cover`, `blurRadius={24}`, opacity 0.6, on `surface`. Front layer: `contentFit="contain"`. Rows and suggestions
  (square boxes) always `cover`.
- Loading: the box is `surface` #1f1f1f. expo-image `transition={150}` (0 under reduced motion),
  `cachePolicy="disk"`.
- `dimmed` (sold out, ended): opacity 0.6 on the image only.
- **Fallback** (no `imageUrl`, or load error): `PosterArt`, a react-native-svg port of the web's `renderPattern`
  (`components/EventArt.tsx`): `viewBox="0 0 100 100"`, `preserveAspectRatio="xMidYMid slice"`, the box filled
  with `poster.background`, the same eight patterns and colours from `assignPoster`. No text on it. The poster's
  orange is part of the generated artwork (an existing brand colourway), not a UI accent.
- **Backend dependency:** event images are full size (up to 2 MB). A thumbnail variant for rows and suggestions is a
  later backend change; until then rows decode the full image at 80pt (expo-image downsamples).

### 4.2 Host images

- Cover (`coverSmallUrl`): column width, height = width × 2/7, at least 176; `cover`, centred; radius 16. Absent:
  no cover box at all.
- Logo (`logoUrl`): 96 × 96 on the host page, 40 × 40 in rows; radius 8, or a circle by default (`thumbShape`,
  §9 #11); `cover`. Absent: `initials` in `heading` (96) or `label` (40), `foreground` on `surface`, centred.

## 5. Components

Pressed feedback is a fill change, applied instantly (no animation). There is no hover on touch. Keyboard focus
(iPad and Android hardware keyboards, Full Keyboard Access): every Pressable is `focusable`; when focused it draws a
2pt `foreground` border offset 2pt outside (a wrapping View with `borderRadius` + 2). Disabled: no fill change on
press, `accessibilityState.disabled`.

### 5.1 `Icon` (`mobile/src/ui/Icon.tsx`)

`<Icon name size color />`, react-native-svg, `viewBox="0 0 24 24"`, live area 20 (2 inset), stroke 1.5,
`strokeLinecap="square"`, `strokeLinejoin="miter"` (the hard edge of `DoorIcon`), no fills except where noted.
Always hidden from screen readers (`accessibilityElementsHidden`, `importantForAccessibility="no-hide-descendants"`);
the Pressable around it carries the label.

| name | Drawing | Used in |
| --- | --- | --- |
| `scene` | map pin: teardrop 14 wide, 18 tall, 5pt ring inside | tab bar |
| `search` | 7pt-radius circle, handle 45° to the corner | tab bar, search field, scene suggestion |
| `me` | head circle r 4 at top, shoulders arc below | tab bar |
| `back` | chevron left, 7 × 14 | headers |
| `chevronRight` | chevron right, 5 × 10 | rows that navigate |
| `chevronDown` | chevron down, 10 × 5 | menu chips |
| `close` | X, 12 × 12 | removable chips, clear field, sheet close |
| `share` | iOS: square open at top with arrow up; Android: three 2.5pt nodes joined | headers |
| `filter` | three horizontal lines 16 / 12 / 8 long, centred | search |
| `recent` | clock: circle r 9, hands to 12 and 3 | recent searches |
| `copy` | two offset 12 × 14 rectangles | location sheet |
| `map` | folded map, three panels | location sheet |
| `directions` | diamond 18 with a right-turn arrow | location sheet |
| `external` | arrow up-right, 10 × 10, with corner bracket | outside links |
| `check` | tick 14 × 10 | "Copied" |
| `alert` | triangle with a bar and a dot (as `DoorIcon` at 1.5 stroke) | refresh notice |

No icon library, no emoji, no social-network logos (links are labelled in words).

### 5.2 `TabBar` (`mobile/src/ui/TabBar.tsx`)

- Full width, flush to the bottom edge; `background` #000; 1pt top border `surfaceBorder`. Row height 56, plus
  `insets.bottom`. Tabs share the width equally: Scene, Search, Me (Search arrives in B1.3; until then two tabs).
- Each tab: a Pressable filling its cell (at least 48 × 48), icon 24 centred. Below the icon, 6pt down, a 12pt-wide
  slot for the selected mark.
- Unselected: icon `muted` #a3a3a3. Selected: icon `foreground` #fff plus the **two dots** (two 4 × 4 squares, radius
  1, 2 apart, `brand.signal`) centred in the slot. Pressed: a 48 × 40 `hover` rect, radius 8, behind icon and dots.
- Accessibility: `accessibilityRole="tab"`, `accessibilityLabel` "Scene" / "Search" / "Me",
  `accessibilityState={{ selected }}`; the row has `accessibilityRole="tablist"`. iOS:
  `accessibilityShowsLargeContentViewer` with `accessibilityLargeContentTitle` set to the same names, so a long press
  shows the label at large text.
- Re-tapping the selected tab scrolls its list to the top (animated unless reduced motion).
- Android: hidden while the keyboard is open.

### 5.3 `Chip` (`mobile/src/ui/Chip.tsx`)

One shape, three uses. `minHeight` 48, `paddingHorizontal` 16, radius 8, label `button` 16/20, icon gap 8. Never
wider than its row; at large text the label may wrap to 2 lines (chip grows in height).

| State | Fill | Stroke | Label | Extras |
| --- | --- | --- | --- | --- |
| Unselected | none | 1.5 `foreground` | `foreground` | |
| Unselected, pressed | `hover` | 1.5 `foreground` | `foreground` | |
| Selected | `foreground` #fff | none (same box size) | `background` #000 | the two orange dots (4 × 4, radius 1, gap 2) before the label, 8 gap |
| Selected, pressed | #fff at opacity 0.85 | | | |
| Disabled | none | 1.5 `disabled` | `disabled` | |

Variants:
- **Option** (`kind="option"`): in single-select groups (When, Price, Scenes) the group is
  `accessibilityRole="radiogroup"` with a label ("When"), each chip `accessibilityRole="radio"`,
  `accessibilityState={{ checked: selected }}`.
- **Menu** (`kind="menu"`, Scene's filter row): trailing `chevronDown` 16. Label shows the section name when unset
  ("When", "Price", "Scene") and the value when set ("This weekend", "Free – A$30", "Live music"); selected when set.
  `accessibilityRole="button"`, label "When, This weekend" or "When, any", hint "Opens when options".
- **Removable** (`kind="remove"`, G3's active filters): always selected look, trailing `close` 16. The whole chip
  removes the filter. Label "Remove filter: This weekend".

Chip rows: horizontal `ScrollView`, 16 side padding, gap 8, `showsHorizontalScrollIndicator={false}`; in sheets,
`flexWrap: "wrap"`, gap 8.

### 5.4 `CategoryTag` (`mobile/src/fan/CategoryTag.tsx`)

Non-interactive. `minHeight` 24, `paddingHorizontal` 8, `paddingVertical` 4, radius 8, `tag` 12/16, fill and text
from `tag` (2.1). Tones: the category's own; `neutral` for "Sold out", "Ended", "Reserved seating". No "Free" tag
on cards (the price says it). Tags sit in a wrapping row, gap 8. Read as part of the parent's label, not separately.

### 5.5 `EventCard` (`mobile/src/fan/EventCard.tsx`, feed)

Anatomy, top to bottom, inside one Pressable:
1. `EventImage` 2:1, radius 16.
2. 12 gap. Tags row: category (always), then "Sold out" / "Ended" / "Reserved seating" from `cardState`.
3. 8 gap. Title row: title (`heading` 20/26, `numberOfLines` 2; 4 at large text) with `flex: 1`; price on the
   right (`label` 14/20, `foreground`, tabular, no shrink, 12 gap, aligned to the title's first line). At large
   text the price moves to its own line after the facts.
4. 4 gap. When (`metaM`, `foreground`): `cardWhenParts(event, now).join(" · ")`, 1 line (2 at large text).
5. Where (`metaM`, `muted`): `cardWhereLabel`, 1 line (2 at large text). Omitted when empty.

- Price text: `formatCardPriceLabel` (all-inclusive, from shared `lib/pricing`). If it returns null or
  `EXTERNAL_NO_PRICE_LABEL`, no price is shown. Sold-out events show no price (the tag says it). The app never
  computes or shows a fee figure.
- Box: `padding` 8, radius 16, so the image's edges sit 8 inside the card; the list's own horizontal padding is 8,
  so the image is 16 from the screen edge. Cards are 24 apart. No dividers, no shadow, no stroke.
- States: pressed → card fill `hover`. Sold out / ended → image dimmed (4.1). Image loading/fallback per 4.1.
- No Save, Follow, host row, going row or share on the card in B1.
- Accessibility: `accessibilityRole="link"`, one label, comma-joined: "{title}, {when}, {where}, {price}, {state
  tags}, {category}". Example: "Here & Now, Sat 14 Nov · 5pm, Coburg North, VIC · Interconnect Studio, From A$24.88,
  Live music". Tap pushes `/events/{slug}`.

### 5.6 `EventRow` (`mobile/src/fan/EventRow.tsx`, search results, host page, Coming up)

- Pressable row, `minHeight` 112, `paddingVertical` 16, full column width; 1pt `surfaceBorder` divider below (none
  under the last).
- Left: `EventImage` 80 × 80, radius 8. 16 gap. Text column (`flex: 1`), gap 2:
  - When (`metaM`, `foreground`): `cardWhenParts` joined.
  - Title (`itemTitle` 16/22, `numberOfLines` 2; 4 at large text).
  - Where (`metaM`, `muted`, 1 line; 2 at large text).
  - Price (`metaM`, `foreground`), same rules as the card; or a `CategoryTag neutral` "Sold out" / "Ended".
- Past events (host page): image dimmed, no price, "Ended" tag.
- Pressed: fill `hover` across the row (extend 8 beyond the column on each side with negative margin + padding so
  the fill isn't flush with the text).
- At large text the thumbnail stays 80 and top-aligns; the text wraps.
- Accessibility: `accessibilityRole="link"`, label "{title}, {when}, {where}, {price or status}".

### 5.7 `Sheet` (`mobile/src/ui/Sheet.tsx`)

RN `Modal`, `transparent`, `statusBarTranslucent`, `animationType="fade"` (`"none"` under reduced motion), as
`UndoSheet` builds it.
- Scrim: `rgba(0,0,0,0.8)`; a full-area Pressable, `accessibilityLabel="Close"`.
- Panel: anchored to the bottom, `card` #141414, top corners radius 16, 1pt `surfaceBorder` on top and sides,
  `maxHeight` 90%, content scrolls inside. Padding: 24 top, 16 sides, `insets.bottom + 16` bottom. No grabber (there
  is no drag gesture; a grabber would promise one).
- Header row (`minHeight` 48): title `heading` (`accessibilityRole="header"`) left; at the right either a text
  button ("Reset", `button`, `foreground`, underlined, 48 target) or the `close` icon button (48, label "Close").
- Footer (optional): one centred button, 24 above it.
- `accessibilityViewIsModal` on the panel; `onRequestClose` (Android back) and `onAccessibilityEscape` (VoiceOver
  two-finger Z) close it. On open, accessibility focus moves to the title (`AccessibilityInfo.setAccessibilityFocus`
  after layout); on close it returns to the control that opened it.

### 5.7a `RangeSlider` (`mobile/src/ui/RangeSlider.tsx`)

Two thumbs over a row of stops, no dependency (RN's gesture responder). The slider is 48 tall and full width; the
track is 4 thick, radius 2, `surfaceBorder`, with the chosen part between the thumbs in `foreground`; each thumb is
a 24 circle in `foreground` (black on the light sheet, white on the dark one) centred in its own 48 × 48 target, the
end thumbs' targets inside the slider (so the track runs 12 in from each side). A touch anywhere takes the nearer
thumb: a tap moves it there, a drag slides it stop by stop. The sheet's scroll never takes a drag that started on it.
Each thumb is `accessibilityRole="adjustable"`, named ("Minimum price", "Maximum price") and valued ("Free",
"A$30", "A$100+"); a screen reader's swipe up or down moves it one stop. No text inside, so large text never crowds
it. The thumbs never cross, and stay a stop apart except where the caller lets them meet.

### 5.8 Buttons (existing `Button`)

- Single buttons are centred and hug their label: `alignSelf: "center"`, `minWidth` 160, `paddingHorizontal` 24,
  never wider than the column. Two-button rows are not used in B1.
- `signal` appears once in the whole fan side: the event page's buy bar. Everything else is `solid` (white, black
  label, in dark) or `outline`.

### 5.9 `SearchField` (`mobile/src/fan/SearchField.tsx`)

- `minHeight` 48, radius 8, `card` fill, 1.5 `foreground` stroke; focused, 2pt in orange (`fieldStroke`, §9 #5 and
  #19; `foreground` with the brand's `focusStroke`). Leading `search` 20
  `muted`, 12 from the edge, 8 to the text. Text `body`; placeholder "Events, hosts, venues" in `muted`.
- When it has text: a trailing clear button (`close` 20, 48 × 48 target, label "Clear search").
- `returnKeyType="search"`, `autoCorrect={false}`, `autoCapitalize="none"`, `accessibilityLabel="Search events"`,
  `maxLength` 100.

## 6. Screens

### 6.1 Tab shell and stack headers

Fan tab screens have no `AppHeader` (the black bar is for `(host)` screens). Stack screens (event, host) use a
**FanHeader**: row `minHeight` 56 below `insets.top`, `background` #000, 8 side padding; left a 48 × 48 `back`
button (label "Back"), right a 48 × 48 `share` button (label "Share {title or host name}"). No title in the bar.
Once the content has scrolled more than 8, a 1pt `surfaceBorder` line shows under the bar (no animation).

### 6.2 Scene (`(fan)/(tabs)/index.tsx`, A3 and A8)

Top to bottom (the first three scroll away with the list as its header):
1. Search entry: a Pressable styled as `SearchField` (not editable), label "Search events", hint "Opens search".
   Tap switches to the Search tab and focuses its field.
2. 12 gap. Filter row (5.3 menu chips): When, Price, Scene. When any is set, a final outline chip "Clear" (no dots)
   resets all three.
3. 24 gap. Heading block: h1 `title` 28/34 (`accessibilityRole="header"`): "For you" with no When filter; "For you
   tonight", "For you this weekend", "For you on Sat 14 Nov" with one. Under it, 4 gap, `metaM` `muted` listing the
   other filters joined by " · " ("Free · Live music"); omitted when none.
4. 24 gap. Feed of `EventCard`s (5.5).
5. Footer (32 above): one of: `ActivityIndicator` (48 tall) while the next page loads; a centred outline "Load more"
   after the 4-page cap; "That's everything for now." (`metaS`, `muted`, centred) at the end; or the next-page error
   (below).

Filter sheets (tap a menu chip): `Sheet` titled "When", "Price" or "Scene"; When and Scene have no footer and the
`close` icon at the right (Price: below). Content is that section of the filter set (6.5); choosing an option applies it, closes the sheet and reloads the
feed from the top. Scene's filters and Search's filters are separate state.

Price sheet (Figma A7, §9 #15): a `RangeSlider` (5.7a) from Free to "A$100+" in A$5 stops (Free, A$5 … A$100,
A$100+), "Free" and "A$100+" under its two ends (`metaM` `muted`, hidden from screen readers: the thumbs say their
values). The thumbs may meet only at Free (free events only). "Reset" in the header (a text action, per
`textLink`: black and underlined on the white sheet, where orange fails 4.5:1) puts the slider back to Free to
A$100+; one full-width `solid` (black) button under it says the chosen range as A7 writes it, "Free → A$30" ("A$10 →
A$30", "A$10 → A$100+", "Free only", "Any price"; label "Show events, Free to A$30"), and applies it and closes.
In the brand's look (`sheetFooter: "single"`) that button is centred instead. No count on it (§9 #14). Until it's
applied, the range is a draft: the scrim, back or escape discard it. The menu chip then reads "Free – A$30",
"A$10 – A$30", "A$10+" or "Free" (label "Price, Free to A$30"), and so does the line under the heading.

Prices are compared on the event's all-inclusive "From" price (shared `lib/pricing` over `lib/fees.ts`, the
price its card shows), both ends included; a free event is A$0. An event with no price to compare (no ticket types
yet, or an external event's own price) matches no range, as it matched no Under A$25. The API has only
`pricing=free|paid`: "Free only" is `pricing=free`, a range starting above Free asks for `pricing=paid` (only events
with a paid ticket can be in it), and the range itself is checked on the phone as the When windows are (bigger
pages, Load more after 4). An API `minPrice`/`maxPrice` on the buyer's total would save those reads (proposed, not
built).

States:
- **Loading (first page):** two placeholder cards, static (no shimmer): image box `surface`, then 24 × 72 and 20 ×
  70% and 14 × 50% bars in `surface`, radius 8. Container `accessibilityLabel="Loading events"`,
  `accessibilityState={{ busy: true }}`.
- **Empty, no filters:** `StateMessage` "Nothing on yet", body "New events show up here as hosts add them."
- **Empty, with filters:** "Nothing matches these filters", body "Try a different day or price.", action "Clear
  filters".
- **Error or offline (nothing loaded):** `StateMessage alert` "Couldn't load events", body the error's message
  (`OFFLINE_MESSAGE` when offline), action "Try again".
- **Next page failed:** footer `bodyS` `muted` "Couldn't load more." centred, 8 gap, outline "Try again". Loaded
  cards stay.
- **Refresh:** `RefreshControl` `tintColor` and `colors` #fff. A failed refresh keeps the list and shows the
  refresh notice (6.3) above the heading.

### 6.3 Event page (`(fan)/events/[slug].tsx`, B1, F1)

FanHeader (6.1), then a `ScrollView` (16 margins, `RefreshControl`), then the buy bar.

1. `EventImage` 4:3, radius 16.
2. 24 gap. Tags row (category, state tags).
3. 12 gap. Title, `display` 32/40, `accessibilityRole="header"`, never truncated.
4. 16 gap. **Hosted by** row: Pressable, `minHeight` 56: logo 40 (4.2), 12 gap, two lines: "Hosted by" `metaS`
   `muted`, host name `itemTitle`; `chevronRight` at the end. Label "Hosted by {name}", role "link"; opens
   `/organisers/{id}`. Hidden when there's no organiser id.
5. 16 gap. Facts, each a line, 4 apart: when (`metaM`, `foreground`: `formatEventPageWhen` plus the zone label);
   venue lines (`metaM`, `muted`: `venueLines`); last entry (`metaM`, `muted`) when present.
6. 12 gap. Going count, only when allowed (plan 2.4): `metaM` `foreground` "113 going". Not tappable, no faces.
7. 32 gap. **About** (`heading`, header role), 12 gap, `AboutText`: `formatRuns` in `body` `foreground`; paragraphs
   16 apart; links underlined `foreground`, role "link", https only (otherwise plain text).
8. 32 gap. **Good to know**: rows from `beforeYouGo`, then a "Refunds" row (`refundPolicySummary`). Row:
   `paddingVertical` 16, 1pt divider below; label `metaS` `muted` in a 96-wide column, 16 gap, value `body`. At large
   text the label stacks above the value (4 gap). Under the rows, 12 gap: `REFUND_ACL_STATEMENT` in `bodyS` `muted`.
   Only rows with data show; the frame's "Alone?" row appears only if a host writes one.
9. 32 gap. **Tickets**: rows (`paddingVertical` 16, dividers): name `itemTitle` and description `bodyS` `muted` on
   the left; on the right the all-inclusive price (`label`, tabular) from shared `lib/pricing`, or "Sold out"
   (`label`, `muted`, name in `muted` too). Notes such as "Only 3 left." in `bodyS` `foreground` under the name (no
   emoji). Under the list: "Prices include the booking fee." (`metaS`, `muted`). No steppers, no fee figure (the buy
   panel's fee line is the page's only one). No ticket types yet: "Tickets aren't on sale yet." (`bodyS`, `muted`).
   External events: "Tickets are sold on {site}." (`bodyS`, `muted`), where a null provider reads "the host's site"
   (not the web's "the organiser's site").
10. 32 gap. **Location**: Pressable card, `minHeight` 72, padding 16, radius 16, 1.5 `foreground` stroke: venue
    name `itemTitle`, address `metaM` `muted`, `chevronRight`. Label "Location, {venue lines}", hint "Opens
    location options". Opens the location sheet. Hidden when there's nothing to route to.
11. Bottom padding 24: the buy panel is laid out below the `ScrollView`, never over it, so nothing hides behind
    it at any height or text size.

**Buy panel** (`BuyBar.tsx`, `ticket-panel.ts`; Latte's B1 ticket section in the brand's type and dark palette):
below the page on a `background` strip (padding 8 top, 16 sides, `insets.bottom + 12` bottom), a `card` panel with a
1pt `surfaceBorder` stroke, radius 16, padding 16, at most 560 wide. Top to bottom:

- **Details.** One ticket type: its name (`itemTitle`), the all-inclusive price per ticket (`metaM`, tabular:
  `formatTicketHeadline` without "incl. booking fee", so "A$24.88", "A$85.30 for 4", "Free"), then, only when the
  buyer pays a fee, "Incl. A$1.88 booking fee" (`metaS`, `muted`; `calculateOrderSummary` from `lib/fees.ts`, one
  ticket). Free and host-absorbed tickets have no fee line. Several types: "Tickets" (`itemTitle`) and "Choose yours
  at checkout" (`metaS`, `muted`; "Sold out" when every type is), then a row per type (12 vertical padding, 1pt
  divider above): name and the fee line (or "Opens after Early") on the left, price on the right (stacked at large
  text). Sold-out types read "Sold out" and waiting ones keep their price, both with the name in `muted`. Rows are
  read-only: the web's checkout takes no preselected type or quantity, so nothing is picked here. The rows scroll
  past 30% of the window's height, so the page always shows above the panel.
- **Chevron** (right of the details): a 48pt round button, 1pt `surfaceBorder` stroke, `chevronDown` 24 (turned up
  when collapsed). Label "Ticket details", `accessibilityState.expanded`. Collapsing leaves the button alone, with
  the chevron to its right; no animation. External events have no chevron (nothing to collapse).
- A 1pt `surfaceBorder` line across the panel, then the one centred `signal` button: "{quickBuyLabel} ·
  {startingPrice}" when a price applies ("Buy tickets · From A$24.88", "Choose seats · From A$31.80"), the label
  alone for "Free tickets", "Join waitlist" and a free tier on sale. No quantity stepper, so no "Get 2 tickets ·
  A$51.88" (#16). Hint "Opens checkout in a browser" (external: "Opens the ticket site"). Busy while opening:
  spinner, `busyLabel` "Opening…". If opening fails: `bodyS` `danger` "Couldn't open checkout. Try again." above the
  button, `accessibilityRole="alert"`.

External events: the panel is the button alone. No label (null or ended): no panel at all, and the bottom padding
drops to `insets.bottom + 48`.

States:
- **Loading** (no cache): image box `surface`, then title bars as 6.2's placeholders. `busy`, label "Loading event".
- **From cache:** render immediately; revalidate silently.
- **Not found (404 or bad slug):** `StateMessage` "This event isn't available", body "It may have been taken down,
  or the link is wrong.", action "Back to Scene" (`router.replace("/")`). No buy bar, no Share.
- **Error/offline, nothing cached:** `StateMessage alert` "Couldn't load this event", body the error message,
  action "Try again".
- **Refresh failed with content shown:** a notice row at the top of the content: `alert` icon 20 + `bodyS` `muted`
  "Couldn't refresh." (`accessibilityLiveRegion="polite"`) and a 48pt "Try again" text button (pulling down still
  works, but isn't the only way: WCAG 2.5.1), cleared on the next success. The host page's notice is the same.
- **Ended:** "Ended" tag, image dimmed, no buy bar.

Reading order equals visual order: Back, Share, (image hidden), tags, title, Hosted by, facts, going, About, Good
to know, Tickets, Location, buy button.

### 6.4 Location sheet (F2, `LocationSheet.tsx`)

`Sheet` with the venue name as title (`heading`) and no header action. Under it, 4 gap: full address `metaM`
`muted`. 16 gap, then rows (`minHeight` 56, icon 24 + 16 gap + `body` label, 1pt dividers), in this order:
"Copy address" (`copy`), "Open in Apple Maps" (`map`, iOS only), "Open in Google Maps" (`map`), "Get directions"
(`directions`). A row is omitted when its link is null. Pressed: `hover`. Each is `accessibilityRole="button"`.
After Copy: icon becomes `check`, label "Copied" for 2 s, announced "Address copied". Footer: centred outline
"Close".

### 6.5 Search (`(fan)/(tabs)/search.tsx`, G1 to G3)

The whole screen, its Filters sheet included, is in the brand guide's look (`brandGuideLook`, §9, the owner's
pick): selected chips, day cells and the filter button white with the two dots, chips radius 8, dates and prices
white, the focused field's 2pt stroke white, Clear and Reset white and underlined, host logos and thumbnails radius
8, the dark sheet with Reset in its header. The tab bar under it stays the Figma's floating bar.

Top bar (fixed, `insets.top + 8`): `SearchField` (flex 1), 8 gap, filter button (48 × 48, radius 8, `filter` icon;
outline when no filters, selected look with the two dots when any are set; label "Filters", value "2 set" or
"none"). While the field is focused, a "Cancel" text button (`button`, 48 target) replaces the filter button: it
clears the text and dismisses the keyboard.

Body by state:
- **Empty field (or 1 character):** "Recent" group (only if any): group label row (`label` `muted`, with a "Clear"
  text button right, label "Clear recent searches", in `textActionLook`: white and underlined in Search's look, §9 #4); rows
  `minHeight` 56, `recent` icon 24 `muted`, text `body`. "Scenes": the categories as option chips (wrap). "Coming
  up": the first 3 events as `EventRow`s.
- **Typing (2+ characters):** groups in this order, each only when it has items, label `label` `muted` 24 above,
  8 below: Recent (matching), Scenes (row: `search` icon, label `itemTitle`, sub `metaS` `muted` "Scene"; sets the
  category and shows results), Hosts (logo 40, radius 8 in Search's look: `thumbRadius`, §9 #11; name `itemTitle`,
  sub "Host"), Events (thumb 48, radius 8 likewise, title `itemTitle` 1 line, `metaM` `muted` "{date} · {suburb}"; at
  most 5). Rows `minHeight` 56, dividers. While a request is out, the previous suggestions stay on screen (no spinner) and the list is
  `accessibilityState={{ busy: true }}`. Each group's label is a header; rows are links or buttons by what they do.
- **Results (G3)** after Search on the keyboard, a Scene pick or applied filters: the removable chips row, then 16
  gap, then `EventRow`s; footer as Scene's (Load more, end line, next-page error). No result counts.
- **No results:** `StateMessage` "Nothing matches “{query}”" (or "Nothing matches these filters"), body "Try another
  word or fewer filters.", action "Clear filters" when filters are set.
- **Loading results:** three placeholder rows (80 box + bars), busy, label "Searching".
- **Error/offline:** `StateMessage alert` "Couldn't search", body the error message, action "Try again".

**Filter sheet (G2):** `Sheet` titled "Filters", the dark `card` sheet in Search's look. Its clearing action and
button follow §9 #13: in Search's look (`sheetFooter: "single"`), "Reset" at the header's right (label "Reset
filters"; clears the draft, the sheet stays open) over the centred `solid` "Show events" below; under the Figma's
`"pair"`, the close button at the header's right and a footer pair, outline "Clear" (label "Clear all filters")
beside orange "Show events". Sections, 24 apart, each a `label` `muted` group label then its controls:
- When: Any, Tonight, This weekend (option chips, a radiogroup); then 12 gap and the `DayStrip`.
- Price: Scene's `PriceRange` (the `RangeSlider`, 5.7a, Free to A$100+ in A$5 stops, on the all-inclusive price,
  §6.2), part of the draft like the rest; Clear or Reset puts it back to any price.
- Scenes: Any, then each `EVENT_CATEGORIES` label (option chips, a radiogroup).
"Show events" applies the draft and closes. Closing any other way (scrim, close button, back, escape) applies it too,
as Scene's sheets apply each pick at once.

**`DayStrip`:** horizontal scroll of 14 days from today, gap 8. Cell `minWidth` 48, `minHeight` 64, radius 8,
padding 8, centred: weekday `metaS` `muted` ("Fri"; "Today" for today), date `itemTitle` tabular ("13"). Unselected:
1.5 `foreground` stroke. Selected: `foreground` fill, black text, the two dots above the weekday. Role "radio" in
the When group; label "Friday 13 November". Picking a day unselects Tonight / This weekend, and vice versa.

### 6.6 Host page (`(fan)/organisers/[organiserId].tsx`, F5)

FanHeader (share label "Share {name}"), then one scrolling column:
1. Cover (4.2) if present. The logo (96, radius 8 or round as 4.2, 4pt `background` ring of the same shape)
   overlaps the cover's bottom-left by 48, 16 in from the left. Without a cover, the logo is in the flow.
2. 16 gap. Name `display` 32/40, header role.
3. 8 gap. Facts line `metaM` `muted`, joined by " · ": "{n} events", "{n} followers" (only when sent), "Member since
   {Mon YYYY}".
4. 16 gap. Bio `body` `foreground`, paragraphs 16 apart.
5. 16 gap. Links (https only): rows `minHeight` 48, label `body` ("Website", "Instagram", "TikTok"...) + `external`
   20, divider; role "link", hint "Opens in a browser".
6. 32 gap. "Upcoming" (`heading`) with `metaM` `muted` count beside it; `EventRow`s (at most 24). None: `bodyS`
   `muted` "No upcoming events."
7. 32 gap. "Past" (`heading`); `EventRow`s, dimmed (at most 12). Hidden when none.

Items 5 to 7 are `hostSections: "stacked"` (§9 #9). The default, `"tabs"` (F5), replaces them with:
- 24 gap. A `tablist` of equal-width tabs, each a `tab` (`minHeight` 48, `label` 14/20) with its selected state:
  "Upcoming · {n}" and "Past · {n}" (just the name when empty), and "About" only when there are links. Said as
  "Upcoming, 3 events", "Past, 1 event", "About". Selected: `foreground` text over a 2pt `brand.signal` underline;
  others `muted`. A 1pt `surfaceBorder` line under the list. Upcoming is selected at first.
- 8 gap. The selected tab's content: Upcoming's or Past's `EventRow`s (none: `bodyS` `muted` "No upcoming events."
  or "No past events."), or About's links as item 5.

States: loading (logo and bars as placeholders, busy, "Loading host"); not found ("This host isn't available",
action "Back to Scene"); error/offline (`StateMessage alert` "Couldn't load this host", "Try again").

### 6.7 Me (`(fan)/(tabs)/me.tsx`)

`insets.top + 8`, h1 `title` "Me". 24 gap. Rows (`minHeight` 64, `paddingVertical` 12, dividers, `chevronRight`,
role "link"):
- "Door check-in" `itemTitle`, under it `bodyS` `muted` "For hosts and their door staff". Pushes `/door`.
- "About and legal" `itemTitle`. Pushes `/acknowledgements`.
32 gap, then `metaS` `muted` "Version {version} ({build})", selectable. No sign-in prompt for fans in B1.

## 7. Motion

| What | How | Reduced motion (`AccessibilityInfo.isReduceMotionEnabled` + listener) |
| --- | --- | --- |
| Pressed fills | instant | same |
| Image load | expo-image `transition` 150 ms cross-fade | 0 |
| Sheet | Modal `fade` (system timing) | `none` |
| Stack push/pop | Expo Router defaults (platform) | `animation: "none"` |
| Tab re-tap scroll to top | animated | not animated |
| Header divider | appears instantly | same |
| Copied confirmation | label swap, no animation | same |

Nothing loops, pulses or shimmers. No parallax on the event image.

## 8. Dependencies and out of scope

- **Shared lib** (B1.1): every label, price and date comes from the extracted web modules (`lib/event-labels.ts`,
  `lib/event-filters.ts`, `lib/pricing.ts`, `lib/fees.ts`, `lib/quick-buy.ts`, `lib/place.ts`, `lib/maps.ts`). The
  app formats no price itself.
- **Copy:** fan screens say "host". Shared strings that say "organiser" (`externalProviderLabel`'s fallback) are
  replaced in the app, never shown.
- **Backend:** none for design. Thumbnails (4.1) are a later backend change.
- **Tokens test:** `__tests__/tokens.test.ts` extends to `hover`, the tag pairs, `metaM` and `metaS`.
- **Proposals for the manager (behaviour, not decided here):** visible tab labels (icon-only follows the plan;
  labels would help first-time users); the "Clear" chip on Scene's filter row (specified above, small).
- **Out of scope for B1:** Save, Follow, going faces and lists, map and Map button, bell, "+" and Saved tabs,
  distance and area chip, "Pick dates on a calendar", friends filter, quantity selection, in-app checkout, event
  clip, host tags and featured video, light (white) pages.

## 9. Figma deviations: which look wins

The owner's decision (Dec 2026): the fan side follows designer Latte's Figma (App v5) by default. Each look that
differs is a switch in `fanLook` (`mobile/src/theme/tokens.ts`): the Figma's value is the default and the brand
rule's ("This spec" below) is the alternative, so the owner can flip any one back. Where §5 or §6 describes the
brand look and a switch here defaults to the Figma, the switch wins. The look is also scoped: a screen can take a
whole other look with `<FanLookProvider value={…}>` (`mobile/src/theme/fan-look.tsx`; every reader uses
`useFanLook()`, which reaches into sheets). The owner's pick per screen: Scene and its sheets, the event page and
the host page keep the Figma's (`fanLook`); the whole Search screen (field, suggestions, results, its filter sheet)
takes the brand guide's (`brandGuideLook`, every switch's alternative); the tab bar stays the floating bar
everywhere. Rows marked **Spec** keep the brand rule or the law, and aren't switches.

| # | Frame | Figma | This spec | Rule | Now |
| --- | --- | --- | --- | --- | --- |
| 1 | A3, A6, A8, G2, G3 | Selected chips and day cells filled orange | White fill, black label, two orange dots | Orange for the main action and dots only | **Figma**: `selectedChip: "signal"` (alt `"mark"`) |
| 2 | A3 | Price "From A$23" in orange text | `foreground` text | Never small orange text | **Figma**: `factTone: "signal"` (6.18:1 on black; never on the light sheet) |
| 3 | B1, F5, G3 | Dates in orange text | `foreground` `metaM` | Never small orange text | **Figma**: `factTone: "signal"` |
| 4 | A3, F5, G2, A6, A7 | "Follow", "Reset" as orange text links | Follow hidden; Reset white, underlined | Never small orange text | **Figma** for Reset/Clear: `textLink: "signal"` (alt `"underline"`). Orange only where it reads at 4.5:1 (black 6.18, dark card 5.42); on the light sheet it would be 3.40:1, so there it's black and underlined. Follow stays hidden (B2) |
| 5 | G1 | Focused search field with an orange stroke | 2pt white stroke | No orange borders or focus rings | **Figma**: `focusStroke: "signal"` (2pt; helper `fieldStroke`, for B1.3's search field) |
| 6 | A3, G3 | Selected tab: orange icon on a pill highlight | White icon + two dots, no pill | Orange limit; no pills | **Figma**: `tabBar: "floating"` (alt `"bar"`) |
| 7 | A3, G3 | Floating, rounded (pill) tab bar | Full-width bar flush to the bottom | No pills | **Figma**: `tabBar: "floating"`. The bar is laid out below the screen on a black strip down to the safe area, so no content hides behind it |
| 8 | A3, A8 | Pill-shaped filter chips; white pill "Map" button | Radius 8 chips; Map hidden (B3) | No pills; radius 8 for taps | **Figma** for chips: `chipShape: "pill"` (alt `"control"`). Day cells stay radius 8, as A6 draws them. Map stays hidden (B3) |
| 9 | F5 | Orange underline on the selected tab (Upcoming, Past, About) | No tabs: stacked Upcoming and Past sections | Orange limit; less hidden content | **Figma**: `hostSections: "tabs"` (alt `"stacked"`), §6.6. The underline is a mark, not text (6.18:1 on black); the selected tab is also white and announced selected. The bio stays above the tabs, as F5; About holds the links and shows only when there are some |
| 10 | F5 | Orange Follow + outline Share side by side | Follow hidden; Share in the header | Single centred buttons; B2 | **Spec**: Follow is B2 |
| 11 | G1, F5 | Round host logos and round event thumbnails | Radius 8 squares | Circles only for people; logos radius 8 (web) | **Figma**: `thumbShape: "round"` (alt `"control"`; helper `thumbRadius`) for host logos (the host page's, its loading placeholder, and "Hosted by") and search suggestions' thumbnails. Event rows keep radius 8, as G3 and F5 draw them |
| 12 | A6, A7, F2, G2 | White (light) sheets with a grabber | Dark `card` sheet, no grabber | Fan side is always dark; no drag gesture in B1 | **Figma**: `sheet: "light"` (alt `"dark"`): the light palette inside, orange buttons with black labels |
| 13 | G2, F1 | Two-button footers (Clear / Show 18 events; Going / Get tickets) | One centred button; Reset in the header | Single centred buttons | **Figma** for filter sheets: `sheetFooter: "pair"` (alt `"single"`): outline "Clear" + orange "Show events", no count (#14). F1's Going is out of scope: the buy bar keeps one button |
| 14 | A6, A7, G2 | Counts on buttons ("This weekend · 64 events") | No counts | No facet counts (API gap 5) | **Spec**: the API has no counts |
| 15 | A7 | Price range slider | Any / Free / Under A$25 chips | Plan 2.3 | **Figma**: Scene's Price sheet is A7's slider, Free to A$100+ on the all-inclusive price, with a full-width black "Free → A$30" button and Reset (§6.2, §5.7a); no count (#14). Search's Filters sheet uses the same slider for its Price section (§6.5) |
| 16 | B1 | Ticket panel: release name, "A$23 + A$2.94 fee · ends Fri", chevron, quantity stepper, "Get 2 tickets · A$51.88" | All-inclusive price, no stepper | All-inclusive pricing (ACL); checkout on the web | **Mixed** (§6.3, owner Dec 2026): the panel, release name and chevron as B1, in a dark `card` panel and Instrument Sans; the price is the all-inclusive total per ticket, with "Incl. A$1.88 booking fee" muted under it (buyer-pays only), never "A$23 + fee". No "ends Fri" (the API has no sales end). No stepper: the web's checkout takes no preselected type or quantity (it would need e.g. `?ticket={id}&qty={n}` read by `TicketSelector`) |
| 17 | F1 | Ticket button "Get tickets · A$23" (face value) | `quickBuyLabel` + all-inclusive starting price | All-inclusive pricing | **Spec**: the law (ACL). The chevron's collapsed panel is F1's compact bar, with our label and price |
| 18 | A3, B1, G1 | Monospace facts ("Coburg North · 2 km") | Instrument Sans with tabular figures | mono-m / mono-s rule, 13 Nov 2026 | **Spec**: the owner's decision |
| 19 | A3, G1 | Grey hairline on the search field | 1.5pt white stroke | Inputs carry the 1.5 foreground stroke | **Spec** by default: `fieldStroke: "foreground"`. The hairline (`"hairline"`, 1pt `surfaceBorder`) is 1.66:1 on black and fails WCAG 1.4.11 (3:1) |
| 20 | A3, A8 | Host row with Follow above each card; faces, Going, Save, Share under it | Web card content only | Plan 2.2; Save and Follow are B2, faces B6 | **Spec**: out of scope |
| 21 | F5 | Stat trio (Events, Followers, Going) and "@handle" | One facts line; no Going, no handle | Data: followers only from 10, no Going or handle (API gap 9) | **Spec**: no data |
| 22 | F1 | "Alone?" row in Good to know | Only if the host wrote it | Content comes from the event's data | **Spec**: content from the data |
| 23 | A6 | "Pick dates on a calendar" | 14-day strip only | Plan 2.3 | **Spec**: out of scope |
| 24 | A3, A8 | Area chip ("Melbourne"), distances, bell | Hidden | B3, B7 | **Spec**: out of scope |
| 25 | B1 | Event title styled as Bootzy | Instrument Sans Bold 32/40 | Bootzy is web-licensed only | **Spec**: the font's licence |
