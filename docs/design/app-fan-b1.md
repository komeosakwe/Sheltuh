# App, fan side, milestone B1: design spec

Status: for build. Covers B1.1 to B1.3 of the B1 plan (shell, feed, event page, location sheet, host page, search,
filters, Me) and **B1.5, fan accounts** (five tabs, the feed's host and action rows, Save, Follow, Saved, the "+"
(Post) tab, native sign-in, sign-up and email code, the native host application). Source frames: Figma "App v5" A3,
A6, A7, A8, B1, F1, F2, F5, G1, G2, G3, and the owner's crops of A3 and F5 (host row, action row, floating bar,
Follow + Share). Owner decisions of 8 Dec 2026 apply: the going count only, never names or faces (privacy); email
sign-in only (widened 9 Dec: native Apple and Google sign-in, §5.10a); **no web hand-offs anywhere in the app** (sign-up, the host application, and its pending and rejected
states are native; posting is B5's native poster). Where the frames and the brand rules (`docs/design-system.md`,
`mobile/src/theme/tokens.ts`) disagree, section 9 says which look is in force and how to reverse it.

Units are points (pt). `space(n)` is `n × 8`. All colours are tokens, never literals in components.

## 1. Principles

1. **The photo leads, the words sit beside it.** Nothing is ever drawn on an event image: tags, titles, prices,
   Save and Share go above, below or beside it. So every image can be cropped freely and contrast never depends on a
   photo.
2. **Scale contrast, not colour, makes hierarchy.** A 32pt title against 14pt facts on black does the work.
3. **Orange is rare and always means something.** In the brand look Signal Orange is the screen's one primary action
   and the two-dot mark. The Figma looks in force (§9) add orange text only where it reads at 4.5:1 or better (on
   black and the dark card, never on white): facts, "Follow", "Reset" / "Clear". Never more than one orange *button*
   per screen: Get tickets (event page), Follow (host page), the submit button on account and application screens,
   the Post tab's main action, Sign in on Saved and in the sign-in prompt.
4. **Tap shapes are radius 8, look shapes radius 16, people and host logos are round.** No pill-shaped buttons
   (the floating tab bar and the chips are §9 switches). Small thumbnails (96pt or less) use 8, because 16 on a small
   square reads as a blob. Host logos follow `thumbShape` (round by default).
5. **Every tappable thing is at least 48pt in both directions and separately focusable, and every layout grows with
   the text.** A control is never nested inside another control (Save beside a card link is a sibling, not a child).
   Heights are minimums, never fixed; rows reflow at large text instead of truncating.
6. **Hidden, not dead.** Anything not built yet is absent, never a disabled placeholder. Still hidden after B1.5:
   going names and faces, the going check, distance and the area chip, the map and Map button, the bell, friends,
   the photo window, in-app checkout, and B5's posting entries until B5 ships. **Apple and Google sign-in** (§5.10a)
   show only where they work: Apple on iOS only, neither in Expo Go, in demo mode (auth unconfigured) or without the
   `EXPO_PUBLIC_AUTH_PROVIDERS` flag. When no provider is offered, the account screens and the sign-in prompt are
   exactly as they were: no divider, no note, no greyed-out button.
7. **Native, end to end** (owner, 8 Dec). No account, host or posting step opens the web. What still leaves the app:
   checkout until its native phase, a host's own links, the legal pages, and maps apps.

## 2. Tokens (`mobile/src/theme/tokens.ts`)

Fan screens are always dark: `(fan)/_layout.tsx` wraps in `<PaletteScope palette={dark}>`. Existing `dark` values
are unchanged.

### 2.1 Colour

`hover` → `--hover` (in `Palette` and `PALETTE_CSS_VARS`). Light `#fffae7`, Dark `#1a1a1a`, door `#1a1a1a` (the
web's dark value; door doesn't use it). Use: pressed fill of cards, rows, unselected chips and icon or text buttons
only.

`tag` (each with `TAG_CSS_SELECTORS` mapping to the `[data-tag]` block's `--tag-tint-dark` / `--tag-ink-dark`):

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
| `muted` #a3a3a3 | #000 / `card` #141414 / `surface` #1f1f1f | 8.3 / 7.3 / 6.5:1 | secondary facts, group labels, "Following" |
| #fff | `hover` #1a1a1a | 17:1 | pressed rows |
| #000 | `brand.signal` #ff4800 | 6.18:1 | orange buttons (Get tickets, Follow, Sign in, Create account, Submit, …) |
| `brand.signal` #ff4800 | #000 / `card` #141414 | 6.18 / 5.42:1 | the Figma's orange text (`factTone`, `textLink`), the feed's "Follow" |
| #000 | #fff (selected chip, brand look) | 21:1 | selected chips, day cells |
| `danger` #ff6b5e | #000 / #141414 | above 4.5:1 | inline errors |
| `light.danger` #b3261e | #fff (light sheet) | 6.5:1 | errors inside light sheets |
| tag ink | tag tint | at least 4.5:1 | `tests/tag-contrast.test.ts` pins the web values |
| `disabled` #5c5c5c | #000 | 3.1:1 | disabled labels only (exempt) |

Non-text: control boundaries use `foreground` (21:1). The filled bookmark (Save on) is `foreground`, never orange:
the shape change (outline to filled) plus the announced state carry it, and the feed item already has orange in
"Follow" and the price. `surfaceBorder` #333 is for 1pt dividers only, never as the only edge of something tappable.

### 2.2 Type

> **Owner decision, 19 Dec 2026: Bootzy is licensed for the app.** App v8's Bootzy styles are Bootzy in the app too:
> `fDisplay` (App/Display 32: 36/43, the event page's title) and `fDisplayS` (30/32: an event's name on its feed card's photo, the owner's
> pick of the editorial card on 21 Dec 2026 in App v8's 342 × 184 photo, then a tad smaller than its first 34/36; it replaces App/Display 20 and the 24/29 of 19 Dec). Regular only, never a synthesised bold; characters Bootzy lacks (`·`, `…`, `→`, `×`,
> macrons) are set in Instrument Sans Bold (`mobile/src/ui/display-runs.ts`). This supersedes "no Bootzy" below.

> **Owner decision, 23 Dec 2026: Bootzy's letter spacing is +2%, everywhere** (app and website), over the Figma's -6%
> and the feed card's -2.5%. `DISPLAY_TRACKING` in `tokens.ts` is the only place it's set, and
> `__tests__/bootzy.test.tsx` fails on any other. Sizes stay. Instrument Sans, IBM Plex Mono and the logo artwork are
> unchanged. Names come out wider, so: a page name that no longer fits centred takes the empty side of its bar, and a
> username shrinks to its line (`FanHeader`); a feed card's name stays at two lines at most (the owner's standing
> decision), with its price tag over every shade; at large text the event page's two dots sit over its name, which grows to 1.5 times rather than 1.6,
> and "This night's over." sits over its button.

Existing styles stay. RN `letterSpacing` is in pt.

| Token | Family | Size/line | Tracking | Case | Use |
| --- | --- | --- | --- | --- | --- |
| `display` | `fonts.bold` | 32/40 | -0.5 (web heading-h1, -0.015em) | as entered | event title, host name |
| `title` (exists) | bold | 28/34 | 0 | sentence | tab and account screens' h1 (For you, Saved, Post, Me, Sign in) |
| `heading` (exists) | bold | 20/26 | 0 | sentence | card title, section heads, sheet titles, state titles |
| `itemTitle` | `fonts.semibold` | 16/22 | 0 | as entered | EventRow title, ticket name, venue name, host row name, list rows |
| `body` (exists) | regular | 16/24 | 0 | sentence | About, bio, rows' labels, field text |
| `bodyS` (exists) | regular | 14/20 | 0 | sentence | notes, hints, empty-state lines, inline errors |
| `label` (exists) | medium | 14/20 | 0 | sentence | field labels, group labels, price |
| `button` (exists) | semibold | 16/20 | 0 | sentence | buttons, chips, text buttons ("Follow", "Resend code") |
| `metaM` | `fonts.regular` | 14/20, `fontVariant: ["tabular-nums"]` | 0 | as written | dates, times, places, counts ("113 going") |
| `metaS` | regular | 12/16, tabular | 0 | as written | Good to know labels, weekday in DayStrip, host row suburb, version |
| `tag` | `fonts.medium` | 12/16 | 0 | sentence | CategoryTag, initials in a 32pt logo |

`metaM` / `metaS` equal the web's `mono-m` / `mono-s` (Instrument Sans with tabular figures, owner decision 13 Nov
2026); `tokens.test.ts` checks their sizes. IBM Plex Mono is not used on fan screens. Never `textTransform:
"uppercase"` on titles, venues or addresses.

**Dynamic type.** Every `Text` keeps `allowFontScaling`. Caps (`maxFontSizeMultiplier`): `display` and `title` 1.6;
`tag` and chip labels 2.0; initials in logos 1.2; everything else uncapped. Read `useWindowDimensions().fontScale`;
**large text** below means `fontScale >= 1.35`. Under large text, the layouts reflow as each component says.

### 2.3 Spacing, radius, stroke, size

- Spacing: `space()` steps only: 4, 8, 12, 16, 24, 32, 40, 48, 64. Screen margin 16. Section gap 32. Group gap 24.
- Radius: `radius.control` 8 (chips, buttons, inputs, tags, day cells, thumbnails at 96pt or less, pressed fills of
  icon and text buttons); `radius.card` 16 (event images, host cover, location card, sheet top corners). Circles:
  host logos (`thumbRadius(size)` = `size / 2` under `thumbShape: "round"`). People's faces: none yet (B6).
- Stroke: `strokeControl` 1.5 in `foreground` on inputs, unselected chips, outline buttons. 2 on a focused input.
- Divider: 1pt (`StyleSheet.hairlineWidth` is too faint on 3x screens) in `surfaceBorder`.
- `TARGET_MIN` 48 for every target (the 44pt requirement is met with margin).
- Icon sizes: 24 (tab bar, header, card actions, rows), 20 (inside inputs, buttons and links), 16 (chips' trailing
  marks, password rules).

## 3. Layout and grid

- One column at every width. Content column: full width minus 16 + 16 margins, at most 560 wide, centred (as
  `Screen`). At 320 wide the column is 288; at 390, 358; on tablets, 560.
- Safe areas: tab screens pad the top by `insets.top + 8`. The tab bar adds `insets.bottom`. Stack screens (event,
  host, account, application) put their header below `insets.top`. The buy bar adds `insets.bottom`. Sheets add
  `insets.bottom + 16`. Landscape: horizontal insets are added to the 16 margins (`insets.left`, `insets.right`).
- Forms (account and application screens): `KeyboardAvoidingView` (`behavior="padding"` on iOS, none on Android),
  `keyboardShouldPersistTaps="handled"`, the focused field scrolled into view with 24 above the keyboard.
- Status bar: `light` on every fan screen.
- Lists are `FlatList`s; the column's max width applies to `contentContainerStyle`.

## 4. Imagery

### 4.1 `EventImage` (`mobile/src/fan/EventImage.tsx`)

Props: `event`, `aspect`, `radius`, `dimmed?`. Decorative: `accessible={false}`, the words carry meaning.

