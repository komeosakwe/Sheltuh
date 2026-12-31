# App, fan side, milestone B4: native ticket checkout and Tickets (design spec)

Status: for build (increments 4 and 5 of `B4-native-checkout-plan.md`). The six owner choices in §0 are still open;
each has a recommended default, and that default ships if the owner doesn't answer. This spec covers:
- the event page's buy panel with quantity steppers and a live all-inclusive total;
- the sign-in gate;
- the native checkout screen and Stripe's PaymentSheet;
- every checkout outcome;
- free orders;
- the waitlist join;
- **Me → Tickets** (list, ticket with a native QR, the offline cache).

It is built to the plan's recommended decisions:
- **D1:** you must be signed in to buy in the app.
- **D2:** the PaymentIntent id goes in the existing session-id column. This has no UI effect.
- **D3:** seated events keep B1's "Choose seats" until increment 6, and the app checkout isn't released before 6 ships.
- **D4:** the Stripe native module and the wallet accounts.

**There are no Figma frames for checkout or tickets.** The only frame that touches this area is Latte's B1 ticket
panel (fan b1 §9 row 16). This spec carries App v5's language over: black pages, one orange action, large type
against small tabular facts, radius 8 for anything you tap and 16 for anything you look at, and the floating tab
bar.

**Everything in `docs/design/app-fan-b1.md` applies** unless this spec says otherwise: its rules (§1), tokens (§2),
layout (§3), imagery (§4), components (§5, cited as "fan 5.8" and so on), screens (§6), motion (§7) and the `fanLook`
switches (§9).

Rules for this spec:
- **Owner rules:** fan copy says "host", never "organiser". Copy is short, in sentence case and Australian English.
- **Prices:** always all-inclusive, from `lib/fees.ts` through the shared modules. The app never writes a fee rate
  into its copy.
- **No browser:** nothing in the purchase or ticket path opens a web browser. The exceptions are pending (§0 P2) or
  interim (§0.1).
- **Accessibility:** WCAG 2.2 AA.

Units are points (pt). `space(n)` is `n × 8`. Colours are tokens only.

## 0. Owner-pending choices (recommended defaults ship)

| # | Question | Recommended default (built) | Alternative (behind a constant) |
| --- | --- | --- | --- |
| P1 | Start the stepper at 1 when there's exactly one ticket type on sale? | **Yes.** The button is live straight away ("Checkout · A$24.88"), as Latte's B1 draws it ("Get 2 tickets"). Two or more types on sale start at 0 | `preselectSingle: false`: always start at 0, as the web's selector does |
| P2 | Purchase Terms and Privacy Policy links | **Open sheltuh.com.au in the phone's browser**, as `LegalNote` does today (fan §1.7 lists the legal pages as allowed to leave the app). They are references, not a step in the purchase, and the purchase state survives the round trip | `legalLinks: "native"`: a native reader screen for the two pages. Needs the page text in the app or a content API, so it's a separate piece of work. Pick this if "nothing opens a browser" is meant literally |
| P3 | PaymentSheet look | **Dark** (§2.4), from our tokens, per the plan. This differs from `fanLook.sheet: "light"` (§10 row 3) | `paymentSheetLook: "light"`: white background, black text, black-outlined fields, matching the Figma's light sheets |
| P4 | Title once tickets are issued | **"You're going"**: editorial, and matches the event page's "113 going" | `successTitle: "confirmed"`: "Order confirmed", the web's wording |
| P5 | QR drawing | **The centre-ü symbol** (`ticketQrSymbol`: 33 modules including the quiet zone, the ü in the cleared 7 × 7), as the plan says and the web's `TicketQr` draws it. The door reads both | `qrMark: false`: the plain 25-module symbol, as the web's `FullTicket` draws it |
| P6 | Raise screen brightness on the ticket | **No.** That needs `expo-brightness`, a new native module and a store-review note. Keep-awake ships (`expo-keep-awake` is installed) | `ticketBrightness: true`, after the owner approves the module |

Put the constants in `mobile/src/fan/checkout/options.ts` (P1 to P4) and `mobile/src/fan/tickets/options.ts` (P5,
P6), each with a comment linking to this table. P1 is built as `PRESELECT_SINGLE`.

### 0.1 Interim states (build stages, not owner choices)

| Constant | Now | Until | Then |
| --- | --- | --- | --- |
| `checkoutLook.opensWeb` (`mobile/src/fan/checkout/options.ts`) | `true`: Checkout opens the web's checkout in the in-app browser (`WebBrowser.openBrowserAsync`), where the buyer chooses tickets again. The web can't be opened with a selection, so the button doesn't promise a total (§5.3) | the native checkout screen (§6.2) plugs into `BuyBar`'s `onCheckout` | `false`: the total is the button ("Checkout · A$51.88"), and Checkout goes through the gates (§5.6) to the modal |

While `opensWeb` is true:
- the steppers, the live fee line and the announcements (§7.1) all work as specified;
- there's no sign-in or email gate in the app: the web's checkout runs its own;
- the event reloads silently when the browser closes (iOS) or the app comes back to the front (Android).

It's an object, so tests can switch it.

## 1. Principles

1. **The total is the button.** The live, all-inclusive total is never a separate figure for the buyer to find. It
   is in the panel's one orange button ("Checkout · A$51.88") and the footer's ("Pay A$51.88"), and the
   PaymentSheet's own button shows the same server-priced figure.
   - Fees are stated once, as an inclusion ("Includes A$3.76 in booking fees."), never added on ("+ fee").
   - Every figure comes from `lib/fees.ts` through the shared modules.
   - Once an order exists, every figure comes from the server.
   - The one exception is interim (§0.1): while Checkout opens the web, the button is plain "Checkout", because the
     web starts its selection afresh.
2. **One orange action per surface.** Each surface has exactly one `signal` button:
   - the panel: Checkout or Join waitlist;
   - the checkout footer: Pay or Get free tickets;
   - the done state: View in Tickets;
   - the PaymentSheet: Stripe's Pay.

   Secondary actions are `outline` or `solid`. The countdown turns orange only in its last two minutes, and only
   under the Figma look (§5.5).
3. **Say what happened to the money.** Every state that ends a checkout says whether the buyer was charged:
   - "You haven't been charged." wherever that's known;
   - never that sentence where it isn't known (`unconfirmed`, `processing`).

   Copy comes from the web's shared `lib/checkout-pay.ts` wherever it fits, so the two never disagree.
4. **Nothing is lost by stepping away.** The buyer's choices survive each of these:
   - the selection survives the sign-in gate, a closed checkout and "Start again";
   - the name survives a cancelled sheet;
   - a ticket survives losing the connection (the encrypted cache).
5. **Focus follows the outcome.** Each outcome moves screen-reader focus to its own title or line and says it once.
   Stepper changes say the new count and total, and limits say why.
6. **Hidden, not dead** (fan §1.6). Not built yet, so absent rather than shown disabled:
   - ticket transfers;
   - wallet passes;
   - changing the order email;
   - Support Sheltüh;
   - the seat map (increment 6).

## 2. Tokens

**No new colour, type, spacing or radius values.** `tokens.test.ts` doesn't change. The checkout and Tickets screens
are inside `(fan)/_layout.tsx`'s `PaletteScope palette={dark}` and use `fanLook` (the Figma look). The ticket pass's
white plate uses `brand.paper` / `brand.ink` and `light.muted`, as the web's paper ticket does.

### 2.1 Text pairs used

| Text | On | Ratio | Use |
| --- | --- | --- | --- |
| `foreground` #fff | #000 / `card` #141414 | 21 / 18.4:1 | titles, totals, line items, the name |
| `muted` #a3a3a3 | #000 / `card` | 8.3 / 7.3:1 | fee inclusion line, notices, hints, past rows |
| #000 | `brand.signal` #ff4800 | 6.18:1 | Checkout, Pay, Join waitlist, View in Tickets, the checked-in stamp |
| `brand.signal` | `card` #141414 | 5.42:1 | the urgent countdown's words (only with `factTone: "signal"`) |
| `danger` #ff6b5e | #000 / `card` | 7.5 / 6.6:1 | field errors, payment errors |
| `brand.ink` #000 | `brand.paper` #fff | 21:1 | everything on the ticket pass |
| `light.muted` #5c5c5c | #fff | 6.9:1 | "Backup code" label on the pass |
| `disabled` #5c5c5c | #000 / `card` | 3.1 / 2.7:1 | a stepper glyph at its limit only. Exempt as inactive, and the limit is also said (§7) |

Non-text contrast:
- The stepper's outline and internal dividers are 1.5 `foreground` (21:1).
- The countdown box's stroke is `foreground`, or `brand.signal` when urgent (6.18:1 on black).
- The pass's plate is white on black (21:1).
- `surfaceBorder` stays a divider only.

### 2.2 Type roles

