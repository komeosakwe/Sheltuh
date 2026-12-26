# Account deletion: design spec and copy (web and app)

Status: for build (plan steps 5a and 5b). Source: the account-deletion plan (§2.1 data map, §2.3 contract, §2.4 web,
§2.5 app, §6 decisions). Builds on `docs/design/account-dashboard.md` (the account frame, Settings),
`docs/design/app-fan-b1.md` (app tokens, rules, Me), `components/account/DeleteProfile.tsx` (the inline confirm
pattern) and `components/auth/InlineReauth.tsx`. No new colour, type or spacing tokens. Two component additions:
a `danger` variant for the app's `Button` and the shared copy module `lib/account-deletion.ts`.

Values marked **[OWNER]** or **[COUNSEL]** are not decided. They live as named constants (§2.5) and must not ship
as a guess: until set, the build fails a test rather than show a made-up number.

Copy is Australian English, sentence case and uses curly apostrophes (’). `{email}` is the signed-in account's
email; `{host}` is `AccountDeletionState.host.name`; dates are `toLocaleDateString("en-AU", { day: "numeric",
month: "long", year: "numeric", timeZone: "Australia/Melbourne" })`, for example "8 December 2026".

## 1. Principles

1. **Say exactly what happens, before it happens.** The lists of what's deleted and what's kept come first, in plain
   words, from one shared module, so the web page, the app and the privacy policy can't drift apart. No softening,
   no guilt ("We're sad to see you go"), no survey, no "Are you sure you want to lose…" confirmshaming.
2. **Equal weight, honest exits.** Cancel and Delete sit side by side at the same size. Nothing pre-selects the
   destructive answer, and Cancel gets focus first. There's no orange (`signal`) button anywhere in this flow:
   orange means a conversion, and deletion isn't one.
3. **Red only on the act itself.** The Me row, the Settings link and the page heading are plain `foreground`. The
   danger treatment (red stroke and label) is reserved for the button that deletes or requests deletion, plus the
   final confirm. Its meaning is always in the words ("Delete account", "Yes, delete my account") and in the
   sentence before it ("This can't be undone"), never in the colour alone.
4. **One step at a time, in reading order.** First what happens, then "Confirm it's you", then the delete button,
   then the confirm. A later step isn't shown until the earlier one is done: hidden, not dead (B1 rule 6).
5. **Tickets are the thing people fear losing, so the page leads with them.** If there are upcoming tickets, the
   page names the email address they went to before anything else.
6. **Delete profile is not Delete account.** Every place that offers one says what the other does.

## 2. Tokens

No new values. This section lists what's used and the text pairs it depends on.

### 2.1 Colour (web: `app/globals.css`; app: `mobile/src/theme/tokens.ts`)

| Text or mark | On | Ratio | Use |
| --- | --- | --- | --- |
| `--foreground` #000 / Dark #fff | `--background`, `--card` | 21:1 / 21:1, 18.7:1 | headings, body, lists |
| `--muted` #5c5c5c / Dark #a3a3a3 | white / black, Dark `--card` #141414 | 6.69:1 / 8.33:1, 7.33:1 | intros, notes, "Signed in as" |
| `--danger` #b3261e (Light) | white | 6.53:1 | `btn-danger` label and 1.5px stroke, error lines |
| `--danger` #ff6b5e (Dark, app) | #000 / #141414 | 7.51:1 / 6.70:1 | same, and the app's `danger` button |
| `--danger-foreground` #fff (Light) | `--danger` #b3261e | 6.53:1 | `btn-danger` hover and focus-visible fill |
| `--danger-foreground` #000 (Dark, app) | `--danger` #ff6b5e | 7.51:1 | same; the app's pressed `danger` button |

Non-text: the danger button's 1.5px stroke is at least 6.5:1 against its background (WCAG 1.4.11 needs 3:1). Focus
rings stay the global `:focus-visible` (2px `--foreground`, offset 3px), never red and never orange. `--signal` is
not used anywhere in this flow.

### 2.2 Type

**Web** (existing utilities):

