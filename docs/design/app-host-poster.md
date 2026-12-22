# App, host side, milestone B5: native host tools (design spec)

Status: ready to build, with the three owner choices in §0 still open; each has a recommended default that ships if
the owner doesn't answer. Covers the "+" (Post) tab's approved state ("Host home"), the six-step native event poster,
publishing, and the native Payouts screen around Stripe's embedded onboarding. Plan: `B5-native-poster-plan.md`
(B5.3 to B5.7). No Figma frames exist for host or posting screens, so this spec carries Latte's App v5 language
(A3, B1, F1, F5, G1 to G3) over to them: black pages, one orange action, big type against small tabular facts,
pill chips, light sheets with a grabber, and the floating tab bar (hidden inside the poster).

**Everything in `docs/design/app-fan-b1.md` applies here** unless this spec says otherwise: its rules (§1), tokens (§2),
layout (§3), imagery (§4), components (§5, cited as "fan 5.8" and so on), the `fanLook` switches (§9) and motion (§7).
Owner rules (8 Dec 2026): nothing opens the web, and Stripe's own sign-in sheet is acceptable. Copy is short, in
sentence case and Australian English, and says "host", never "organiser". Prices are always all-inclusive. WCAG 2.2 AA.

Units are points (pt). `space(n)` is `n × 8`. Colours are tokens only.

## 0. Owner-pending choices (recommended defaults ship)

| # | Question | Recommended default (built) | Alternative (specced, behind a constant) |
| --- | --- | --- | --- |
| P1 | Cover photo: focus point or hard crop | **Focus point** (§4.2). The iOS picker's crop is always square, and the web, server and app already render around the focus. A crop would also lose the banner's "whole photo" mode | `posterPhoto: "crop"`: the picker opens with `allowsEditing` (Android `aspect: [4, 3]`; iOS square only), with no focus step. Not recommended |
| P2 | Can hosts choose an external ticket link? | **No**, as on the web (`EventEditor`: `isAdmin &&`). A draft that is already external, because an admin set it up, shows its link read-only, plus "Price from" (§6.6.1) | `hostExternalTickets: true`: the "Where are tickets sold?" choice (§6.6.2). Links to unknown sites go to review, and the confirm sheet says so |
| P3 | Wording of the final action | **"Publish"**, because an approved host's event goes live unless a review rule applies. When `publishReviewReason` already predicts review, the button reads **"Send for review"** and the confirm sheet says why (§6.8) | `publishLabel: "submit"`: always "Submit for review", with "Submitting…" while busy. Not recommended: it's untrue for most events and contradicts the "Published" outcome |

Put the three constants in `mobile/src/host/poster/options.ts`, each with a comment linking to this table.

## 1. Principles

1. **A poster, not a form.** Each step is one idea with a large title ("Where", "When"). The photo comes first, because
   events are sold by their image. The last step shows the actual event page, so "done" is something the host can
   see, not a checklist.
2. **One orange action, always at the same place.** The footer's full-width orange button (Next, Publish, This is
   the right spot, Set up payouts) is the only orange button on any poster screen. Secondary actions are outlined
   buttons or text actions. Orange *text* appears only through `textActionLook` (orange on black at 6.18:1, black and
   underlined on light sheets). Host screens never use `factTone` orange: prices and dates here are working figures,
   so they stay `foreground`.
3. **Say where the work is.** Every step tells the host whether their work is saved on this phone or saved to
   Sheltüh. Leaving never silently loses anything.
4. **Errors say where, then take you there.** A failed Next or Publish shows an error summary at the top of the step
   and moves focus to it. Each item jumps to its field, even on another step. Every field error sits under its field
   and is part of the field's accessible name.
5. **Shared rules, never retyped.** Field checks, error keys, prices, fees, refund wording, zone labels and the preview
   all come from the shared `lib/` modules (`lib/event-draft.ts`, `lib/fees.ts`, `lib/pricing.ts`,
   `lib/refund-policy.ts`, `lib/before-you-go.ts`, `lib/ticket-note.ts`, `lib/last-entry.ts`, `lib/time-zones.ts`,
   `lib/event-preview.ts`). The app never writes a fee rate or a limit into its copy.
6. **Hidden, not dead** (fan §1.6). Anything the app can't edit yet (group sizes, seat maps, clips, tracking links)
   is either kept untouched and shown read-only, or not shown at all. It is never a disabled control.

## 2. Tokens

**No new colour, type or spacing values.** `tokens.test.ts` stays unchanged. Host screens are dark: wrap
`(host)/post/*` and `(host)/payouts` in `<PaletteScope palette={dark}>`, as `(fan)/_layout.tsx` does.

### 2.1 Text pairs used (all from fan §2.1)

| Text | On | Ratio | Use here |
| --- | --- | --- | --- |
| `foreground` #fff | #000 / `card` #141414 | 21 / 18.4:1 | titles, values, the price line |
| `muted` #a3a3a3 | #000 / `card` | 8.3 / 7.3:1 | step counter, hints, save status, group labels |
| #000 | `brand.signal` #ff4800 | 6.18:1 | the footer button |
| `brand.signal` | #000 | 6.18:1 | text actions only ("Set up payouts", "Change", "Centre", "Can't find it? Enter it yourself", "Check again") via `textActionLook` |
| `danger` #ff6b5e | #000 / `card` | 7.5 / 6.6:1 | field errors, the error summary's rule and title |
| `light.danger` #b3261e | #fff | 6.5:1 | errors inside light sheets |
| #000 | #fff (light sheet) | 21:1 | sheet text; text actions on the light sheet (underlined) |

Non-text: control strokes are `foreground` (21:1). The error summary's and notices' 2pt left rule is `danger` or
`foreground`. The progress strip (§5.1) is decorative and hidden from screen readers, because "Step n of 6" carries
the information.

### 2.2 Type roles in the poster (existing tokens)

| Role | Token | Notes |
| --- | --- | --- |
| Step counter "Step 2 of 6" | `label` 14/20, `muted` | |
| Step title "Where" | `title` 28/34, `foreground` | cap 1.6 |
| Section heads ("Venue pin", "Ticket 1", "Refund policy") | `heading` 20/26 | header role |
| Field labels | `label` 14/20 | as `TextField` |
| Field values | `body` 16/24 | the title field too, which is not bold (unlike the web) |
| Hints, counters, save status | `bodyS` 14/20 `muted`; counters `metaS` 12/16 tabular | |
| Price line amount | `itemTitle` 16/22, tabular (`fontVariant`) | |
| Outcome titles ("Published") | `display` 32/40 | |

### 2.3 Shapes

Fan §2.3 applies: radius 8 for anything tapped, 16 for anything looked at (photo boxes, the pin map, the preview
frame), 1.5 strokes, 48pt targets (44 is the floor; we use 48 everywhere), 1pt `surfaceBorder` dividers.
There are two small-control exceptions, both of which already exist in the icon set: the check box (§5.6) has radius
**4**, the same as the `post` icon's `rx`, because radius 8 on a 24pt square reads as a circle. Radios are circles,
the platform convention.

## 3. Layout

- One column, as fan §3: 16 margins, at most 560 wide, centred. At 320 wide the column is 288.
- **The poster is a full-screen modal stack** over the tabs: `(host)/post/[draftKey]/_layout.tsx` with
  `presentation: "fullScreenModal"` (there is no swipe-to-dismiss, so the only way out is the Close button in §6.11).
  Each step is its own stack screen (`photo`, `where`, `when`, `tickets`, `good-to-know`, `preview`), so the iOS edge
  swipe and Android back go to the previous step. Use `pin` and `payouts` for the pushed sub-screens. `draftKey` is
  `local` or the event id.