| Role | Token | Notes |
| --- | --- | --- |
| Checkout h1 "Checkout", Tickets h1 "Tickets" | `title` 28/34 | header role, cap 1.6 |
| Outcome titles ("You're going", "Time's up") | `display` 32/40 | header role, cap 1.6 |
| Section heads ("Your order", "Your details", "Upcoming") | `heading` 20/26 | header role |
| Total label and amount | `heading` 20/26, amount `fontVariant: ["tabular-nums"]` | the largest figure on the screen |
| Ticket and line names, row titles | `itemTitle` 16/22 | |
| Line maths ("2 × A$24.88 · Admits 4"), dates, the countdown time | `metaM` 14/20 (tabular) | |
| Fee inclusion line, "Ready to scan" sub-copy, cache stamp | `metaS` 12/16 | |
| Stepper count | `itemTitle` 16/22, tabular, `maxFontSizeMultiplier` 2.0 | |
| Ticket code on the pass | `itemTitle` 16/22, tabular, `letterSpacing` 1 | selectable |
| Checked-in stamp | `heading` 20/26 and `label` 14/20, `brand.ink` | |

### 2.3 Icons (`mobile/src/ui/Icon.tsx`, fan 5.1 rules)

Two new names; reuse everything else:

| name | Drawing | Used in |
| --- | --- | --- |
| `minus` (new) | a horizontal line 12 long, centred (x 6–18, y 12) | stepper − |
| `plus` (new) | the `post` icon's inner cross alone: 12 × 12, centred | stepper + |
| `recent` | (exists) clock | urgent countdown |
| `check` | (exists) | checked-in stamp, "Checked in" row status |
| `alert` | (exists) | inline payment notices, offline notice |
| `close` | (exists) | the checkout's header |

### 2.4 PaymentSheet appearance (`mobile/src/fan/checkout/payment-sheet.ts`)

All values are read from tokens (never literals in the file). Pass the same colour set as both `light` and `dark`,
so the sheet stays dark when the phone is in light mode. On iOS also pass `style: "alwaysDark"`.

```ts
appearance = {
  font: { family: fonts.regular /* iOS only; Android: omit (unverified: Stripe Android needs a res/font file) */, scale: 1 },
  shapes: { borderRadius: radius.control /* 8 */, borderWidth: strokeControl /* 1.5 */, shadow: { opacity: 0 } },
  colors: {
    primary: fanLook.focusStroke === "signal" ? brand.signal : dark.foreground, // selection ring, links, focus
    background: dark.card,            // #141414, the sheet
    componentBackground: dark.background, // #000, inputs
    componentBorder: dark.foreground, // #fff, as TextField's 1.5 stroke
    componentDivider: dark.surfaceBorder,
    primaryText: dark.foreground,
    secondaryText: dark.muted,
    componentText: dark.foreground,
    placeholderText: dark.muted,
    icon: dark.foreground,
    error: dark.danger,
  },
  primaryButton: {
    colors: { background: brand.signal, text: brand.signalForeground, border: brand.signal },
    shapes: { borderRadius: radius.control, borderWidth: 0 },
    font: { family: fonts.semibold }, // iOS only, as above
  },
}
```

Other `initPaymentSheet` options (from plan §4, with the design-relevant values fixed here):
- `merchantDisplayName: "Sheltüh"`.
- `primaryButtonLabel: "Pay " + formatAudExact(serverTotalCents)`, so the sheet's button reads exactly as our footer
  did ("Pay A$51.88"). Stripe's default label depends on the phone's locale ("$51.88" in en-AU).
- `defaultBillingDetails: { name: buyerName, email: accountEmail }`.
- `billingDetailsCollectionConfiguration: { name: "never", email: "never", phone: "never", address: "automatic" }`.
  This collects only what Stripe needs (Privacy Act, APP 3).
- `allowsDelayedPaymentMethods: false`.
- Apple Pay and Google Pay as plan §4.

Stripe draws the wallet buttons itself.

## 3. Layout

- **One column**, as fan §3: 16 margins, at most 560 wide, centred. At 320 wide the column is 288.
- **Buy panel:** fan §6.3's strip and `card` panel. It stays laid out below the event's `ScrollView`, never over it.
- **Checkout screen (`(fan)/checkout.tsx`):** `presentation: "fullScreenModal"`, `gestureEnabled: false`. There is
  no swipe-to-dismiss: the only ways out are the header's Close and Android back, which do the same thing (§6.2). The
  tab bar isn't shown. Top to bottom:
  1. header (56, below `insets.top`);
  2. the countdown strip (§5.5), pinned outside the scroll view once an order is open;
  3. the `ScrollView` (`KeyboardAvoidingView`, fan §3 form rules);
  4. the footer (§5.8), fixed. Bottom padding of the scroll content = the footer's height + 24.
- **Large text** (`fontScale >= 1.35`): the footer becomes the last block of the scroll content (24 above it), as in
  the poster spec §3. Every side-by-side pair stacks.
- **Keyboard open:** the fixed footer is hidden, and comes back when the keyboard closes. The name field's return key
  is "done", which closes the keyboard.
- **Tickets list (`(fan)/tickets/index.tsx`) and ticket (`(fan)/tickets/view.tsx`):** pushed stack screens over the
  tabs, with FanHeader (Back). The tab bar is hidden on both, as on the event page.
- **Ids stay out of routes.** The checkout's order id and client secret are never in route params, logs or analytics
  (plan §5). The same rule applies to the ticket screen: the chosen order or received ticket is held in memory
  (`tickets-store.ts`), and `view.tsx` takes no params. If the store is empty on mount (after a cold-start
  restoration), it replaces itself with the list.

## 4. Imagery

| Context | Box | Radius | Notes |
| --- | --- | --- | --- |
| Checkout's event block | 80 × 80 | 8 | `EventImage` (fan 4.1), `cover`, from the event the panel was opened on |
| Tickets list row | 80 × 80 | 8 | from `MyTicketItem.imageUrl` / `imageFocus`; `dimmed` for Past |
| Ticket screen | none | | the ticket's QR is the image: no event photo, so the pass is above the fold at 320 × 568 |
| Done state | none | | |