| Role | Utility | Size/line | Weight | Case |
| --- | --- | --- | --- | --- |
| Page title (h1) | `heading-page` via `AccountPageHead` | 40/48, -0.01em | 700 | sentence |
| Page intro | `body-m text-muted` (AccountPageHead's line) | 16/24 | 400 | sentence |
| Section heading (h2) | `heading-h4` | 18/24, 20/28 from 768px; -0.01em | 600 | sentence |
| Body, list items | `body-m` | 16/24 | 400 | sentence |
| Notes, hints, errors | `body-s` | 14/20 | 400 | sentence |
| Confirm question | `body-m font-semibold` | 16/24 | 600 | sentence |
| Counts, dates | `mono-m` (tabular figures) | 14/20 | 400 | as written |

**App** (`type` in `tokens.ts`): h1 `title` 28/34; section heads `heading` 20/26 (`accessibilityRole="header"`);
body and list items `body` 16/24; notes and errors `bodyS` 14/20; counts and dates `metaM` 14/20 tabular; the
confirm button label `button` 16/20. Caps as B1 §2.2 (`title` 1.6, everything else uncapped).

### 2.3 Spacing, radius, stroke

- Web: Tailwind 4px steps only. Head to content 32 (`mt-8`); sections 40 apart (`gap-10`); heading to its body 12
  (`gap-3`); list items 8 apart (`gap-2`); paragraphs in a section 12 apart; buttons in a pair 12 apart (`gap-3`).
- App: `space()` steps only. Screen margin 16; h1 to first block 24; sections 32 apart; heading to body 8; list items
  8 apart; field to button 24; button pairs 16 apart.
- Radius 8 on every button and field (`rounded-control` / `radius.control`). No cards around sections on this page:
  sections are separated by space, as a reading page is. The upcoming-tickets block uses `Notice` (left rule, no
  box). Stroke 1.5 (`--stroke-control` / `strokeControl`) on buttons and fields.

### 2.4 Motion tokens

None. Nothing on this page animates (§6).

### 2.5 Owner- and counsel-pending values (`lib/account-deletion.ts`, `lib/retention.ts`)

| Constant | Used in copy as | Status | Plan |
| --- | --- | --- | --- |
| `ORDER_RETENTION_YEARS` | "for {n} years" | **[OWNER] [COUNSEL]** 5 (tax) or 7 (Corporations Act s286) | §6 #1 |
| `HOST_REPLY_DAYS` | "we'll reply within {n} days" (hosts; never a deletion by then) | 30 | §6 #4 |
| `SUPPORT_DELETION_DAYS` | "within {n} days" (can't sign in) | **[OWNER]** suggested the same as hosts | new |
| `CONFIRMATION_EMAIL` | "We've emailed {email} to confirm." shown only when `true` | **[OWNER]** recommended `true` | §6 #7 |
| `ANALYTICS_ERASE_DAYS` | "within {n} days" | **[OWNER]** 7 if the weekly manual erase stands | §6 #8 |
| `BACKUP_DAYS` | "within {n} days" | **[OWNER]** confirm the Supabase plan's backup retention | §2.1 |
| `AUTH_LOG_DAYS` | "for {n} days" | **[OWNER]** depends on the audit-log setting | §6 #9 |
| `USERNAME_HOLD_DAYS` | "for 30 days" | decided (existing hold trigger) | §2.1 |
| `REAUTH_MINUTES` | "10 minutes" | decided unless §6 #6 changes it | §6 #6 |
| `DELETION_LOG_DAYS` | "for 35 days" | decided | §2.1 |
| `REPORT_RETENTION_YEARS` | "2 years" | decided (existing purge) | §2.1 |

The copy also assumes **§6 #2** (withdraw the buyer's name from organisers: yes) and **§6 #3** (tickets stay
valid: yes). If either changes, the lists in §5.1 change with it. **[COUNSEL]** reviews §5.1 and §5.2 in full
before launch.

## 3. Grid and layout

### 3.1 Web (`/account/delete`)

- Inside the account frame (`app/(account)/layout.tsx`, `AccountShell`), with its existing page padding (phones 24
  top and bottom, 16 sides; tablet 24; desktop 56 / 40 / 40 / 48).
- One reading column: `max-w-2xl` (672px), left-aligned in the panel, as `/profile` is. At 320px the column is 288px.
- **Signed out:** `AccountShell` drops the sidebar and the tabs (`noWayRound`, extended to this path), the same as
  `/tickets/accept`. Same column.
- **Buttons:** `w-full` below 640px, `sm:w-auto` from 640px (as `DeleteProfile`). Pairs stack below 640px
  (`flex flex-col gap-3 sm:flex-row`), with the destructive one first in DOM and visual order on every width. On
  phones, a full-width pair keeps both at equal width.
- Breakpoints: 640px (buttons go inline), 768px (h2 steps up), 1024px (the sidebar appears, signed in only).

### 3.2 App (`mobile/src/app/(fan)/delete-account.tsx`)

- `FanHeader` (Back only), then `Screen` (one column, full width minus 16 + 16, at most 560, centred). At 320pt the
  column is 288.
- `KeyboardAvoidingView` and `keyboardShouldPersistTaps="handled"` as the account forms (B1 §3), because of the
  password field.
- Everything scrolls in one `ScrollView`. Nothing is pinned to the bottom: the delete button sits after the lists,
  so it can't be reached without passing what they say.

## 4. Imagery

None. No photos, no `EventArt` poster, no illustration, no dots mark (the brand's `EmptyState` dots signal a pause;
this isn't one). Icons: the app's existing `alert` (20pt) and the web's equivalent inline SVG (20px triangle with a
bar and a dot, `stroke="currentColor"`, 1.5 stroke, `aria-hidden="true"`), only where §5 says.

## 5. Components and copy

### 5.1 Shared copy module (`lib/account-deletion.ts`, no imports)

The web page, the app screen and `app/privacy/page.tsx` all render these arrays as written. Placeholders are filled
from §2.5.

**Engineering note (overrides the wording below where they differ).** A deletion withdraws buyer details only for
orders and waitlist places under the account's **confirmed** email, that exact address. `lib/account-deletion.ts`
words this (`deletedWithAccount(withdrawsBuyerDetails)`, `keptAfterDeletion(withdrawsBuyerDetails)`, from
`AccountDeletionState.withdrawsBuyerDetails`): "orders bought with this account's email", a line that support can
withdraw other addresses, and, for an unconfirmed email, "confirm your email first, or ask support". Never promise
that organisers stop seeing the person on every order.

**`DELETED_ITEMS`**, headed "What's deleted straight away":

1. "Your sign-in: your email, password and any Google or Apple sign-in. You're signed out on every device."
2. "Your Who's Going profile: your name, photo, bio and Instagram."
3. "Your conversations and messages. They're deleted for the other person too."
4. "Your saved events, the hosts you follow and the events you've said you're going to."
5. "Your blocks and waitlist places."
6. "A host application or host page with no events and no payouts set up."

**`KEPT_ITEMS`**, headed "What's kept, and for how long":

1. "Orders for tickets you've bought. They're financial records, so we keep the email address and amounts for
   {ORDER_RETENTION_YEARS} years, for tax, refunds and chargebacks. Your name is removed."
2. "Your tickets still work. The QR codes are in the emails we sent you, so show them at the door as usual."
3. "Organisers stop seeing your name and email in their orders. We can't recall lists they've already downloaded."
4. "Ticket offers you've sent stay open until they're accepted or expire after 30 days."
5. "Your username is held for {USERNAME_HOLD_DAYS} days so no one can take it and pass as you. Then it's released."
6. "Reports you made, or that are about you, without your account attached, until {REPORT_RETENTION_YEARS} years
   after they're resolved."
7. "Unsubscribes from hosts' emails, so they stay honoured."
8. "A record that an account was deleted, with no name or email, for {DELETION_LOG_DAYS} days. We use it to finish
   the job in our analytics within {ANALYTICS_ERASE_DAYS} days and if we ever restore a backup."
9. "Sign-in security logs, which include your email, for {AUTH_LOG_DAYS} days. Backups roll off within
   {BACKUP_DAYS} days."
10. "Stripe keeps its own payment records, under its own privacy policy."

**`HOST_KEPT_ITEM`** (host mode only, appended to the kept list): "Your host page, events and payout account. We
close them for you, and keep orders for your events as financial records."

**`PROFILE_VS_ACCOUNT`** (used on Settings, the delete page and the `DeleteProfile` panel):

- Delete profile: "Removes your Who's Going profile and conversations. Your account, tickets and saves stay."
- Delete account: "Deletes your whole Sheltüh account and signs you out everywhere. Tickets you've bought still
  work from your emails."

### 5.2 Web: `components/account/AccountDeletion.tsx` (new) and `app/(account)/account/delete/page.tsx` (new)

The page file holds only metadata and `<AccountDeletion />`. The component renders its own `AccountPageHead`,
because the title changes with the state (deleted). Metadata: title "Delete your account — Sheltüh", description
"How to delete your Sheltüh account in the app or on the web, what's deleted and what's kept." Indexable (it's the
Google Play deletion URL).

**One polite status region**, always mounted at the end of the component: `<p role="status" className="sr-only">`.
It says "Confirmed. You can delete your account now.", "Deleting your account…", "Request sent.", "Request
cancelled.". Errors use their own `role="alert"` lines (below), never this region.

**Lists (anatomy).** `<h2 className="heading-h4">`, then `<ul className="flex flex-col gap-2 body-m">`. Each `li` is
`relative pl-5`, with a `before:` square marker: `before:absolute before:left-0 before:top-[9px] before:size-1.5
before:bg-foreground` (6×6, centred on the first 24px line). Not `list-disc`: the square matches the brand's dots.
VoiceOver on Safari drops list semantics with `list-none`, so add `role="list"` to the `ul`.

#### State A: signed out (also the Google Play URL)

Head: h1 "Delete your Sheltüh account". Intro: "How to delete your account in the Sheltüh app or on sheltuh.com.au,
and what happens to your information."

Then, 32 below, sections 40 apart:

1. h2 "How to delete it". An `ol` (`list-decimal pl-5 body-m flex flex-col gap-2`, numbers in `--foreground`):
   1. "In the Sheltüh app: sign in, open Me, then the menu (⋯), Account and Delete account."
   2. "On the web: sign in, then go to Settings and choose Delete your account. It brings you back here."
   3. "You'll sign in again to confirm it's you, then confirm the deletion."

   12 below, `<ButtonLink variant="solid" size="lg" href={withNext("/login", "/account/delete")}>` "Sign in".
2. h2 "What's deleted straight away" + `DELETED_ITEMS`.
3. h2 "What's kept, and for how long" + `KEPT_ITEMS`.
4. h2 "Other situations", three `body-m` paragraphs 12 apart:
   - "Run a host page? You can't delete it yourself, because ticket buyers and payouts come first. Sign in and
     request deletion here, and we'll reply within {HOST_REPLY_DAYS} days. Some records of sales must be kept by law."
   - "Can't sign in? Email {SUPPORT_EMAIL} from the address on your account. We'll confirm it's you and delete it
     within {SUPPORT_DELETION_DAYS} days."
   - "Bought tickets without an account? There's no account to delete. Email {SUPPORT_EMAIL} and we'll remove your
     name from the organiser's orders."

   Email addresses are `mailto:` links with `linkClass` (`underline underline-offset-4 hover:decoration-2`).
5. `body-s text-muted`: "More detail is in our " + link "privacy policy" (`/privacy`, `linkClass`) + "."

**Demo mode** (`auth.configured === false`): State A without the Sign in button and the host paragraph's "Sign in
and", with `<DemoNotice>Accounts aren't available in this demo.</DemoNotice>` 32 above the first section.

#### State B: loading

Head as State C. `<LoadingState text="Loading your account…" />` in the column.

#### State C: error (`GET /api/me/account-deletion` failed)

Head: h1 "Delete your account", intro "What's deleted, what's kept, and how to do it." Then
`<Notice tone="danger" role="alert">` "Couldn't load your account. Check your connection, then try again." 12 below,
`Button variant="outline"` "Try again" (busy "Trying again…"). On success, focus moves to the first section's h2
(`tabIndex={-1}`). A 401 goes to State G (signed out by the server), not here.

#### State D: delete mode (`mode: "delete"`)

Head: h1 "Delete your account", intro "What's deleted, what's kept, and how to do it." Then, 32 below, in order:

1. **Signed-in line**, `body-s text-muted`: "Signed in as " + `{email}` (`break-words`).
2. **Upcoming tickets** (only when `upcoming.bought + upcoming.received > 0`): `<Notice tone="info">` (2px
   `--foreground` left rule, 16 in), contents 8 apart:
   - `body-m font-semibold`: "You have tickets for upcoming events"
   - `mono-m`, one line per non-zero count: "Bought: {n} event" / "{n} events"; "Sent to you: {n} event" / "{n}
     events".
   - `body-m`: "They stay valid. Their QR codes were emailed to {email}. Once your account is deleted you can't see
     them in My tickets, so keep those emails."

   Not `role="alert"`: it's read in order with the page. When there are no upcoming tickets, nothing shows here (the
   kept list still says tickets work).