- **Header** (`PosterHeader`, §5.1): below `insets.top`, `minHeight` 56.
- **Content:** `ScrollView` with `KeyboardAvoidingView` (fan §3 form rules: `padding` on iOS,
  `keyboardShouldPersistTaps="handled"`, the focused field scrolled to 24 above the keyboard). Top padding 8 below
  the header; bottom padding is the footer's height + 24.
- **Footer** (`PosterFooter`, §5.2): fixed at the bottom; it holds the save status and the orange button.
- **Large text** (`fontScale >= 1.35`): the footer stops being fixed and becomes the last block of the scroll
  content (24 above it), so the step's own content is never squeezed under a tall footer. Every side-by-side pair
  (price and quantity, the date and time buttons, button pairs) stacks. Chips wrap. Nothing truncates.
- **Keyboard open:** the fixed footer is hidden (iOS and Android) and comes back when the keyboard closes. The
  return key moves to the next field (`returnKeyType="next"`); the last field of a step uses `"done"`, which closes
  the keyboard. Number pads on iOS get an `InputAccessoryView` bar: `surface` fill, `minHeight` 48, with a "Done"
  text button (`button`, `foreground`, 48 target) at the right.
- The tab bar is not shown inside the poster.

## 4. Imagery

### 4.1 Where photos appear

| Context | Box | Radius | Fit |
| --- | --- | --- | --- |
| Step 1 photo box, with no photo | 4:3, column width | 16 | `PosterArt` fallback |
| Step 1 photo box, with a photo (the focus picker) | column width; height = the photo's own ratio, capped at 360 (the whole photo shown, never cropped) | 16 | `contain` on `surface` |
| Step 1 previews | "Feed" 2:1, 168 wide; "Row" 80 × 80 | 16; 8 | as `EventImage` with the chosen focus |
| Host home rows | 80 × 80 | 8 | `EventImage` rules (fan 4.1) |
| Step 6 preview | the event page's own 4:3 | 16 | `EventImage` |

