# Ticket states: the cream ticket in its four states (refinement spec)

> **Draft, not approved.** This is the first pass at the ticket states. The owner asked for a stricter brand-guidelines pass (see `docs/design/brand-guidelines.md`); that version is pending feedback, and the open questions at the end still need answers before any build.

**Source.** The owner's mockup "Here & Now" (four states, desktop and phone; received 1 Dec 2026). The owner asked
us to "refine these". It was refined against the code on main and the owner's brand guidelines issued 1 Dec 2026.

**Static mock.** The mock was a scratch file, so it isn't in the repo. It shows the four states at desktop width
and at 360, plus the paused variant. To see the layout, compare it with this spec.

**What's built today (main):**
- `components/tickets/FullTicket.tsx` is the email's orange-outline ticket: a 12px Signal Orange frame and a white
  inside. It has corner stripes and the text "ADMIT ONE · SHELTÜH" typed in mono. Under those come a wide image
  (96 / 128 tall), the title and an orange-text venue line. Then a dashed perforation with round orange notches,
  the DATE / TIME / TICKET / HOLDER / SEAT cells, the QR and the backup code, and "Show this at the door · ticket
  n of N".
  - It has a `locked` variant: a faint fake QR and "Accept the ticket to get your QR code". It's used on the
    Accept page.
  - It has a checked-in stamp.
- **Pending.** `MyTicketView.tsx`'s `TransferPendingStrip` sits *under* the ticket, outside it: grey `bg-surface`,
  "Waiting for Sam to accept" and Cancel. The QR stays live, and the strip shows no expiry.
- **Sent and accepted.** The pager shows `TicketCard state="transferred"` instead, a compact grey card, not a
  ticket. Its bar says "This QR code no longer works", and its holder line says "Sent to Sam Lee · accepted 12 Nov".
- **Data.**
  - `CustomerTicketOffer` has `toName`, `toMaskedEmail`, `expiresAt` and `canCancel`. It has **no sent date**.
  - `TransferredTicket` has `holderName`, `acceptedAt` and `acceptedByMaskedEmail`. It has no code, ever.
  - There's no "last entry" or "door note" field.
- `docs/design/my-ticket.md` holds the 1120-frame rules. Where the two disagree, this spec wins for the ticket
  object itself, if the owner approves Q1.

**Where the mockup differs from what's built:**
- a cream ticket with the two Ü dots as tabs, where main has an orange frame with stripes;
- a square poster, where main has a wide crop;
- mono info lines, where main has labelled cells;
- a black status band, where main has a grey strip outside the ticket;
- a big orange title and tagline at the foot;
- a lock over the QR in the pending state, which is wrong for the shipped behaviour;
- a faded ticket for "sent and accepted", where main has a compact card.

---

## 1. Principles

1. **The silhouette never changes.**
   - These stay in the same place in every state: the tabs, the poster, the title, the info block and the
     perforation.
   - The state lives in **one slot**, the first thing in the stub, under the perforation.
   - Nothing floats above or outside the ticket.
2. **Say the state once, in words.** Each fact appears once:
   - no band text repeated in a caption;
   - no title repeated in a footer;
   - no fading or opacity used as the only signal.
3. **A lock means one thing: "not yours yet".** A live QR is always drawn at full strength. A QR that exists but
   doesn't work (checked in, or paused if the owner chooses that rule) is drawn under a stamp, never under a lock.
4. **Orange is a field or a mark, never small text.** Orange is used for the tabs, the title (large), and the band
   title on black. All small text is black, `#5C5C5C`, or cream on black.
5. **Mono is for functional details** (owner rule, 1 Dec 2026). Dates, places, ticket facts, captions and codes are
   IBM Plex Mono Regular, **never under 13px** on the ticket.

## 2. Tokens

### 2.1 Colour (owner brand guidelines, 1 Dec 2026)

Only black, white, cream and orange are used, plus neutral greys derived from black.