3. h2 "What's deleted straight away" + `DELETED_ITEMS`.
4. h2 "What's kept, and for how long" + `KEPT_ITEMS`, then `body-s text-muted` "More detail is in our privacy
   policy." (link as State A).
5. **Profile instead**, `body-s text-muted`: "Only want to leave Who's Going? " + link "Delete your profile instead"
   (`/account#privacy-title`, `linkClass`) + ". Your account, tickets and saves stay."
6. **The action section**, an h2 whose words depend on the step:
   - `recentSignIn === false`, or after a 403: **State D1**.
   - `recentSignIn === true`: **State D2**.

**State D1, "Confirm it's you".** A `<section aria-labelledby>` holding:

- h2 "Confirm it's you" (`tabIndex={-1}` so focus can be sent to it after a 403).
- `body-m`: "Sign in again to delete your account. You'll then have {REAUTH_MINUTES} minutes."
- After a 403 only, above that line: a `body-s text-danger` line with the 20px alert icon (8 gap, top-aligned):
  "It's been more than {REAUTH_MINUTES} minutes since you confirmed. Sign in again to continue." Focus moves to the
  h2, which has `aria-describedby` pointing at this line (read once, so not also an alert).
- `<InlineReauth expectedAccount={{ userId, email }} onSignedIn={…} />`. Email locked, password, Sign in (busy
  "Signing in…"), the human check, and "Sign in in a new tab" for Google and Apple accounts, all as built.