- **Fallback:** `PosterArt` (fan 4.1), as everywhere. A list row without `imageUrl` draws its poster from
  `assignPoster(eventSlug ?? eventTitle)` (`lib/live/assign-poster.ts`, as the web's My tickets does).
- **Unlisted event** (`eventListed: false`): no slug or image is sent, so the row shows the title-seeded poster,
  dimmed.
- **Nothing is drawn on an image** (fan §1.1).
- **Backend dependency (unchanged from fan 4.1):** list rows decode the full image at 80pt until a thumbnail variant
  exists.

## 5. Components

Pressed fills, the keyboard focus ring, disabled and busy states are as fan §5's preamble.

### 5.1 `QuantityStepper` (`mobile/src/fan/checkout/QuantityStepper.tsx`, new)

**Anatomy.** One bordered control, 1.5 `foreground` stroke, radius 8, `card` fill, three cells in a row:
- **−** (`minus` 20): 48 × 48.
- **Count:** `minWidth` 40, 4 horizontal padding, `itemTitle` 16/22 tabular, centred, `foreground`.
- **+** (`plus` 20): 48 × 48.

1.5 `foreground` dividers sit between the cells. Total width about 139. Inner corners are square; the outer corners
follow the 8 radius.

States:

| State | Look | Behaviour |
| --- | --- | --- |
| Rest | glyphs `foreground` | |
| Pressed | the pressed cell fills `hover`, instantly | |
| At a limit (− at 0, + at the cap) | that glyph in `disabled` #5c5c5c; stroke unchanged | Still pressable (so it can say why): `accessibilityState={{ disabled: true }}` only, never Pressable's `disabled`. A press changes nothing and announces the reason (§7.1) |
| Busy | n/a | never busy: it's local state |

**Accessibility:**
- The − and + are separate buttons (Voice Control and Switch Control can name them).
- − is labelled "Remove one {ticket name}" and + is "Add one {ticket name}".
- Both carry `accessibilityValue={{ text }}` with the count: "2", or for a group ticket "1 group" / "2 groups".
- The count cell is hidden from screen readers (`importantForAccessibility="no"`, `accessibilityElementsHidden`).
- Focus order is −, then +.
- +'s `accessibilityHint` is the limit line when there is one: "Up to 8 per booking.", "Only 3 left.", "Up to 4 free
  tickets per booking."

**Large text:** the cells stay 48 × 48. The count can grow up to 2.0× and widens its cell. The whole control never
wraps internally.

### 5.2 Selection model (`mobile/src/fan/checkout/selection.ts`, new; pure, Jest-tested)

- `Quantities` (shared `lib/ticket-limits`), keyed by ticket type id.
- **`stepperLimit(ticket, ticketTypes, quantities) → { cap, reason }`.** This is the web selector's `limitFor`:
  - `ownLimit` / `ownLimitHint` for paid types;
  - for free types, the lower of that and the room left under `MAX_FREE_TICKETS_PER_ORDER` (4) across every free
    type, with the reason "Up to 4 free tickets per booking.";
  - sold-out and waiting types don't count.

  **Dependency:** extract `limitFor` from `components/TicketSelector.tsx` into `lib/ticket-limits.ts` as
  `stepperLimit` and share it (`mobile/shared-modules.json`), so the web and the app can't drift. This is a small web
  refactor (frontend-engineer, increment 2 scope).
- **Totals:** `calculateOrderSummary(priceCents, quantity, feePolicy)` per line, then `sumOrderSummaries`. They give
  `totalCents`, `buyerFeeCents` and the people count (`peopleFor`).
- **Initial quantities:**
  - P1 default: 1 for the single on-sale type when exactly one is on sale. "On sale" means not sold out, not waiting
    and not seated.
  - Otherwise 0 everywhere.
- **On an event reload** (pull to refresh, foreground, return from checkout): each quantity is clamped to its new cap.
  When a clamp lowers a count, announce "{name}: now {n}. {reason}" (polite).
- **The selection lives in `checkout-store.ts`** (in memory), keyed by event id. It survives the sign-in round trip
  and the checkout modal, and is cleared when the order completes.

### 5.3 Buy panel (`mobile/src/fan/BuyBar.tsx`, `ticket-panel.ts`, rewritten for Sheltüh checkout)

This replaces fan §6.3's read-only "Buy panel" for **general-admission Sheltüh events**. The panel is chosen by the
`ticketTarget` label and the tiers:

| Event | Panel |
| --- | --- |
| External | fan §6.3, unchanged: the button alone, "Opens the ticket site". This is the host's own site, not our checkout |
| Seated (any `ticket.seated`, label "Choose seats") | fan §6.3, unchanged, until increment 6. Per D3 the app checkout isn't released before 6, so no released build hands off to the web |
| Every type sold out (label "Join waitlist") | rows (all "Sold out") + the waitlist action (§5.4) |
| Otherwise | rows with steppers + the total + Checkout (below) |
| No API client (demo or dev build without an origin) | rows with steppers and the live total; the button is replaced by `bodyS` `muted` "Checkout isn't available in this demo." (centred) |

**Anatomy** (inside fan §6.3's panel: `card`, 1pt `surfaceBorder`, radius 16, padding 16, at most 560):

1. **Head row** (`minHeight` 48, row, `alignItems: "center"`):
   - "Tickets" in `itemTitle`, with `flex: 1`. It's a header, read as "Buy tickets" (`PANEL_HEADING_LABEL`), so it
     says what the panel is for;
   - the chevron toggle on the right (fan §6.3: 48 round, 1pt `surfaceBorder`, `chevronDown` 24, label "Ticket
     details", `expanded`).

   This applies with one ticket type too. The B1 "single" heading kind and `CHOOSE_AT_CHECKOUT` go away (seated
   panels keep them until increment 6).

   **The chevron keeps focus.** Collapsing moves it from the head row to beside the button (and expanding moves it
   back), which remounts it, so focus is put back on it once it has moved. Its `expanded` state says what changed.
2. **Rows**, one per ticket type in `event.ticketTypes` order. 1pt `surfaceBorder` divider above each,
   `paddingVertical` 12, `minHeight` 72, row with `alignItems: "center"`, `columnGap` 12. The list scrolls past 30%
   of the window's height (fan §6.3).
   - **Left column** (`flex: 1`, `rowGap` 2):
     - name in `itemTitle`;
     - all-inclusive price per ticket in `metaM` `foreground` (`tierPrice`: "A$24.88", "A$85.30 for 4", "Free");
     - notes in `bodyS`, from `ticketLine`, except the group line, which becomes **"Admits 4"** (plus " · save
       A$22.70" when `groupSavingLabel` gives one) in `foreground`;
     - the description in `muted`, at most 2 lines (4 at large text; the event page has it in full);
     - "Only 3 left." in `foreground`;
     - "Opens after Early" in `foreground`.

     No per-row fee line: the total line (item 3) states the fee once.
   - **Right:** the `QuantityStepper`, or for a sold-out type a `CategoryTag neutral` "Sold out", or for a waiting
     type nothing (its "Opens after …" note says it).
   - Sold-out and waiting rows show the name and price in `muted`.
   - **Large text:** the row stacks (`flexDirection: "column"`, `alignItems: "flex-start"`, `rowGap` 8) and the
     stepper sits under the text, at the start.
   - **At 320:** the text column is 256 − 12 − 139 = 105 wide. Names wrap; the stepper never shrinks.
   - **Free cap reached:** under the last row, 8 above, `metaS` `muted` "Up to 4 free tickets per booking." (only
     while some free type is in the selection at the cap).
3. 1pt `surfaceBorder` line across the panel (fan §6.3).
4. **Total line** (only when something is chosen and the panel is expanded), `metaS` `muted`, centred, 4 above the
   button:
   - "Includes A$3.76 in booking fees." when `buyerFeeCents > 0`;
   - otherwise "No booking fee.".

   Hidden from screen readers here, because the button's hint carries it.
5. **The button**, `signal`, filling the panel width. When the panel is collapsed it sits beside the chevron (fan
   §6.3), with `flex: 1`.
6. **Interim line** (only while `checkoutLook.opensWeb`, §0.1): `metaS` `muted`, centred, 4 below the button, "You'll
   choose tickets again on sheltuh.com.au." It shows whether the panel is expanded or collapsed, and is read after the
   button.

| Selection | Label | `accessibilityHint` | Press |
| --- | --- | --- | --- |
| Nothing chosen | "Checkout" | "Choose tickets first" | The panel expands if collapsed, focus moves to the first on-sale row's +, and "Choose a ticket first." is announced. Nothing opens |
| Paid total | "Checkout · A$51.88" (`formatAudExact(totalCents)`) | "Includes A$3.76 in booking fees. Opens checkout" (or "No booking fee. Opens checkout") | The sign-in gate (§5.6), then the checkout modal |
| Free total (A$0) | "Checkout · Free" | "No booking fee. Opens checkout" | As above |
| **Interim** (`opensWeb`), anything chosen | "Checkout" | "{fee line} Opens checkout in a browser" ("Includes A$3.76 in booking fees. Opens checkout in a browser", or "No booking fee. Opens checkout in a browser") | Opens the web's checkout in the in-app browser. No gates (§0.1) |

The button is never busy once the native checkout ships: opening the modal is instant. While interim it's busy
"Opening…" until the browser is up. If the browser can't open, `bodyS` `danger` (role alert) above the button says
"Couldn't open checkout. Try again.", and it's said each time it happens.

**Reading order:** "Buy tickets" (header), chevron, each row (name and price as one element, then −, then +), the
free-cap line, the button, the interim line.

**Each row's text element:** `accessible`, labelled "{name}, {price}, {notes joined by ', '}". For example "Early,
A$24.88, Only 3 left.".

### 5.4 `WaitlistAction` (`mobile/src/fan/checkout/WaitlistAction.tsx`, new; inside the panel)

**Signed in:** reads `GET /events/{id}/waitlist/status` once when the panel mounts and again on foreground. Until it
answers (or if the read fails), "Join waitlist" shows and taps work (joining is idempotent: `alreadyJoined`). A status
read never overwrites a join or leave that's under way, and never moves focus or says anything.

| State | Content (below the panel's divider, `rowGap` 8, centred) |
| --- | --- |
| Not joined | `metaS` `muted` "We'll email you if tickets come up. Joining doesn't hold a ticket." then `signal` "Join waitlist" (fill), busy "Joining…" |
| Joined / already | `itemTitle` "You're on the waitlist" / "You're already on the waitlist"; `bodyS` `muted` "We'll email {maskedEmail} if tickets come up."; `outline` "Leave the waitlist", busy "Leaving…". Neither text is a live region: focus moves instead (§7.2) |
| Left | back to Not joined; focus and "You've left the waitlist." as §7.2 |
| Closed (409) | `bodyS` `muted` the server's message, or "The waitlist for this event is closed." No button |
| Error | `bodyS` `danger` (role alert) above the button: the API's message, or "Couldn't join the waitlist. Try again." ("Couldn't take you off the waitlist. Try again." for Leave). Said every time it happens |
| `confirmation_sent` (only if the email turns out to be unconfirmed despite §5.6) | `itemTitle` "Check your inbox", `bodyS` `muted` "We sent a link to {email}. Press Confirm in the email within {n} hours." |

**Collapsed panel:** the button alone. The not-joined note and the joined title and line are hidden; "Leave the
waitlist" sits beside the chevron.

- **Signed out:** "Join waitlist" opens the sign-in gate with reason `waitlist`. After the sign-in, the join is
  performed once and announced (fan 5.10 pending action, kind `waitlist`).
- **Session still loading:** "Join waitlist" shows busy, and the press goes on once the account is known.
- **Signed in, unconfirmed email:** the confirm-email alert (§5.6), not the API call. This includes the join that
  resumes after a sign-in.
- **The app never sends an `email` field:** the account's verified email joins at once.

### 5.5 `CheckoutCountdown` (`mobile/src/fan/checkout/CheckoutCountdown.tsx`, new)

The plan's countdown, using the shared `lib/checkout-countdown` (`localDeadline`, `clockOffsetMs`, `formatCountdown`,
`countdownAnnouncement`, `isCountdownUrgent`).
- **Strip:** pinned under the header, `background` fill, padding 8 top and bottom, 16 sides.
- **Box:** `minHeight` 48, radius 8, 1.5 stroke, `card` fill, `paddingHorizontal` 16, row, `columnGap` 8,
  `alignItems: "center"`.
- **Text:** `bodyS` "Complete your order in " + the time in `metaM` with `fonts.semibold` ("14:32").
- **Urgent** (≤ 2:00, `isCountdownUrgent`):
  - the `recent` icon 20 appears at the start;
  - the words become `fonts.semibold`;
  - under `factTone: "signal"` (the default), the stroke, icon and words are `brand.signal` (5.42:1 on `card`);
  - under the brand look they stay `foreground`.

  The icon and weight change mean colour is never the only signal.
- **Ticking:** re-render each second from `deadline - Date.now()`, never by counting ticks. Re-read the clock on
  `AppState` `active`.
- **Accessibility:** the box is one element, labelled "Complete your order in 14 minutes 32 seconds" and updated with
  each render, but **not** a live region. Announcements are only `countdownAnnouncement`'s (5:00, 1:00, time's up),
  via `announceQueued`.

### 5.6 Sign-in and email gate (`MemberProvider`, `SignInPrompt`, `member-words.ts`)

`MemberReason` gains `buy` and `waitlist`:

| Reason | Title | Body (`body`, `muted`) | Pending action after sign-in |
| --- | --- | --- | --- |
| `buy` | "Sign in to get tickets" | "Your tickets will be in Me, on this phone and on sheltuh.com.au." | **None performed.** The fan returns to the event page with the selection kept. Focus goes to the Checkout button, and "Signed in. Your tickets are still chosen." is announced. They press Checkout themselves (prices may have reloaded) |
| `waitlist` | "Sign in to join the waitlist" | "We'll email you if tickets come up for this event." | Join once, announce the result |

- **Buttons and focus:** as fan 5.10 (`signal` "Sign in", `outline` "Create an account"). Closing returns focus to
  the panel's button.
- **Offline** (a stored session that can't be refreshed): MemberProvider's alert, "You're offline".
- **Email gate** (`useConfirmEmailGate`). **Client-side first:** the session's `emailConfirmed` decides, before any
  call. A signed-in account whose email isn't confirmed gets the existing alert pattern, one alert at a time:
  - title "Confirm your email to get tickets" (or "… to join the waitlist");
  - message `CONFIRM_EMAIL_MESSAGE` ("We'll email you a code. Enter it, then try again.");
  - actions Cancel and "Send code", which emails a code and opens `/account/verify-email` with `confirming: "1"`,
    returning here once it's accepted.

  Signed out or offline, the gate lets the press through: the sign-in gate comes first.

  **The server is the fallback**, for a session whose flag is stale either way:
  - **Join waitlist, 400** (the server wanted an `email`): if the session says unconfirmed, the alert. Otherwise the
    session is checked again (the next press gates on what it finds) and the join fails plainly: "Couldn't join the
    waitlist. Try again.";
  - **Checkout** (once native): a free order's 202 `confirmation_sent` shows "Check your inbox" (§6.4);
  - **Tickets list, 403:** `ConfirmEmailState`. The list isn't gated in the app: the API decides, so an account
    confirmed since the session was read gets its tickets.

  Where the gate applies: Join waitlist now, and Checkout once `opensWeb` is false (§0.1). The interim web checkout
  runs its own.

  Why the gate is needed (see "Plan corrections" in §9):
  - a free order by an unconfirmed account answers 202 with an emailed link, which opens the web;
  - `GET /me/tickets` refuses it with 403;
  - the waitlist sends it a link.

  **Built:** `AuthProvider`'s signed-in state carries `emailConfirmed: boolean`, from the session user's
  `email_confirmed_at`.

### 5.7 Order summary (`mobile/src/fan/checkout/OrderSummary.tsx`, new)

- `heading` "Your order" (header role), then 12 gap.
- **Lines:** a row each, `paddingVertical` 12, 1pt `surfaceBorder` between rows.
  - Left (`flex: 1`): name in `itemTitle`; under it, 2 gap, `metaM` `muted` "{qty} × {unit}". Unit is
    `formatAud(unit all-inclusive)`, "Free" for free. For a group ticket append " · Admits {n}".
  - Right: the line total in `metaM` `foreground` tabular (`formatAud`, "Free" when 0), with no shrink.
- 12 gap, then a 1pt **`foreground`** rule (the total's rule), then 12 gap.
- **Total row:** "Total" in `heading` (left) and `formatAudExact(totalCents)` in `heading` tabular (right, no shrink,
  never wraps). It wraps under the label at large text.
- 4 gap, `metaS` `muted`: "Includes A$3.76 in booking fees." or "No booking fee.".
- **Source:**
  - before the order exists, the app's own figures (`selection.ts`);
  - after `GET …/payment` answers `open`, the server's `OrderPaymentSummary` (`lines[].unitTotalCents`,
    `lineTotalCents`, `quantity`, `admits`, `totalCents`, `buyerFeeCents`).

  If the server total differs from the one shown, the summary swaps to it. A notice line (`bodyS` `foreground`,
  `alert` 20, role alert) above the footer button says "The total is now A$52.40." The sheet is **not** presented
  automatically; the next Pay press presents it (ACL: the buyer sees the final price before paying).
- **Refund policy**, 24 below:
  - `label` `muted` "Refund policy";
  - 4 gap, `refundTermsLine(policy, days, startsAt, { timeZone })` in `body` `foreground`;
  - 4 gap, `REFUND_ACL_STATEMENT` in `bodyS` `muted`.

  Omitted when `refundTermsLine` returns null.

### 5.8 Checkout footer (`mobile/src/fan/checkout/CheckoutFooter.tsx`, new)

- **Container:** `background` fill, 1pt `surfaceBorder` top border, padding 16 top and sides, `insets.bottom + 16`
  bottom, content at most 560 wide and centred.
- **Inline notice slot** above the button (8 gap), at most one line:
  - payment notices (`body` with `alert` 20, `foreground` or `danger`, §6.3);
  - the total-changed notice.
- **The button:** `signal`, filling the width:
  - paid: "Pay A$51.88" (`formatAudExact`), busy "Starting checkout…";
  - free: "Get free tickets", busy "Booking…".

  It's busy from the press until the sheet is up, or until the free order answers, and never disabled.

### 5.9 `CheckoutOutcome` (`mobile/src/fan/checkout/CheckoutOutcome.tsx`, new)

This is the full-screen state that replaces the checkout content (the countdown and footer go with it):
- 24 below the header;
- `display` title (header role, focus target, `ref`);
- 12 gap, `body` `muted` body;
- 24 gap, the actions. One action is `solid` hugging the start (`hug="start"`). A pair is a `ButtonPair` with
  `paired` 160, stacked at 320 and at large text, and the first button is the primary.

A spinner state (confirming) shows a 48 `ActivityIndicator` (`foreground`) above the title, left-aligned.
`accessibilityState.busy` is set on the container.

### 5.10 Tickets components (`mobile/src/fan/tickets/`)

**`TicketRow.tsx`** is fan 5.6's `EventRow` anatomy, as a Pressable link:
- `minHeight` 112, `paddingVertical` 16, divider, `chevronRight` 24 `muted` at the right (vertically centred).
- Image: 80 × 80, radius 8, `dimmed` when `section === "past"`.
- Text column, `rowGap` 2:
  - **When:** `metaM` with `factColor` (`formatEventWhen` in `eventTimeZone`); `muted` for past. When unlisted:
    "No longer listed", `metaM` `muted`.
  - **Title:** `itemTitle`, 2 lines (4 at large text).
  - **Venue:** `metaM` `muted`, 1 line (2 at large text). Omitted when absent.
  - **Status:** `metaS`, per this table:

| Item | Status line (`metaS`) | Tone |
| --- | --- | --- |
| Order, paid, none checked in | "{heldCount} tickets · {ticketTypeName}" ("1 ticket" singular; no type when mixed) | `muted` |
| Order, some checked in | "Checked in · {checkedInCount} of {heldCount}" (just "Checked in" when all are) | `foreground` |
| Order, some on offer | append " · {pendingCount} on offer" | as above |
| Order, every ticket sent on (`heldCount` 0) | "Sent. This QR code no longer works." ("{n} sent. These QR codes no longer work." for more than one), as the web's `lib/my-tickets.ts` | `foreground` |
| Order, refunded | "Refunded" | `foreground` |
| Order, oversold | "Refunded · no tickets issued" | `foreground` |
| Received, valid | "From {fromName}" ("Checked in" when `checkedInAt`) | `muted` / `foreground` |
| Received, void | "No longer valid" | `foreground` |

The row's label is "{title}, {when}, {venue}, {status}" and its hint is "Opens your tickets". A tap sets
`tickets-store` to the item and pushes `/tickets/view`.

**`TicketPass.tsx`**, the white plate for one ticket:
- `brand.paper` fill, radius 16. Width: the column, at most 360, centred.
- Padding 24 top and bottom, 16 sides. Content centred, `rowGap` 16.
- Top to bottom:
  1. **Status row** (`minHeight` 24, row, `columnGap` 8):
     - ready: the two dots (two 4 × 4 `brand.signal` squares, radius 1, 2 apart; decorative) then `label` `brand.ink`
       "Ready to scan";
     - offer pending: `label` "On offer to {toName}" and, under it, `metaS` `light.muted` "This QR works until they
       accept.".
  2. **`TicketQr`** (below). When checked in: the QR at opacity 0.15 under the **stamp**, centred over it:
     - `brand.signal` fill, radius 8, padding 16 vertical and 24 horizontal;
     - row 1: `check` 20 then `heading` "Checked in", both `brand.ink`;
     - row 2: `label` "{time} · Enjoy the night" (`formatMessageTime` in the event's zone).

     The status row is hidden while the stamp shows.
  3. **Holder line:** `metaM` `brand.ink` "{buyerName} · {ticketNameWithGroup(type, group)}". The name is left out
     when absent.
  4. **Seat line** (reserved seating only): `metaM` `brand.ink`, centred, `formatSeatLine(seat)` ("Stalls · Row F ·
     Seat 12"), read as `speakSeatLine(seat)` ("Stalls, Row F, Seat 12").
  5. **Code:** `metaS` `light.muted` "Backup code", 4 gap, the code in `itemTitle` tabular `brand.ink`,
     `letterSpacing` 1, `selectable`.
- **Accessibility:** the plate is not one element. Reading order is status, QR (role image, label
  `ticketQrLabel(code)` "QR code for ticket 7KQM-2HXD"; once checked in "QR code for ticket 7KQM-2HXD, checked in"),
  the stamp when there is one ("Checked in, {time}", one element), holder, seat, "Backup code 7KQM-2HXD".

**`TicketQr.tsx`** (react-native-svg, P5 default):
- `ticketQrSymbol(code)` → `ticketQrSvgPath(matrix)`. `Svg` with `viewBox="0 0 {side} {side}"`.
  react-native-svg has no `shapeRendering`: whole pixels per module keep every edge sharp instead (below).
- A `Rect` `#ffffff` with the modules `Path` `#000000`.
- The ü mark (`mobile/src/brand/u-mark-path.ts`) in a `G` whose `transform` (`qrMarkPlacement`) fits its view box
  into `symbol.mark`, offset by `QR_QUIET_ZONE_MODULES` and centred. Never a nested `Svg` with `x`/`y`:
  react-native-svg ignores them, which drew the ü in the top-left corner and left the centre empty.
- **Literal black and white** (the only literals allowed, as the web's `TicketQr`): no theme can tint a scannable
  code.
- **Size: whole points per module.** 33 modules × 7 = **231** when the window is narrower than 328; × 8 = **264**
  otherwise. Each module is rounded to whole screen pixels (unchanged at 1×, 2× and 3×).
- Returns null for a code that fails `TICKET_CODE_PATTERN`; the code line then stands alone.

**`tickets-cache.ts`** is the encrypted cache (plan §2.6) on `createEncryptedStorage` with its own key,
`sheltuh.tickets.v1`, per account id. It stores:
- the first list page (`items`, `counts`);
- per opened order: `{ reference, eventTitle, event fields, buyerName, tickets: [{ ticketCode, ticketTypeName,
  seat, group, checkedInAt, ticketNumber, transfer?.toName }] }`;
- per received ticket: its `ticket`;
- `savedAt` for each.

It's written:
- after each successful read;
- after a completed checkout;
- when the list loads, prefetching the upcoming paid orders whose event starts within 7 days (at most 5; see §9
  proposals).

It's wiped on sign-out, on an account change and by the door's `alsoWipe` path. Entries whose event ended more than
30 days ago are dropped.

## 6. Screens and flows

### 6.1 Event page (`(fan)/events/[slug].tsx`)

As fan §6.3, with these changes:
- The buy panel is §5.3.
- Item 9's ticket list keeps its read-only rows but drops "No steppers": the steppers are in the panel. The list
  stays the full description.
- `open()` no longer opens a browser for `kind: "checkout"` once `checkoutLook.opensWeb` is false. Checkout then
  opens `/checkout` (modal) after the gates. Until then it opens the web's checkout (§0.1).
- **On return from the modal** (closed, time up, sold out, start again): the event reloads silently, quantities are
  clamped (§5.2), and focus goes to the panel's button.
- **"Checkout closed. You haven't been charged."** is announced when an open order was cancelled. Nothing is
  announced when no order was made.
- **"Start again"** (time up) returns with the same selection.
- **Done:** the selection is cleared, the panel resets to its initial quantities, and the page reloads (remaining
  counts change).

### 6.2 Checkout screen (`(fan)/checkout.tsx` → `mobile/src/fan/checkout/CheckoutScreen.tsx`)

It reads the draft (event snapshot, quantities, tracking ref) from `checkout-store.ts`. With no draft (a restored
route), it closes at once.

**Header** (FanHeader with new prop `leading: "close"`):
- a 48 × 48 `close` button at the left, labelled "Close checkout";
- no right actions, no title in the bar.

It's hidden in `starting` and `paying`. In those phases Android back is swallowed (`BackHandler` / expo-router's
`usePreventRemove`).

**Content** (scroll, 24 top):
1. h1 `title` "Checkout".
2. 24 gap. **Event block:** row with `EventImage` 80 × 80 (radius 8), 16 gap, then a column with `rowGap` 2:
   - when, `metaM` `factColor`;
   - title, `itemTitle`, 2 lines (4 at large text);
   - venue, `metaM` `muted`.

   One element, labelled "{title}, {when}, {venue}". Not tappable.
3. 32 gap. **Order summary** (§5.7) and the refund policy.
4. 32 gap. `heading` "Your details" (header role), then 12 gap, then:
   - **Name:** `TextField` labelled "Your name".
     - `autoComplete="name"`, `textContentType="name"`, `autoCapitalize="words"`, `returnKeyType="done"`.
     - `maxLength` `BUYER_NAME_MAX` (80). Not prefilled.
     - Errors come from `buyerNameError` ("Enter your name.", "Use 80 characters or fewer.").
     - **Once the order exists** it becomes read-only text: `label` `muted` "Your name", then 8 gap, `body`
       `foreground` value. Changing the name means closing and starting again.
   - 16 gap. **Email** (fixed, never a field):
     - `label` `muted` "Email", 8 gap;
     - the account's email in `body` `foreground` (selectable, wraps anywhere);
     - 4 gap, `bodyS` `muted` "Your tickets are sent here and kept in Tickets.".

     One element, labelled "Email, {email}".
   - 16 gap. **Details notice:** `bodyS` `muted` "Your name and email are shared with the host of this event."
     This is `DETAILS_NOTICE` with "organiser" → "host" (`HOST_DETAILS_NOTICE`, `checkout/words.ts`). A Jest test
     pins it to the shared string with that one word swapped.
5. 24 gap. **Legal line** (`bodyS` `muted`, wrapping row of text and `TextLink`s, as `LegalNote`):
   - paid: "By paying you agree to the **Purchase Terms**. See our **Privacy Policy**. Card details go to Stripe,
     not Sheltüh.";
   - free: "By booking you agree to the **Purchase Terms**. See our **Privacy Policy**.".

   The links open `siteUrl("/purchase-terms")` (new helper `purchaseTermsUrl` in `ui/legal.ts`) and `privacyUrl()`,
   with hint "Opens in your browser" (P2).

**Footer:** §5.8.

**Phases** (`checkout-machine.ts`, a reducer; every transition is Jest-tested):

| Phase | What's shown | Enters by |
| --- | --- | --- |
| `details` | content + footer "Pay A$X" / "Get free tickets" | opening the modal |
| `starting` | the same, button busy "Starting checkout…" / "Booking…"; Close hidden | Pay pressed with a valid name: POST checkout (`paymentUi: "payment_sheet"` unless it's free, Bearer, Idempotency-Key, `trackingCode`, 60 s timeout), then `GET …/payment`, `initStripe`, `initPaymentSheet` |
| `paying` | Stripe's sheet over the screen | `presentPaymentSheet()` |
| `open` | content (name read-only, server summary) + countdown + footer "Pay A$X" + any notice | the sheet closed without completing (cancelled or failed) |
| `confirming` | outcome: spinner state | the sheet completed |
| outcome | §6.3 | as the table says |

**Close** (header or Android back):
- In `details`: closes, and nothing is announced.
- In `open`: fires `POST …/cancel` (not awaited), closes, and the event page announces "Checkout closed. You haven't
  been charged."
  - If the cancel answers that the order is complete (paid while closing), a native alert says "Your payment went
    through", "Your tickets are in Tickets." with "View tickets" / "OK".
- In `confirming` or `processing`: closes **without** cancelling. The webhook still issues the tickets, and they
  appear in Tickets.

**Foreground** (`AppState` `active`) in `open`: re-read `…/payment`. If the answer isn't `open`, go to its outcome.

**Countdown at zero:**
- In `open`: re-read `…/payment` 1 s after the deadline (as the web), then show `time_up`, or `unconfirmed`, or
  `confirming` on `processing`.
- In `paying`: the sheet can't be dismissed by the app (unverified, plan §9). The server's cancel makes Stripe's
  confirm fail. The failure returns to `open`, the re-read gives `time_up`, and that outcome replaces it.

### 6.3 Outcomes: copy and behaviour

Focus moves to the outcome's title (or the notice) with `focusOn`, then the body is said with `announceQueued`.
Shared strings come from `lib/checkout-pay.ts` and are named below.

| Outcome | Where | Title | Body | Actions | Then |
| --- | --- | --- | --- | --- | --- |
| **Completed, confirming** | outcome, spinner | "Confirming your payment…" | "This usually takes a few seconds." | none (Close stays) | Poll `GET /orders/by-session/{id}` every 2 s, 12 times. A network failure doesn't use up a try; after 3 failures in a row, show offline (below). After 12, read `…/payment` once: `processing` → Processing |
| **Done** (order `paid`) | outcome | "You're going" (P4) | "{n} tickets for {eventTitle}. We've emailed them to {email} too." ("1 ticket" singular; n counts people) | pair: `signal` "View in Tickets", `outline` "Done" | Under the actions, 32 gap: `label` `muted` "Order {reference}", then a row per ticket (`itemTitle` type name with group, `metaM` `muted` "Ticket {i} of {n}"). Writes the cache. **View in Tickets** dismisses the modal, switches to Me, and pushes Tickets, then the ticket (store set). **Done** dismisses to the event page |
| **Processing** (`delayed`, or polls ran out) | outcome | "Your payment is processing" | "We'll email your tickets once it clears, and they'll show in Tickets. You won't be charged twice." | `solid` "Done" | Polling resumes once on the next foreground |
| **Cancelled** (sheet dismissed) | `open`, footer notice | | `body` `muted` with `alert` 20: "Payment not completed. You haven't been charged." | footer "Pay A$X" again | Polite announcement. Focus goes to the notice. Same PaymentIntent |
| **Failed** (declined, 3DS failed, any `StripeError` other than cancelled) | `open`, footer notice, role alert | | Stripe's `localizedMessage` (e.g. "Your card was declined."), then " You haven't been charged." | footer "Pay A$X" again | Focus goes to the notice. Pay again reuses the PaymentIntent. With no message from Stripe: "Payment didn't go through. You haven't been charged." |
| **Time up** (`closed` `time_up`, or countdown zero) | outcome | `CHECKOUT_TIME_UP_TITLE` "Time's up" | `checkoutTimeUpBody(false)` "Your order wasn't placed and you haven't been charged." | `solid` "Start again" | Dismisses to the event page with the selection kept and focus on Checkout. `COUNTDOWN_TIME_UP_ANNOUNCEMENT` is the countdown's announcement |
| **Unconfirmed** | outcome | `CHECKOUT_UNCONFIRMED_TITLE` "We couldn't confirm your payment" | "Check Tickets and your email before trying again." (app wording of `CHECKOUT_UNCONFIRMED_BODY`; never "you haven't been charged") | pair: `solid` "View tickets", `outline` "Back to the event" | Re-read `…/payment` every 10 s, 3 times (as the web). `processing` → Confirming |
| **Sold out** | outcome | "These tickets have just sold out" | `checkoutSoldOutBody(false)` "Someone else booked the last ones while this checkout was open. You haven't been charged." | `solid` `checkoutSoldOutLabel(false)` "Back to the event" | |
| **Unavailable** (`closed` `unavailable`) | outcome | "This checkout has closed" | `CHECKOUT_UNAVAILABLE_BODY` "This event isn't taking bookings right now. You haven't been charged." | `solid` "Back to the event" | |
| **Closed, other** (`ended` or none) | outcome | "This checkout has closed" | `checkoutClosedBody(false)` | `solid` "Back to the event" | |
| **Couldn't reserve** (order `oversold_refund_required`) | outcome | "We couldn't reserve your tickets" | "{eventTitle} sold out or stopped taking bookings before your payment was confirmed. You're being refunded in full. No tickets were issued." | `solid` "Back to the event" | |
| **Order failed** (order `failed`, or unreadable) | outcome | "Something went wrong" | "This order couldn't be completed. If you were charged, you'll be refunded in full." | `solid` "Back to the event" | |
| **Not found** (404 on poll) | outcome | "We couldn't find that order" | "If you were charged, check Tickets and your email." | `solid` "View tickets" | The ticket email is the receipt: the PaymentIntent has no `receipt_email` |
| **Card payments off** (503 on POST or `…/payment`) | outcome | "Card payments aren't available right now" | "You haven't been charged. Try again later." | `solid` "Back to the event" | |
| **Paying in the app switched off** (503 with `fieldErrors.paymentUi`), or a build without Stripe's module | outcome | "You can't pay in the app yet" / "Card payments aren't available" | says the buyer hasn't been charged | pair: `solid` "Buy on the website", `outline` "Back to the event" | The browser opens only on the press |
| **Stock refused at POST** (400 `fieldErrors` on `lineItems`, e.g. "Only 2 left") | `details`, footer notice, role alert | | the server's message (joined), then " Change your tickets and try again." | `outline` "Change tickets" above Pay (closes to the panel) | The name is kept |
| **Name refused** (400 `fieldErrors.buyerName`) | the field's error | | the server's message | | focus goes to the field |
| **Offline** (before an order, or on `…/payment`) | footer notice, role alert | | "You're offline. Check your connection, then try again. You haven't been charged." | Pay again | |
| **Offline while confirming** | outcome, under the body | | `bodyS` `muted` "You're offline. We'll keep checking when you're back." + `outline` "Try again" | | Paid orders still get tickets: the webhook doesn't need the phone |
| **429** (`client_rate_limited`, or `…/payment` 429) | footer notice, role alert | | "Too many tries. Wait a minute, then try again. You haven't been charged." | Pay again | While confirming, a 429 waits 10 s and carries on silently |
| **`checkout_other_client` / `checkout_expired`** (409) | none | | | | Start a new attempt (new key) once, silently. A second refusal shows the generic notice |
| **Other error** | footer notice, role alert | | "Couldn't start checkout. Try again. You haven't been charged." | Pay again | |

### 6.4 Free orders

The checkout screen is the same, with these differences:
- the footer reads "Get free tickets";
- there's no countdown and no sheet;
- the legal line is the free one;
- the summary's lines read "Free" and the total reads "A$0.00" with "No booking fee." under it. (The total keeps the
  figure so the column lines up; the panel's button says "Free".)

Flow:
1. "Get free tickets" (busy "Booking…") sends the POST with Bearer.
2. A 201 answer: take `session_id` from `url`, checked strictly against `^ord_[0-9a-f]{32}$`. Anything else is
   "Something went wrong".
3. One `GET /orders/by-session/{id}` (Bearer), then **Done**.
4. A 202 `confirmation_sent` (an unconfirmed email slipped past §5.6) shows the outcome "Check your inbox", "We sent a
   link to {email}. Press Confirm in the email within {n} hours. Tickets aren't held until you confirm.", `solid`
   "Done".

The 4-free cap is enforced by the stepper (§5.2). A server 400 for the cap is shown as "Stock refused".

### 6.5 Waitlist

See §5.4. The panel's only orange button is "Join waitlist". After a join, the panel has no orange button.

### 6.6 Me (`(fan)/(tabs)/me.tsx`)

Fan §6.7, plus a **"Tickets" `MenuRow`**, first in the rows, shown when signed in or offline with a stored session.
It's hidden signed out (hidden, not dead).
- Title "Tickets".
- Detail "{n} upcoming", from the last list read or the cache; "None upcoming" at 0; omitted when not known yet.
- It pushes `/tickets`.

Sign-out (and an account change) wipes `tickets-cache.ts` and clears `tickets-store` and `checkout-store` in the same
wipe as the door's `alsoWipe` (plan increment 5, `AuthProvider.tsx`).

### 6.7 Tickets list (`(fan)/tickets/index.tsx` → `mobile/src/fan/tickets/TicketsScreen.tsx`)

- FanHeader (Back). 24 top, h1 `title` "Tickets" (header role).
- A `FlatList` of `GET /me/tickets` pages (`nextCursor`, infinite scroll; footer as Scene's, its loading label
  "Loading more tickets"). There's no paging footer while the saved copy is shown.
- **Sections:** `heading` "Upcoming" with `metaM` `muted` "{counts.upcoming}" 8 to its right. It's a header labelled
  "Upcoming, 3". Then `TicketRow`s, then 32 gap and "Past" the same way (hidden when 0).
- **Pull to refresh.** It's also read again when the screen comes into focus more than 30 s after the last read (the
  web's `REFRESH_AFTER_MS`).
- **One status announcement per load** (polite): "Your tickets: 3 upcoming, 2 past." or "No tickets yet.". A read
  that changes nothing isn't said again.
- **No email gate in the app** (§5.6): the API decides, and its 403 shows the confirm state.

| State | Content |
| --- | --- |
| Loading, no cache | three placeholder rows (80 box + bars, static), container label "Loading your tickets", busy |
| Loading, cache | the cached list at once, then revalidate silently |
| Empty | fan §6.8's state layout: `heading` "No tickets yet", `body` `muted` "Tickets you get in the app or on sheltuh.com.au show up here.", `solid` hug-start "Browse Scene" (switches to the Scene tab) |
| Offline or failed, with cache | the cached list, with a notice row at the top: `recent` 20 + `bodyS` `muted` and a 48pt "Try again" text button (`textActionLook`). The notice is polite on Android and said once on iOS. It starts **"Offline."** when the stored session can't be refreshed (nothing was asked), or **"Couldn't reach Sheltüh."** when a read failed: "Couldn't reach Sheltüh. Showing tickets saved on this phone, updated {Sat 14 Nov, 7:41 pm}." |
| Offline or failed, no cache | `StateMessage alert` "Couldn't load your tickets", body the error message (`OFFLINE_MESSAGE` offline), action "Try again" |
| 403 (unconfirmed) | `ConfirmEmailState purpose="to see your tickets"` |
| 401 confirmed signed out | back to Me, which shows its signed-out state |

While the session is offline, "Try again" reads the session again first.

### 6.8 Ticket (`(fan)/tickets/view.tsx` → `mobile/src/fan/tickets/TicketScreen.tsx`)

It reads the chosen item from `tickets-store`:
- an order: `GET /orders/by-session/{orderId}` with Bearer;
- a received ticket: `GET /me/received-tickets/{transferId}`.

It shows the cache at once when there is one, then revalidates.

FanHeader (Back) has no actions: the codes are private, so there's no Share. Content in the column, 8 top:
1. **Event:**
   - when (`metaM`, `factColor`, `formatEventWhen` with the zone label);
   - 4 gap, title `title` 28/34 (header role, as entered, never truncated);
   - 4 gap, venue and suburb (`metaM` `muted`);
   - "Last entry {time}" (`metaM` `muted`) when sent;
   - `ticketNote` (`bodyS` `foreground`) when sent, 8 above.
2. **Unlisted** (`eventListed: false`): in place of item 1's date and venue, `bodyS` `foreground` "This event is no
   longer listed. Contact support@sheltuh.com.au if you have questions." The address is a link to `mailto:`, which
   opens the mail app, not a browser. The sentence is selectable. If no mail app can open it, `bodyS` `muted` (role
   alert, said) under it: "No mail app on this phone. Press and hold the address to copy it."
3. 24 gap. **Pager**, when there's more than one ticket:
   - a row, `minHeight` 48: `chevronLeft` button ("Previous ticket"), then `label` `foreground` "Ticket 2 of 4"
     (centred, `flex: 1`, tabular), then `chevronRight` button ("Next ticket"), both 48 × 48;
   - at the ends, the button's glyph is `disabled` with `accessibilityState.disabled`, still focusable;
   - the passes are a horizontal `FlatList` with `pagingEnabled`, one pass per page. The pager line follows the
     scroll as it moves;
   - **only the pass in view is exposed to screen readers**; the others are hidden (`accessibilityElementsHidden`,
     `no-hide-descendants`), so the pager is the way between them;
   - a swipe and the buttons move together, so the buttons are the non-drag alternative (WCAG 2.5.7).
4. 16 gap. **`TicketPass`** (§5.10).
5. 16 gap. `bodyS` `muted`, centred: "Show this at the door. Your screen stays on while it's open."
6. 32 gap. **Order:**
   - `label` `muted` "Order {reference}";
   - `metaM` `muted` "{formatAud(totalCents)} paid" ("Free" for 0);
   - the refund line (`refundTermsLine`) in `bodyS` `muted` when sent.

   For a received ticket: "From {fromName}" and the transfer's reference.
7. 24 gap. **`MenuRow` "Event page"** → `/events/{slug}` (only when listed).

**Keep-awake:** `useKeepAwake("ticket")` (expo-keep-awake) while the screen is focused and a QR is showing. It's
released on blur and on the states without a QR.

| State | Content |
| --- | --- |
| Loading, no cache | a `surface` box, column width at most 360 × 360, radius 16, + two bars; label "Loading your ticket", busy |
| Ready | as above, "Ready to scan" per pass |
| Pending (order still `pending`) | `StateMessage` "Your tickets are on their way", "We're still confirming your payment. Try again in a moment.", "Try again" |
| Checked in | that pass's stamp (§5.10); the pager says "Ticket 2 of 4, checked in" |
| Offline or failed, with cache | the notice row of 6.7 at the top, with the same lead ("Offline." or "Couldn't reach Sheltüh."): "Couldn't reach Sheltüh. Showing your ticket saved on this phone, updated {time}. Check-in status may be out of date."; the passes are drawn from the cache and keep-awake still runs |
| Offline or failed, no cache | `StateMessage alert` "Couldn't load your ticket", body the message, "Try again" |
| Refunded (`refundReason: "refunded"`) | no pass: `heading` "This order has been refunded", `body` `muted` "Your payment for {eventTitle} was refunded, so these tickets are no longer valid." The cache entry is dropped |
| Oversold | `heading` "We couldn't reserve your tickets", body as §6.3 |
| Received, void | `heading` "This ticket no longer works", `body` `muted` "The order it came from was refunded, or it was sent on." |
| No codes (paid but `tickets` empty, all sent away) | `heading` "These tickets were sent on", `body` `muted` "They're now in the other person's account." |
| 404 | `StateMessage` "We couldn't find this ticket", "Back to Tickets" |

## 7. Accessibility (WCAG 2.2 AA)

### 7.1 Stepper announcements

Use `AccessibilityInfo.announceForAccessibility`, which iOS speaks even when the text repeats. The words are the web
selector's (`components/TicketSelector.tsx`), so a screen-reader user hears the same thing on both. The spoken total
is `totalWords`: `formatAud`, as the web says it ("A$50", not "A$50.00"). The button and fee line show
`formatAudExact`; only the spoken words use `formatAud`.

| Change | Said |
| --- | --- |
| One type in the order | "{name}: {count}. Total A$51.88 incl. booking fees." (free: "Total: Free."; the same words when the host pays the fee: "Total A$50 incl. booking fees.") |
| Several types | "Added 1 {name}. Your order: Early × 1, Group of 4 × 1 group. Total A$X incl. booking fees." ("Removed 1 …") |
| Back to nothing | "{name}: 0. No tickets chosen." |
| Reached a cap with this press | the change's words + " " + the reason |
| Pressed at a cap | "{name}: {count}. {reason}" |
| Clamped on reload | "{name}: now {count}. {reason}" |

A group's count is said as "1 group" / "2 groups" (`quantityWords`).

### 7.2 Focus after outcomes

| Event | Focus to | Also said |
| --- | --- | --- |
| Checkout modal opens | h1 "Checkout" | |
| Sheet cancelled or failed | the footer notice | (the notice) |
| Total changed | the notice | "The total is now A$52.40." |
| Any outcome (§6.3) | its title | its body (`announceQueued`) |
| Field error | the name field | the error |
| Modal closed or "Start again" | the event panel's button | "Checkout closed. You haven't been charged." when an order was cancelled |
| Sign-in returned (`buy`) | the event panel's button | "Signed in. Your tickets are still chosen." |
| Checkout pressed with nothing chosen | the first on-sale row's + | "Choose a ticket first." |
| Chevron pressed (expand or collapse) | stays on the chevron (put back after it moves) | its `expanded` state |
| Waitlist joined, panel expanded | the title ("You're on the waitlist" / "You're already on the waitlist") | the email line ("We'll email {maskedEmail} if tickets come up.") |
| Waitlist joined, panel collapsed | "Leave the waitlist" | "{title}. {email line}" |
| Waitlist "Check your inbox" | the title | its line ("We sent a link to {email}. Press Confirm in the email within {n} hours.") |
| Waitlist closed (409) | the message | nothing: it says it all |
| Waitlist left | "Join waitlist" | "You've left the waitlist." |
| Waitlist status read | doesn't move | nothing |
| Pager moved | stays on the button | "Ticket 3 of 4" (", checked in" when it is): a polite live region on Android, announced on iOS |

Only what the focused element doesn't say is announced, so nothing is read twice.

### 7.3 Other requirements

- **Large text** (`fontScale >= 1.35`):
  - panel rows and the order summary's lines stack;
  - the total row wraps;
  - the footer flows into the content;
  - outcome pairs stack full width;
  - the QR and the stepper's cells stay their size;
  - nothing truncates except list titles (2 → 4 lines).

  `display` and `title` are capped at 1.6, the stepper count at 2.0.
- **Targets:** at least 48 × 48 everywhere. The stepper cells are 48. The pager buttons and Close are 48.
- **Timing (WCAG 2.2.1):** the pay window is a server-enforced real-time limit (exempt as essential to the hold). It
  is shown in full from the start, warned of at 5:00 and 1:00, and "Start again" keeps the selection.
- **Colour is never the only signal:**
  - the urgent countdown adds an icon and weight;
  - limits add the `disabled` glyph and words;
  - "Checked in" is words and a stamp;
  - sold out is a "Sold out" tag.
- **Name field:** label "Your name" (not a placeholder). The error is part of the field's accessible name (`TextField`
  already does this).
- **Reduce Transparency, Bold Text and Dark Mode:** nothing relies on them.
- **The QR:** role image, labelled "QR code for ticket {code}" (", checked in" once it is). The backup code is
  selectable text after it, so a door can type it.

## 8. Motion

| What | How | Reduced motion |
| --- | --- | --- |
| Stepper count, panel total, button label | instant | same |
| Checkout modal | fullScreenModal, platform default | `animation: "none"` |
| PaymentSheet | Stripe's own (not ours to change) | Stripe follows the system setting |
| Outcome replacing content | instant swap, except "You’re in." (01 B, owner's pick 31 Dec 2026): a 48 signal-orange dot motif above the heading fades in (0–150 ms), its dots join once (150–550 ms, ease-settle); "You’re in." rises 16 and fades in from 200 ms, the event's lines from 300 ms (600 ms each, ease-settle). The move to Share stays at 1,800 ms; a tap still skips | dots shown joined; the words fade in, 100 ms. With a screen reader the words are there at once |
| Countdown | text changes each second; urgent switch instant | same |
| Confirming spinner | `ActivityIndicator` | still shown: it's the only progress cue, and it carries `busy` |
| Ticket pager | `FlatList` paging (`scrollToIndex` animated) | `animated: false` |
| Checked-in stamp (07 D) | as the plate draws it checked in (opened, or learning of it while open): the stamp fades in, 150 ms, carrying the two dots in ink, which join from 100 ms over 400 ms (ease-settle); the QR dims to 15% over 150 ms. The words are readable at 150 ms | dots joined; stamp and dimming fade, 100 ms |
| Notices | instant | same |

Nothing pulses, loops or shimmers. There's no confetti on Done.

The ticket's white plate carries the brand's two dots (a 32 motif, signal orange) centred at its top as its framing mark (S3 B); "Ready to scan" sits under them without the small dots it had beside it.

## 9. Dependencies, out of scope, proposals

**Shared lib** (through `mobile/shared-modules.json`; most are already in `mobile/src/shared/index.ts`):
- `lib/fees` (`calculateOrderSummary`, `sumOrderSummaries`);
- `lib/pricing` (`formatTicketHeadline`, `getTicketBuyerTotalCents`);
- `lib/ticket-limits`;
- `lib/ticket-groups`;
- `lib/checkout-window`, `lib/checkout-countdown`, `lib/checkout-pay`;
- `lib/buyer-details`;
- `lib/refund-policy`;
- `lib/ticket-qr`, `lib/ticket-code`;
- `lib/seating/format` (`formatSeatLine`, `speakSeatLine`).

**Still to add to `mobile/src/shared/index.ts`:**
- `formatAudExact` and `formatEventWhen` (`lib/format`);
- `assignPoster` (`lib/live/assign-poster`);
- the new `stepperLimit` (§5.2).

**App plumbing:**
- `@stripe/stripe-react-native` (plan increment 3; owner approval of the native module, D4);
- `AuthProvider` `emailConfirmed` (§5.6; built);
- `MemberReason` `buy` / `waitlist` and pending kind `waitlist`;
- `FanHeader` `leading: "close"`;
- `Icon` `minus` / `plus`;
- `ui/legal.ts` `purchaseTermsUrl`;
- `expo-keep-awake` and `react-native-svg` (both installed).

**API:** plan §3 only, with no other change. The app reads `orderId` from the paid POST's 201, `paymentSheet` from
`…/payment`, `GET /me/tickets`, `GET /orders/by-session/{id}` (Bearer), `GET /me/received-tickets/{id}`, and the
waitlist `status` / join / leave.

**Plan corrections** (the manager should decide on these):
1. **D1 needs a *confirmed* email, not just a sign-in.**
   - A free order is 201 only when `caller.emailVerified` (`lib/server/handlers/free-orders.ts:119`); otherwise it's
     a 202 with an emailed link that opens the web.
   - `GET /me/tickets` is 403 for unconfirmed accounts, so a paid app order wouldn't show in Tickets.
   - Waitlist joins send a link.

   §5.6's email gate fixes all three. It needs `emailConfirmed` from `AuthProvider`. Plan §2.5's "immediate 201" is
   true only after that gate.
2. **The ticket screen must not put the order id in route params** (§3). Plan §2.3 says this only for checkout.
3. **The legal links still open a browser** (P2), and so does Checkout while `opensWeb` is true (§0.1). Everything
   else in the purchase path is native.
4. **`DETAILS_NOTICE` says "organiser"**, so the app shows a host-worded copy pinned by a test.
5. **There's no Stripe receipt** (plan §3: no `receipt_email`), so the web's "check your email for a Stripe receipt"
   copy can't be reused. §6.3 says "check Tickets and your email".
6. **The PaymentSheet can't be closed by the app at the deadline** (unverified). §6.2 relies on the server cancel
   failing the confirm.
7. **Stripe's default button label is locale-formatted**, so we set `primaryButtonLabel`.
8. **Android ignores our font in the sheet** unless it's bundled as a resource (unverified).

**Proposals for the manager** (behaviour, not decided here):
1. Preselect 1 for a single on-sale type (P1).
2. Prefetch tickets for upcoming orders starting within 7 days (at most 5 per list load) so they work offline even if
   never opened. Check `GET /orders/by-session/{id}`'s rate limit first.
3. The cancel-on-close alert when the order turned out paid (§6.2).
4. A "Tickets" entry on the event page when the account holds tickets for it (needs a by-event lookup; not built).

**Out of scope** (hidden):
- ticket transfers (sending, accepting, cancelling; an offer in progress is shown read-only);
- wallet passes;
- changing the order email;
- Support Sheltüh;
- the visual seat map and seated checkout (increment 6);
- screen brightness (P6);
- promo codes (none exist);
- guest checkout (D1's alternative).

**Image pipeline:** unchanged. Thumbnails for 80pt rows remain a backend dependency (fan 4.1).

## 10. Figma deviations

| # | Frame | Figma | This spec | Rule | Now |
| --- | --- | --- | --- | --- | --- |
| 1 | B1 (fan §9 row 16) | Stepper, "A$23 + A$2.94 fee · ends Fri", "Get 2 tickets · A$51.88" | Steppers in the panel; all-inclusive price per ticket; "Checkout · A$51.88"; "Includes A$3.76 in booking fees." once | ACL all-inclusive; no sales end in the API | **Mixed**: the Figma's stepper and total-in-button; the law's price wording. Fan §9 row 16's "No stepper" is superseded. No "ends Fri". Plain "Checkout" while interim (§0.1) |
| 2 | (none) | No checkout, outcome or ticket frames | App v5's language carried over (§1) | | **Spec** |
| 3 | A6, A7, F2, G2 | Light sheets (`fanLook.sheet: "light"`) | The PaymentSheet is dark (§2.4) | The plan's dark appearance; one surface for payment | **Spec** by default; P3 is the switch |
| 4 | B1 | Orange price text (`factTone`) | Panel and checkout figures in `foreground`; dates keep `factColor` | Working figures, as the poster spec §1.2 | **Spec** |