| Role | Value | On | Contrast | Rule |
| --- | --- | --- | --- | --- |
| Ticket body | cream `#FFFAE7` | page (white / black) | non-text | The ticket isn't a control, so there's no 3:1 boundary requirement. |
| Title | orange `#FF4800` | cream | **3.25:1** | Passes only as large text: 28px+ at weight 700. Never smaller. |
| Text, values, code | black `#000000` | cream | 20.08:1 | |
| Labels, captions | grey `#5C5C5C` | cream | 6.39:1 | Black at 64%, flattened. |
| Status band | black `#000000` | cream | non-text | |
| Band title | orange `#FF4800` | black | 6.18:1 | AA at any size. |
| Band body, meta, Cancel | cream `#FFFAE7` | black | 20.08:1 | |
| Cancel busy ("Cancelling…") | grey `#A3A3A3` | black | 8.33:1 | |
| Tabs, notches' page fill | orange; `--background` | page | non-text | |
| QR plate | white `#FFFFFF` / black modules | | 21:1 | `TicketQr` is unchanged: it ignores themes and forced colours. |
| Lock placeholder pattern | black at 10% | cream | decorative | `aria-hidden` |
| Focus ring | 2px black, 2px offset | cream | 20:1 | On the band: 2px **orange**, 2px offset (6.18:1 on black). |

**Where the app's tokens differ from the guidelines.** The ticket must not use the off-palette tokens below.
Changing them site-wide is a separate decision (Q8).

| Token (app/globals.css) | Value | Status under the guidelines |
| --- | --- | --- |
| `--signal-text` | `#D03E00` | **Off palette.** The ticket uses it for the venue line, and the Accept page for "From Alex Chen". Replace with black or `#5C5C5C`. |
| `--signal-ink`, `--tint`, `--peach`, `--panel`, `--lilac`, `--sand`, `--night`, `--soft-line` | various | Off palette. None are used on the ticket. |
| `--surface` `#F2F1EE`, `--surface-border` `#E5E3DE` | warm greys | Not derived from black. Neutral equivalents are `#F2F2F2` / `#E5E5E5`. The shipped pending strip uses `--surface`; this spec drops it. |
| `--danger` `#B3261E` | red | Off palette. Errors inside the band use cream on black instead (Q7). |
| `--hover` / `--avatar-placeholder` `#FFFAE7` | cream | **Matches.** Add `--cream: #FFFAE7` as a named constant (never re-scoped, like `--ink`) and use it for the ticket. |
| `--muted` `#5C5C5C`, `--disabled` `#A3A3A3` | neutral greys | Match ("derived from black"). |
| Door and tag colours | various | Off palette. Functional, and out of scope here. |

### 2.2 Type

The families are already loaded in `app/fonts.ts`: Instrument Sans (`--face-sans`) and IBM Plex Mono 400
(`--face-mono`). Bootzy isn't used on the ticket. Its role is Sheltüh's own statements, and event titles are
organiser text with glyphs Bootzy lacks.

| Role | Family | ≥768 | <768 | Tracking | Case | Weight | Colour |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Event title | Instrument Sans | 32/34 | 28/30 | −0.04em | as entered | 700 | orange |
| Info label (When, Where, Ticket, Holder) | Plex Mono | 13/20 | 13/20 | 0 | sentence | 400 | `#5C5C5C` |
| Info value | Plex Mono | 14/20 | 13/20 | 0 | as written | 400 | black |
| Band title | Instrument Sans | 16/22 | 16/22 | −0.03em | sentence | 600 | orange on black |
| Band body | Instrument Sans | 14/20 | 14/20 | −0.03em | sentence | 400 | cream on black |
| Band meta (expiry, dates) | Plex Mono | 13/20 | 13/20 | 0 | sentence | 400 | cream on black |
| Band action "Cancel" | Instrument Sans | 14/20 | 14/20 | −0.03em | sentence | 600, underlined, 2px offset | cream |
| Slot line "Show this at the door" | Instrument Sans | 16/22 | 16/22 | −0.03em | sentence | 600 | black |
| Backup code label | Plex Mono | 13/20 | 13/20 | 0 | sentence | 400 | `#5C5C5C` |
| Backup code | Plex Mono | 18/24 | 18/24 | 0.08em | upper, as issued | 400 | black, `select-all` |
| Under-QR caption (locked) | Instrument Sans | 14/20 | 14/20 | −0.03em | sentence | 600 | black |
| Foot "Admit one" | Plex Mono | 13/20 | 13/20 | 0 | sentence | 400 | `#5C5C5C` |