- 8 below, `body-s`: link "Forgot your password?" (`/forgot-password`, `linkClass`, `inline-flex min-h-11
  items-center`).
- `onSignedIn`: refetch the state. When `recentSignIn` is true, swap to D2, move focus to the Delete account button
  and put "Confirmed. You can delete your account now." in the status region.
- Dependency: `InlineReauth`'s different-account message says "the one that started this draft". It must read
  "You're signed in as a different account. Sign in as {email} to delete this account." here (§7).

**State D2, the delete button.** Same section:

- h2 "Delete your account".
- `body-m`: "This can't be undone. You'll be signed out on every device."
- `Button variant="danger" size="lg" id="delete-account"` "Delete account" (56px tall, red 1.5px stroke and red label;
  hover and focus-visible fill red with `--danger-foreground`, as `btn-danger` already does).
- Click: swap to **D3** in place, focus to Cancel (the `DeleteProfile` pattern, `pendingFocus`).

**State D3, inline confirm.** Replaces the button, same place:

- `<div role="group" aria-labelledby="delete-account-question" aria-describedby="delete-account-consequence">`, gap
  12.
- `<p id="delete-account-question">`: a row, 8 gap, the 20px alert icon (`text-danger`, aria-hidden) and, in `body-m
  font-semibold`, "Delete your Sheltüh account?"
- `<p id="delete-account-consequence" className="body-s">`: "Signed in as {email}. This can't be undone."
- The pair (§3.1): `Button variant="danger" size="lg"` "Yes, delete my account" (busy "Deleting…"); `Button
  variant="outline" size="lg" id="delete-account-cancel"` "Cancel" (busy while deleting, so it keeps focus but does
  nothing).
- Cancel: back to D2, focus to Delete account. Escape while focus is inside the group does the same.
- "Yes, delete my account": `busy`, the status region says "Deleting your account…", then `DELETE /api/me` with
  `{"confirm":"DELETE"}`. Results:

| Response | What shows | Focus |
| --- | --- | --- |
| 204 | `signOutThisDevice`, then State E. The component keeps `deleted` state, so the auth change doesn't swap it to State A. | h1 of State E |
| 401 | State G | State G's h2 |
| 403 `recent_sign_in_required` | D1 with the 10-minute line | D1's h2 |
| 409 `host_account` | Refetch, State F, with the "can't delete it yourself" notice (State F) | State F's h2 |
| 409 `admin_account` | Refetch, State H | State H's h2 |
| 429 | Error line: "Too many tries. Try again in {m} minutes." when `Retry-After` is present (rounded up), otherwise "Too many tries. Wait an hour, then try again." | stays on Yes, delete |
| 503 `try_again` | Error line: "Your account was busy with something else, so nothing was deleted. Try again in a few seconds." | stays |
| 503 `account_deletion_unavailable` | Error line: "You can't delete your account here yet, so nothing was deleted. To have it deleted, email {SUPPORT_EMAIL}." | stays |
| Any other 5xx | Whether the account is gone is checked: gone is State E. Otherwise: "Something went wrong, so we can't tell whether your account was deleted. Reload this page to check, or email {SUPPORT_EMAIL}." | stays |
| 400 | Error line: "Couldn't delete your account. Nothing was deleted. Try again." | stays |
| Network failure or timeout | Error line: "Couldn't reach Sheltüh, so we can't tell whether your account was deleted. Check your connection, then try again." | stays |

  Error line: `<p id="delete-account-error" role="alert">`, `body-s text-danger`, the 20px alert icon before it (8
  gap), 12 under the pair. "Yes, delete my account" gets `aria-describedby="delete-account-consequence
  delete-account-error"` while the error shows. The error clears on Cancel or the next try.

#### State E: deleted

- Head: h1 "Your account is deleted" (`AccountPageHead` with `titleRef`, focused on arrival), no intro.
- 32 below, `body-m`, paragraphs 12 apart:
  - "We've deleted your Sheltüh account and signed you out."
  - "Tickets you've bought still work. Use the QR codes in your emails."
  - Only when `CONFIRMATION_EMAIL`: "We've emailed {email} to confirm." (`{email}` held in component state from before
    the sign-out.)