- **Fallback:** with no photo, every box shows `PosterArt` (fan 4.1), seeded the same way the server seeds it. Under
  step 1's box, in `bodyS` `muted`: "No photo? We'll make poster art for it." The photo is optional
  (`draftErrors` doesn't require it).
- **Private draft photos** (an event that isn't live) load through expo-image with
  `source={{ uri, headers: { Authorization } }}` and `cachePolicy="memory"` (never written to the disk cache, because
  it's a private image). A load failure shows `PosterArt` plus a small notice row under the box: "Couldn't load the
  photo." with a "Try again" text action.
- **Nothing is drawn on event photos** (fan 1.1). The focus marker in §4.2 is the one exception: it is an editing
  tool shown only while picking, and never part of the event's image.

### 4.2 Focus point (P1 default)

- After a photo is chosen, the box shows the **whole photo**. A marker shows the focus: a 28pt circle drawn as a 2pt
  `#ffffff` ring inside a 2pt `#000000` ring, so it is visible on any photo (non-text contrast of at least 3:1 against
  either ring). It starts at the centre (no focus sent) or at the saved focus.
- **Tap** puts the focus at the tapped point. **Drag** moves it (single pointer; tapping is the alternative to
  dragging, WCAG 2.5.7). Values are whole percentages from 0 to 100, as the server takes them (`fx`, `fy`).
- The two previews under the box update live (no animation): "Feed" (2:1, 168 wide, radius 16) and "Row" (80 × 80,
  radius 8), side by side with a gap of 16 and aligned to the bottom. Each has a `metaS` `muted` label under it. They
  wrap under each other at large text, and are decorative (`accessible={false}`).
- **Screen readers:** the box is one element with `accessibilityRole="adjustable"`, label "Photo focus", and
  `accessibilityValue={{ text: "40% across, 30% down" }}`. Increment and decrement move it down or up by 5. Custom
  `accessibilityActions` "Move left", "Move right", "Move up", "Move down" (5 each) and "Centre" are also available.
  Hint: "Choose the part of the photo to keep in view."
- **"Centre"**: a text action (`textActionLook`, 48 target), shown only when a focus is set, left-aligned under the
  previews. It clears the focus (centre).
- **Banner fit:** a `CheckRow` (§5.6), "Show the whole photo in the home banner", with the hint "Unticked, it's
  cropped around your focus point." It is shown only when there is a photo, and is off by default. It is sent with
  `PATCH /events/{id}/image { bannerFit }` after the upload (§8, dependencies).
- P1 alternative ("crop"): there's no marker, no previews and no "Centre"; the picker's own crop is used.

### 4.3 Photo pipeline (from the plan; the design only needs these states)

| State | What the box shows | Text |
| --- | --- | --- |
| Preparing (downscaling to at most 2048px JPEG) | `surface` fill with an `ActivityIndicator` (white) centred | busy; label "Preparing photo" |
| Ready, not uploaded yet (steps 1 to 3 of a new event) | the photo | save status: "Saved on this phone" |
| Uploading (step 4's Next) | the footer button busy | "Saving…" |
| Upload failed after the event saved | step 5 opens with a notice (§6.7) | "Your event is saved, but the photo didn't upload." + "Try again" |
| Too big or unreadable after downscaling | unchanged | field error: "Couldn't use that photo. Try another one." |
| 429 (50 a day) | unchanged | "You've added a lot of photos today. Try again tomorrow." |

## 5. Components (new, in `mobile/src/host/` unless shared)

### 5.1 `PosterHeader` and `StepHeading` (`mobile/src/host/poster/PosterHeader.tsx`)

- **Header row:** `minHeight` 56, `background` #000, 8 side padding. On the left, a 48 × 48 `back` button (label
  "Back", hint "Previous step"), shown on steps 2 to 6 and on sub-screens; step 1 has an empty 48 slot instead. On the
  right, a 48 × 48 `close` button, label "Close", hint "Saves and leaves" (§6.11). Pressed: `hover`, radius 8. There
  is no title in the bar. Once the content has scrolled past 8, a 1pt `surfaceBorder` line appears under the bar.
- **Progress strip:** directly under the header, inside the column, 8 below the bar: six segments in a row, each
  `flex: 1`, height 4, gap 4, radius 0. Segments up to and including the current step are `foreground`; later ones
  are `surface` #1f1f1f. Hidden from screen readers. There is no animation.
- **`StepHeading`:** the first block of each step's content, 24 below the strip. "Step 2 of 6" (`label`, `muted`),
  4 gap, then the step title (`title` 28/34). Under it, 8 gap, an optional intro in `body` `muted`. The counter and
  title are **one** accessibility element: `accessibilityRole="header"`, label "Step 2 of 6, Where". When a step
  appears, accessibility focus moves to it (`AccessibilityInfo.setAccessibilityFocus` after layout). Sub-screens use
  the same heading without the counter.

| Step | Title | Intro (`body` `muted`) |
| --- | --- | --- |
| 1 | Photo and basics | "Start with a photo and a name." |
| 2 | Where | "Find the venue, then check the pin." |
| 3 | When | "Times are in {zone label}, where the venue is." (§6.5) |
| 4 | Tickets | "Set prices, numbers and refunds." |
| 5 | Good to know | "Optional. Shown on your event page and tickets." |
| 6 | Preview and publish | "Check your event page, then publish it." (P3 alt: "…then submit it.") |

### 5.2 `PosterFooter` and `SaveStatus` (`mobile/src/host/poster/PosterFooter.tsx`)

- Fixed at the bottom: `background` #000, a 1pt `surfaceBorder` top line, padding 12 top, 16 sides (plus horizontal
  insets), `insets.bottom + 12` bottom.
- **`SaveStatus`**: one line, `bodyS` `muted`, left-aligned, 8 above the button. It is always mounted, with
  `accessibilityLiveRegion="polite"`, so changes are announced. Failures are not shown here (they are errors, §5.3).

| State | Text |
| --- | --- |
| New event, nothing typed yet | "Not saved yet" |
| Saved to the local store (steps 1 to 3, or Close) | "Saved on this phone" |
| Saving to the server | "Saving…" |
| Saved to the server | "Draft saved {h:mm am}" (in the phone's zone, e.g. "Draft saved 2:14 pm") |
| Offline, with unsent changes | "Changes kept on this phone" |

- **Button:** a full-width `signal` `Button` (fan 5.8 form-submit width). Its label depends on the step: "Next" on
  steps 1 to 5, with accessibility label "Next: Where" (the next step's title); "Publish" on step 6 (§6.8); "Save" in
  edit mode (§6.2); "This is the right spot" on the pin screen. Busy labels: "Saving…", "Publishing…", "Sending…",
  "Opening Stripe…". It is never disabled: a press with problems shows the error summary instead (disabled buttons
  hide the reason).

### 5.3 `ErrorSummary` (`mobile/src/host/poster/ErrorSummary.tsx`)

- Placed under `StepHeading`, 24 below it, whenever the last Next, Save or Publish failed with field errors.
- Box: a 2pt `danger` left rule, `paddingLeft` 16, `paddingVertical` 4. Title: `itemTitle` 16/22 in `danger`, "1
  field needs fixing" or "3 fields need fixing". Then, with a gap of 8, the items, grouped by step when more than one
  step is involved (group label: `label` `muted`, the step's title).
- Each item is a Pressable, `minHeight` 48, with text in `bodyS` `foreground` and underlined: "{errorFieldLabel(key)}:
  {message}" ("Venue name: Enter a venue name."). Pressing it on the same step scrolls the field into view (24 from
  the top) and focuses it, both for input and for accessibility. On another step it goes to that step and does the
  same. Role "button", hint "Goes to the field".
- **On failure:** the scroll view goes to the top, and accessibility focus moves to the summary's title, which is
  announced as "{title}. {first item}". The summary is not a live region as well (that would announce it twice).
- It disappears once every error it lists has been edited away. Field errors use `stepOfErrorKey` and
  `formKeyedFieldErrors` from `lib/event-draft.ts`, and the API's `fieldErrors` go through the same mappers. Note the
  web's mapper knows three steps; the app needs a six-step version (`posterStepOfErrorKey`) in the same shared module.
  Errors without a field (keys with no control in the app) are listed as plain text with no jump.
- Each field shows its own error under itself (the `TextField` error, fan 5.13), with the stroke in `danger`, and the
  error is part of its accessible name ("Venue name. Enter a venue name.").

### 5.4 `Notice` (`mobile/src/ui/Notice.tsx`, shared)

A note inline with the content: a 2pt left rule (`foreground` for information, `danger` for a problem),
`paddingLeft` 16, `paddingVertical` 4, gap 8. The text is `bodyS` `foreground`, and there is an optional text action
under it (`textActionLook`, 48 target, `alignSelf: "flex-start"`, `marginLeft: -12` with `paddingHorizontal` 12, so
the word lines up with the text). The `danger` variant has `accessibilityRole="alert"` when it appears because of
something the person did. Notices never use a fill or an icon-only treatment.

### 5.5 `ChoiceCards` (`mobile/src/host/ChoiceCards.tsx`): radio cards

Used for the refund policy and, under P2's alternative, where tickets are sold.
- The group is a `View` with `accessibilityRole="radiogroup"` and the section title as its label. Cards are stacked,
  8 apart.
- Card: a Pressable, `minHeight` 64, padding 16, radius 8, 1.5 `foreground` stroke, row, gap 12. The radio is a 24pt
  circle with a 1.5 `foreground` ring; when selected, a 12pt `foreground` dot sits in the centre. Text column
  (`flex: 1`): title in `itemTitle`, then 4 gap and the help in `bodyS` `muted`.
- Selected: the card's fill is `surface` and the stroke becomes 2 (the dot and the role state carry the meaning).
  Pressed: `hover`. Role "radio", `accessibilityState={{ checked }}`, label "{title}, {help}".
- A card can hold a nested control (the refund days). That control is a sibling element after the card's Pressable,
  inside the same bordered View, never inside the Pressable (fan 1.5).

### 5.6 `CheckRow` (`mobile/src/ui/CheckRow.tsx`, shared)

A Pressable row, `minHeight` 48, gap 12. The box is 24 × 24, radius 4, with a 1.5 `foreground` stroke; when ticked,
it is filled `foreground` with a `check` 16 in `background`. The label is in `body` and wraps. An optional hint in
`bodyS` `muted` sits under the label, indented 36. Role "checkbox", `accessibilityState={{ checked }}`, and the hint
is used as `accessibilityHint`. Pressed: `hover`, radius 8. Used for the banner fit, "Opens when the ticket above
sells out", and "Entry is free". It replaces RN `Switch`, whose off track (#333 or system grey) is under 3:1 on
black.

### 5.7 `PickerField` (`mobile/src/host/poster/PickerField.tsx`): date and time

- Looks like a `TextField` input (fan 5.13: `minHeight` 48, `card` fill, 1.5 `foreground` stroke, `danger` with an
  error, radius 8), but it's a Pressable. The value is in `body` `foreground` ("Sat 14 Nov 2026", "7:30 pm"),
  formatted by the shared `lib/format` in the **event's zone**. When empty, it shows "Choose a date" or "Choose a
  time" in `muted`. There is a trailing `chevronDown` 16 `muted`.
- Role "button", label "{field}, {spoken value or 'not set'}" ("Start date, Saturday 14 November 2026"), with the
  hint "Opens a calendar" or "Opens a time picker". An error is added to the label, as with `TextField`.
- **iOS:** opens a `Sheet` (fan 5.7, `sheetPalette()`), titled "Start date" (etc.), with `@react-native-community/
  datetimepicker` `display="inline"` for dates and `display="spinner"` for times, plus `timeZoneName={zone}`,
  `locale="en-AU"`, `minuteInterval={5}`, and `themeVariant` matching the sheet (light by default). Set
  `accentColor="#000000"` on the light sheet, because orange's selected-day fill would put white text on #ff4800 at
  3.4:1. On a dark sheet, use `#ffffff`. The footer is a single `signal` "Done", which applies the value; the scrim
  or Back cancel. Focus returns to the field.
- **Android:** `DateTimePickerAndroid.open` with the same `timeZoneName`, `mode`, `minimumDate` and `maximumDate`. It
  uses the system dialog, with no sheet.
- Limits: start date at least today (in the event's zone); end date at least the start date; last entry between the
  start and the end.

### 5.8 `HostEventRow` (`mobile/src/host/HostEventRow.tsx`)

This is `EventRow` (fan 5.6) with these differences:
- The text column, gap 2, holds: a status `CategoryTag` (tone `neutral`, so the word carries the state, never colour)
  using `STAGE_PILL` labels ("Draft", "Changes needed", "Unpublished", "In review", "Live", "Sold out") or, for the
  local draft, "On this phone"; the title (`itemTitle`, 2 lines, 4 at large text, "Untitled event" in `muted` when
  blank); the date (`metaM` `foreground`, or `muted` "No date yet"); the venue and suburb (`metaM` `muted`, omitted
  when blank). There is no price.
- For `changes_needed` and `unpublished` with a reason, a fifth line in `bodyS` `muted` reads "Reviewer note:
  {reason}" (2 lines, 6 at large text).
- A trailing `chevronRight` 24 `muted`, centred on the thumbnail.
- Label: "{title}, {status}, {date}, {venue}" plus the note. Role "link" for live rows (they open the public page);
  "button" otherwise. Hints: "Continues the draft", "Shows it read-only", "Opens the event page".

### 5.9 Icons added to `Icon` (fan 5.1 drawing rules: stroke 1.5, square caps, mitred joins, live area 20)

| name | Drawing | Used in |
| --- | --- | --- |
| `plus` | two 12pt bars crossing at the centre | "Add a ticket type" (inside the button), map zoom in |
| `minus` | one 12pt horizontal bar | map zoom out |
| `camera` | body 18 × 13 at y 7, a 6 × 3 hump top-centre, a lens circle with r 3.5 | "Take a photo" |
| `photo` | a 18 × 16 frame, a mountain polyline (4,17 → 9,11 → 13,15 → 16,12 → 20,17), a sun circle with r 1.5 at (15,8) | "Choose a photo" |
| `pin` | the `scene` teardrop at 40pt, filled `#000000` with a 2pt `#ffffff` stroke, its tip at the box's bottom centre | pin map centre |

## 6. Screens

### 6.1 Host home: the Post tab's approved state (replaces fan 6.9's "Approved" row)

`(fan)/(tabs)/post.tsx`, approved state. h1 `title` "Post" (`insets.top + 8`). All other states in fan 6.9 stay as
they are. From top to bottom:
1. 8 gap, then `metaM` `muted` "Hosting as {displayName}".
2. 24 gap, then a `signal` hug button "Create an event" (the only orange on the screen). See §6.11 for the local
   draft rule.
3. 32 gap. **Drafts**: a `heading` with header role, then `HostEventRow`s. The local draft comes first, then
   `GET /organisers/me/events/summary?filter=drafts` minus `in_review` (that is: draft, changes_needed, unpublished),
   in the API's order. Show at most 20, then an outline hug "Show more" button (next cursor). Pressing a row opens the
   poster (§6.2). The section is hidden when it has no rows.
4. 32 gap. **In review**: `in_review` rows from the same response, read-only (§6.10). Hidden when empty.
5. 32 gap. **Live**: `filter=live` (live, sold_out). Pressing a row pushes the fan event page `/events/{slug}`. Hidden
   when empty. Ended events aren't listed in B5 (§8).
6. 32 gap. `MenuRow`s (fan 6.7): "Payouts", with a `bodyS` `muted` sub-line "Not set up", "Not finished" or "On"
   (§6.9), which pushes `(host)/payouts`; then "Door check-in", which pushes `/door`.

States:
- **No events at all:** sections 3 to 5 are replaced by one `bodyS` `muted` line, 16 under the button: "Your drafts
  and events will show up here."
- **Loading lists:** two placeholder rows (fan 6.8), busy, label "Loading your events". The button works meanwhile.
- **Lists failed or offline:** the local draft row still shows (it comes from storage). Under it, a `Notice`
  (`danger`): "Couldn't load your events." with the action "Try again". When offline, the notice text is
  `OFFLINE_MESSAGE`.
- **429:** "Too many requests. Try again in {n} seconds." (Retry-After), with no auto-retry.
- Pull to refresh reloads the organiser record and both lists. The tab refetches when it gains focus (as fan 6.9).
- Reading order: title, hosting line, Create an event, Drafts, In review, Live, Payouts, Door check-in.

### 6.2 Poster flow and routing

- **New event:** opens step 1 with an empty local draft.
- **Local draft row:** opens the step where the host left off, with the earlier steps underneath it in the stack.
- **Server draft row** (draft, changes_needed, unpublished): loads `GET /events/{id}`, then opens **step 6** (preview)
  with steps 1 to 5 underneath it in the stack, so Back walks back through them. Loading shows a full-screen
  `ActivityIndicator` (busy, "Loading your event"). If the load fails, it shows `StateMessage alert` "Couldn't load
  this event" with "Try again".
- **Edit mode:** pressing a section in step 6's checklist (§6.8) pushes that step on its own, in edit mode. The
  progress strip and counter still show its number. The footer button reads **"Save"** (accessibility label "Save
  and go back to the preview"). It saves (PATCH, or the local store before the first server save), then pops to step
  6 and announces "Saved".
- **Saving rule** (the plan's, with one addition, §8):
  - **Steps 1 to 3 of an event that isn't on the server yet:** Next checks the step's fields (`draftErrors` filtered by
    step) and then writes the encrypted local draft. It never calls the network, so it works offline.
  - **Step 4's Next:** checks steps 1 to 4. Then `POST /events` (the first time) or `PATCH`, then `PUT
    /events/{id}/image?fx=&fy=` if the photo is new, then `PATCH /events/{id}/image { bannerFit }` if that was ticked.
    On success, the local draft is deleted and the key becomes the event id.
  - **Every later Next or Save on a server draft:** `PATCH` with `expectedUpdatedAt` (§6.12).
  - **Close, and the app going to the background:** write the local store (§6.11).

### 6.3 Step 1: Photo and basics

`StepHeading` 1. Then 24 gap:
1. **Photo** (group label `label` "Photo", with "(optional)" in `muted`). The photo box (§4.1). Under it, 12 gap:
   - No photo: an outline button pair (fan 5.8 pair, gap 16): `photo` icon with "Choose a photo", and `camera` icon
     with "Take a photo". Hint line: `bodyS` `muted` "Landscape works best. Only use photos you have the rights to."
     Then the fallback line (§4.1).
   - With a photo: the focus picker (§4.2), then a pair: outline "Replace photo", which opens a `Sheet` titled
     "Replace photo" with two rows ("Choose a photo", "Take a photo"; `minHeight` 56, icon 24 + `body`) and a
     centred outline "Cancel"; and the text action "Remove photo" (`foreground`, underlined, 48 target; this is a
     destructive action, so it's not orange). Removing focuses "Choose a photo" and announces "Photo removed".
   - Permissions: if the library or camera is denied, show a `Notice` (`danger`): "Sheltüh can't open your photos.
     Allow access in Settings." (camera: "Sheltüh can't use the camera. Allow access in Settings.") with the action
     "Open Settings" (`Linking.openSettings`). This is not a web hand-off: it opens the phone's own settings. The iOS
     limited library works as is.
   - The banner fit `CheckRow` (§4.2), 16 under the focus block.
2. 32 gap. **Event title**: `TextField`, `autoCapitalize="words"`, `returnKeyType="next"`. Error: "Enter an event
   title."
3. 16 gap. **Scene**: group label `label` "Scene"; 8 gap; option `Chip`s (fan 5.3, `kind="option"`, wrapping) for
   each `EVENT_CATEGORIES` label, in a radiogroup labelled "Scene". It defaults to the first, as on the web.
4. 16 gap. **Description**: `TextField multiline` (`minHeight` 144, grows), hint "Shown under About on your event
   page. *italic*, **bold** and __underline__ work." Error: "Enter a description." The markers are stored as typed
   (`lib/formatted-text.ts`); there is no toolbar in the app.

Footer: "Next". The step's errors are title and description.

### 6.4 Step 2: Where

`StepHeading` 2. Then:
1. **Find the venue** (`label`), 8 gap, a `SearchField`-styled input (fan 5.9) with placeholder "Venue name or
   address" and label "Find the venue on Google Maps". The search fires after 2 characters, debounced 300ms, using
   one session token per search.
   - Suggestions sit directly under the field, in the flow (not floating): rows `minHeight` 56, dividers, `scene` 24
     `muted`, then the name in `itemTitle` (1 line, 2 at large text) and the address in `metaS` `muted`. At most 5.
     Under the list, 8 gap: "Powered by Google" in `metaS` `muted` (format to confirm, §8). While a request is out,
     the old rows stay and the list is `busy`. No results: `bodyS` `muted` "No places found. Try other words, or
     enter the venue yourself."
   - Picking a place: "Getting the address…" (busy). Then the field is replaced by the **linked row**: `bodyS`
     `foreground` "Linked to Google Maps: {name}" and the text action "Change", which reopens the search with the
     text kept. The venue fields below are filled in, and focus moves to the linked row. Announce "Venue found.
     Check the details."
   - "Can't find it? Enter it yourself": a text action under the field. It hides the search and moves focus to
     Venue name.
   - Google can't be searched (`places_unavailable`, 503) or the phone is offline: the search is replaced by a
     `Notice`: "Google Maps can't be searched right now, so enter the venue and check the pin." Other errors:
     "Couldn't search Google Maps. Try again." (with the action).
2. 24 gap. **Venue name**, **Venue address** (`TextField`s, 16 apart; `textContentType` `organizationName` and
   `fullStreetAddress`). Errors come from `draftErrors`.
3. 16 gap. **Suburb or town**: a `TextField` with the shared locality suggestions (rows `minHeight` 48 under it,
   "Richmond, VIC"), using the shared `VenueResolution` messages as its error or hint ("Also in NSW…", "We couldn't
   find that suburb or town…"). When the state has more than one zone, a **Time zone** radiogroup of option chips
   follows (`zoneShortLabel`), with the hint from the shared zone note.
4. 32 gap. **Venue pin**: a `heading` "Venue pin", then 4 gap and `bodyS` `muted` "Publishing needs a confirmed pin.
   It's shown on your event page and the map." Then, depending on the state:
   - Not checked: `Notice` "Not checked yet." and an outline hug button "Check the pin". With no suburb yet, the
     button is still shown, and pressing it puts the error on Suburb ("Enter the venue's suburb or town first: the
     map starts there.").
   - Confirmed: a static map snapshot (the same tiles; column width × 160, radius 16, with the `pin` centred;
     decorative), then `metaM` `muted` "Pin confirmed · Nearest suburb: Fitzroy, VIC", then an outline hug button
     "Move the pin".
   - After a 409 `location_required` (§6.8): the section gets a `danger` `Notice` with `LOCATION_REQUIRED_TEXT` and
     takes focus. The section is focusable (`accessible`, label "Venue pin, {state}").

Next does not block on the pin (a draft can be saved without one); only publishing needs it. Errors on this step:
venueName, venueAddress, suburb, state, timeZone, location.

**Pin screen** (`pin`, pushed). `PosterHeader` with Back (cancel, keeping the old pin) and Close. Then:
1. Heading "Check the pin" (`title`) and `metaM` `muted` "{suburb}, {state}". 8 gap, then `bodyS` `muted` "Move the
   map until the pin is on the venue's entrance. Tap a spot to move it there."
2. 16 gap. **Map**: column width, `flex: 1` (at least 280 tall), radius 16, `overflow: hidden`, `surface` under the
   tiles. Esri tiles via expo-image (the plan), pannable with one finger, pinch to zoom, double tap to zoom in, and a
   single tap moves that point to the centre. The `pin` icon is fixed at the centre, its tip on the centre point,
   and is not a touch target.
   - Zoom buttons at the top right, 8 inset, stacked with 8 apart: 48 × 48, `background` #000 fill, 1.5 `foreground`
     stroke, radius 8, `plus` or `minus` 24 `foreground`. Labels "Zoom in" and "Zoom out"; they are disabled at the
     zoom limits (min 12, max 19, start 15). These are solid controls, so their contrast doesn't depend on the map.
   - Screen readers: the map is one element, label "Map", `accessibilityValue={{ text: nearest line }}`, with
     `accessibilityActions` "Move north", "Move south", "Move east" and "Move west" (each a quarter of the view),
     plus "Zoom in" and "Zoom out". The hint reads "Use actions to move the map under the pin."
   - The map is seeded at the suburb's ABS centre, or at the confirmed pin. Never use Google's coordinates.
   - Loading: `surface` with an `ActivityIndicator` and "Loading the map…" (busy). Failed or offline: in the box,
     centred, `bodyS` `muted` "The map couldn't load. Check your connection and try again." and the action "Try again".
3. Under the map, 8 gap: the tile attribution in `metaS` `muted` (format to confirm, §8). It is never drawn on the
   map.
4. 12 gap. Nearest line: `metaM` `foreground` "Nearest suburb: Fitzroy, VIC" (or the shared messages: "The pin isn't
   in an Australian suburb. Move it onto the venue.", "Finding the nearest suburb…"), live region polite (debounced
   until panning stops).
5. Footer: `signal` "This is the right spot". If the map hasn't been moved since it opened, the error `MOVE_PIN_FIRST`
   ("Move the map so the pin is on the venue first.") shows above the button with role alert. On success, the screen
   pops, step 2 shows Confirmed, focus moves to the Venue pin section, and "Pin confirmed" is announced. This is a
   local change; it saves on the step's Next or Save.

### 6.5 Step 3: When

`StepHeading` 3. Intro: "Times are in {zone label}, where the venue is." (for example "Melbourne time"), from the
step 2 zone. If the phone's zone differs, add a `Notice` with the shared zone note.
1. **Starts** (a group label `label` "Starts", with `accessibilityRole` "none"; each picker names itself). Two
   `PickerField`s in a row, gap 12: date (`flex: 1.4`) and time (`flex: 1`). They stack at large text and below 320.
   Labels "Start date" and "Start time". Error under the row: "Enter a start date and time."
2. 24 gap. **Ends**: the same, with "End date", "End time" and "Enter an end date and time." When the start is
   chosen and the end date is still empty, the end date picker opens on the start date (it isn't filled in for the
   host).
3. 24 gap. **Last entry** (`label` "Last entry", with "(optional)" in `muted`). A time `PickerField` ("Last entry
   time"); for an event of 24 hours or more (`lastEntryNeedsDate`), also a date `PickerField` before it. Beside it is
   the text action "Clear" (`foreground` underlined, 48 target, label "Clear last entry"), shown only when there is
   a value. Hint: `bodyS` `muted` "The latest time people can get in. Shown on tickets and the event page." Errors
   come from `lastEntryProblem`.
4. Shared zone checks run on Next. The API's `start`, `end` and `lastEntry` field errors map here.

### 6.6 Step 4: Tickets

`StepHeading` 4. Then:

**6.6.1 Where tickets are sold (P2 default).** Not shown for Sheltüh-ticketed events. If the draft is already
external, the ticket blocks are replaced by:
- `itemTitle` "Tickets are sold on {provider or 'the host's site'}", then `metaM` `muted` with the URL (selectable,
  wrapping); the URL is not a link.
- A `CheckRow` "Entry is free". When it isn't free: a `TextField` "Price from" with `prefix` "A$", `decimal-pad`, and
  the hint "Optional. Shown as "From A$x" on your event page." Its error is `EXTERNAL_PRICE_FROM_MESSAGE`.
- The refund policy and payouts sections are not shown (the other site has its own terms).

**6.6.2 (P2 alternative only)** "Where are tickets sold?": `ChoiceCards` "On Sheltüh" ("We sell the tickets and
check people in.") and "On another site" ("Link to your own ticket page."). With "On another site": a `TextField`
"Ticket page address" (`url` keyboard, placeholder "https://", errors from `checkExternalTicketUrl`), the hint "Links
to sites we don't know are checked by a person before going live.", "Entry is free", and "Price from" as above.

**6.6.3 Ticket types** (Sheltüh-ticketed):
- A `heading` "Ticket types". When any ticket is paid and payouts aren't on (`payoutsEnabled !== true`), a `Notice`
  goes under it: "Paid tickets need payouts set up before you can publish. You can keep going." with the action "Set
  up payouts", which opens Payouts (§6.9) as a modal over the poster. The local state is kept, and coming back
  refreshes the organiser.
- A **ticket block** for each type; blocks are 24 apart, and from the second one on there is a 1pt divider with 24
  above it:
  1. A row: `heading` "Ticket {n}" (header role), and at the right the text action "Remove" (`danger` text, 48
     target, label "Remove ticket {n}, {name}"), shown when there is more than one. Removing moves focus to the next
     block's heading (or the previous one) and announces "Ticket removed". There is no confirm: it's local until the
     next save.
  2. 12 gap. **Name** (`TextField`, `autoCapitalize="sentences"`, placeholder "General admission").
  3. 16 gap. A row, gap 16, stacking at large text: **Price** (`TextField`, `prefix` "A$", `keyboardType="decimal-pad"`,
     `flex: 1`; empty means free, shown with the placeholder "0.00") and **Quantity** (`number-pad`, `flex: 1`,
     default 20, as the web). Errors come from `draftErrors` (`ticket-{i}-price` and `-qty`), including "A paid
     ticket must cost at least A$1.00 (or make it free)." The app copy for `PLATFORM_FREE_ONLY` is "Your host account
     can only offer free tickets." (shared strings that say "organiser" are replaced, never shown).
  4. 16 gap. **Who pays the booking fee?** A radiogroup of option chips, "You pay it" (`organiser-absorbs`, the
     default) and "Buyer pays it" (`buyer-pays`). It is shown only when the price is above 0. The value is kept while
     hidden.
  5. 12 gap. **Price line** (the live "Buyer pays"). It always shows the price as typed, using only
     `calculateOrderSummary(priceCents, 1, feePolicy)` and `formatAud`:
     - Paid, buyer pays: line 1, `label` `foreground` "Buyer pays " + `itemTitle` tabular `{total}`; line 2, `bodyS`
       `muted` "{subtotal} ticket + {buyerFee} booking fee".
     - Paid, you pay: line 1 "Buyer pays {total}"; line 2 "The booking fee comes out of this."
     - Free (0): one line, `bodyS` `muted`: "Free. No booking fee."
     - Not a valid price: the line is hidden (the field's error explains why).

     It is an accessibility element in its own right ("Buyer pays A$26.94, A$25.00 ticket plus A$1.94 booking fee").
     A change is **announced** (`announceForAccessibility`, polite) when the price field loses focus or the fee choice
     changes, never on each keystroke. No fee rate is written anywhere (§8, open question 1).
  6. 16 gap. **Description** (optional): `TextField multiline`, `maxLength` `MAX_TICKET_DESCRIPTION_LENGTH`, hint
     "Shown under the ticket name.", and a counter at the right of the hint line (`metaS` `muted`, "0/300", hidden
     from screen readers until 20 or fewer remain: then "20 characters left", polite).
  7. Ticket 2 and later: a `CheckRow` "Opens when the ticket above sells out" (on by default for added tickets, as on
     the web). Error key `ticket-{i}-lock`.
  - **Read-only types** (group tickets with `admits > 1`, seated types, or any type on an event with a seat map): the
    block shows the name, "{price}, all-inclusive" via `lib/pricing`, the quantity in people and, as a `Notice`, "This
    ticket type can't be changed in the app yet." These types are sent back unchanged (the plan's risk).
- 24 gap. An outline hug button with the `plus` icon and "Add a ticket type" (label "Add a ticket type"). It adds a
  block with `opensAfterPrevious: true`, scrolls it into view, and focuses its Name. The error `ticketTypes` ("Add at
  least one ticket type.") shows under the button. A new event starts with one block.

**6.6.4 Refund policy.** 32 gap, `heading` "Refund policy", then 4 gap and `bodyS` `muted` "Buyers see this on your
event page and before they pay. After you publish, only Sheltüh can change it." Then 12 gap and `ChoiceCards`:
- "No refunds for change of mind" (help: "Buyers can't get their money back for changing their mind.") is the
  default.
- "Refunds up to a number of days before the event". Inside its bordered box, after the Pressable, indented 52 (16
  padding + 24 radio + 12 gap): a `TextField` "Days before the event", `number-pad`, 96 wide, with the hint "A whole
  number from 1 to 30." (built from `MIN_REFUND_DAYS` and `MAX_REFUND_DAYS`). Focusing or typing in it selects the
  card. When the value is valid, it shows `bodyS` `foreground` "Buyers will see: {refundTermsLine(…)}". Error:
  `refundDays`.
- Under the cards, 12 gap: `REFUND_ACL_STATEMENT` in `bodyS` `muted`.

Footer: "Next" (busy "Saving…"). This is the first save to the server (§6.2). Errors from any step are listed in the
summary, with jumps.

### 6.7 Step 5: Good to know

`StepHeading` 5.
1. **Before you go** (`heading`, with "(optional)" in `muted`). 4 gap, then `BEFORE_YOU_GO_HINT` in `bodyS` `muted`.
   Rows are 24 apart. Each row has a label line, `label` `muted` "Row {n}", with the text action "Remove" at the right
   (`foreground` underlined, label "Remove row {n}"). Under it, **Label** (placeholder from
   `BEFORE_YOU_GO_SUGGESTED_LABELS[n-1]`, else none) and **Value** (placeholders "7:30 pm – 10:30 pm", "18+ · Photo
   ID required", "Free earplugs at the bar"), 12 apart. Errors come from `validateBeforeYouGo`, per part. Then an
   outline hug "Add a row", hidden when there are 5 rows, which focuses the new row's Label. Removing focuses the row
   that takes its place, else "Add a row".
2. 32 gap. **Line on the ticket** (`TICKET_NOTE_LABEL`, with "(optional)"): a `TextField` with no native
   `maxLength`; hint "Only people with tickets see it. For example: Phones stay in the pouch."; counter
   "{ticketNoteLength}/60" (`metaS`, `danger` when over, with the same announcement rule as 6.6.3). Error from
   `validateTicketNote`. Hidden for external events.
3. If the photo failed to upload at step 4: a `Notice` (`danger`) at the top, under the heading: "Your event is
   saved, but the photo didn't upload." with the action "Try again" (busy "Uploading…"). Success: "Photo added" is
   announced and the notice goes.

Footer: "Next", which PATCHes.

### 6.8 Step 6: Preview and publish

`StepHeading` 6. Then:
1. Changes needed or unpublished with a reason: a `Notice`, "Reviewer note: {reason}".
2. 24 gap. **Before you publish** (`heading`). Five section rows (`minHeight` 64, `paddingVertical` 12, dividers,
   `chevronRight`, pressed `hover`, role "button"). Each row has a status icon 24 (`check` in `foreground` when
   complete, `alert` in `danger` when publishing would fail), the section title in `itemTitle`, and a sub-line in
   `bodyS` `muted`. Pressing a row opens that step in edit mode (§6.2).

| Row | Sub-line (examples) | Needs attention when |
| --- | --- | --- |
| Photo and basics | "Photo added" / "No photo: poster art will be used" | a step 1 error |
| Where | "Howler, Brunswick" / "Pin not confirmed" | an error, or no confirmed pin |
| When | "Sat 14 Nov · 8 pm – 11 pm (Melbourne time)" | an error |
| Tickets | "2 ticket types · From A$24.88" (`lib/pricing`) / "Payouts not set up" | an error, or paid tickets without payouts |
| Good to know | "3 rows · Line on the ticket" / "Nothing added" | an error |

   The label is "{title}, {sub-line}, {Complete or Needs attention}. Edit."
3. 32 gap. **Preview** (`heading`), 4 gap, `bodyS` `muted` "How your event page will look." 12 gap. The **preview
   frame**: a 1pt `surfaceBorder` border, radius 16, padding 16, holding the fan event page's content (fan 6.3 items 1
   to 10) from `draftToPreviewEvent`. The frame says what it is, so the host doesn't confuse it with their live page.
   Every interactive part is inert: there is no Save, Share or buy bar, and "Hosted by", the Location card and the
   links are drawn as plain views (no role, no press). Ticket rows show the all-inclusive prices; at the end, the line
   "Prices include the booking fee." The frame is a group labelled "Preview of your event page"; its contents are
   read normally.
4. Footer: the save status, then the `signal` button:
   - **"Publish"** (P3 default) when nothing blocks. When `publishReviewReason(event, organiser.eventReviewRequired)`
     is not null, it reads **"Send for review"**.
   - **"Set up payouts"** when a paid Sheltüh ticket exists and payouts aren't on (pre-checked, so the host isn't
     refused after confirming). It opens §6.9; on return with payouts on, the button goes back to "Publish" and
     "Payouts are on" is announced.
   - Pressing Publish with section errors (rows needing attention, not payouts) shows the error summary (§5.3) with
     jumps. The confirm sheet doesn't open.

**Confirm sheet** (fan 5.7, `sheetPalette()`), following the web's `PublishConfirm` copy:
- Title "Publish this event now?" or "Send this event for review?".
- Body, as a list of `bodyS` lines, each starting with a 4 × 4 square bullet in `muted`, 8 gap, 8 apart:
  - Publish: "It goes live on Sheltüh straight away." · "Your followers are emailed about it. Emails can't be
    unsent." · "You can't edit it in the app afterwards."
  - Review: `PUBLISH_REVIEW_REASON_TEXT[reason]` · "It goes live once it's approved, and your followers are emailed
    then." · "You can't edit it while it's waiting."
  - P2 alternative, with an external link to an unknown site: the review list, with the API's reason text.
- Footer pair (`sheetFooter`): `signal` "Publish now" or "Send for review" (busy "Publishing…" or "Sending…"; on the
  light sheet the black label on orange is 6.18:1), and outline "Cancel". It calls `POST /events/{id}/publish`
  (never `/submit`). While busy, the scrim and Back do nothing.

**Outcomes** (`router.replace` to `(host)/post/done`, so Back can't return into a published poster):
- Header: only `close` at the right (label "Done"), which goes to Host home.
- **Published:** `display` "Published" (header, focused). 12 gap, `body` "{title} is live on Sheltüh. Your followers
  are being emailed about it." 8 gap, `bodyS` `muted` "To change it now, contact Sheltüh." with a `TextLink` "contact
  Sheltüh" (`mailto:` the shared `SUPPORT_EMAIL`; this opens the phone's mail app, not the web). 24 gap, a pair:
  `signal` "View event page" (pushes `/events/{slug}`) and outline "Done".
- **Sent for review:** `display` "Sent for review". `body` with the reason text (or `PUBLISH_REVIEW_GENERAL`), then
  `bodyS` `muted` "It goes live once it's approved, and your followers are emailed then. You can't edit it while
  it's waiting." 24 gap, `signal` hug "Done".
- Host home refetches when it's next focused.

**Refusals** (the sheet closes and focus moves to what explains it):

| Answer | What happens |
| --- | --- |
| 409 `location_required` | Step 2 is pushed in edit mode with the Venue pin section's `danger` notice (`LOCATION_REQUIRED_TEXT`) focused. After "Save", back on step 6 the button reads "Publish" again |
| 409 `payouts_required` (stale organiser) | A `danger` `Notice` under the heading, focused, showing the server's message. The footer becomes "Set up payouts". The organiser record is refetched |
| 409 `event_ended` | `Notice` "This event has already ended, so it can't be published." The When row needs attention |
| 409 `in_review` | `Notice` "This event is already waiting for review. It was sent from another device." The footer becomes `signal` "Done" (to Host home) |
| 409 `event_changed` | `Notice` "This event changed while it was being published. Your changes are saved. Check the preview, then publish again." The event is reloaded |
| 400 with `fieldErrors` | Error summary (§5.3) |
| 429 | `Notice` "Too many tries. Try again in {n} seconds." |
| Offline or network | `Notice` "You're offline. Publish again when you're back online." |
| Other | `Notice` with the error's message, then "Try again" |

### 6.9 Payouts (`(host)/payouts/index.tsx`)

This is pushed from Host home, or presented as a modal from the poster (its header then shows `close`, labelled
"Close", instead of `back`). FanHeader (fan 6.1). Content:
1. h1 `title` "Payouts". 8 gap, then `body` `muted` "Get paid for ticket sales. Stripe, our payments partner, pays
   the money into your bank account."
2. 24 gap. A status row: `itemTitle` "Stripe account" and a `CategoryTag` (`neutral`) at the right: **"Not set up"**
   (no `stripeAccountId`), **"Not finished"** (an account exists but `payoutsEnabled` is false), or **"On"**.
3. 12 gap. A `bodyS` `muted` line for each state:
   - Not set up: "Have your bank details and ID handy. Stripe may ask you to sign in or create a Stripe login."
   - Not finished: "Stripe still needs some details, or is checking them. This can take a few minutes."
   - On: "Payouts are on. You can sell paid tickets."
4. 24 gap. The action: a full-width `signal` button reading "Set up payouts" (Not set up), "Continue with Stripe" (Not
   finished), or no button (On; updating details and earnings are later increments, §8). Busy "Opening Stripe…" while
   `POST /organisers/me/connect/account-session` runs. Under "Not finished", also a text action "Check again", which
   runs the refresh below.
5. From the poster, once payouts are On: a `signal` "Back to your event", which dismisses the modal.

**Stripe's onboarding:** `ConnectComponentsProvider` + `ConnectAccountOnboarding` (full-screen modal, Stripe's UI).
We don't redraw any of it. Appearance, passed to `loadConnectAndInitialize` (the B5.0 spike confirms the exact keys
the RN SDK accepts):
- `colorPrimary: "#000000"`, `colorBackground: "#ffffff"`, `colorText: "#000000"`, `colorDanger: "#b3261e"`,
  `borderRadius: "8px"`, `buttonPrimaryColorBackground: "#000000"`, `buttonPrimaryColorText: "#ffffff"`.
- Orange is not used: white on #ff4800 is 3.4:1.
- The font is the system font. Instrument Sans would need a hosted font source, which is out of scope.

Stripe may open its own sign-in sheet (ASWebAuthenticationSession or Custom Tabs). That sheet is Stripe's, and the
copy in item 3 prepares the host for it. When onboarding is dismissed (`onExit`):
- The screen shows "Checking your Stripe status…" (`bodyS` `muted`, busy; the status tag reads "Checking"). It then
  calls `POST /organisers/me/connect/refresh`, then `GET /organisers/me`.
- On: the tag reads "On", and "Payouts are on." is announced. From the poster, the "Back to your event" button
  appears and takes focus.
- Not finished: the Not finished state, announced.
- Refresh failed: a `danger` `Notice` "Couldn't check your Stripe status." with "Try again". The last known state
  stays.

Errors starting onboarding (shown as a `danger` `Notice` above the button, focused):

| Case | Copy |
| --- | --- |
| Offline | `OFFLINE_MESSAGE` |
| 429 | "Too many tries. Try again in {n} seconds." |
| 503 (key mode mismatch, Stripe not configured) | "Payouts can't be set up right now. Try again later." |
| 403 (not approved) | "Payouts open once your host application is approved." |
| The SDK's `onLoadError` | "Stripe didn't load. Check your connection and try again." |
| Other | "Couldn't open Stripe. Try again." |

**Loading** (`GET /organisers/me`): a placeholder status row, busy, label "Loading payouts". **Error:**
`StateMessage alert` "Couldn't load payouts", with the message and "Try again".

### 6.10 Read-only view (in review)

Pushed from an In review row. FanHeader (Back). `title` "In review", 8 gap, then `body` `muted` "Sheltüh is checking it
before it goes live. You can't edit it until then." (from `organiserEventStatus`). 24 gap: the preview frame (§6.8
item 3). There is no footer and no orange.

### 6.11 Drafts, leaving and the local draft

- **One local draft per account.** It is encrypted with a keychain key, per account, and wiped on sign-out (the
  plan). Pressing "Create an event" while one exists opens a `Sheet` titled "You have an unfinished event", with the
  body "{title or 'Untitled event'} is only on this phone. It isn't saved to Sheltüh yet." The footer pair is `signal`
  "Continue it" and outline "Start a new one". "Start a new one" opens a native `Alert`: "Delete the unfinished
  event?", "Its photo and details will be gone.", with the buttons "Cancel" (`cancel` style) and "Delete"
  (`destructive` style). After Delete, a new poster opens.
- **Close (×), and Android back on step 1:**
  - **Local draft** (nothing on the server yet): the current step is written to the local store, whatever its errors,
    and the poster closes. "Saved on this phone" is announced. There is no prompt.
  - **Server draft with no edits since the last save:** it closes.
  - **Server draft with edits:** a `Sheet` titled "Save your changes?" with the body "You've changed this step since
    it was last saved." The footer pair is `signal` "Save and close" (PATCH; on an error the sheet closes and the
    step shows its error summary, staying open) and outline "Discard changes". The scrim, Back or escape keep editing.
- **The app going to the background** (`AppState` → `background`): the current step's values are written to the local
  store, once, with no network call. Reopening the draft restores them, and for a server draft shows a `Notice` at
  the top of the step: "You have changes that aren't saved to Sheltüh yet." Its save is the next Next or Save. (This
  is an addition to the plan, §8.)
- Host home shows the local draft's row with the "On this phone" tag. A server draft holding unsent local changes
  gets a second line, `bodyS` `muted` "Changes on this phone not saved yet".

### 6.12 Saving errors and offline

- **Offline notice:** while NetInfo reports no connection, a `Notice` sits at the top of every poster step, under the
  progress strip: "You're offline. Changes stay on this phone until you're back online." Steps 1 to 3 of a local
  draft work fully offline.
- **Next or Save failing offline** (server drafts and step 4): the host stays on the step, and a `danger` `Notice`
  appears above the footer, focused: "You're offline. Your changes are kept on this phone. Try again when you're back
  online." The status line reads "Changes kept on this phone".
- **400 `fieldErrors`:** error summary (§5.3), with errors mapped to their steps.
- **409 stale** (`expectedUpdatedAt`, plan gap b): a `Sheet` titled "This event changed somewhere else", with the body
  "It was saved on another device or on the web since you opened it." The footer pair is `signal` "Load the latest"
  (refetches it; this step's edits are discarded, and "Loaded the latest version" is announced) and outline "Keep my
  changes" (re-sends with the new `updatedAt`). This is a behaviour proposal (§8).
- **403** (the account is no longer an approved host): `StateMessage alert` "You can't edit events right now", body
  "Check Post for your host status.", action "Back to Post".
- **404** (the event is gone): `StateMessage` "This event isn't available", action "Back to Post". Its local copy is
  deleted.
- **409 the event isn't editable** (it went in review or was published elsewhere): `Notice` "This event can't be
  edited now. It may have been published or sent for review." The footer becomes `signal` "Done".
- **429:** "Too many tries. Try again in {n} seconds." (Retry-After), with no auto-retry.
- **5xx or unknown:** "Couldn't save. Try again." The edits are kept.

## 7. Motion

| What | How | Reduced motion |
| --- | --- | --- |
| Step push and pop, modal present | Expo Router platform defaults | `animation: "none"` |
| Progress strip, price line, focus marker, previews | instant | same |
| Map pan and pinch | follows the finger (direct manipulation, not animation) | same |
| Zoom buttons, tap to centre | 200ms ease-out map move | instant |
| Sheets (confirm, leave, picker on iOS) | Modal `fade` | `none` |
| Error summary appearing, scroll to the top | scroll animated | not animated |
| Photo cross-fade | expo-image `transition={150}` | 0 |

Nothing loops or pulses. The spinner (`ActivityIndicator`) is the platform's own.

## 8. Dependencies, proposals, disagreements, out of scope

**Dependencies (from the plan, with design-specific notes):**
- The shared extraction (B5.1a), extended with: `STAGE_PILL` (now `components/dashboard/event-stage.ts`),
  `organiserEventStatus`, `publishReviewReason` and `PUBLISH_REVIEW_*` (`lib/organiser-events.ts`), `refundTermsLine`,
  `MOVE_PIN_FIRST`, `LOCATION_REQUIRED_TEXT`, the zone notes and the `VenueResolution` messages (now in
  `components/dashboard/*`, which must move to `lib/`), and a six-step `posterStepOfErrorKey` (§5.3).
- `bannerFit` needs `PATCH /events/{id}/image` (it exists). This is one extra call after the upload; leave it out of
  the client if the owner drops the banner switch.
- New native modules (rebuild): expo-image-picker, expo-image-manipulator, @react-native-community/datetimepicker,
  @stripe/stripe-react-native, and `@react-native-community/netinfo` if the app doesn't already have it (check before
  adding).
- **Unverified, to confirm before build:** Google's required attribution format for Places results on native; Esri's
  attribution text and its terms for tiles in a native view; the appearance keys the RN Connect SDK accepts; and
  whether `timeZoneName` renders correctly in the iOS inline calendar.
- `TextField` needs fan 5.13's `hint`, `prefix` and `multiline` (they're not in the worktree's `TextField` yet), and
  already forwards its `ref` for focus jumps.
- Demo mode: the poster needs the API, so the Post tab behaves as B1.5 defines it in demo builds. Nothing new here.

**Behaviour proposals for the manager:**
1. Write the local store when the app goes to the background and on Close, not only on step changes (§6.11).
2. The `expectedUpdatedAt` conflict sheet's "Keep my changes" option (§6.12).
3. Opening a server draft lands on the preview, with section edit mode (§6.2).
4. Ended events (filter `past`) aren't listed on Host home in B5.

**Where I disagree with the plan:**
- *"Saves happen only on step changes"*: keep "never per keystroke", but a step's typing is lost if the app is
  killed. Add one write on backgrounding and on Close.
- *"409 payouts_required opens Payouts"*: don't open a modal unasked. Check payouts before publishing (the footer
  becomes "Set up payouts"). If a 409 still arrives, show the reason with the same button, so the host chooses to go.
- *Step 4 "or an external link"* for every host: the web limits this to admins. It is gated on P2, default off.
- The plan doesn't cover group and seated ticket types; this spec shows them read-only rather than half-editable.

**Open questions:**
1. Hosts who absorb the fee can't see what they'll receive: that figure needs `calculateBookingFeeCents`, and the
   owner's rule allows only `calculateOrderSummary`'s figures. Should "You get A$x" be allowed from the shared code?
2. Should a host be able to delete a server draft in the app? There's no entry for it here.
3. The three P-choices in §0.

**Out of scope (hidden):** clips, seat maps, group-ticket editing, tracking links, orders and export, analytics,
earnings, updating payout details, releasing or locking tickets, messages to ticket holders, host profile editing,
the description formatting toolbar, the ended events list, editing live events.