Tracking follows the guidelines: −3% to −4% on Instrument Sans (−4% on the 28–32 title, a supporting headline;
the −6% rule is for Bootzy-scale display at 40px and above), and 0 on mono. Mono is Regular only. The shipped
`font-medium` / `font-semibold` on mono get a synthesised weight, because only 400 is loaded. Drop them.

**Where the app's type differs from the guidelines.**
- `app/fonts.ts` still documents mono as "machine codes only" (the 13 Nov rule). That rule is now replaced. Update
  the comment. Consider `preload: true` for Plex Mono now that dates use it above the fold.
- The site's Instrument tracking is −0.01em to −0.025em, and `--display-tracking` is 0. The guidelines ask for
  −0.03em to −0.04em on body and −0.06em on display. The ticket applies the new values locally. The site-wide
  change is Q8.

### 2.3 Spacing, radii, rules

- **Spacing** is on a 4px grid: 4, 8, 12, 16, 20, 24. There are no other values.
- **Radii:**
  - ticket 12;
  - poster 6;
  - band 8 (`rounded-control`);
  - lock tile 8;
  - tabs and notches 3 / 4. Rounded squares, never circles: the brand's "rounded squares" rule.
- **The perforation is the only rule on the ticket:** 1.5px black, dashes 6px long with 4px gaps. Draw it as a
  `linear-gradient` background so the dash length is exact; `border-dashed` varies by browser. It spans
  edge-notch to edge-notch, and the notches are 16×16 rounded squares (radius 4) in `--background`, centred on the
  ticket's edges. There's no second rule.
- **Tabs (the Ü dots):** two 20×20 orange rounded squares (radius 3), 16 apart, centred over the ticket, their
  bottoms 6px above its top edge. They're `aria-hidden`, and the same in every state.

### 2.4 Motion

- When an offer is cancelled, the band becomes the ready slot. Cross-fade the slot's content over 150ms ease-out,
  under `prefers-reduced-motion: no-preference`. With reduced motion, it changes at once.
- Nothing else moves. Height changes are instant: don't animate the layout.

## 3. Grid and layout

**The ticket's width is its column.** That's unchanged from MyTicketView, and the ticket has no max width of its
own:

| Width | Ticket width | Content width (ticket padding 16) |
| --- | --- | --- |
| ≥1024 | 360 | 328 |
| 768–1023 | 296 | 264 |
| 390 phone | 358 | 326 |
| 360 phone | 328 | 296 |
| 320 phone | 288 | 256 |

**The stack, top to bottom.** All values are px and the same at every width unless noted.

```
tabs (20 tall) · 6 gap
ticket: cream, radius 12, padding 16, overflow hidden
  poster            1:1, radius 6
  16
  title             orange, wraps, text-wrap: balance
  12
  info <dl>         rows 8 apart; label column 64 (≥768) / 56 (<768), 12 gap, value fills the rest
  20
  perforation row   16 tall, dashed rule centred, notches each side
  20
  status slot       min-height 56 (§5)
  16
  QR well           TicketQr "page": 198 (≥768) / 165 (<768), centred      [states 1, 3; the lock in 2; absent in 4]
  8
  code block        "Backup code" label, then the code                       [states 1, 3]
  24
  foot row          the SHELTÜH wordmark artwork, 16 tall, left; "Admit one" right
```

**Info rows** (one `dl > div > dt + dd` each, as built):
- **When:** "Sat 14 Nov, 5–9 pm". This is `ticketStubDate` and `ticketStubTime` joined with ", ".
- **Where:** two lines. "Interconnect Studio" on the first, then "16 Catherine St, Coburg North" (the venue name,
  then `address` as MyTicketView builds it).
- **Ticket:** "Second release · 1 of 2". The type comes via `ticketNameWithGroup`. Add " · n of N" when the order
  has more than one ticket.
- **Holder:** "Alex Chen". Only when `holderName` is set.
- **Seat:** only for seated events (`SeatLine`).