- 24 below, `ButtonLink variant="solid" size="lg" href="/"` "Back to Sheltüh".
- The shell shows no sidebar or tabs now (signed out on this path).

#### State F: host mode (`mode: "host"`)

Head as State D. Then:

1. Signed-in line (as State D).
2. After a 409 `host_account` only: `<Notice tone="info">` "This account has a host page, so you can't delete it
   yourself. Request deletion below."
3. Upcoming tickets block (as D), when any.
4. h2 "Your host page: {host}", `body-m`, 12 apart:
   - "Because you host on Sheltüh, you can't delete your account yourself. That way ticket buyers, refunds and
     payouts are looked after first."
   - "We'll reply to {email} within {HOST_REPLY_DAYS} days of your request about closing {host} and your account.
     Some records of sales must be kept by law. If you have upcoming events with tickets sold, we'll ask you about
     them first."
5. h2 "What's deleted straight away" + `DELETED_ITEMS` minus item 6, with the heading changed to "What goes when your account is closed".
6. h2 "What's kept, and for how long" + `KEPT_ITEMS` + `HOST_KEPT_ITEM`.
7. Profile-instead line (as D).
8. Action, by `host.requestedAt`:
   - **Not requested:** `body-m` "You can cancel the request until we start." then `Button variant="danger"
     size="lg"` "Request deletion" (busy "Sending…"). No confirm step: it's reversible. Success: the status region
     says "Request sent.", the section becomes "Requested", focus to its notice.
   - **Requested:** `<Notice tone="info">` with `tabIndex={-1}`: `body-m font-semibold` "Deletion requested on
     {requestedAt date}", then `body-m` "We'll reply by {requestedAt + HOST_REPLY_DAYS date}. Until then your
     account and host page work as normal." 12 below, `Button variant="outline" size="lg"` "Cancel request" (busy
     "Cancelling…"). Success: the status region says "Request cancelled.", back to "Not requested", focus to Request
     deletion.
   - Errors (same `role="alert"` line pattern): 409 `delete_instead` refetches into State D with a Notice "Your
     account no longer has a host page, so you can delete it yourself."; 429 as State D; other failures "Couldn't send
     your request. Try again." / "Couldn't cancel your request. Try again."

#### State G: signed out by the server (401 on GET or DELETE)

Head as State D. h2 "Sign in again" (`tabIndex={-1}`), `body-m` "You've been signed out. Sign in again to delete your
account.", then `InlineReauth` locked to the account (as D1). On success, refetch.

#### State H: admin mode (`mode: "admin"`)

Head as State D. h2 "Admin account", `body-m`: "Admin accounts can't be deleted here. Email {SUPPORT_EMAIL} and we'll
remove your admin access, then delete the account." The lists follow, for reference. No button.

### 5.3 Web: `components/account/AccountContent.tsx` (Settings)

- Remove the closing `label-tag` paragraph ("To delete your account, contact…").
- Add a card at the end of the right column: `<section className={settingsCardClass}
  aria-labelledby="delete-account-title">`, h2 (`cardHeadingClass`) "Delete account", `body-s text-muted` with the
  `PROFILE_VS_ACCOUNT` delete-account line, then `<Link href="/account/delete">` "Delete your account" in
  `linkClass` with `inline-flex min-h-11 items-center self-start`. Plain `--foreground`, not red: it opens a page.
- `DeleteProfile.tsx`, panel text (copy only): keep "Removes your display name, bio, Instagram and photo, takes you
  off every Who's Going list and deletes your conversations for both sides. Your tickets and account stay." and add,
  8 below, `text-sm`: "To delete your whole account instead, go to " + link "Delete your account" (`/account/delete`,
  `linkClass`) + "."

### 5.4 Web: `components/account/AccountShell.tsx`

`noWayRound` is also true for `pathname === "/account/delete"` when not signed in. No other change.

### 5.5 App: `Button` `danger` variant (`mobile/src/ui/Button.tsx`)

`variant?: "signal" | "solid" | "outline" | "danger"`.

| State | Fill | Stroke | Label |
| --- | --- | --- | --- |
| Rest | transparent | 1.5 `palette.danger` | `palette.danger` |
| Pressed | `palette.danger` (replaces the 0.8 opacity) | 1.5 `palette.danger` | `palette.dangerForeground` |
| Busy | transparent | 1.5 `palette.danger` | `busyLabel`, `ActivityIndicator` in `palette.danger` |
| Keyboard focus | as B1 §5: 2pt `foreground` ring offset 2 | | |

Never used for anything but deleting or requesting deletion.

### 5.6 App: `mobile/src/app/(fan)/delete-account.tsx` (new)

`FanHeader` (Back). h1 `title` "Delete account" (header role) in every state except deleted. Sections use `heading`
(header role). Lists: a `View` with `accessibilityRole="list"`, items 8 apart, each a row: a 6×6 `foreground` square
(`marginTop` 9, centred on the first 24pt line), 12 gap, `body` text (`flex: 1`). The square is hidden from screen
readers.

**Signed out.** `body` `muted` "Sign in to delete your Sheltüh account. Here's what happens when you do." 24 gap,
`Button solid` full width "Sign in" (→ `/account/sign-in` with `returnTo` `/delete-account`). 32 gap, the two lists
(§5.1). 32 gap, `bodyS` `muted` "Can't sign in?" and a `TextLink` "Email {SUPPORT_EMAIL}" (opens `mailto:`).

**Loading.** Two static placeholder bars (`surface`, radius 8: 20 × 60%, 16 × 90%), container `accessibilityLabel`
"Loading your account", `busy`.

**Error.** `StateMessage alert` "Couldn't load your account", body the error's message (`OFFLINE_MESSAGE` offline),
action "Try again".