| Context | Box | Radius |
| --- | --- | --- |
| EventCard (feed) | 2:1, column width | 16 |
| Event page | 4:3, column width | 16 |
| EventRow (search, host page, Coming up, Saved) | 80 × 80 | 8 |
| Search suggestion (event) | 48 × 48 | `thumbRadius(48)` (§9 #11) |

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
- Logo (`HostLogo`): sizes **32** (the feed's host row, new), 40 ("Hosted by", search suggestions), 96 (host page);
  `thumbRadius(size)` (a circle by default, §9 #11); `cover`. Sources: the host page and "Hosted by" use `logoUrl`;
  the feed's host row uses the event's `organiserLogoThumbUrl` (a 96px WebP, light enough for a feed). Absent or
  failed: `initialsFor(name)`, `foreground` on `surface`, centred, in `tag` 12/16 (32), `label` (40) or `heading`
  (96), cap 1.2. Always decorative: the host's name is beside it.

## 5. Components

Pressed feedback is a fill change, applied instantly (no animation). There is no hover on touch. Keyboard focus
(iPad and Android hardware keyboards, Full Keyboard Access): every Pressable is `focusable`; when focused it draws a
2pt `foreground` border offset 2pt outside (a wrapping View with `borderRadius` + 2). Disabled: no fill change on
press, `accessibilityState.disabled`. Busy: `accessibilityState.busy`.

### 5.1 `Icon` (`mobile/src/ui/Icon.tsx`)

`<Icon name size color />`, react-native-svg, `viewBox="0 0 24 24"`, live area 20 (2 inset), stroke 1.5,
`strokeLinecap="square"`, `strokeLinejoin="miter"` (the hard edge of `DoorIcon`), no fills except where noted.
Always hidden from screen readers (`accessibilityElementsHidden`, `importantForAccessibility="no-hide-descendants"`);
the Pressable around it carries the label.

| name | Drawing | Used in |
| --- | --- | --- |
| `scene` | map pin: teardrop 14 wide, 18 tall, 5pt ring inside | tab bar |
| `search` | 7pt-radius circle, handle 45° to the corner | tab bar, search field, scene suggestion |
| `post` (new) | square 18 × 18 centred (x 3–21), corner radius 4 (`rx="4"`), a plus 10 × 10 centred inside | tab bar |
| `saved` (new) | bookmark: x 6–18, y 3–21, the bottom edge a V notch rising 5 at the centre (6,21 → 12,16 → 18,21) | tab bar, Save off |
| `savedFilled` (new) | the same path with `fill={color}` as well as the stroke | Save on |
| `me` | head circle r 4 at top, shoulders arc below | tab bar |
| `back` | chevron left, 7 × 14 | headers |
| `chevronRight` | chevron right, 5 × 10 | rows that navigate |
| `chevronDown` | chevron down, 10 × 5 | menu chips |
| `close` | X, 12 × 12 | removable chips, clear field, sheet close |
| `share` | iOS: square open at top with arrow up; Android: three 2.5pt nodes joined | headers, card actions, host page |
| `filter` | three horizontal lines 16 / 12 / 8 long, centred | search |
| `recent` | clock: circle r 9, hands to 12 and 3 | recent searches |
| `copy` | two offset 12 × 14 rectangles | location sheet |
| `map` | folded map, three panels | location sheet |
| `directions` | diamond 18 with a right-turn arrow | location sheet |
| `external` | arrow up-right, 10 × 10, with corner bracket | outside links |
| `check` | tick 14 × 10 | "Copied", "Following", password rules |
| `alert` | triangle with a bar and a dot (as `DoorIcon` at 1.5 stroke) | notices |

No icon library, no emoji, no social-network logos (links are labelled in words).

### 5.2 `TabBar` (`mobile/src/ui/TabBar.tsx`)

**Five tabs, in this order:** Scene, Search, Post, Saved, Me. Routes `index`, `search`, `post`, `saved`, `me`;
icons `scene`, `search`, `post`, `saved` (outline when selected too: colour carries the state), `me`.

**Floating look** (`tabBar: "floating"`, the default; A3, owner crop 44):
- Strip: `background` #000, `paddingTop` 8, `paddingBottom` `insets.bottom + 8`, sides `insets.left/right + 16`.
  The strip is laid out below the screen, not over it, so no content hides behind the bar.
- Bar: `card` #141414 fill, 1pt `surfaceBorder`, fully rounded (`borderRadius` 999), `paddingHorizontal` 8, row
  `minHeight` 56. Tabs share the width equally; each tab is a Pressable filling its cell (at least 48 × 48), icon 24
  centred.
- **Fit at 320:** bar 288, inside 272, cell 54.4. At 390: cell 68.4.
- Selected: icon `brand.signal` on a highlight in `hover` #1a1a1a, 40 tall, fully rounded, `min(64, cellWidth - 8)`
  wide (46 at 320; 60 at 390, where the bar's 1pt border and 8 padding leave a 68 cell). Unselected: icon `muted` #a3a3a3, no highlight. Pressed: the same highlight.

**Bar look** (`tabBar: "bar"`): full width, flush to the bottom edge, `background` #000, 1pt top border
`surfaceBorder`, row 56 plus `insets.bottom`. Below the icon, 6pt down, a 12pt-wide slot for the selected mark.
Unselected icon `muted`; selected icon `foreground` plus the **two dots** (two 4 × 4 squares, radius 1, 2 apart,
`brand.signal`). Pressed: a 48 × 40 `hover` rect, radius 8.

Accessibility: the row has `accessibilityRole="tablist"`; each tab `accessibilityRole="tab"`,
`accessibilityState={{ selected }}`, and its label from the screen's `tabBarAccessibilityLabel` when set, else its
`title`: "Scene", "Search", **"Post an event"** (title "Post"), "Saved", "Me". iOS:
`accessibilityShowsLargeContentViewer` with `accessibilityLargeContentTitle` = the title ("Post"), so a long press
shows the name at large text. Re-tapping the selected tab scrolls its list to the top (animated unless reduced
motion). Android: hidden while the keyboard is open.

### 5.3 `Chip` (`mobile/src/ui/Chip.tsx`)

One shape, four uses. `minHeight` 48, `paddingHorizontal` 16, radius `chipRadius()` (§9 #8), label `button` 16/20,
icon gap 8. Never wider than its row; at large text the label may wrap to 2 lines (chip grows in height).

| State | Fill | Stroke | Label | Extras |
| --- | --- | --- | --- | --- |
| Unselected | none | 1.5 `foreground` | `foreground` | |
| Unselected, pressed | `hover` | 1.5 `foreground` | `foreground` | |
| Selected (`selectedChip: "signal"`) | `brand.signal` | none (same box size) | #000 | |
| Selected (`selectedChip: "mark"`) | `foreground` #fff | none | `background` #000 | the two orange dots before the label, 8 gap |
| Selected, pressed | the fill at opacity 0.85 | | | |
| Disabled | none | 1.5 `disabled` | `disabled` | |

Variants:
- **Option** (`kind="option"`): in single-select groups (When, Price, Scenes) the group is
  `accessibilityRole="radiogroup"` with a label ("When"), each chip `accessibilityRole="radio"`,
  `accessibilityState={{ checked: selected }}`.
- **Check** (`kind="check"`, new; the host application's categories): multi-select. The group is a `View` with
  `accessibilityRole="list"` and `accessibilityLabel` "Event categories"; each chip `accessibilityRole="checkbox"`,
  `accessibilityState={{ checked }}`. Looks as Option.
- **Menu** (`kind="menu"`, Scene's filter row): trailing `chevronDown` 16. Label shows the section name when unset
  ("When", "Price", "Scene") and the value when set ("This weekend", "Free – A$30", "Live music"); selected when set.
  `accessibilityRole="button"`, label "When, This weekend" or "When, any", hint "Opens when options".
- **Removable** (`kind="remove"`, G3's active filters): always selected look, trailing `close` 16. The whole chip
  removes the filter. Label "Remove filter: This weekend".

Chip rows: horizontal `ScrollView`, 16 side padding, gap 8, `showsHorizontalScrollIndicator={false}`; in sheets and
forms, `flexWrap: "wrap"`, gap 8.

### 5.4 `CategoryTag` (`mobile/src/fan/CategoryTag.tsx`)

Non-interactive. `minHeight` 24, `paddingHorizontal` 8, `paddingVertical` 4, radius 8, `tag` 12/16, fill and text
from `tag` (2.1). Tones: the category's own; `neutral` for "Sold out", "Ended", "Reserved seating". No "Free" tag
on cards (the price says it). Tags sit in a wrapping row, gap 8. Read as part of the parent's label, not separately.

### 5.5 Feed item: `HostRow` + `EventCard` + `CardActions` (A3, A8, owner crops 42 and 43)

A feed item is three **sibling** blocks in one `View`; none is inside another's Pressable. The list's own horizontal
padding is 8; the host row and the action row add 8 more, so their content lines up with the image's edges, 16 from
the screen. Items are 24 apart (the action row's bottom to the next host row's top).

**`HostRow`** (`mobile/src/fan/HostRow.tsx`, new). Shown when the event has an `organiserId` and a non-empty
`organiserName`; otherwise omitted and the card starts the item. `minHeight` 48, `paddingHorizontal` 8, a row,
`alignItems: "center"`, gap 12:
1. **Host link**: a Pressable, `flex: 1`, `minHeight` 48, row, gap 12: `HostLogo` 32 (`organiserLogoThumbUrl`), then
   a text column: host name `itemTitle` 16/22 `foreground`, 1 line (2 at large text); under it the event's `suburb`
   in `metaS` 12/16 `muted`, 1 line (2 at large text), omitted when empty. **No distance** (B3). Pressed: `hover`
   fill, radius 8, reaching 8 past the logo on the left (negative margin plus padding). Role "link", label "{host
   name}", hint "Opens their host page". Pushes `/organisers/{organiserId}`.
2. **`FollowButton`**, text variant (5.11), at the right, `flexShrink: 0`. Its 48 target overhangs the content
   edge by 12 (`marginRight: -12`), so the word lines up with the image's right edge.

At large text the row wraps (`flexWrap: "wrap"`): the host link takes the full width and "Follow" goes under it,
`marginLeft` 32 so the word (not its target) lines up with the name.

**`EventCard`** (`mobile/src/fan/EventCard.tsx`). **Owner decision, 21 Dec 2026: the editorial card.** One
Pressable: App v8's photo frame (342 × 184 at 390, radius 8; the owner: "the size of Latte's") with a light shade at
its top and, at its foot, the words over a black shade (0 to 0.6 over the 48 above them, then 0.6 to 0.9 under them, so white and cream text keep 4.5:1 even on a white
photo): when in mono capitals ("TUE 22 DEC · 8 PM", cream), the name (`fDisplayS`, white, 2 lines), then "venue,
suburb" in mono (cream). The price (or Free, Sold out, Ended) sits in a black tag 12 in from the top right, orange
mono. At large text the words move under the photo in the page's colours. The rest of the feed item (host row,
actions) is as below. The older anatomy that follows is kept for its states and label rules:
1. `EventImage` 2:1, radius 16.
2. 12 gap. Tags row: category (always), then "Sold out" / "Ended" / "Reserved seating" from `cardState`.
3. 8 gap. Title row: title (`heading` 20/26, `numberOfLines` 2; 4 at large text) with `flex: 1`; price on the
   right (`label` 14/20, `factColor`, tabular, no shrink, 12 gap, aligned to the title's first line). At large
   text the price moves to its own line after the facts.
4. 4 gap. When (`metaM`, `factColor`): `cardWhenParts(event, now).join(" · ")`, 1 line (2 at large text).
5. Where (`metaM`, `muted`): `cardWhereLabel`, 1 line (2 at large text). Omitted when empty.

- Price text: `formatCardPriceLabel` (all-inclusive, from shared `lib/pricing`). If it returns null or
  `EXTERNAL_NO_PRICE_LABEL`, no price is shown. Sold-out events show no price (the tag says it). The app never
  computes or shows a fee figure.
- Box: `padding` 8, radius 16, so the image's edges sit 8 inside the card and 16 from the screen edge. No dividers,
  no shadow, no stroke.
- States: pressed → card fill `hover`. Sold out / ended → image dimmed (4.1). Image loading/fallback per 4.1.
- Accessibility: `accessibilityRole="link"`, one label, comma-joined: "{title}, {when}, {where}, {price}, {state
  tags}, {category}", plus ", {n} going" when the action row shows a count. Example: "Neon Static, Sat 14 Nov · 8pm,
  Brunswick, VIC · Howler, From A$24.88, Live music, 113 going". Tap pushes `/events/{slug}`.

**`CardActions`** (`mobile/src/fan/CardActions.tsx`, new). A row, `minHeight` 48, `paddingHorizontal` 8,
`alignItems: "center"`, straight under the card (the card's own 8 bottom padding is the gap):
- Left, `flex: 1`: the going count, **only when the feed payload has `goingCount`** (the server sends it only on `GET
  /events`, and only at 3 or more): `metaM` 14/20 `foreground`, "{n} going" with `toLocaleString("en-AU")` ("1,204
  going"). Never names, faces or the going check (B6). Hidden from screen readers here
  (`accessibilityElementsHidden`, `importantForAccessibility="no-hide-descendants"`), because the card's label says
  it. With no count (none sent: fewer than 3 going, or Who's going off) the row keeps its shape: the avatar stack's
  three squares empty (white-16, `figma.selected`) and "Who’s going?" in `muted`, never "0 going". Save and Share are
  always on this same row, to its right, never on a row of their own.
- Right: `SaveButton` (5.12), then the Share button, each 48 × 48 with no gap (the 24 icons sit 24 apart), the last
  overhanging by 12 (`marginRight: -12`) so the icon's edge lines up with the image's.
- **Share**: `share` 24 `foreground`; pressed `hover`, radius 8; role "button", label "Share {title}" ("Share Neon
  Static"). Opens the same native share sheet as the event page (`share.ts`: the canonical URL without `ref`, the
  message "{title} · {date} · {venue}").
- An action error (5.11, 5.12) shows under the row: `bodyS` `danger`, 4 above, `paddingHorizontal` 8,
  `accessibilityRole="alert"`. It clears on the next tap on any control in that item, or on a refresh.

Reading and focus order in each item: host link, Follow, card, Save, Share.

### 5.6 `EventRow` (`mobile/src/fan/EventRow.tsx`, search results, host page, Coming up, Saved)

- Pressable row, `minHeight` 112, `paddingVertical` 16, full column width; 1pt `surfaceBorder` divider below (none
  under the last).
- Left: `EventImage` 80 × 80, radius 8. 16 gap. Text column (`flex: 1`), gap 2:
  - When (`metaM`, `factColor`): `cardWhenParts` joined.
  - Title (`itemTitle` 16/22, `numberOfLines` 2; 4 at large text).
  - Where (`metaM`, `muted`, 1 line; 2 at large text).
  - Price (`metaM`, `factColor`), same rules as the card; or a `CategoryTag neutral` "Sold out" / "Ended".
  - Upcoming events: who's going (`GoingLine`, 24pt pictures, `fBodyS`), last, as under the feed's card.
- Past events (host page, Saved): image dimmed, no price, no going line, "Ended" tag.
- Pressed: fill `hover` across the row (extend 8 beyond the column on each side with negative margin + padding so
  the fill isn't flush with the text).
- At large text the thumbnail stays 80 and top-aligns; the text wraps.
- Accessibility: `accessibilityRole="link"`, label "{title}, {when}, {where}, {price or status}", then "{n} going" with a count.
- **New optional `trailing` slot** (Saved only): the row becomes a `View` holding two siblings, the link (`flex: 1`)
  and a `SaveButton` (48 × 48) centred on the thumbnail (`marginTop` 16 + (80 − 48) / 2 = 32 from the row's top,
  `marginRight` −12). The divider runs under both; the link's pressed fill stops 8 before the Save target.

### 5.7 `Sheet` (`mobile/src/ui/Sheet.tsx`)

RN `Modal`, `transparent`, `statusBarTranslucent`, `animationType="fade"` (`"none"` under reduced motion), as
`UndoSheet` builds it. Colours from `sheetPalette()` (§9 #12).
- Scrim: `rgba(0,0,0,0.8)`; a full-area Pressable, `accessibilityLabel="Close"`.
- Panel: anchored to the bottom, the palette's `card`, top corners radius 16, 1pt `surfaceBorder` on top and sides,
  `maxHeight` 90%, content scrolls inside. Padding: 24 top, 16 sides, `insets.bottom + 16` bottom. Light look: a
  40 × 4 grabber, radius 2, `surfaceBorder`, 12 below the top edge. Dark look: no grabber.
- Header row (`minHeight` 48): title `heading` (`accessibilityRole="header"`) left; at the right either a text
  button ("Reset", `button`, `textActionLook`, 48 target) or the `close` icon button (48, label "Close").
- Footer: a `primary` with an `action` is a pair (`sheetFooter: "pair"`: outline + `signal`, each `flexBasis` 136,
  gap 8, wrapping on a narrower column) or one centred button with the action in the header (`"single"`). Other
  footers: one centred button, 24 above it.
- `accessibilityViewIsModal` on the panel; `onRequestClose` (Android back) and `onAccessibilityEscape` (VoiceOver
  two-finger Z) close it. On open, accessibility focus moves to the title; on close it returns to the control that
  opened it.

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

- Variants: `signal` (orange, black label), `solid` (white, black label, in dark), `outline` (1.5 `foreground`).
  `minHeight` 48, radius 8, `paddingHorizontal` 24, `paddingVertical` 12, label `button` 16/20, wraps at large text.
- Single buttons hug their label (`hug`: `alignSelf: "center"`, `minWidth` 160, never wider than the column; a
  tab state's single action, as "Browse Scene", "Try again" and "Send code", hugs the start: `alignSelf:
  "flex-start"`). Form submit buttons fill the column (as the door's Sign in).
- **Pairs** (host page Follow + Share; Saved's and Post's signed-out states; Me signed out and offline): a wrapping
  row, gap 16 (8 inside sheets), each `flexGrow: 1`, `flexBasis` 144, so two sit side by side in a 358 column (390
  wide) and stack in a 288 one (320). A pair with "Create an account" (it needs 189 on one line) has `flexBasis`
  189: stacked on phones, side by side on tablets. At large text (§2.2) the host page's pair and the account pairs
  always stack, each full width (`flexBasis` 100%).
- **New optional `icon` prop**: a leading `Icon` 20 in the label's colour, 8 before the label ("Share",
  "Following"). The icon never shrinks: a label short of room wraps instead.
- At most one `signal` button per screen (rule 3).

### 5.9 `SearchField` (`mobile/src/fan/SearchField.tsx`)

- `minHeight` 48, radius 8, `card` fill, 1.5 `foreground` stroke; focused, 2pt in orange (`fieldStroke`, §9 #5 and
  #19; `foreground` with the brand's `focusStroke`). Leading `search` 20
  `muted`, 12 from the edge, 8 to the text. Text `body`; placeholder "Events, hosts, venues" in `muted`.
- When it has text: a trailing clear button (`close` 20, 48 × 48 target, label "Clear search").
- `returnKeyType="search"`, `autoCorrect={false}`, `autoCapitalize="none"`, `accessibilityLabel="Search events"`,
  `maxLength` 100.

### 5.10 `SignInPrompt` and `ConfirmEmailPrompt` (`mobile/src/fan/SignInPrompt.tsx`, new; `Sheet`s)

**SignInPrompt** opens when a signed-out fan taps Follow or Save, anywhere.

| Reason | Title | Body (`body`, `muted`) |
| --- | --- | --- |
| `save` | "Sign in to save events" | "Keep the events you like in Saved, on this phone and on sheltuh.com.au." |
| `follow` | "Sign in to follow hosts" | "Follow hosts to keep up with what they put on next." |

- Header: the title and the `close` icon button. 16 gap, the body. 24 gap, then the actions. **Every action is full
  width and stacked, 12 apart, never side by side** (a sheet's column is too narrow for "Create an account" beside
  another), in this order:
  1. **When a provider is offered** (5.10a): Continue with Apple (iOS only), 12 gap, Continue with Google, their
     status and error lines, 12 gap, the sheet's privacy line, 24 gap, the "or" divider, 24 gap. The privacy line is
     `LegalNote` with the lead "Apple or Google signs you in, or creates your account if you’re new. By continuing
     you agree to Sheltüh’s", then Terms of Use and Privacy Policy (one provider: "Google signs you in, …"). It's
     the sheet's only privacy line: the sheet has no form, and a provider tap can create an account (Privacy Act
     APP 5). In the light sheet (§9 #12) Apple is `BLACK` and Google takes its light colours; in a dark sheet
     (Search's look) Apple is `WHITE` and Google dark (5.10a).
  2. `signal` "Sign in", then `outline` "Create an account" (in the light sheet: orange with a black label, 6.18:1;
     black outline).

  With no provider offered, the sheet is as before: the body, 24 gap, the two buttons.
- Sign in pushes 6.10; Create an account pushes 6.11. Both carry `returnTo` (the current route) and the **pending
  action** (`{ kind: "save", eventId }` or `{ kind: "follow", organiserId }`).
- When the sign-in or the verified sign-up completes, the app returns to `returnTo` with its scroll position, then
  performs the pending action once and announces the result ("Saved", "Following Here & Now Collective"). Backing out
  of the flow performs nothing. (Behaviour proposal, §8.)
- **Continue with Apple or Google, from the sheet** (the native social sign-in plan, increment D). The tap records the
  same pending action; the sheet stays open and the provider block goes busy (5.10a) under the provider's own sheet.
  - **Success:** the sheet closes, focus goes back to the Follow or Save that opened it, "You’re signed in." is said,
    then the pending action runs once and says its result ("Saved", "Following Here & Now Collective").
  - **Cancelled:** silent. The sheet stays as it was, focus is back on the tapped button, and the pending action is
    dropped (a new tap records it again).
  - **Failure:** the error line in the sheet (5.10a copy; `light.danger` #b3261e on white, 6.5:1), role alert, said
    once. The pending action is dropped; Sign in and Create an account are still there.
  - **Closing the sheet while "Signing in…" shows** (scrim, back, escape, close): allowed. The sign-in completes and
    "You’re signed in." is said. Whether the pending action still runs is a proposal (§8, proposal 6). If it fails
    instead, the error line has gone with the sheet, so the failure copy shows in an alert titled "Couldn’t sign in".
  - **Sign in or Create an account tapped while a provider is busy:** the account screens take over. The provider
    sign-in's outcome changes nothing in the prompt (no alert, no announcement here), and the pending action is the
    account screens' to do.
- Reading and focus order: title, Close, body, Continue with Apple, Continue with Google, the status or error line,
  the privacy line and its two links, "or", Sign in, Create an account. On open, focus goes to the title (5.7).
- Fit, light sheet, both providers: at 320 × 568 (iPhone SE, first generation) the pair ends about 290 below the
  panel's top edge, in view; Sign in and Create an account may need a scroll inside the panel (90% max height, the
  title row stays put). At 390 × 844 everything shows without scrolling. At large text the panel scrolls; nothing
  truncates.
- Closing (scrim, back, escape, close) returns focus to the Follow or Save that opened it.

**ConfirmEmailPrompt** opens when Follow or Save answers 403 (email not confirmed). Title "Confirm your email". Body
"To follow hosts, confirm {email} first. We'll send you a code." (Save: "To save events, …"). Footer: one centred
`signal` "Send code", busy "Sending…": sends a new code (`resend`, type `signup`) and pushes 6.12 with the email,
`returnTo` and the pending action. A send error shows in `bodyS` (`danger` of the sheet's palette) above the button,
role alert.

### 5.10a `ProviderButtons`: Continue with Apple, Continue with Google (`mobile/src/auth/ProviderButtons.tsx`, new)

Source: the native social sign-in plan (decisions D1 to D4 and D9), the web's as-built buttons
(`components/auth/OAuthButtons.tsx`, `.btn-oauth-*` in `app/globals.css`, `docs/design/social-sign-in.md` §4 "Matched
to Apple's") and Apple's Human Interface Guidelines for Sign in with Apple. Used on fan Sign in (6.10), Create an
account (6.11) and SignInPrompt (5.10). **Not** on the door's sign-in, which gets a one-line pointer (6.10). The
Google button is also reused by the delete screen's re-authentication (`docs/design/account-deletion.md` §5.6).

**When it renders.** `useOfferedProviders()` returns `apple` then `google`, each only when all of these hold:
`EXPO_PUBLIC_AUTH_PROVIDERS` lists it; its config is present (Google: both client IDs); the platform fits (Apple:
iOS and `isAvailableAsync()`); the app isn't running in Expo Go; auth isn't `unconfigured` (demo mode). Apple's
availability is resolved once at start-up and cached. If it isn't known yet when a screen opens, the block renders
nothing until it is, never Google alone first, so the pair never reflows. With no provider offered, the component
renders nothing at all: no divider, no note, and the password help and wrong-password copy stay as they are today.

| | iOS | Android |
| --- | --- | --- |
| Continue with Apple | shown | never (no native Apple sign-in; plan D2) |
| Continue with Google | shown. Google's page opens in Apple's system sign-in sheet, sometimes after the iOS alert "Sheltüh wants to use google.com to sign in". The owner accepted this (plan D1). It's the one exception to rule 7: a web page, though never Safari or our own browser | shown (Google's native account picker) |

**Anatomy.** One `View`, full column width, in this order:
1. **Continue with Apple** (iOS).
2. 12 gap. **Continue with Google**.
3. **Status line** slot: always mounted, empty and 0 tall until it has something to say; 12 above it when it does.
4. **Error line** slot: always mounted, empty and 0 tall until there's an error; 12 above it when there is one.
5. 12 gap. **Note.** On screens: `bodyS` `muted` "Apple or Google signs you in, or creates your account if you’re
   new." (one provider: "Google signs you in, …"). In the sheet: the `LegalNote` in 5.10 instead. On screens, the
   form's own `LegalNote` below is the screen's one privacy line, as the web's `/login` says it once.
6. 24 gap. **The "or" divider.** 24 gap to whatever follows (the form, or Sign in in the sheet).

On screens the block starts 24 under the intro line. In `Screen`'s column, which already has a 16 `rowGap`, that
means `marginTop` 8 on the block and `marginVertical` 8 on the divider.

**Continue with Apple: Apple's own button.**
- `AppleAuthenticationButton` from `expo-apple-authentication`, with `buttonType={AppleAuthenticationButtonType.CONTINUE}`.
  Apple draws the logo and the title "Continue with Apple", and supplies its accessibility label and button role.
  Set `cornerRadius={8}` (`radius.control`) and `style={{ width: "100%", height: 48 }}` (56 at large text, below).
- `buttonStyle`: `WHITE` on a dark palette (the fan screens; white on #000, 21:1 boundary) and `BLACK` on a light
  palette (the Figma's light sheet; black on #fff, 21:1). Pick it from `usePalette()`: light when
  `palette.foreground === light.foreground` (#000000), dark otherwise. `Sheet` wraps its content in `PaletteScope`,
  so the sheet's palette is the one read. `WHITE_OUTLINE` isn't used.
- Never wrap it in a Pressable, and never recolour, fade, scale or overlay it. There's no custom pressed state: the
  system dims it on press.
- Busy: the native button can't show a spinner or a disabled look, so it stays as it is, and taps on it are ignored
  while either provider is busy. The status line says what's happening. Pass `accessibilityState={{ busy }}` and check
  on a device that VoiceOver says it. If it doesn't, the status line is enough.
- Keyboard focus (Full Keyboard Access): the system's own focus ring on the native view, with no house ring around
  it.
- Its title doesn't follow Dynamic Type. That's Apple's button, and the plan accepts it (D3).

**Continue with Google: our button, Google's parts.** A `Pressable` (`GoogleButton`, exported from
`ProviderButtons.tsx` or its own file, so the delete screen can reuse it) that matches the web's as-built
`.btn-oauth-google`, in the app's font:
- **Box:** `width: "100%"`, `minHeight` 48 (56 at large text), `borderRadius` 8, `borderWidth` 1 in `stroke`,
  `backgroundColor` `fill`, `paddingVertical` 11 (the button's 12, less the 1pt border, so the resting box is 48),
  `paddingLeft` 0, `paddingRight` 24.
- **Content:** a centred row (`flexDirection: "row"`, `justifyContent: "center"`, `alignItems: "center"`), as
  Apple's logo and title sit:
  - **G slot:** 46 × 46 (48 less the border; the web's `size-[2.875rem]`), `flexShrink: 0`, holding Google's G at
    24 tall, centred.
  - **Title:** "Continue with Google". `fonts.medium` (Instrument Sans Medium), 20/24, tracking 0, sentence case,
    `text` colour, `textAlign: "center"`, `flexShrink: 1`, `maxFontSizeMultiplier` 1.6 (20 is already large, so it
    gets `title`'s cap). The 20 is the web's 20.64 (43% of 48, Apple's title ratio) rounded to whole points, so the
    two titles read as a pair.
- **The G:** `mobile/src/brand/google-g-paths.ts` holds the four coloured paths of `public/auth/google-g.svg`, byte
  for byte (#4285F4, #34A853, #FBBC05, #EA4335; the file's fifth, unfilled bounding path is left out), checked by
  `__tests__/brand-assets.test.ts` as `u-mark-path.ts` is. Draw it with react-native-svg, `viewBox="0 0 118 120"`,
  24 × 24, `preserveAspectRatio="xMidYMid meet"`. It's the same on both palettes and hidden from screen readers.
  Never redraw it, recolour it, outline it or show it alone.
- **Colours:** add `googleButton` to `tokens.ts`, mirrored from the web's `--google-fill`, `--google-stroke` and
  `--google-text`. `tokens.test.ts` checks them against `:root` and `[data-theme="dark"]` in `app/globals.css`, as
  it checks the palettes.

| | Light palette (the light sheet) | Dark palette (fan screens, the dark sheet) |
| --- | --- | --- |
| `fill` | #ffffff | #131314 |
| `stroke`, 1pt | #747775 | #8e918f |
| `text` | #1f1f1f | #e3e3e3 |
| Pressed fill (computed: `text` at 12% over `fill`) | #e4e4e4 | #2c2c2d |

- **Contrast:** the title is 16.5:1 (light) and 14.5:1 (dark), and 13.0:1 and 10.9:1 when pressed. The boundary is
  the stroke: #747775 on the white sheet is 4.53:1, and #8e918f on #000 is 6.6:1 (WCAG 1.4.11 needs 3:1). The dark
  fill on black is only a tone, so the stroke carries the edge.

| State | Google button |
| --- | --- |
| Rest | as above |
| Pressed | an absolute-fill overlay in `text` at opacity 0.12 (radius 7, inside the border), applied instantly. Fill, stroke and G otherwise unchanged |
| Keyboard focus | the house ring (§5): 2pt `foreground`, offset 2, radius 10, drawn on Android (a focused Pressable shows nothing there). On iOS, Full Keyboard Access draws its own |
| Busy | colours unchanged (vendor colours are never greyed), `accessibilityState={{ busy: true }}`, still focusable, taps ignored. Not `disabled` |
| Disabled | not used: a provider that isn't offered isn't rendered |

- **Accessibility:** role "button", label "Continue with Google" (the visible text, WCAG 2.5.3), no hint.

**Busy, cancelled, failed (both buttons).**
- **Busy:** a tap on either button makes both busy until the attempt ends, and further taps on either are ignored.
  The status line is a row, 8 gap: an `ActivityIndicator` (`small`, `muted`, hidden from screen readers), then
  `bodyS` `muted` "Opening Apple…" or "Opening Google…" until the provider's sheet hands back, then "Signing in…"
  during the exchange with Sheltüh. The slot is a `View` with `accessibilityLiveRegion="polite"` (Android); on iOS
  each new line is said queued (`useQueuedAnnouncement`), so it isn't cut off as the provider's sheet closes and
  VoiceOver says where its focus went back to. It shows mostly before the provider's sheet appears (notably the
  iOS google.com alert) and while the exchange runs.
- **Success:** the account screens close themselves and say "You’re signed in." (`useLeaveWhenSignedIn`,
  unchanged), then any pending action runs (5.10). The sheet behaves as 5.10 says.
- **Cancelled** (closing Apple's sheet, Google's chooser, or Cancel on the iOS google.com alert): **silent.** Busy
  ends and the status line empties without being said. There's no error and no announcement. Focus goes back to the
  button that was tapped: iOS restores it as its sheet closes; on Android, Google's is given it (`focusOn`).
- **Failed:** busy ends and the error line shows, `bodyS` `danger` (#ff6b5e on #000; `light.danger` #b3261e in the
  light sheet), with `accessibilityRole="alert"`. It's said once, queued (`useQueuedAnnouncement`), and focus stays
  on the tapped button. The line clears on the next tap on either button, and when the email form below is
  submitted. It never quotes the provider's or Supabase's own text.

**Failure copy** (`socialSignInErrorCopy(error, provider)` in `mobile/src/auth/auth-errors.ts`, with curly
apostrophes as that file uses; {Provider} is "Apple" or "Google"):

| Case | Copy |
| --- | --- |
| No connection | "Couldn’t reach Sheltüh. Check your connection, then try again." (the file's `OFFLINE`) |
| 429, rate limits | "Too many tries in a few minutes. Wait a little, then try again." (`TOO_MANY`) |
| `user_banned` | "This account can’t sign in. Contact Sheltüh support." (as email sign-in) |
| `signup_disabled` | "We’re not taking new accounts right now. If you have one, sign in the way you did before." |
| `provider_email_needs_verification` (Google) | "Your Google account’s email isn’t verified yet. Verify it with Google, then try again, or use email." |
| `email_exists` | "There’s already an account with this email. Sign in with your email and password." |
| **Apple shared no email** (plan D4: the app's check before the exchange, or the empty-email check after it) | "Apple didn’t share an email for this account. Use Continue with Google instead." Without Google offered: "Apple didn’t share an email for this account. Use email instead." No account is created, and the after-the-exchange case ends the session first |
| Google Play services missing or out of date (Android) | "Google sign-in needs Google Play services. Update it, or use email." |
| Anything else, a missing token included | "Couldn’t sign in with {Provider}. Try again, or use email." |

A sign-in that loses the race to another (`"already-signed-in"`) says nothing here. The screen closes as for any
sign-in.

**The "or" divider.** A row, `alignItems: "center"`, `columnGap` 16. On each side a 1pt line in `surfaceBorder`
(`flex: 1`, hidden from screen readers; decorative, as §2.1 allows for dividers). Between the lines, "or" in
`metaS` 12/16 `muted`, lower case, read in order as "or". `muted` is 8.3:1 on #000, and the light sheet's #5c5c5c on
#fff is 6.69:1. The web's divider is Plex Mono uppercase, but this one is Instrument Sans, because the fan side uses no
mono and no uppercase (§2.2).

**Password help and wrong-password copy** (`SignInForm`'s new optional `providers` prop, passed only when the block
renders at least one provider; 6.10 only, not the door):
- Password field `help` (TextField's existing slot: `bodyS` `muted` under the field, above an error):
  - iOS: "Signed up with Apple or Google? Use the button above." With one provider, name only that one.
  - Android: "Signed up with Google? Use the button above. With Apple? Tap “Forgot password?” to set one." The second
    sentence shows only when the flag lists `apple`. It's for Apple accounts made on an iPhone or the website (plan D2).
- Wrong password (`invalid_credentials` only; today's text is in `signInErrorCopy`): "That email and password don’t
  match. If you signed up with Apple or Google, use that button above." On Android, or with one provider: "…If you
  signed up with Google, use that button above."

**Layout and widths.** Both buttons are full column width and stacked 12 apart, never side by side at any width,
on screens and in the sheet. They're equal in width and height. Apple comes first, at the same size as Google and as
the 48 Sign in button, so it's never smaller or less prominent than another sign-in button (HIG).
- **320** (column 288, also the sheet's): Apple is 288 × 48 and fits its own title. Google is 288 × 48. Its title
  measures about 195 at 20pt and fits on one line in the 216 left after the border, the G slot and the 24 right
  padding. Measure it in the build. If it wraps at the default size, the 20 drops to 18, not the layout.
- **390** (column 358): each button is 358 × 48.
- **Tablet:** the column's 560.
- **Large text** (`fontScale >= 1.35`, §2.2): Apple's height becomes 56. The native title grows with the button,
  though it doesn't follow Dynamic Type (check on a device). Google's `minHeight` is 56, with its title at up to 32pt
  (cap 1.6). At 390 it stays on one line (about 265 at 27pt, in 286). At 320 it wraps to two centred lines and the
  button grows, to about 89 at 1.35×. The G stays vertically centred. The status, error and note lines and "or"
  wrap. Nothing truncates. Apple is never shorter than Google (HIG, "no smaller"): Google's height is measured and
  Apple takes the larger of its own 48 (56) and Google's, so when Google's title wraps, Apple grows with it.

**Motion.** Nothing of ours animates. Pressed fills are instant. The provider sheets (Apple's sheet, Google's
chooser, iOS's web sheet) present and dismiss with the system's motion, outside our reduced-motion handling. The
status line's `ActivityIndicator` is the system spinner, as in `Button`.

### 5.11 `FollowButton` (`mobile/src/fan/FollowButton.tsx`, new)

One state machine, two looks. The accessible name contains the visible label (WCAG 2.5.3):

| State | Text variant (feed host row) | Button variant (host page) | `accessibilityLabel` | Hint |
| --- | --- | --- | --- | --- |
| Not following | "Follow", `button` 16/20, `textActionLook(palette)`: orange on black (`foreground`, underlined, under `textLink: "underline"`) | `signal` "Follow" | "Follow {host}" | |
| Following | "Following", `button`, `muted`, no underline | `outline`, `check` 20 + "Following" | "Following {host}" | "Unfollows" |

- Text variant target: `minHeight` 48, `minWidth` 48, `paddingHorizontal` 12; pressed `hover`, radius 8. Role
  "button".
- **Signed out:** "Follow"; a tap opens SignInPrompt (`follow`).
- **Signed in:** state from `GET /me/following/ids`, loaded once per sign-in, again when the app returns to the
  foreground, and after any follow change. Until it loads: "Follow" with `busy`; taps still work (the API is
  idempotent).
- **Own host:** hidden when the account's organiser (from `GET /organisers/me`, when loaded) is this host. If that
  isn't known and the API answers 400: "You can't follow your own host page."
- **Tap:** the label flips at once (optimistic); `POST /organisers/{id}/follow` with an **empty body**
  (`notifyNewEvents` left out: no emails; an email opt-in needs its own consent copy, §8) or `DELETE`. Taps while a
  request is out are ignored (`busy` set). Success: announce "Following {host}" or "Unfollowed {host}" (polite).
  Failure: revert, then:
  - 403 → no error line; ConfirmEmailPrompt (follow).
  - 401 that `recheckSession` confirms signed out → SignInPrompt (follow).
  - 409 → "You follow 500 hosts. Unfollow some to follow more."
  - 429 → "Too many tries. Wait a minute, then try again."
  - offline or anything else → "Couldn't follow. Try again." / "Couldn't unfollow. Try again."
  The error shows where 5.5 and 6.6 place it and is announced (role alert).
- The host page's "{n} followers" fact isn't changed optimistically (the server sends it from 10 only).

### 5.12 `SaveButton` (`mobile/src/fan/SaveButton.tsx`, new)

An icon toggle, 48 × 48, icon 24 `foreground`: `saved` (off) or `savedFilled` (on). Pressed `hover`, radius 8.
- Accessibility: role "button", a **fixed name** "Save {title}" ("Save Neon Static") with
  `accessibilityState={{ selected: saved }}` (VoiceOver "Selected", TalkBack "selected"), as the web SaveButton's
  fixed name with `aria-pressed`. Success announces "Saved" or "Removed from Saved" (polite).
- **Signed out:** outline; a tap opens SignInPrompt (`save`).
- **Signed in:** state from `GET /favourites/ids` (once per sign-in, on foreground, after any change). Until it
  loads: outline, `busy`, taps allowed (PUT and DELETE are idempotent).
- **Tap:** flips at once; `PUT` or `DELETE /events/{id}/favourite`; taps while a request is out are ignored.
  Failure: revert, then: 403 → ConfirmEmailPrompt (save); 401 confirmed signed out → SignInPrompt (save); 409 →
  "You've saved 500 events. Remove some to save more."; 404 → "This event isn't available any more."; anything else
  → "Couldn't save. Try again." / "Couldn't remove it from Saved. Try again."
- Used in CardActions (5.5), the event page header (6.3) and Saved's rows (6.8).

### 5.13 Form fields (existing `TextField`)

Reused as the door uses it: label `label` 14/20 above, 8 gap; field `minHeight` 48, radius 8, `card` fill, 1.5
`foreground` stroke, 2 when focused; text `body`; error `bodyS` `danger` 4 below. Fields 16 apart, groups 24.
New optional props for the host application:
- `hint`: `bodyS` `muted` under the field (above an error), also its `accessibilityHint`.
- `prefix`: a fixed lead-in ("@", "soundcloud.com/") inside the field's left edge: `surface` fill, `metaM` `muted`,
  12 side padding, full field height, hidden from screen readers (the label says what goes in).
- `multiline`: `minHeight` 96, `textAlignVertical: "top"`, grows with its text.

## 6. Screens

### 6.1 Tab shell and stack headers

Fan tab screens have no `AppHeader` (the black bar is for `(host)` screens). Stack screens use a **FanHeader**: row
`minHeight` 56 below `insets.top`, `background` #000, 8 side padding; left a 48 × 48 `back` button (label "Back");
right **up to two** 48 × 48 icon buttons, no gap, in the order given (`actions: { icon, label, onPress, selected?
}[]`, replacing the single `share` prop). No title in the bar. Once the content has scrolled more than 8, a 1pt
`surfaceBorder` line shows under the bar (no animation).

| Screen | Right actions |
| --- | --- |
| Event page | Share, Save |
| Host page | none (Share is in the page, 6.6) |
| Sign in, Create an account, Verify, Reset password, Host application | none |

### 6.2 Scene (`(fan)/(tabs)/index.tsx`, A3 and A8)

Top to bottom (the first three scroll away with the list as its header):
1. Search entry: a Pressable styled as `SearchField` (not editable), label "Search events", hint "Opens search".
   Tap switches to the Search tab and focuses its field.
2. 12 gap. Filter row (5.3 menu chips): When, Price, Scene. When any is set, a final outline chip "Clear" (no dots)
   resets all three.
3. 24 gap. Heading block: h1 `title` 28/34 (`accessibilityRole="header"`): "For you" with no When filter; "For you
   tonight", "For you this weekend", "For you on Sat 14 Nov" with one. Under it, 4 gap, `metaM` `muted` listing the
   other filters joined by " · " ("Free · Live music"); omitted when none.
4. 24 gap. Feed of **feed items** (5.5: host row, card, actions), 24 apart.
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
- **Loading (first page):** two placeholder items, static (no shimmer): a host-row placeholder (a 32 `surface`
  circle, then a 16 × 40% bar, 48 tall), the image box `surface`, then 24 × 72 and 20 × 70% and 14 × 50% bars in
  `surface`, radius 8. Container `accessibilityLabel="Loading events"`, `accessibilityState={{ busy: true }}`.
- **Empty, no filters:** `StateMessage` "Nothing on yet", body "New events show up here as hosts add them."
- **Empty, with filters:** "Nothing matches these filters", body "Try a different day or price.", action "Clear
  filters".
- **Error or offline (nothing loaded):** `StateMessage alert` "Couldn't load events", body the error's message
  (`OFFLINE_MESSAGE` when offline), action "Try again".
- **Next page failed:** footer `bodyS` `muted` "Couldn't load more." centred, 8 gap, outline "Try again". Loaded
  items stay.
- **Refresh:** `RefreshControl` `tintColor` and `colors` #fff. Signed in, a refresh also reloads the following and
  favourite ids. A failed refresh keeps the list and shows the refresh notice (6.3) above the heading.

### 6.3 Event page (`(fan)/events/[slug].tsx`, B1, F1)

FanHeader (6.1) with **Share, then Save** at the right (B1's order). Then a `ScrollView` (16 margins,
`RefreshControl`), then the buy bar.

- Share: label "Share {title}". Save: `SaveButton` (5.12), label "Save {title}". An action error shows as the
  refresh notice does (a row at the top of the content: `alert` 20 + `bodyS` `danger`, role alert), cleared on the
  next tap.

1. `EventImage` 4:3, radius 16.
2. 24 gap. Tags row (category, state tags).
3. 12 gap. Title, `display` 32/40, `accessibilityRole="header"`, never truncated.
4. 16 gap. **Hosted by** row: Pressable, `minHeight` 56: logo 40 (4.2), 12 gap, two lines: "Hosted by" `metaS`
   `muted`, host name `itemTitle`; `chevronRight` at the end. Label "Hosted by {name}", role "link"; opens
   `/organisers/{id}`. Hidden when there's no organiser id.
5. 16 gap. Facts, each a line, 4 apart: when (`metaM`, `factColor`: `formatEventPageWhen` plus the zone label);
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
    Between About and Location, as on the web: the host's **sections** in their order (Links, Lineup, Playlist, their
    own; `EventSections`), then More photos. A heading in About's type, then ruled rows (name `fBodyM`, detail `fMono`
    at the right, under the name at large text), "Listen on {site} →", or the host's text. A section with nothing in it
    isn't there. Links open in the in-app browser. An age restriction is a neutral tag by the category and a row in
    Good to know. After Location: **Host** (`EventHost`), only with a bio or a link, then **More from {host}** and
    **Similar nearby** (`MoreEvents`): at most four event tiles each, list rows at large text.
    An upcoming event's tile (`EventTile`) has the feed card's price tag on its photo and its going line
    (`GoingLine`, 16pt pictures) above the host, both from the event as listed: no request per tile, so a list that
    sends no `goingCount` reads "Who's going?". A past event, or one whose host turned the list off, has no line.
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
  A$51.88" (#16). Hint "Opens checkout in a browser". External: the button carries the `external` icon, its hint is "Opens {site} in
  a browser", and `metaS` muted "Tickets are sold on {site}." sits over it ({site}: "Ticketmaster", or "the host’s
  site"; never on the button itself, as the web's "Buy tickets ↗"). Busy while opening:
  spinner, `busyLabel` "Opening…". If opening fails: `bodyS` `danger` "Couldn't open checkout. Try again." above the
  button, `accessibilityRole="alert"`.

External events: the panel is the button alone. No label (null or ended): no panel at all, and the bottom padding
drops to `insets.bottom + 48`. (Native checkout replaces the web checkout in its own phase, §8, and brings the
stepper.)

States:
- **Loading** (no cache): image box `surface`, then title bars as 6.2's placeholders. `busy`, label "Loading event".
- **From cache:** render immediately; revalidate silently.
- **Not found (404 or bad slug):** `StateMessage` "This event isn't available", body "It may have been taken down,
  or the link is wrong.", action "Back to Scene" (`router.replace("/")`). No buy bar, no Share, no Save.
- **Error/offline, nothing cached:** `StateMessage alert` "Couldn't load this event", body the error message,
  action "Try again".
- **Refresh failed with content shown:** a notice row at the top of the content: `alert` icon 20 + `bodyS` `muted`
  "Couldn't refresh." (`accessibilityLiveRegion="polite"`) and a 48pt "Try again" text button (pulling down still
  works, but isn't the only way: WCAG 2.5.1), cleared on the next success. The host page's notice is the same.
- **Ended:** "Ended" tag, image dimmed, no buy bar. Save still works (Saved keeps past events).

Reading order equals visual order: Back, Share, Save, (image hidden), tags, title, Hosted by, facts, going, About,
Good to know, Tickets, Location, buy button.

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
outline when no filters, selected look when any are set; label "Filters", value "2 set" or "none"). While the field
is focused, a "Cancel" text button (`button`, 48 target) replaces the filter button: it clears the text and
dismisses the keyboard.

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
1.5 `foreground` stroke. Selected: as a selected chip (5.3). Role "radio" in the When group; label "Friday 13
November". Picking a day unselects Tonight / This weekend, and vice versa.

### 6.6 Host page (`(fan)/organisers/[organiserId].tsx`, F5, owner crop 48)

FanHeader with **Back only**: Share moves into the page, as F5 draws it (one Share per screen). Then one scrolling
column:
1. Cover (4.2) if present. The logo (96, `thumbRadius`, a 4pt `background` ring of the same shape) overlaps the
   cover's bottom-left by 48, 16 in from the left. Without a cover, the logo is in the flow.
2. 16 gap. Name `display` 32/40, header role.
3. 8 gap. Facts line `metaM` `muted`, joined by " · ": "{n} events", "{n} followers" (only when sent), "Member since
   {Mon YYYY}" (month and year joined by a no-break space, so the year never wraps alone).
4. 16 gap. Bio `body` `foreground`, paragraphs 16 apart.
5. **24 gap. Actions pair** (5.8, gap 16): `FollowButton` button variant on the left (`signal` "Follow"; Following:
   `outline` with `check` 20), and on the right `Button outline` with `share` 20 + "Share", label "Share {host
   name}", opening the native share sheet with `organiserPageLink`. At 390 each half is 171 wide; at 320 (a 288
   column, under two 144 halves) and at large text they stack full width (Follow first). Without a bio, the pair follows the facts (24 gap). On your own host page Follow is hidden
   and Share hugs at the left (`flexGrow: 0`, `minWidth` 160).
6. Action errors: `bodyS` `danger` 8 under the pair, role alert.
7. 16 gap. Links (https only): rows `minHeight` 48, label `body` ("Website", "Instagram", "TikTok"...) + `external`
   20, divider; role "link", hint "Opens in a browser".
8. 32 gap. "Upcoming" (`heading`) with `metaM` `muted` count beside it; `EventRow`s (at most 24). None: `bodyS`
   `muted` "No upcoming events."
9. 32 gap. "Past" (`heading`); `EventRow`s, dimmed (at most 12). Hidden when none.

Items 7 to 9 are `hostSections: "stacked"` (§9 #9). The default, `"tabs"` (F5), replaces them with:
- 24 gap. A `tablist` of equal-width tabs, each a `tab` (`minHeight` 48, `label` 14/20) with its selected state:
  "Upcoming · {n}" and "Past · {n}" (just the name when empty), and "About" only when there are links. Said as
  "Upcoming, 3 events", "Past, 1 event", "About". Selected: `foreground` text over a 2pt `brand.signal` underline;
  others `muted`. A 1pt `surfaceBorder` line under the list. Upcoming is selected at first.
- 8 gap. The selected tab's content: Upcoming's or Past's `EventRow`s (none: `bodyS` `muted` "No upcoming events."
  or "No past events."), or About's links as item 7.

Reading order: Back, name, facts, bio, Follow, Share, links or tabs, rows.

States: loading (logo and bars as placeholders, busy, "Loading host"; no actions pair); not found ("This host isn't
available", action "Back to Scene"); error/offline (`StateMessage alert` "Couldn't load this host", "Try again").

### 6.7 Me (`(fan)/(tabs)/me.tsx`)

`insets.top + 8`, h1 `title` "Me". 24 gap. Then by state:
- **Signed in:** `label` `muted` "Signed in as", 4 gap, the email in `body` `foreground` (selectable, wraps, never
  truncated). 16 gap, `Button outline` "Sign out" (`alignSelf: "flex-start"`, `minWidth` 160), busy "Signing out…".
  A failed sign-out shows the error's message (`SignOutFailedError`, `CleanupFailedError`) in `bodyS` `danger`
  under it, role alert.
- **Signed out:** `heading` "Your account" (header role), 8 gap, `bodyS` `muted` "Sign in to save events and follow
  hosts.", 16 gap, pair: `solid` "Sign in", `outline` "Create an account" (`solid`, not `signal`: Me has no primary
  action; `returnTo` Me, no pending action). The pair's `flexBasis` is 189 (5.8): stacked on phones.
- **Offline** (a stored session that can't be refreshed): `heading` "Couldn't check your sign-in" (header role, said
  as it shows), 8 gap, `body` `muted` the offline message, 24 gap, pair: `solid` "Try again", `outline` "Sign out"
  (busy "Signing out…").
- 32 gap. Rows (`MenuRow`: `minHeight` 64, `paddingVertical` 12, dividers, `chevronRight`, role "link"):
  - "Door check-in" `itemTitle`, under it `bodyS` `muted` "For hosts and their door staff". Pushes `/door`.
  - "About and legal" `itemTitle`. Pushes `/acknowledgements`.
- 32 gap, then `metaS` `muted` "Version {version} ({build})", selectable.

One account and one session for the fan side and the door: signing in here signs the door in, and Sign out here
signs the door out (§8).

### 6.8 Saved (`(fan)/(tabs)/saved.tsx`, new)

h1 `title` "Saved" (`insets.top + 8`), 24 gap, then by state:
- **Signed out:** `heading` "Sign in to see what you've saved" (header role), 8 gap, `body` `muted` "Save events from
  Scene and they'll show up here.", 24 gap, pair: `signal` "Sign in", `outline` "Create an account" (`flexBasis`
  189, 5.8: stacked on phones; `returnTo` Saved, no pending action).
- **Loading:** three placeholder rows (80 box + bars, static), container label "Loading saved events", busy.
- **List:** `GET /favourites` (20 a page, by `nextCursor`, newest saved first) as `EventRow`s with the trailing
  `SaveButton` (5.6). Infinite scroll; footer as Scene's. Ended events stay where they are, dimmed with the "Ended"
  tag. Unsaving here flips the icon but **keeps the row** until the tab is left or refreshed, so a mis-tap is undone
  by tapping again. Pull to refresh. The first row's photo sits 24 under the h1 (8 of header, the row's own 16).
- Each state below is laid out as the signed-out one (heading, 8 gap, `body` `muted`, 24 gap, its action), its one
  action `solid` hugging the start (5.8).
- **Empty:** "Nothing saved yet", body "Tap the bookmark on any event to keep it here.", action "Browse Scene"
  (switches to the Scene tab).
- **Error/offline:** "Couldn't load what you've saved" (said as it shows), body the error message, action "Try
  again".
- **403 (email not confirmed):** "Confirm your email", body "Confirm {email} to see your saved events.", action
  `signal` "Send code" (as ConfirmEmailPrompt, 5.10).

### 6.9 Post, the "+" tab (`(fan)/(tabs)/post.tsx`, new)

h1 `title` "Post" (`insets.top + 8`), 24 gap, then by state. Each state heading is `heading` 20/26 with header role,
its body `body` `muted` 8 below, its actions 24 below. At most one `signal` button. The tab rechecks `GET
/organisers/me` each time it gains focus, and on pull to refresh.

| State | Heading | Body | Actions |
| --- | --- | --- | --- |
| Signed out | "Host on Sheltüh" | "Post your events, sell tickets and check people in at the door." | pair (`flexBasis` 189, 5.8: stacked on phones): `signal` "Create an account" (→ 6.11), `outline` "Sign in" (→ 6.10, `returnTo` Post) |
| Loading | (two placeholder bars, busy, label "Loading") | | |
| No application (404) | "Become a host" | "Tell us what you put on. Takes about five minutes." | `signal` hug "Apply to host" → 6.13 |
| Pending | "Your application is being reviewed" | "We'll let you know once it's decided." 8 gap, `metaM` `muted` "Applied as {displayName}" | none |
| Rejected | "Application not approved" | "Reviewer note: {rejectionReason}" in `body` `foreground` when there is one; otherwise "You can edit it and send it again." | `signal` hug "Edit and resubmit" → 6.13, prefilled |
| Approved | "You're a host" ("Post an event" once B5's poster ships) | `metaM` `muted` "{displayName}" | `signal` hug "Create an event" → **native poster, see B5**; 24 gap, `MenuRow`s "Your events" (→ B5) and "Door check-in" (→ `/door`) |
| 403 | "Confirm your email" | "Confirm {email} to apply." | `signal` "Send code", hugging the start (as 5.10) |
| Error/offline | "Couldn't load your host account" (said as it shows) | the error message | `solid` "Try again", hugging the start |

The approved state's two B5 entries ("Create an event", "Your events") ship with B5. If this increment ships first,
the approved state shows "You're a host", the name and the "Door check-in" row only (hidden, not dead).
Likewise "Apply to host" (no application) and "Edit and resubmit" (rejected) open 6.13: until it ships those states
show their heading and line with no button, and the rejected state's line is the reviewer note only (no "You can edit
it and send it again."). Signed out, the primary is "Create an account" (not "Become a host", which would promise the application): it opens
6.11 alone, back to this tab.

### 6.10 Sign in (`(fan)/account/sign-in.tsx`, new)

Outside `(host)`, whose guard would send a signed-in person to the door. FanHeader (Back). Screen column, 24 top:
1. h1 `title` "Sign in" (header role). 8 gap, `body` `muted` "Save events and follow hosts."
2. **24 gap. `ProviderButtons` (5.10a), only when a provider is offered:** Continue with Apple (iOS), 12 gap,
   Continue with Google, the status and error lines, 12 gap, the note "Apple or Google signs you in, or creates your
   account if you’re new.", 24 gap, the "or" divider, 24 gap to the form. With none offered this item is absent and
   the form follows the intro by 24, as before.
3. **`SignInForm`, reused as it is** (Email, Password, "Forgot password?", the error line, the full-width
   `signal` "Sign in", busy "Signing in…", `LegalNote`), with two new optional props: `onSignedIn`, called after a
   success (the door keeps its own route guard), and `providers`, the offered list, which turns on the password
   help and the wrong-password copy (5.10a). Without `providers` the form is exactly today's.
4. An "email not confirmed" refusal shows "Confirm your email first." as the form's error, and under it a
   `TextLink` "Enter your code": sends a new code to the typed email, then pushes 6.12.
5. 32 gap. 1pt divider. 24 gap. `bodyS` `muted` "New to Sheltüh?", 8 gap, `Button outline` "Create an account"
   (`alignSelf: "flex-start"`, `minWidth` 160) → 6.11 (`router.replace`, same `returnTo` and pending action).

"Forgot password?" pushes `(fan)/account/reset-password.tsx`: the existing `ResetPasswordForm` (email, then the
emailed code and a new password, all native) with FanHeader. Its success returns here with the notice "Your password
has been changed. Sign in with your new password." Sign-in success: back to `returnTo` (5.10). A provider sign-in
succeeds the same way: the account screens close, "You’re signed in." is said, then any pending action runs once.

Reading and focus order: Back, "Sign in", the intro, Continue with Apple, Continue with Google, the status or error
line, the note, "or", Email, Password (with its help), Forgot password?, the form's error, Sign in, Terms of Use,
Privacy Policy, Create an account.

Fit with both providers: at 320 × 568 the pair ends about 330 down the screen, in view without scrolling, and the
Email field starts about 450 down. At 390 × 844 the Password field is in view as well. Large text: the column
scrolls, and the keyboard rules (§3) are unchanged.

**Door sign-in** (`(host)/sign-in.tsx`): **no provider buttons** (plan D9: door phones are often shared staff
phones, and Google's picker can add an account to the device). When a provider is offered on this phone, one line in
`bodyS` `muted`, 16 under the intro ("Sign in with your Sheltüh organiser account…"), above the form:
- iOS: "Signed up with Apple or Google? On a shared phone, set a password with “Forgot password?” and sign in with
  email here."
- Android: "Signed up with Google? On a shared phone, set a password with “Forgot password?” and sign in with email
  here."

It's plain text, not a link (a link is proposal 7, §8), and it's read in order between the intro and Email. It
isn't shown when no provider is offered. One account and one session means a provider sign-in from Me still reaches
Door check-in (6.7), but the line steers shared phones to a password (security review: a Google sign-in can leave the
organiser's Google account on the phone).

### 6.11 Create an account (`(fan)/account/sign-up.tsx`, new; native, from the web's SignupForm)

FanHeader (Back). h1 `title` "Create an account". 8 gap, `body` `muted` "Save events, follow hosts and post your
own." **24 gap. `ProviderButtons` (5.10a), only when a provider is offered:** exactly as 6.10 item 2 (Apple, 12,
Google, status and error lines, 12, the note "Apple or Google signs you in, or creates your account if you’re new.",
24, the "or" divider), then 24 to the form. With none offered, the form follows the intro by 24, as before. A
provider sign-up needs **no emailed code** (the provider has already verified the email), so it never goes to 6.12:
the account screens close, "You’re signed in." is said, then any pending action runs once (5.10). The form (fields 16
apart):
- **Email**: `keyboardType="email-address"`, `autoComplete="email"`, `textContentType="username"`,
  `autoCapitalize="none"`, `autoCorrect={false}`, return key "next". Checked on blur when filled, and on submit
  (`emailError`).
- **Password**: `secureTextEntry`, `autoComplete="new-password"`, `textContentType="newPassword"`, return key "go".
  Under it, once the field is focused or filled, the **rules** (`PASSWORD_RULES`: "8+ characters", "Uppercase
  letter", "Lowercase letter", "Number"): rows `minHeight` 24, 4 apart, each a 16 slot, 8 gap, `bodyS` label. Met:
  `check` 16 `foreground`, label `foreground`. Not met: a 6 × 6 `muted` square centred in the slot, label `muted`.
  Each row's accessibility label: "8+ characters, met" / "8+ characters, not met". Not a live region (the submit
  error says what's missing). Submit error: `passwordError`.
- The form's error line (`bodyS` `danger`, role alert), then the full-width `signal` "Create account", busy
  "Creating account…". On any error, focus goes to the first bad field and the error is announced (as
  `SignInForm`).
- `LegalNote`, lead "By creating an account you agree to Sheltüh’s".
- 24 gap. `bodyS` `muted` "Already have an account?" and a `TextLink` "Sign in" (→ 6.10, `replace`).

Success → 6.12 with the email (`returnTo` and pending action carried).

Reading and focus order: Back, "Create an account", the intro, Continue with Apple, Continue with Google, the status
or error line, the note, "or", Email, Password (with its rules), the form's error, Create account, Terms of Use,
Privacy Policy, Already have an account? Sign in. The password help and wrong-password variants (5.10a) are for sign-in
only; this form's copy doesn't change.

### 6.12 Verify your email (`(fan)/account/verify.tsx`, new; native, from the web's VerifyForm)

FanHeader (Back). h1 `title` "Check your email". 8 gap, `body` `muted` "We sent a code to {email}. Enter it here."
8 gap, `TextLink` "Use a different email" (back to 6.11 with the email kept).
- **Verification code**: `keyboardType="number-pad"`, `textContentType="oneTimeCode"`, `autoComplete="one-time-code"`,
  `maxLength` 10, `autoFocus`. Empty on submit: "Enter the verification code".
- The error line, then the full-width `signal` "Verify email", busy "Verifying…".
- 16 gap. Text button "Resend code" (`button`, `textActionLook`, 48 target), busy "Sending…" (stays focusable,
  `busy`, never disabled). Success: a status line `bodyS` `foreground` "New code sent." 8 under it, always mounted
  with `accessibilityLiveRegion="polite"` so it's said when it arrives.

Confirming the code signs the account in. Success → back to `returnTo`, announce "You're signed in.", then the
pending action (5.10), or the host application (6.13) when the pending action is `apply`.

### 6.13 Host application (`(fan)/host/apply.tsx`, new; native, from the web's ApplicationForm)

FanHeader (Back). The fields are the web's (`OrganiserApplicationInput`); the copy says "host".
1. h1 `title` "Become a host" (resubmit: "Edit your application"). 8 gap, `body` `muted` "Takes about five
   minutes." (resubmit: "Reviewer note: {rejectionReason}" when there is one).
2. 24 gap. Fields, 16 apart, groups 24 apart, labels sentence case:
   - **Host name** (`displayName`): `autoComplete="organization"`. Error "Enter a host name."
   - **Contact email** (`contactEmail`): email keyboard, prefilled with the account's email, editable. Errors
     "Enter a contact email." / "Enter a valid email address."
   - **Short description** (`description`): `multiline`, hint "Shown publicly on your host page once approved."
     Error "Enter a short description."
   - **Event categories**: group label `label` `muted`, 8 gap, a `Chip kind="check"` for each `EVENT_CATEGORIES`
     label, wrapping. Error under the group: "Choose at least one category." (focus goes to the first chip).
   - **Website (optional)**: `keyboardType="url"`, `autoCapitalize="none"`, placeholder "https://"; errors from
     `websiteUrlError`.
   - **Social links (optional)**: group label; "Instagram username" and "TikTok username" (each `prefix` "@") shown,
     then a text button "Add more links" (`button`, `textActionLook`, 48 target) that reveals, in the web's order,
     Spotify ("open.spotify.com/"), SoundCloud ("soundcloud.com/"), YouTube ("youtube.com/"), Facebook page
     ("facebook.com/"), X username ("@"), LinkedIn ("linkedin.com/"), and moves focus to Spotify. On a resubmit with
     any of them filled, all eight show. Labels, prefixes and hints from `SOCIAL_HANDLE_FIELDS`;
     `autoCapitalize="none"`, `autoCorrect={false}`; a pasted profile link is cut to the handle on blur
     (`handleFromProfileUrl`).
   - **Featured video (optional)**: url keyboard, placeholder "https://www.youtube.com/watch?v=…", hint "A YouTube
     or Vimeo link." No preview in the app.
3. 24 gap. After a failed submit, `bodyS` `danger` "Please fix the highlighted fields." (role alert) above the
   button, and focus goes to the first field with an error (the app's checks first, then the API's `fieldErrors` in
   form order). Other failures: the API's message, in the same place. Nothing typed is cleared by a failure.
4. The full-width `signal` "Submit application" (resubmit "Resubmit application"), busy "Submitting…".

Success → back to the Post tab, now in its pending state; announce "Application sent." A signed-out person never
reaches this screen (the Post tab sends them through sign-up or sign-in first).

## 7. Motion

| What | How | Reduced motion (`AccessibilityInfo.isReduceMotionEnabled` + listener) |
| --- | --- | --- |
| Pressed fills | instant | same |
| Save fill (owner's pick 02 B, 31 Dec 2026) | on a tap that saves only: the filled bookmark grows from 60% to full inside the outline, 150 ms, ease-settle (`motion.quick`, `easing.settle`); never as saved state loads; unsaving instant | the fill fades in, 100 ms |
| Follow label flip | instant swap | same |
| Image load (04 B) | expo-image `transition` 150 ms cross-fade over the grey box, ease-out, first load only (`skipOnCacheHit: "all"`) | 0 |
| Sheet, dialog sheet (11 B) | Modal `animationType="none"` with our own motion (`ui/sheet-motion.ts`): scrim fades in 150 ms while the panel slides up from its own height, 200 ms, ease-out; closing 150 ms ease-in, then the Modal goes. A closing sheet is at once out of reach of touch and screen readers | scrim and panel fade only, 100 ms each way |
| Stack push/pop (account and application screens too) | Expo Router defaults (platform); the event page (12 D) is pushed from the right on both platforms (`animation: "ios_from_right"`: iOS's default; on Android react-native-screens' iOS-style push instead of the fade-through) | `animation: "none"` |
| Tab re-tap scroll to top | animated | not animated |
| Tab bar's selected square (09 C) | the old square fades out where it is while the new one fades in, 150 ms ease-out (native driver); nothing travels; the orange icon and name change on the touch | jumps |
| "I'm going" (03 C, reverses whos-going.md §6 "no sliding" for the app) | on the tap that makes you going: your square (signal orange, a tick) slides in from 8 left and fades in at the front of the going row while the brand tiles and the words shift back the one place (16) they moved, 200 ms ease-settle; never as the page reads that you're going; undoing is instant | your square fades in, 100 ms; nothing slides |
| Feed or list loading (06 D) | flat grey placeholders in the list's own shape (first page, and one for the next page), no spinner, no shimmer; Button busy and the checkout's confirming keep their spinner | same |
| "Add more links" reveal, password rules appearing | instant | same |
| Header divider, "Copied", "New code sent." | instant | same |

Nothing loops, pulses or shimmers. No parallax on the event image.

## 8. Dependencies and out of scope

- **Shared lib** (B1.1): every label, price and date comes from the extracted web modules (`lib/event-labels.ts`,
  `lib/event-filters.ts`, `lib/pricing.ts`, `lib/fees.ts`, `lib/quick-buy.ts`, `lib/place.ts`, `lib/maps.ts`). The
  app formats no price itself. **New for B1.5:** `lib/auth/password-rules.ts` (`PASSWORD_RULES`, `passwordError`)
  and, from `lib/organiser-profile.ts`, `SOCIAL_HANDLE_FIELDS`, `handleFromProfileUrl`, `websiteUrlError`, plus the
  featured-video URL check, or their pure parts (check their imports before adding to `mobile/shared-modules.json`).
  **New for social sign-in:** `lib/auth/oauth-providers.ts` (`parseAuthProviders`, `OAuthProvider`), so the flag
  parses exactly as the web's.
- **API (exists; no new endpoint, field or migration):** `GET /favourites`, `GET /favourites/ids`, `PUT` / `DELETE
  /events/{id}/favourite`; `GET /me/following/ids`, `POST` (empty body: no emails) / `DELETE
  /organisers/{id}/follow`; `GET /organisers/me` (404: no application), `POST /organisers/apply`, `PATCH
  /organisers/me` (resubmit); `goingCount` on `GET /events` (already on `PublicEvent`, 3 or more).
- **Auth (app):** `AuthProvider` gains `signUp`, `confirmSignUp` (`verifyOtp` type `signup`) and
  `resendConfirmationCode`, as the web's `AuthContext`. Sign-out from Me must run the same sign-out as the door,
  **including the door's `alsoWipe`** of the offline door store: one account, one session (security review). For
  social sign-in it also gains `signInWithProvider(provider)` over Supabase's `signInWithIdToken` (never a browser
  redirect) and `providers` on the signed-in state, from `app_metadata.providers` and used for display only (the
  native social sign-in plan, increment B). Its error copy is `socialSignInErrorCopy` (5.10a).
- **Native Apple and Google sign-in (5.10a), dependencies:**
  - Two native libraries, which the owner approves (plan D8): `expo-apple-authentication` `~58.0.3` (iOS only) and
    `@react-native-google-signin/google-signin` `17.0.0`, the free edition.
  - Neither runs in Expo Go, so sign-in testing needs an EAS development build (plan D10). Without the libraries,
    the buttons don't render (1.6).
  - EAS environment values (public): `EXPO_PUBLIC_AUTH_PROVIDERS`, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` and
    `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`.
  - Google's G: `mobile/src/brand/google-g-paths.ts`, copied from `public/auth/google-g.svg` and checked byte for
    byte. Apple's logo is drawn by Apple's own button, so the app ships no Apple artwork.
  - **Font: no Roboto is bundled** (decision, 9 Dec). The Google title is Instrument Sans Medium on both platforms.
    Google's guidelines name Roboto Medium; the web spec marks that unverified, and the web loads Roboto. This is a
    known deviation. To reverse it, bundle one Roboto Medium TTF (OFL) through `expo-font` and list it on About and
    legal.
  - **Store blockers that live outside this spec:** Apple token revocation on deletion, and the delete screen's
    Google or Apple re-authentication (`docs/design/account-deletion.md` §5.6; plan D6, increments F1 and F2). The
    privacy answers also gain "Name", because Google's token carries it (plan D11).
- **Blocker to check with the owner: the human check.** If Supabase's CAPTCHA protection (Cloudflare Turnstile) is
  switched on, `signInWithPassword`, `signUp`, `resend` and `resetPasswordForEmail` fail from the app, which can't
  run the Turnstile widget (the door's sign-in already has this exposure). Keep it off, or plan an app-capable check
  before turning it on (`docs/architecture.md`, "Human check"). Apple and Google sign-in aren't affected: the
  id_token exchange skips CAPTCHA.
- **Copy:** fan screens say "host". Shared strings that say "organiser" (`externalProviderLabel`'s fallback, the
  application's error copy) are replaced in the app, never shown.
- **Tokens test:** one new value set, `googleButton` (5.10a), checked against the web's `--google-fill`,
  `--google-stroke` and `--google-text`. `Icon` gains `post`, `saved`, `savedFilled`; `HostLogo` gains size 32;
  `FanHeader` takes `actions`; `Button` takes `icon`; `Chip` gains `kind="check"`; `TextField` gains `hint`,
  `prefix`, `multiline`; `TabBar` reads `tabBarAccessibilityLabel`; `SignInForm` takes `providers`.
- **Proposals for the manager (behaviour, not decided here):**
  1. Perform the pending Save or Follow after a sign-in or verified sign-up that the prompt started (5.10).
  2. Prefill the application's contact email with the account email (6.13). Never prefill an Apple
     `privaterelay.appleid.com` address, because Stripe's mail won't reach it (plan D4).
  3. Saved keeps an unsaved row until the tab is left (6.8).
  4. Later, split Saved into Coming up and Past (the API returns newest saved first).
  5. Visible tab labels (icon-only follows the Figma).
  6. If the sign-in prompt is closed while a provider sign-in is finishing ("Signing in…"), still run the pending
     Save or Follow once the session lands. The person asked for it, and the sign-in completes anyway (5.10).
  7. Make the door's pointer line (6.10) a link to the fan sign-in that returns to `/door`.
  8. On Me, signed in, a `bodyS` `muted` line "Signed in with Apple" (or Google) under the email, from `providers`,
     so a Hide My Email address makes sense (plan D4).
- **Deferred (still hidden):** going names and faces, and the going check (B6; owner: count only, privacy);
  distance and the area chip (B3); the photo window; the follow email
  opt-in (needs consent copy and an unsubscribe: Spam Act); the map and Map button (B3); the bell (B7); friends
  filter; "Pick dates on a calendar"; quantity selection; event clip; host tags and featured video player; light
  (white) pages. Apple and Google sign-in are no longer deferred: 5.10a, behind the flag (1.6).
- **Next phases:** B5, the native event poster and "Your events" (the Post tab's approved entries). **Native ticket
  checkout** (Stripe's payment sheet) replaces the web checkout the buy bar opens today: a separate phase being
  planned.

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
| 4 | A3, A8, F5, G2, A6, A7 | "Follow", "Reset" as orange text links | White, underlined | Never small orange text | **Figma**: `textLink: "signal"` (alt `"underline"`) for Reset, Clear, **the feed's Follow** (5.5, 5.11), "Resend code" and "Add more links". Orange only where it reads at 4.5:1 (black 6.18, dark card 5.42); on the light sheet it's black and underlined. "Following" is `muted` in both looks |
| 5 | G1 | Focused search field with an orange stroke | 2pt white stroke | No orange borders or focus rings | **Figma**: `focusStroke: "signal"` (2pt; helper `fieldStroke`) |
| 6 | A3, G3, crop 44 | Selected tab: orange icon on a pill highlight | White icon + two dots, no pill | Orange limit; no pills | **Figma**: `tabBar: "floating"` (alt `"bar"`). **Five tabs** (Scene, Search, Post, Saved, Me); the highlight is `min(64, cell − 8)` wide so it fits a 54pt cell at 320 |
| 7 | A3, G3, crop 44 | Floating, rounded (pill) tab bar | Full-width bar flush to the bottom | No pills | **Figma**: `tabBar: "floating"`. The bar is laid out below the screen on a black strip down to the safe area, so no content hides behind it |
| 8 | A3, A8 | Pill-shaped filter chips; white pill "Map" button | Radius 8 chips; Map hidden (B3) | No pills; radius 8 for taps | **Figma** for chips: `chipShape: "pill"` (alt `"control"`). Day cells stay radius 8, as A6 draws them. Map stays hidden (B3) |
| 9 | F5 | Orange underline on the selected tab (Upcoming, Past, About) | No tabs: stacked Upcoming and Past sections | Orange limit; less hidden content | **Figma**: `hostSections: "tabs"` (alt `"stacked"`), §6.6. The underline is a mark, not text; the selected tab is also white and announced selected |
| 10 | F5, crop 48 | Orange Follow + outline Share side by side | Follow hidden; Share in the header | Single centred buttons | **Figma** (B1.5): Follow (`signal`) and Share (`outline`, `share` icon) as a pair under the bio, §6.6; Following is `outline` with a check. The host page's header Share is removed (one Share per screen). Not a switch |
| 11 | G1, F5, A3 | Round host logos and round event thumbnails | Radius 8 squares | Circles only for people; logos radius 8 (web) | **Figma**: `thumbShape: "round"` (alt `"control"`; helper `thumbRadius`) for host logos (host page, its placeholder, "Hosted by", **the feed's host row at 32**) and search suggestions' thumbnails. Event rows keep radius 8, as G3 and F5 draw them |
| 12 | A6, A7, F2, G2 | White (light) sheets with a grabber | Dark `card` sheet, no grabber | Fan side is always dark | **Figma**: `sheet: "light"` (alt `"dark"`), including SignInPrompt and ConfirmEmailPrompt |
| 13 | G2, F1 | Two-button footers (Clear / Show 18 events; Going / Get tickets) | One centred button; Reset in the header | Single centred buttons | **Figma** for sheets: `sheetFooter: "pair"` (alt `"single"`), no count (#14). F1's Going is out of scope: the buy bar keeps one button |
| 14 | A6, A7, G2 | Counts on buttons ("This weekend · 64 events") | No counts | No facet counts (API gap 5) | **Spec**: the API has no counts |
| 15 | A7 | Price range slider | Any / Free / Under A$25 chips | Plan 2.3 | **Figma**: Scene's Price sheet is A7's slider, Free to A$100+ on the all-inclusive price, with a full-width black "Free → A$30" button and Reset (§6.2, §5.7a); no count (#14). Search's Filters sheet uses the same slider for its Price section (§6.5) |
| 16 | B1 | Ticket panel: release name, "A$23 + A$2.94 fee · ends Fri", chevron, quantity stepper, "Get 2 tickets · A$51.88" | All-inclusive price, no stepper | All-inclusive pricing (ACL); checkout on the web | **Mixed** (§6.3, owner Dec 2026): the panel, release name and chevron as B1, in a dark `card` panel and Instrument Sans; the price is the all-inclusive total per ticket, with "Incl. A$1.88 booking fee" muted under it (buyer-pays only), never "A$23 + fee". No "ends Fri" (the API has no sales end). No stepper: the web's checkout takes no preselected type or quantity (it would need e.g. `?ticket={id}&qty={n}` read by `TicketSelector`) |
| 17 | F1 | Ticket button "Get tickets · A$23" (face value) | `quickBuyLabel` + all-inclusive starting price | All-inclusive pricing | **Spec**: the law (ACL). The chevron's collapsed panel is F1's compact bar, with our label and price |
| 18 | A3, B1, G1 | Monospace facts ("Coburg North · 2 km") | Instrument Sans with tabular figures | mono-m / mono-s rule, 13 Nov 2026 | **Spec**: the owner's decision |
| 19 | A3, G1 | Grey hairline on the search field | 1.5pt white stroke | Inputs carry the 1.5 foreground stroke | **Spec** by default: `fieldStroke: "foreground"`. The hairline is 1.66:1 on black and fails WCAG 1.4.11 |
| 20 | A3, A8, crops 42, 43 | Host row with Follow above each card; faces, "Sam, Ivy and 111 going", going check, Save, Share under it | Web card content only | Privacy; B6 | **Figma** (B1.5) for the host row (logo, name, suburb, Follow), the count ("113 going", only when `goingCount` is sent, 3 or more), Save and Share, §5.5. **Spec** for names, faces and the going check: not now (owner, privacy), B6 |
| 21 | F5 | Stat trio (Events, Followers, Going) and "@handle" | One facts line; no Going, no handle | Followers only from 10; no Going or handle (API gap 9) | **Spec**: no data |
| 22 | F1 | "Alone?" row in Good to know | Only if the host wrote it | Content comes from the event's data | **Spec**: content from the data |
| 23 | A6 | "Pick dates on a calendar" | 14-day strip only | Plan 2.3 | **Spec**: out of scope |
| 24 | A3, A8 | Area chip ("Melbourne"), distances ("Coburg North · 2 km"), bell | Hidden; the suburb without a distance | B3, B7 | **Spec**: the host row shows the suburb only; distance and the area chip wait for B3, the bell for B7 |
| 25 | B1 | Event title styled as Bootzy | Bootzy (App/Display 32) | Superseded 19 Dec 2026: Bootzy is licensed for the app | **Figma** |
| 26 | B1 | Share and Save in the header, on grey circles | Share then Save as plain 48pt icon buttons | No decorative fills | **Figma** for Save in the header and the order (Share, Save); **Spec** for the circles (the header is black; nothing sits on the photo). Not a switch |
| 27 | A3, crop 44 | "+" drawn as a plus in a rounded square | `post` icon, `rx` 4 | The icon set's hard corners | **Figma**: the rounded square is the icon's drawing, the set's one rounded icon. Not a switch |