**Wrapping rule.**
- Each comma-separated part ("16 Catherine St", "Coburg North") keeps its words together: join them with no-break
  spaces. Lines break only after a comma or a "·".
- `overflow-wrap: anywhere` is the last resort, for a single part longer than the line.
- At 320 the value column is 188px, which is 24 mono characters at 13px. Every sample line fits on one line except
  the address, which breaks cleanly after "St,".

**At 200% text size** the label column stacks above the value. Use a container query: below 240px of content
width, use `grid-template-columns: 1fr`.

## 4. Imagery

- **Poster: 1:1 at every width** (as the mockup; Q2).
  - `object-fit: cover`, with `object-position` from `imageFocus` (`EventArt` already does this).
  - We put no text or overlays on the image. The poster's own lettering is the organiser's.
- **Fallback.** With no `imageUrl`, `EventArt` renders its generated poster art in the same 1:1 box. The title is
  always printed as text under the poster, so a poster without a legible title still works.
- **Unlisted event.** No poster, title, info or "Where". The slot says "This event is no longer listed" with the
  support link (today's copy). That applies to every state.
- **No fading.** The poster is full colour in every state, the sent state included (§5, state 4).
- **Pipeline.** Nothing new. A square crop of an existing landscape `imageUrl` relies on `imageFocus`; posters
  without a focus point crop to the centre. No backend dependency.

## 5. Components: the four states

All four are `FullTicket`. One prop selects the state. That's a contract change; see §7.

### State 1: Yours (live)

- **Slot:**
  - no fill;
  - the line "Show this at the door", centred, vertically centred in the 56 slot;
  - an unlisted event: the shipped unlisted sentence instead.
- **Well:**
  - the live `TicketQr`;
  - checked in: the shipped orange stamp over the QR, which is dimmed to 15%. The stamp's text is black on orange
    (6.18:1).
- **Code block:** "Backup code", then `BPT7-7P6W`.
- **Foot:** wordmark · "Admit one".
- The page's brightness hint stays under the ticket, from 768, as built.

### State 2: Sent to you, not accepted (the Accept page)

- **Band:**
  - title "From Alex Chen" (`offer.fromName`);
  - body "Not accepted yet."
- **Well:** the shipped `LockedQr` pattern at **10%**, not 15%, so it reads less like a code. Over it, a 44×44
  cream tile with a 1.5px black border and radius 8, holding a 20px line lock icon (SVG, 1.5px stroke, black).
  `aria-hidden`.
- **Under the well:** "Accept to get your QR", in place of the code block (Sans 600 14/20, black).
- No code, as built.
- **Foot:** wordmark · "Admit one".
- **Accept page.** The page's own "From Alex Chen" eyebrow is orange `--signal-text`: off palette, and it now
  repeats the band. Recommend removing it, and keeping the h1 "Alex sent you a ticket". That's a page-level copy
  change for the manager.

### State 3: You sent it, waiting (shipped behaviour: the QR stays live)

- **Band:**
  - title "Waiting for Sam to accept" (`firstName(toName)`; "Waiting for them to accept" without a name);
  - body "Your QR still works until they do.";
  - meta (mono) "Offer ends 14 Nov, 9:41 am" (`expiresAt` in the event's zone: day, month, time).
- **Action:** **Cancel**, only when `canCancel`.
  - ≥768: on the title row, right-aligned.
  - <768: its own line under the meta, left-aligned.
  - Either way it's a `<button>` with a 44px target (`min-h-11`, a negative margin so the band doesn't grow
    44px). Its accessible name is "Cancel sending this ticket", as built.
  - Busy: "Cancelling…" in `#A3A3A3`, `aria-disabled`.
- **Error** (a failed cancel), inside the band, under it all: cream on black, Sans 400 14/20, `role="alert"`. The
  copy is the shipped message, prefixed "Couldn't cancel. ".
- **Well:** the live QR. **Code block:** as state 1.
- **Foot:** as state 1.
- **Focus.** When the band goes (cancelled, or accepted elsewhere), the shipped focus fallback to the tickets
  section stays.
- **Copy changes and why:**
  - "Sent 12 Nov" is dropped. The API has no sent date, and the line doesn't need one (Q6).
  - "back to you 14 Nov" became "Offer ends 14 Nov, 9:41 am". Under the shipped rule the ticket never leaves the
    sender, so "back to you" was untrue. The body line says what matters: the QR still works.

### State 4: Sent and accepted

- **Band:**
  - title "Sent to Sam Lee" (`holderName`; "Sent to a friend" without one);
  - body "Sam accepted on 12 Nov. It's their ticket now." (`acceptedAt`, day and month; "They accepted…"
    without a name);
  - with `acceptedByMaskedEmail`, a second body line: "Accepted with s***@email.com, not the address you sent
    it to."
- **No well, no code block, no "Admit one".** The sender never holds the new code (my-ticket.md §7), so nothing
  QR-like is drawn. The stub ends after the band.
  - This is the one state that's shorter. On purpose: there's nothing to scan.
  - The silhouette above the perforation is unchanged.
- **Foot:** the wordmark only.
- **Poster:** full colour. The mockup's 60% wash read as "loading" or "disabled", and it weakened the poster's
  text contrast.

### Shared

- **States and controls.** The only control on the ticket is Cancel.
  - Hover: the underline thickens to 2px.
  - Focus-visible: the 2px orange ring, 2px offset.
  - Active: cream at 80%.
  - Disabled: `aria-disabled` (busy).
- **Loading.** The shipped `TicketsLoading` covers it; this spec doesn't change it.
- **Print.** As built. The band prints (it's state, not chrome). Cancel has `print:hidden`.
- **Dark theme.** The ticket stays cream: an object, not a surface. The notches take `--background`, which is
  black.
- **Forced colours.** The band gets `border: 1px solid transparent`, so it keeps a visible edge when its
  background is dropped. `TicketQr` already opts out.
- **Screen readers.** Reading order is title, info, band, QR, code.
  - The band isn't a live region on load; the page's toast already announces the change.
  - The tabs, notches, perforation and lock are `aria-hidden`.
  - The poster keeps EventArt's alt behaviour.
- **Full-screen ticket** (`size="screen"`). The same anatomy at its own sizes. The band appears there too for
  state 3. State 4 never opens full screen (it has no QR), as built.

### Paused variant (not shipped: only if the owner picks that rule, Q5)

The paused rule is: while an offer is pending, the sender's QR doesn't scan.
- **Band body:** "Your QR is paused until Sam answers." Meta: "Offer ends 14 Nov, 9:41 am". **Cancel**, as in
  state 3.
- **Well:** the QR dimmed to 10%, under a black stamp, centred (like the checked-in stamp, but black so the two
  differ):
  - "QR paused" (Sans 600 18/24, cream);
  - "Works again if Sam declines" (Sans 400 14/20, cream).
- **No backup code.** The block reads "Backup code paused" in `#5C5C5C`.
- **No lock.** The lock stays reserved for state 2.
- **Behaviour change (proposal for the manager).** The door's `check_in_ticket` must reject a code with a pending
  offer, using a new reason ("Ticket on offer to someone else"), and Cancel or expiry must re-enable it. Wallet
  passes can't show "paused", so they'd scan and be refused at the door. That's a cost of this rule.

## 6. Mockup issues fixed

1. **The band floated above the ticket, with the tabs between.**
   - What it caused: the height, top edge and tab position jumped between states.
   - Fix: the status is the stub's first slot, inside the ticket. The tabs always crown the ticket.
2. **"Interconnect Studio" (data) vs "INTERCONNECT STUDIOS" (poster).**
   - What it caused: the poster's lettering is the organiser's artwork, so we can't correct it.
   - Fix: the ticket's text, from the event data, is the source of truth. Q3 asks the owner which is right.
3. **Tiny mono** (about 8–9px), and lines that wrapped mid-phrase at phone width ("16 Catherine St, / Coburg
   North", "9:41 / am").
   - Fix: mono is now 13px minimum. The facts are labelled rows that break only after commas or a "·", with
     no-break spaces inside each phrase.
4. **Small orange text on cream.** The tagline "Find your place, find your people." and the "Backup code" label
   were 3.25:1, which fails AA.
   - Fix: the tagline is removed from the ticket. The label is `#5C5C5C` (6.39:1) and the code is black.
5. **Dotted perforation vs dashed rule.**
   - Fix: one perforation (dashed 6/4, 1.5px) with rounded-square notches. The second rule is gone.
6. **The lock meant two things** ("not yours yet" and "paused").
   - Fix: the lock appears only in state 2. Pending shows the live QR. The paused variant uses a stamp.
7. **The washed-out poster and QR in the accepted state, and "Now Sam's ticket" repeating the band.**
   - Fix: the poster is full colour. There's no QR (the sender never has one) and no caption.
8. **"Sent 12 Nov · back to you 14 Nov, 9:41 am".**
   - What it caused: it was ambiguous and, under the shipped rule, untrue. There's also no sent date in the API.
   - Fix: "Your QR still works until they do." and "Offer ends 14 Nov, 9:41 am".
9. **The big repeated "Here & Now" wordmark and the tagline block.**
   - What it caused: the title appeared three times (poster, foot, page), and the foot's tagline was organiser
     copy the data doesn't carry.
   - Fix: one orange title under the poster. The foot carries the SHELTÜH wordmark (supplied artwork) and "Admit
     one".
10. **One crammed caption line** ("Alex Chen · Second release · Backup code BPT7-7P6W").
    - Fix: the holder and type go in the info rows. The code has its own labelled block.
11. **Shipped (not in the mockup): "SHELTÜH" is typed in mono** in FullTicket's header.
    - What it caused: the guidelines forbid retyping the wordmark.
    - Fix: the foot uses `public/brand/sheltuh-wordmark.svg`, with clear space of at least one two-dot width
      (6px at 16 tall).

## 7. Dependencies and out of scope

**Frontend (no behaviour change):**
- `FullTicket` gains a `state` prop: `live | offered | pending | sent`.
  - `locked` maps to `offered`.
  - The slot replaces `TransferPendingStrip`. MyTicketView passes `transfer`, `onCancel`, `busy` and `error`
    through.
- MyTicketView renders `sent` entries with `FullTicket state="sent"` instead of `TicketCard state="transferred"`.
  The My tickets list keeps `TicketCard`.
- Search every usage of `FullTicket` and `locked` before changing them: MyTicketView, ReceivedTicket,
  AcceptTicketFlow, DemoTicket and TicketFullScreen.
- Demo mode: `DemoTicket` should show states 1 and 3 from sample data.

**Backend:**
- None for the shipped design.
- Optional:
  - a sent date on `CustomerTicketOffer` (Q6);
  - a "last entry" / door-note event field (Q4);
  - the paused rule (Q5: the door, check-in and wallet).

**Out of scope:**
- the ticket email (`lib/server/ticket-email.ts`; Q1);
- the compact `TicketCard`;
- site-wide token changes (Q8);
- states 5–8 (changed, cancelled, refunded, ended).

## 8. Open questions for the owner

1. **Does the cream ticket replace the orange-outline ticket** (the 21 Nov rule: "one ticket design everywhere")?
   If so, the email ticket should follow in a separate change.
2. **The poster is square on phones.** At 390 the QR starts about 650px down the ticket, below the fold.
   "Show ticket" opens the full-screen view for scanning, so this is acceptable. A 3:2 crop on phones would lift
   the QR by about 110px. Keep square?
3. **"Interconnect Studio" or "Studios"?** The organiser's poster and venue name disagree.
4. **"Last entry 8 pm" and "A phone-free event".** The mockup shows them, but no field holds them. Add an
   optional event "door note" (a new field)? Until then, they aren't shown.
5. **Pending rule.** Keep the shipped rule (the QR works until accepted), or pause it? Pausing needs door and
   wallet changes (§5).
6. **Show "Sent 12 Nov"?** It needs the offer's sent date in the API. Recommendation: no. The expiry is what the
   sender needs.
7. **Errors.** The palette has no red. Keep `#B3261E` as a functional error colour on white or cream pages
   (6.54:1 on white), and use cream on black inside bands? Recommendation: yes.
8. **Site-wide tokens.** Retire `--signal-text`, the warm greys and the tints, and adopt the −3% / −6% tracking
   site-wide? It's a separate change, touching many surfaces.