**How this account confirms it's you** (Social sign-in, 9 Dec). An account made with Google or Apple has no
password, so a password-only step would trap it. The method comes from the signed-in state's `providers`
(`app_metadata.providers`, display only; native social sign-in plan, increment B) and what this phone offers
(`useOfferedProviders()`, `docs/design/app-fan-b1.md` §5.10a). The first row that fits applies:

| # | Account has | Phone | Method |
| --- | --- | --- | --- |
| 1 | `apple` (with or without others) | iOS, Apple offered | **Apple path**: no "Confirm it's you" step. Apple's sheet is the final confirmation (step 6A). Only this path revokes Apple's token (plan D6), so it wins even when the account also has a password or Google |
| 2 | `google` and/or `email` | any, Google offered when `google` | **Step 5**, with Continue with Google when the account has `google`, and the password field when it has `email` (a password). Both: Google first, then "or", then the password |
| 3 | none of the above usable here (Apple only on Android; Google only with Google not offered) | any | **Step 5N**: no method on this phone |

Accounts with `email` only (every account today) see exactly the password step below, unchanged.

**Delete mode**, top to bottom:

1. `label` `muted` "Signed in as", 4 gap, `{email}` in `body` (selectable, wraps).
2. Upcoming tickets, when any: a block with a 2pt `foreground` left border, `paddingLeft` 16, rows 8 apart:
   `itemTitle` "You have tickets for upcoming events"; `metaM` lines as web; `body` "They stay valid. Their QR codes
   were emailed to {email}. Once your account is deleted you can't see them in the app, so keep those emails."
3. "What's deleted straight away" + list. 4. "What's kept, and for how long" + list, then `TextLink` "Privacy policy"
   (opens the site page, hint "Opens in your browser").
5. "Confirm it's you" (rows 2 and 3 of the table, when `!recentSignIn` or after a 403):
   - **Password only** (unchanged):
     - `body` "Enter your password to delete your account. You'll then have {REAUTH_MINUTES} minutes."
     - After a 403, above it: `alert` 20 + `bodyS` `danger` "It's been more than {REAUTH_MINUTES} minutes since you
       confirmed. Enter your password again."
     - 16 gap. `TextField` "Password": `secureTextEntry`, `textContentType="password"`,
       `autoComplete="current-password"`, return key "go" (submits).
     - 8 gap. `TextLink` "Forgot password?" (see the Alert below).
     - The error line (`bodyS` `danger`, role alert), then `Button solid` full width "Confirm", busy "Checking…".
     - Errors (set on the field via `formError`, announced): empty "Enter your password"; wrong "That password isn't
       right. Try again, or reset it."; a different account "That's a different account. Use the password for
       {email}."; Supabase 429 "Too many tries. Wait a few minutes, then try again."; offline "You're offline.
       Connect, then try again."
   - **With Google** (Social sign-in, 9 Dec):
     - `body`, Google only: "Sign in with Google again to delete your account. You'll then have {REAUTH_MINUTES}
       minutes." Google and a password: "Sign in with Google or your password to delete your account. You'll then
       have {REAUTH_MINUTES} minutes."
     - After a 403, above it: `alert` 20 + `bodyS` `danger` "It's been more than {REAUTH_MINUTES} minutes since you
       confirmed. Confirm it's you again."
     - 16 gap. **Continue with Google**: the app's `GoogleButton` (app-fan-b1 §5.10a) on this dark screen (fill
       #131314, 1pt stroke #8e918f, title #e3e3e3, G 24 in a 46 slot, Instrument Sans Medium 20/24), full width, 48
       (56 at large text). Label "Continue with Google". No Apple button here; Apple has its own path.
     - Under it, the same status and error slots as §5.10a, 12 above each when filled. Status: "Opening Google…",
       then "Checking…" during the exchange. `bodyS` `muted` with a small spinner, polite.
     - With a password too: 24 gap, the "or" divider (app-fan-b1 §5.10a), 24 gap, then the password field,
       Forgot password?, its error line and `Button solid` "Confirm", exactly as above.
     - Google's sign-in runs in a **throwaway, non-persisting session** (plan D6). The app's own session is never
       replaced, even if the person picks another Google account.
     - **Cancelled** (Google's chooser or iOS's google.com alert closed): silent. No error, nothing announced, focus
       back on Continue with Google.
     - **Errors** (`bodyS` `danger`, role alert, announced, under the Google button; focus stays on it):
       - another Google account: "That's a different Google account. Choose the one for {email}." The throwaway
         session is signed out; the app's session is untouched.
       - offline: "You're offline. Connect, then try again."
       - 429: "Too many tries. Wait a few minutes, then try again."
       - Play services missing (Android): "Google sign-in needs Google Play services. Update it, or use your
         password." Google only: "…Update it, then try again."
       - anything else: "Couldn't confirm with Google. Try again."
   - Success (either method): the section swaps to step 6; `focusOn(deleteButtonRef, () => announceQueued("Confirmed.
     You can delete your account now."))`. The password state is cleared. After a Google confirmation, step 6's
     DELETE goes with the throwaway session's token (it passes the recency check). The throwaway session is signed
     out if the person leaves the screen or the deletion doesn't happen.
   - **"Forgot password?"** (password variants only) opens `Alert.alert("Reset your password?", "We'll sign you out
     on this phone and email you a code. Once you've set a new password, sign in and come back to Me, then Delete
     account.", [{ text: "Cancel", style: "cancel" }, { text: "Sign out and reset" }])`. The second signs out
     (local, with the door's `alsoWipe`) and pushes `/account/reset-password`. This is a behaviour proposal (§7):
     the reset screen today closes itself for a signed-in user.
5N. **"Confirm it's you", no method on this phone** (row 3; Social sign-in, 9 Dec):
   - `body`, Apple only on Android: "Your account uses Sign in with Apple, which isn't available on Android. Delete it
     on an iPhone or at sheltuh.com.au, or set a password first." Any other case: "This phone can't confirm it's you
     for this account. Delete it at sheltuh.com.au, or set a password first."
   - 16 gap. `TextLink` "Delete at sheltuh.com.au" (opens `/account/delete`, hint "Opens in your browser"). 8 gap.
     `TextLink` "Forgot password?" (the Alert above: a reset sets a password, then the password step applies).
   - No delete button: the section stops here.
6. "Delete your account" (when recent; rows 2 and 3 of the table): `body` "This can't be undone. You'll be signed
   out on every device." 24 gap, `Button danger` full width "Delete account", busy "Deleting…".
   - Tap: `Alert.alert("Delete your account?", "This can't be undone. You'll be signed out on every device. Tickets
     you've bought still work from your emails.", [{ text: "Cancel", style: "cancel" }, { text: "Delete", style:
     "destructive" }], { cancelable: true })`. Android ignores `destructive`; the word "Delete" carries it, and
     tapping outside or Back cancels.
   - While busy: the button keeps focus (`busy`), header Back and Android back do nothing (proposal §7).
   - While busy, header Back shows disabled (said as dimmed).
   - Results (as built, 9 Dec review; `mobile/src/fan/delete-account/useDeleteFlow.ts`):
     - **204 only** (any other 2xx is no answer) → `signOut({ alsoWipe, accountDeleted: true })`, then **Deleted**.
       `accountDeleted` wipes this phone and shows signed out even if Supabase's sign-out fails; the deleted
       account is never shown signed in again.
     - Errors the API said itself, as the web table, in `bodyS` `danger` with `alert` 20, 8 under the button, role
       alert, announced (queued, after the Alert closes). 403: back to step 5 with the 10-minute line; focus to its
       heading, then the line is said. 409: the mode reloads (without holding the busy state); focus to its
       heading, then "This account has a host page, so you can't delete it yourself. Request deletion below." or
       "Admin accounts can't be deleted here.".
     - **503 `account_deletion_unavailable`**: "You can't delete your account in the app yet, so nothing was deleted.
       Email us to have it deleted.", with the support email under it. On loading the screen: "Delete your account by
       email" instead of everything else.
     - **No clear answer** (no connection, the timeout, a cut-off or non-JSON answer, any other 5xx) or a
       **401**: never read from the app's own token refresh. Supabase Auth is asked (`getUser`) with the token that
       sent the DELETE (the confirmation's throwaway session, else the app's, as held in memory: no refresh):
       - `user_not_found` → it was deleted: **Deleted** as for a 204;
       - the session refused (`session_not_found`, any other 4xx but 429) → signed out, not deleted. If the
         throwaway session sent it, the app's own session is re-checked: still good → step 5 again with "Sheltüh
         couldn't confirm it was you, so nothing was deleted. Confirm it's you again."; over → the signed-out state
         with "You've been signed out. Sign in again to delete your account." (focus to the title);
       - the account is there: after a 401 → step 5 again with that line; after no answer → "Couldn't reach
         Sheltüh, so we can't tell whether your account was deleted. Check your connection, then try again." (it
         may still be going through: never "wasn't deleted"), or after a 5xx "Something went wrong, so we can't tell
         whether your account was deleted. Try again to check, or email us." with the support email under it;
       - no answer from Supabase Auth either → that same line.
     - After that line, a provider's sheet (Apple's, Google's) doesn't open again until Supabase Auth has been asked
       (a sign-in for a deleted account would make a new one): gone → **Deleted**; no answer → the line again.
   - A confirmation (step 5's throwaway session) ends when the app goes to the background ("You left the app, so
     confirm it's you again.") or after `RECENT_SIGN_IN_MINUTES` (the 10-minute line); during a deletion, once it's
     over and the account is still there. A deletion is never sent for an account other than the one it was asked
     for (the account changed while the Alert was open), nor with another account's confirmation.
6A. **"Delete your account", Apple path** (row 1, iOS; Social sign-in, 9 Dec). Shown straight after the lists,
   whatever `recentSignIn` says, with no step 5:
   - `body` "This can't be undone. You'll be signed out on every device." 8 gap, `body` "To confirm, sign in with
     Apple. Your account is deleted as soon as you do."
   - 24 gap. `Button danger` full width "Delete account", hint "Asks you to confirm with Apple", busy "Deleting…".
   - Tap: **no Alert.** Apple's sheet opens (`signInAsync({ nonce })`, email scope only). Its Face ID, Touch ID or
     passcode is the final confirmation (principle 1: the two lines above say what it does before it happens).
   - **Cancelled** (the sheet closed): silent. Nothing is deleted, nothing is announced, the button is at rest, and
     focus is on it.
   - **Apple hands back:** the button goes busy, "Deleting…" (Back and Android back do nothing, as step 6). The
     identity token is exchanged in a throwaway session, and `DELETE /api/me` goes with that session's token and
     `{"confirm":"DELETE","appleAuthorizationCode":"…"}` (plan D6, F1).
   - **Another Apple ID** (the throwaway session isn't this account): "That Apple ID isn't the one for this account,
     so nothing was deleted. Use the Apple ID you signed up with." Nothing is deleted; the throwaway session is signed out; the app's
     session is untouched.
   - **Apple's sheet couldn't open** (an error, not a cancel): "Couldn't open Sign in with Apple, so nothing was
     deleted. Try again."
   - Results: as step 6 (the decision tree included: Supabase Auth is asked with this throwaway session's token
     before it's ended). On any other result the throwaway session is signed out. The next try opens Apple's sheet
     again, because Apple's code works once and for 5 minutes.
   - After a failure, a way on: "Use your password instead" (step 5) when the account has a password, else "Still
     stuck?" and the support email.

**Deleted.** h1 `title` "Your account is deleted" (header role). 8 gap, `body`: "We've deleted your Sheltüh account
and signed you out on every device." 16 gap, `body` "Tickets you've bought still work. Use the QR codes in your
emails." Only when `CONFIRMATION_EMAIL`, 16 gap, `body` "We've emailed {email} to confirm." **(Social sign-in,
9 Dec)** When the account had `apple`: 16 gap, `body`. No Apple code was sent (deleted from Android, with Apple not
offered, or with the password instead): "Sheltüh may still be listed under Sign in with Apple in your Apple Account
settings. You can remove it there." The code was sent (the API asks Apple to revoke after answering, so whether it
did can't be told): "We've asked Apple to remove Sheltüh from Sign in with Apple. If it's still listed in your Apple
Account settings, you can remove it there." 24 gap, `Button solid hug` "Done" (`router.replace("/")`: Welcome, now nobody is signed in). On arrival:
`focusOn(titleRef, () => announceQueued("Your account is deleted."))`. This state stays after the sign-out; the
screen doesn't leave on its own.

**Host mode.** As the web's State F, in app type: "Your host page: {host}", the two paragraphs, the lists with
`HOST_KEPT_ITEM`, then `Button danger` "Request deletion" (busy "Sending…", success announces "Request sent."), or,
once requested, a left-ruled block (as the tickets block) with `itemTitle` "Deletion requested on {date}" and `body`
"We'll reply by {date}. Until then your account and host page work as normal.", then `Button outline` "Cancel
request" (busy "Cancelling…", announces "Request cancelled."). Errors as web. A 503 `try_again` says "Couldn't send (or cancel) your
request just now. Try again in a few seconds."

**Delete mode with a request still open** (`requestedAt` set: support has closed the host page, not yet the
account). Under "Signed in as", above the rest: h2 "Your deletion request", `body` "Your host page is closed, so you
can also delete your account yourself, below.", then the requested block as host mode's (its line "…Until then your
account works as normal.") and `Button outline` "Cancel request", errors under it as host mode's. Cancelled: the
section goes, focus to the title, "Request cancelled." said. The usual deletion follows unchanged.

**Admin mode.** "Admin account" heading and the web's State H words, with a `TextLink` "Email {SUPPORT_EMAIL}". No
button.

**Accessibility.** Reading order equals the visual order above. Every button is 48pt or taller. Every error is
`accessibilityRole="alert"` and announced (`useAnnouncement`), and the password field carries it in its label
(`TextField`'s `formError`). Large text: lists wrap, buttons grow, nothing truncates. **(Social sign-in, 9 Dec)**
Focus order in step 5 with Google: the section header, its line, (the 403 line), Continue with Google, its status or
error line, "or", Password, Forgot password?, the error line, Confirm. In step 6A: the header, the two lines,
Delete account. Apple's and Google's sheets are system UI: when they close, focus returns to the button that opened
them (`focusOn` its ref when the system doesn't restore it).

### 5.7 App: Me and About

- **Me** (`me.tsx`), signed in: under the Sign out row, a `MenuRow` "Delete account", detail "What's deleted and
  what's kept" (role link, chevron, `foreground`, not red). Sign out loses `last`; this row takes it.
- **About** (`acknowledgements.tsx`): "Delete your account" pushes `/delete-account` in-app. Its hint becomes
  "Opens in the app" (the other three keep "Opens in your browser").

## 6. Motion

| What | How | Reduced motion |
| --- | --- | --- |
| Step swaps (D1 → D2 → D3, host requested) | instant, no transition | same |
| Button busy | spinner only (app `ActivityIndicator`; web label change to "Deleting…") | same |
| Focus moves | instant (`focus()` / `focusOn`) | same |
| App stack push to the screen | Expo Router default | `animation: "none"` (B1 §7) |
| App Alert | system | system |

Nothing animates for decoration. No progress bars or countdowns: a 10-minute timer would pressure people.

## 7. Dependencies, proposals and out of scope

**Backend and contract (plan §2.3):** `GET /api/me/account-deletion`, `DELETE /api/me`, the host request and cancel
routes; `Retry-After` on 429 would allow the minutes copy (else the fallback line). The shared module
`lib/account-deletion.ts` must export the §5.1 arrays and §2.5 constants. `DELETE /api/me` accepts an optional `appleAuthorizationCode` (native social sign-in plan D6, F1); the app's delete screen needs `providers` on the auth state and the throwaway-session re-auth (F2).

**Component changes outside the new files:**
1. `InlineReauth`: an optional prop for the different-account message (today it says "this draft").
2. App `Button`: the `danger` variant (§5.5).
3. `AccountShell`: `noWayRound` for this path when signed out.

**Behaviour proposals for the manager:**
1. App "Forgot password?" signs out locally, then opens the reset, because `/account/reset-password` closes itself
   for a signed-in user (`useLeaveWhenSignedIn`). Carry `returnTo` `/delete-account` through reset → sign-in.
2. Confirm that web `/login` honours `next=/account/delete` (plan, unverified) and that the app's sign-in returns to
   `/delete-account`.
3. App: block Back while a delete is in flight, and run the call so leaving the screen still completes the sign-out.
4. Web, after a network failure: on the next try, a 401 may mean the account is gone. Suggest a `getUser` check
   before showing State G.
5. Host request has no "Confirm it's you" step. Support verifies before closing; confirm this is acceptable.

**Out of scope:** data export and correction (APP 12 and 13, still support); changing the account email; Sign in
with Apple token revocation (plan §6 #13); automating the analytics erase; the confirmation email's own design
(if `CONFIRMATION_EMAIL`, it follows `docs/design/ticket-email.md`'s plain layout: subject "Your Sheltüh account is
deleted", body as State E).
