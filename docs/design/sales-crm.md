# Sales CRM (`/admin/sales`)

A design spec for the rebuild of the internal sales tracker. Admins only, on a laptop and a phone. Brand rules: `brand-guidelines.md`, then `brand-supplement.md`. Every name and figure here is made up; `{n}` and `{target}` stand for real ones.

It replaces the three-column page (`components/admin/sales/SalesTracker.tsx`). The follow-up timing, email writer, Spam Act rules, Gmail link, targets and pasting a list all stay.

## 1. Principles

1. **One question per view.** Today: what do I do now? Pipeline: where is everyone up to? List: where is that person? Numbers: how are we going?
2. **Each button look has one job.** Orange does the main thing here. Outlined does something else. Underlined text is a quiet extra. "Move" always changes a stage, everywhere.
3. **One mark means "needs you".** The orange two dots and a few words. No coloured tags, no second warning system.
4. **Show what's filled in.** Empty fields stay out of sight until you press Edit.
5. **White page, thin lines.** No tinted panel or column behind a list, at rest or on hover. A border is the only elevation.
6. **Say it in words.** Every colour, bar and position also has text.

### What the earlier version got wrong

Two rows of tabs above everything, a large orange block, three or four tags on each card, grey columns, a record that opened as a wall of empty fields, and a phone list that repeated every column label for every person. None of that comes back.

## 2. Tokens

No new colours, radii or type styles. No change to `app/globals.css`.

| Use | Token or class |
| --- | --- |
| Page, cards, rows | `bg-background` |
| Drawer and sheets | `bg-card` (from `DashDrawer`, `Sheet`) |
| Card edge, row lines | `border-surface-border`, 1px |
| Section and table heading line | `border-foreground`, 1px |
| Card hover, dragged card | `border-foreground` |
| Main text, second text | `text-foreground`, `text-muted` |
| Main action | `adminButtonClass("primary")`: orange, black label |
| Needs-you mark | `DotsMark size="xs"` (12px) in `text-signal`, `aria-hidden` |
| Error | `Notice tone="danger"`, `text-danger error-icon` |

Contrast (Light / Dark): main text 21 / 21, second text 6.89 / 8.05, black on orange 6.18, the dots 3.4 / 6.18 (a mark, not text), error text 7.04 / 8.44. All pass AA. **Never orange text.** `DotsMark` gains this one use: update the comment in `components/brand/DotsMark.tsx`.

**Type**, all from `T` in `components/admin/admin-ui.tsx`:

| Role | Style |
| --- | --- |
| Page title | `T.h1`: 32, 40 from 768px |
| Section heading | `T.h4`: 20/24 bold |
| Person's name on the Next card | `T.h3`: 24/1.2 bold |
| Name on a card or row, buttons in rows, field labels | `T.bodySStrong`: 14/1.3 medium |
| Body, view links | `T.bodyM` 16/1.3; links `T.label` 16/1.3 medium |
| Second lines | `T.bodyS` 14, or `text-xs leading-[1.3]` on a board card |
| Dates, counts, money, history dates | `T.monoS` 12 or `T.monoM` 14 (Plex Mono) |

No Bootzy: this is a working tool, and nothing here is a headline.

**Spacing:** 4, 8, 12, 16, 24, 32, 40, 48 only. **Radii:** `rounded-card` (16) for cards and sheets, `rounded-control` (8) for things you press. No shadows, including on a dragged card.

**Targets:** 44px high below 1024px and on any touch screen; 40px allowed with `lg-fine:`. Primary and outline buttons are 48px.

**Dark** works from the same tokens. Check the board's lines and the dragged card there.

## 3. The page around the views

### 3.1 Room for the board

`AdminFrame` opens with its sidebar collapsed on `/admin/sales`, with 24px inside the panel, exactly as it does for the event editor. The » button opens it as usual. All four views share the pathname, so the links never shift sideways when you change view.

| Window | Content width |
| --- | --- |
| 1440 | 1200 |
| 1366 | about 1111 to 1126 |
| 1280 | 1040 |
| 1024 | 848 |
| 390 | 326 |
| 320 | 256 |

### 3.2 Header and view links

```
1440                                                      390
Admin / Sales                                             Admin / Sales
Sales                                   [ Add people ]    Sales        [ Add people ]
                                                          Today  Pipeline  List  Numbers
Today    Pipeline    List    Numbers                      ─────
─────                                                     ____________________________
_____________________________________________________
```

- `AdminPage` with `title="Sales"`, no intro, and `action`: an outline **Add people** button on every view. It's never orange, so on the page the orange button always means the next task.
- Under it, `nav aria-label="Sales views"` with a list of four links. They're links, not ARIA tabs: `aria-current="page"` on the current one. Each is `min-h-11`, `T.label`, with a 2px bottom line: `border-foreground text-foreground` when current, otherwise `border-transparent text-muted hover:text-foreground`. A 1px `border-surface-border` line runs under the row.
- 32px between links from 768px. Below that, `justify-between` across the full width. All four fit at 320px with no scrolling; at 200% text they wrap onto a second line.
- 24px from the title to the links, 24px from the links to the view.
- Gmail, targets and search are not up here. Each lives in the one view that uses it.

**Address:** `/admin/sales` is Today. The others are `?view=pipeline`, `?view=list`, `?view=numbers`. Add `track` (Pipeline, List, Numbers), and on the List also `stage`, `source`, `sort` and `q`. An unknown value falls back to the default. Changing view adds a history entry; changing a filter replaces it. This follows `admin-list-url.ts`. A search still being typed when you leave the List is there when you come back.

**Back** (or a swipe) closes an open record or sheet before it leaves the view; with a sheet over the record, only that sheet. Closing them any other way leaves no history entry behind (`useBackEntry.ts`). Forward, or loading the page again, opens it again. When the person has been deleted since, it goes back off that entry and says "This person isn’t in sales any more."

**Loading once:** the four views read the same loaded data. Changing view never shows a loader.

### 3.3 "Whose" filter

The one filter shared by Today, Pipeline and List: `FilterDropdown`, `label="Whose"`.

Options: **Everyone**, **Mine**, then each other admin's first name, then **No owner**, which includes people whose owner isn't an admin any more. It's `active` (filled) for anything but Everyone. The choice carries between views and is remembered on the device (`localStorage`, in a `try/catch` as the sender name is now).

It never changes the targets or Numbers, which are for the whole team.

### 3.4 Page states

| State | What shows |
| --- | --- |
| Loading, first time | Title, Add people (disabled) and view links stay. `LoadingState text="Loading sales…"` in the view: the bar, with those words for screen readers only |
| Couldn't load | `Notice` danger, `role="alert"`: "Couldn’t load sales. Try again." and an outline **Try again** |
| Couldn't refresh | Keep what's on screen. `Notice` danger above the view: "Couldn’t refresh. This is from 9:10 am." and an underlined **Try again** |
| Nobody at all | `AdminEmpty` on Today, Pipeline and List: "Nobody here yet", "Add the first person you want to contact.", action **Add people**. Today still shows the targets |
| Saved | `Toast`: short and past tense, once the dialog that did it has closed, or screen readers miss it. A name over 40 letters is cut with "…". While the record is open, a polite status line inside it instead: the page's toast is behind the drawer and can't be read out |
| Saving | Buttons are `aria-disabled`, never `disabled`, so they keep focus |
| Couldn't save | Never a toast (it carries a tick). `Notice` danger beside the thing that failed |
| Couldn't save, and its record or sheet has closed | `Notice` danger, `role="alert"`, above every view and in sight while the page scrolls: who, what wasn't saved and why, like "Art Club: “I called” wasn’t saved. Try again from their record." It stays, with any others, until **Dismiss** (underlined) |
| Half-typed | Closing a record with details, a note or a reminder half-typed, the Add people sheet with anything in it, or the closing sheet with another reason typed, asks first: "Discard what you’ve typed?", "It hasn’t been saved.", **Discard** (outline) and **Keep typing** (underlined). An email being written isn't asked about: it's kept for that person until it's sent or the page is left. If they reply first, the answer starts afresh, with **Use your earlier draft** (underlined) under it |

Refresh when the browser tab comes back into view, as now. Not while a drawer or sheet is open, or while a card is being dragged. After something is logged or removed, everyone is loaded again when the record closes, so the week's emails and replies are right.

## 4. Today

```
1440 (content 1200)
First contacted today                                                Change targets
Hosts              Venues             Sponsors           Funding
{n} of {target}    {n} of {target}    {n} of {target}    {n} of {target}
▬▬▬▬▬▬──────       ▬▬▬─────────       ────────────       ▬▬▬▬▬▬▬▬▬▬▬▬
___________________________________________________________________________________

To do  9                                                                [Everyone ⌄]

┌ Next ─────────────────────────────┐     After this
│ Paper Lantern Club                │     Harbour Lane Records         ▪▪ 2 days late
│ Robin Vale · Hosts · Talking      │     Follow up · Hosts
│                                   │     ─────────────────────────────────────────────
│ Reply                             │     Fernway Hall                          Today
│ Asked if they can bring their     │     Check in, quiet 9 days · Venues
│ own door list.                    │     ─────────────────────────────────────────────
│ [ Reply                         ] │     Not contacted yet  34
│ Open their record                 │     Quarter Moon Prints
└───────────────────────────────────┘     Write email · Sponsors
                                          Show 20 more
Gmail last checked 9:10 am · Gmail settings
```

### 4.1 Targets, side by side

- A `section` named by its `h2` "First contacted today" (`T.h4`), with **Change targets** (`adminTextButtonClass`) at the right, or under it where they don't both fit (320px). 16px to the row.
- `dl`, four equal columns, 24px apart. Each: track name (`T.bodySStrong`), 4px, "{n} of {target}" (`T.h3`, tabular figures), 8px, a bar (`ProgressBar`, `track="bg-hover"`, no `label`: the words above it say it).
- Target met: a 16px `CheckIcon` after the figure, with screen-reader text "target met".
- No target set (0): "{n}" with no "of" and no bar.
- 390: still four side by side, 8px apart. Name 12px medium, figure 16px bold. Two by two only when the strip is narrower than 18rem (`@min-[18rem]:grid-cols-4`), which also covers 200% text.
- The figures aren't buttons. They don't filter anything.
- **Change targets** opens `SalesTargetsSheet` with a fourth field, Venues. A wrong or empty field is marked, "Enter a whole number from 0 to 99.", and the first gets focus.
- 24px, then a 1px `border-surface-border` line, then 24px.

### 4.2 The queue

One queue across all four tracks. Order:

1. They replied and we haven't answered, oldest first.
2. Everything else that's due (follow-ups, check-ins, reminders, "ask again", suggested moves): anyone with an event of their own in the next 3 weeks first, the soonest at the top, then anyone who had one in the last 2 weeks, then the longest overdue.
3. New people to contact, in the same event order. Then tracks still under today's target come first.

One line under "To do" says so, when there's more than one person (`T.bodyS text-muted`): "Replies first, then anyone with an event in the next 3 weeks or just after one, then the longest overdue."

**There for their event alone:** someone with nothing else due, whose event is in the next 3 weeks or was in the last 2, is in "To do" until we've been in touch since it came that close (or since it was). The step is **Pitch now** ("Their event is coming up") or **Follow up** ("They’ve just had an event"), due today and never late. Not while a reminder is set; never for won, closed or do not contact. It counts towards no target.

**Event tag** (`EventTag`, §7.1): on the Next card with the event in words beside it ("Fair day, Mon 1 Feb, in 12 days"), and under the step on a row.

`h2` "To do" with a count of groups 1 and 2 only, left out when it's 0. New people have their own count further down, so pasting a long list doesn't make the day look impossible.

**From 1024px:** two equal columns, 48px apart, top aligned. **Below:** one column, Next then After this, 32px apart.

**Next card** (`adminCardClass`, but `border-foreground`; 24px inside, 16 on phones):

| Part | Spec |
| --- | --- |
| "Next" | `T.monoS text-muted`, 8px below |
| Name | `h3`, `T.h3`, wraps, never cut |
| Second line | Contact · track · stage, `T.bodyS text-muted`, 4px below |
| What to do | 16px below: the step in `T.bodySStrong`, then why in `T.bodyS`. Late ones start with the two dots and "2 days late" in `T.monoS`. A reminder reads "Reminder: today. Send the venue list." The record says the same words (`StepWords`) |
| Orange button | Full width, 16px below. Its words are the step: Write email, Send email, Reply, Follow up, Last follow-up, Check in, Add email, Open, Mark as closed, Move to Listed |
| Under it | **Open their record** (`adminTextButtonClass`) |

- The orange button opens the person's record with that step ready (the email open, or the email field). Its accessible name is "{step}: {name}".
- Two steps finish in one press, without opening anything: **Mark as closed** (after the last unanswered try; the reason is recorded as "No reply") and **Move to {stage}** (§7.5).

**After this:** `h3` in `T.monoS text-muted`. Rows are one button each, at least 56px, 12px above and below, a 1px `border-surface-border` line between, no fill. Left: name (`T.bodySStrong`, underlined), then "{step} · {track}" in 12px `text-muted`. Right: when it's due, `T.monoS`, never wrapping, with the two dots before a late one. Hover: a 2px underline. "Not contacted yet {n}" is a small heading like "After this".

Show 8 due people and 4 new people. **Show 20 more** adds to the group it's under.

**Finish one, the next comes up.** When a step is done, the record closes, the Next card shows the next person, focus goes to its orange button, and the toast says "Saved. Next is Harbour Lane Records." So Enter carries on. If only a note was added or a detail changed, the record stays open.

### 4.3 Today's other states

| State | What shows |
| --- | --- |
| Nothing due, new people left | The first new person is the Next card |
| All done | In place of the Next card, `AdminEmpty`: "All done for today", "Next is Fernway Hall, Fri 8 Jan." No orange button |
| All done, target not met | `AdminEmpty`: "All caught up", "Add more people to reach today’s target.", action **Add people** |
| Filtered to nothing | "Nothing for you today." or "Nothing for Alex today.", and **Show everyone** |
| Do not contact | Never in the queue |
| Long name | Wraps on the Next card. Two lines then "…" in After this, the full name still read out |
| Step didn't save | `Notice` danger, `role="alert"`, under the orange button. The person stays Next. If someone else's change means they're no longer Next, it's above the queue: "Someone else changed Fernway Hall just now, so nothing was saved." |

### 4.4 Gmail

- **People found in Gmail:** an outline button between the targets and "To do": "3 found in Gmail". Same sheet as now.
- **Connection problem:** the existing `Notice` danger, in the same place, with **Gmail settings**.
- **Otherwise:** one line at the foot, `T.monoS text-muted` "Gmail last checked 9:10 am" and **Gmail settings** as an underlined button. Not connected yet: "Connect Gmail and your emails show up here by themselves." and an outline **Connect Gmail**. Left out when the link is switched off on the server.
- The week's email counts move to Numbers.

### 4.5 At 390

Header; targets, four across; "To do" with the Whose dropdown at its right; the Next card; After this; Gmail. With no Gmail notice, the orange button should be on the first screen of an 844px-high phone. If it isn't, tighten the gaps above it, not the card.

## 5. Pipeline

One track at a time.

### 5.1 From 1024px: a board

```
[Hosts] Venues  Sponsors  Funding                                     [Everyone ⌄]

To contact  40  Contacted  12   Talking  5    Event agreed 2  Listed  1     Selling  3
A$2,100         A$1,900         A$860         A$540           A$240         A$1,020
──────────────  ──────────────  ────────────  ──────────────  ────────────  ─────────────
┌────────────┐  ┌────────────┐
│Harbour Lane│  │Fernway Hall│
│Records     │  │Jess Moor   │
│Robin Vale  │  │            │
│▪▪ 2 days   │  │            │
│   late     │  │            │
│A$420 (AK)  │  │A$180 (MS)  │
│       Move │  │       Move │
└────────────┘  └────────────┘

4 closed · See them in the list
```

- **Track:** `AdminChips label="Track"`, one pressed. Hosts first; the last one used is remembered on the device.
- **Columns:** a grid with one column per stage, 12px apart, each `minmax(10.75rem, 1fr)` (172px). Six columns fit at 1440 (190px each) and 1366; five are wider. In a narrower window the board scrolls sideways inside itself, never the page. Wrap it in `ScrollHint`, with 4px of padding so focus rings aren't cut off.
- **A column** is a `section` named by its `h2`: stage name (`T.bodySStrong`, may wrap) and count (`T.monoS text-muted`), 4px, total value (`T.monoS`), 8px, a 1px `border-foreground` line, 12px, then the cards 8px apart. **No fill.** The section's name for screen readers is "Contacted, 12 people, A$1,900".
- With no values in a column, leave that line empty but keep its height, so the lines stay level.
- Won is an ordinary last column under its own name. **Closed isn't a column.** Under the board, `T.bodyS`: "4 closed · See them in the list", which links to the List with that track and Closed chosen.

**Order in a column:** needs-you first (replies, then longest overdue), then soonest next step, then the rest by name. In the won column, newest first. Do-not-contact people come last. The order is always worked out, so there's no dragging up or down.

### 5.2 The card

`adminCardClass`, 12px inside, a new `SalesCard`.

| Line | Spec |
| --- | --- |
| Name | A button, `T.bodySStrong`, up to 2 lines then "…". It covers the whole card (`after:absolute after:inset-0`) and opens the record |
| Contact | 12px `text-muted`, one line, cut with "…". Left out when the name is the contact |
| Needs you | 8px below, only when true: two dots, 4px, 12px medium text, up to 2 lines. One reason only, the first of: "They replied", "Deadline Mon 25 Jan" (funding with a deadline only), "2 days late", "Reminder today", "Quiet 9 days" |
| Foot | 8px below: value (`T.monoS`), a gap, the owner's initials, then **Move**. It wraps before anything is cut off |

- **Value:** whole dollars. A$100,000 and over is short: "A$120k". Nothing at all when there's no value: never "A$0" for unknown. A free event's worked-out A$0 does show.
- **Owner:** `InitialsAvatar` with a new `xs` size: 24px, `text-[0.6875rem] leading-4` (11px, the avatar's stated minimum). Each admin keeps the same fill everywhere. Screen-reader text "Owner: Alex Kim". No owner: nothing.
- **Move:** the word, `adminTextButtonClass`, `relative z-10` above the stretched button, 44px high, 40px `lg-fine`. Accessible name "Move Harbour Lane Records".
- No track, stage, source or date on the card: the board already says two of those, and the record has the rest.

| State | Look |
| --- | --- |
| Hover | `border-foreground`; `cursor-grab` with a mouse |
| Focus | The card draws the ring (`has-[[data-card-link]:focus-visible]`, as `EventCard`); **Move** draws its own |
| Dragging | §5.4 |
| Saving a move | Already in its new column, at 60% opacity with **Move** unavailable (`aria-disabled`, so focus stays), until saved |
| Do not contact | Name in `text-muted`; the needs-you line is a 12px "Do not contact" with a 16px `AlertIcon` in `text-danger`. It can still be moved: that contacts nobody |

### 5.3 Below 1024px: stages you open

No sideways columns, because those hide where things are.

```
390
[Hosts ⌄]            [Everyone ⌄]

To contact          40   A$2,100  ⌄
───────────────────────────────────
Contacted           12   A$1,900  ⌃
┌─────────────────────────────────┐
│ Harbour Lane Records            │
│ Robin Vale                      │
│ ▪▪ 2 days late                  │
│ A$420  (AK)                Move │
└─────────────────────────────────┘
Talking              5     A$860  ⌄
───────────────────────────────────
```

- Two `FilterDropdown`s share the row, 8px apart, half each: Track, Whose. Track is never `active`.
- Each stage is an `h2` holding a full-width button, at least 56px: name (`T.bodySStrong`), count and value (`T.monoS`), a 20px chevron. `aria-expanded`, `aria-controls`. With every stage closed, they all fit on one phone screen, which is the overview.
- To start with, open the first stage that has someone needing you, or else the first with anyone. The rest are closed. Any number can be open.
- An empty stage shows 0 and isn't a button.
- The same `SalesCard`, full width, 16px inside.
- Dragging is off. **Move** does it.
- Render the board or the list from `useIsDesktop()`, never both.

### 5.4 Moving by drag

Mouse and pen only, from 1024px, with pointer events. Touch scrolls as usual.

1. Press anywhere on the card except **Move** and move 6px. Less than that is a click and opens the record.
2. The card follows the pointer at its own size, with `border-foreground`, no tilt, no shadow. Its foot is replaced by "Move to Talking" (or "Still in Contacted"), so you know the target even when the column heading has scrolled off. The original stays in place at 40% opacity.
3. The column under the pointer gets a 1.5px dashed `border-foreground` outline, over its full height. The whole column is the target: there's no insertion line.
4. Within 48px of an edge, the board or page scrolls.
5. Drop: it moves at once and saves behind. The toast says "Harbour Lane Records moved to Talking."
6. Escape, or a drop outside a column or on its own column, puts it back and says nothing.
7. If saving fails, the card goes back and a `Notice` danger with `role="alert"` above the board says "Couldn’t move Harbour Lane Records. It’s still in Contacted. Try again."

Don't fire a click after a drag. Turn off text selection only while dragging. You can't drag to Closed: closing needs a reason, so it has one way in.

### 5.5 Moving with "Move"

`SalesMoveSheet`, on `Sheet` (`dismissLabel="Cancel"`), from the card and from the record. This is the brief's "Move to" menu. It's a sheet rather than a dropdown because a dropdown would be cut off inside the scrolling board, and because a sheet works the same with a mouse, a thumb and a keyboard.

- Title: "Move Harbour Lane Records to".
- One button per stage in order, at least 48px, `T.label`, in the look of `SheetRow`. The current stage isn't a button: `text-muted`, a 20px check, "Contacted, now".
- A 1px line, then **Closed**, with the second line "We’ll ask why".
- Press a stage: it saves and closes, and says "Harbour Lane Records moved to Talking." (toast, or the record's status line). While saving, the rows are `aria-disabled`. On failure the sheet stays open with a `Notice` danger: "Couldn’t save that. Try again."
- Moving someone out of Closed asks nothing. For someone closed, the last row is "Closed, now" with "Change why", which goes to §5.6.

### 5.6 Closing, with a reason

Choosing **Closed** changes the same sheet; it doesn't open another.

- Title "Why are you closing Harbour Lane Records?". Focus goes to the title.
- Six radio buttons in a `fieldset`, each a 48px row with its label in `T.bodyM`: **No reply**, **Not now**, **Uses someone else**, **Price**, **Not a fit**, **Other**. None is chosen to begin with.
- **Not now** shows a required date under it, "Ask again on", from tomorrow onwards, with buttons that fill it in: **1 month**, **3 months**, **6 months** (`AdminChip` look).
- **Other** shows "What happened?", required, 200 characters.
- Last, a seventh: **They asked us to stop**. It closes them as "Other" with those words and marks them do not contact.
- **Mark as closed** (orange, full width) and **Back** (underlined). Not "Close": that's what the ✕ does.
- Errors sit under the field: "Choose a reason.", "Choose a date after today.", "Say what happened."
- Then: "Harbour Lane Records marked as closed." For Not now: "Marked as closed. We’ll remind you on Tue 6 Apr."

**Putting it right:** someone closed has **Change** beside the reason in their record. It opens the same form with what was said ("Why is Harbour Lane Records closed?", **Save**, no Back). They stay closed.

When a Not now date arrives, the person is back in Today: step **Write email**, reason "You said to ask again now". Contacting them moves them to Contacted. Until then they stay Closed.

### 5.7 Quiet people

Quiet isn't a separate alarm. It's the check-in step: nobody has been in touch, or moved them, for that stage's number of days, and there's no reminder set. The days count from the later of the last contact and the last move, so someone just moved to Listed isn't quiet the same day. The same words, "Quiet 9 days", show on the card, in Today, in the List and on the record. A reminder in the future stops it. To contact, won and Closed are never quiet.

### 5.8 Keyboard and screen readers

- Each column is a named region with an `h2`, then a `ul` of cards. Heard as "Contacted, 12 people, A$1,900", then "list, 12 items".
- Before the board, screen-reader only: "Use the arrow keys to go between cards. Use Move to change someone’s stage."
- **Tab** goes card by card: name, then Move. Nothing is taken out of the tab order.
- **Arrow keys**, on a card's name: ↑ ↓ the previous or next card in the column; ← → the same place in the next column that has anyone, or its last card. They stop at the ends. **Home** and **End** go to the first and last card in the column. Focus scrolls into view.
- **Enter** or **Space** opens the record. On Move, it opens the sheet.
- No single-letter shortcuts, and no `role="grid"`, `role="application"` or `aria-grabbed`. Dragging isn't announced, because Move does the same job.
- **After a move,** focus goes to that card's **Move** button in its new column. If it isn't on screen (a closed stage on a phone, or past the first 20), focus goes to the next card in the old stage, or else the old stage's heading (`tabIndex={-1}`).
- **Closing the sheet or record without moving** returns focus to what opened it. When that has gone (they were moved, or marked do not contact, from their record), focus goes to their card or row where it is now, or else the stage's or the list's heading, or on Today the next person.
- The toast's polite region says the result once. The count and value headings change silently.

### 5.9 Pipeline's other states

| State | What shows |
| --- | --- |
| Empty column | "Nobody here", `T.bodyS text-muted`. Still a place to drop |
| Empty track | `AdminEmpty` in place of the board: "No venues yet", action **Add people** with Venues chosen |
| Filtered to nothing | "Alex has nobody in venues.", and **Show everyone** |
| Many people | 20 cards a column, then **Show 20 more**. Count and value always cover the whole column. The page scrolls, not the columns |
| Long name | 2 lines, then "…". A long single word breaks (`break-words`). The full name is read out |

## 6. List

Everyone, including closed people. The only place with search.

### 6.1 From 1024px

```
[Find a person or business         ] [All tracks ⌄] [Any stage ⌄] [Everyone ⌄] [Any source ⌄]

143 people                                                                    Clear filters

Name ↕                  Track     Stage         Next ↑                  Last contact ↕  Owner ↕  Value ↕
────────────────────────────────────────────────────────────────────────────────────────────────────────
Paper Lantern Club      Hosts     Talking       ▪▪ Reply, today         Wed 6 Jan       Alex     A$420
Robin Vale
────────────────────────────────────────────────────────────────────────────────────────────────────────
```

- Search: `AdminSearch`, 48px high here as the dropdowns are, `flex-1 min-w-64`, filters as you type (name, business, email, link, notes), with **Clear** in it while there's something to clear (`SalesSearch`, also used in §7.5). It keeps the current filters. The dropdowns are `FilterDropdown`s, 8px apart, wrapping under it if they must.
- **Stage** follows the track. With all tracks: Any stage, To contact, Contacted, In progress, Won, Closed. With a track: its own stage names. Changing track resets a stage that no longer applies.
- **Source:** Any source, Introduction, Met in person, Cold, They came to us, Not set.
- `h2` with the count: "143 people", or "12 of 143 people" when filtered, in a polite region that waits 500ms after typing. **Clear filters** shows only when there's something to clear.
- A real `<table>` with a screen-reader caption, "People in sales". Not `DataWell`, which has a filled background.
- Header cells: `T.tag text-muted`, 12px above and below, a `border-foreground` line under. Sortable ones are buttons with a 16px arrow, 44px high (40px `lg-fine`), and `aria-sort` on the `th`. One press sorts, another reverses.
- **Default sort is Next,** soonest first; people with no next step after that, closed last. So needs-you and quiet people are already on top, and there's no filter for them.
- Rows: at least 56px, 8px above and below, a `border-surface-border` line, no fill on hover (the name's underline thickens). The name is a `th scope="row"` with a button covering the row; it opens the record. Contact below it in 12px `text-muted`.

| Column | Width at 1200 | Notes |
| --- | --- | --- |
| Name | The rest, at least 260 | 2 lines, then "…" |
| Track | 96 | |
| Stage | 128 | |
| Next | 232 | Two dots, step, date in `T.monoS`. "–" when none |
| Last contact | 128 | `T.monoS`. "–" when never. Hidden below 1280px |
| Owner | 96 | First name. Hidden below 1280px |
| Value | 96 | Right aligned, `T.monoS` |

"–" has the screen-reader text "none".

### 6.2 Below 1024px

Search across the full width, then one outline button, **Filter and sort**, with "· 2" when two filters are on. It opens a `Sheet` with Track, Stage, Whose, Source and Sort as labelled selects (`SalesSelect`: the words and the chevron 16px in). Each applies as it's changed, and the sheet's subtitle counts: "12 people".

Rows are a `ul`, one button each, at least 72px, 12px above and below, a line between:

```
Paper Lantern Club              A$420
Hosts · Talking
▪▪ Reply, today
```

No labels repeated for every person. The search field and button stay at the top of the view and don't stick.

### 6.3 List's other states

| State | What shows |
| --- | --- |
| No match | `AdminEmpty`: "Nobody found", "Check the spelling or clear the filters.", action **Clear filters** |
| Do not contact | Next shows "Do not contact" with `AlertIcon`, `text-danger` |
| Closed | Stage "Closed"; Next is the reason, `text-muted`; for Not now, "Ask again Tue 6 Apr" |
| Many people | 50 rows, then **Show 50 more**. Sorting and filtering cover everyone and go back to the first 50. Focus goes to the first new row |

## 7. The person's record

Opens over any view. `DashDrawer side="right"` with a new `size="lg"`: `w-220` (880px). The whole screen on a phone. 32px inside, 24 on phones. The view behind stays as it was, and focus goes back to what opened it.

```
1440 (880 drawer)
Harbour Lane Records                                                              ✕
Robin Vale · Hosts · Alex

Contacted   [ Move ]

┌ Next ──────────────────────────────┐    Details                              Edit
│ ▪▪ 2 days late                     │    Email      robin@harbourlane.example
│ Follow up                          │    Found      Their website
│ No reply yet                       │    Link       harbourlane.example
│ [ Follow up ]    Set a reminder    │    Value      A$420
└────────────────────────────────────┘               120 tickets at A$50
                                          Event      Live music, March
What happened?                            Source     Met in person
[ Add a note (optional)            ]      Notes      Runs a monthly night.
[They replied] [I called] [I messaged]    ──────────────────────────────────────────
[We met] [Just a note] [They asked us ...] Sheltüh account
                                          Harbour Lane
History                                   2 live events · 64 tickets sold
Moved to Contacted      Mon 4 Jan         Next event Sat 13 Mar
We emailed              Mon 4 Jan         Open organiser      Unlink
```

From 1024px: two columns, the left flexible (456px) and the right 320px, 40px apart. Below: one column in the same order, left then right, with history cut to 3 so Details isn't far down.

### 7.1 Top

- Title: the business, or the person's name, or the email (`personTitle`). Wraps fully. Second line: contact, track, owner ("No owner" if none).
- **Stage and Move** on one line: stage in `T.h4`, 16px, then an outline `btn-sm` **Move**, which opens the same `SalesMoveSheet`. For closed people, the reason is under it with **Change** (§5.6): "Not now. Ask again Tue 6 Apr."
- Render `SalesMoveSheet` beside the drawer in the React tree, not inside it: key presses in a dialog nested in React reach the outer dialog's Tab handling too.

**Their event:** under the stage, one line: the event tag, then the event in words. The tag is the admin tag's cream pill (`bg-hover`, `T.tag`, 8 by 4 in): **Event this week** (0 to 6 days off, or on now), **Event soon** (7 to 21), **Just had an event** (up to 14 days after), **Event later**, **No date known** (then "Add their next event’s date in Details."). It isn't a second "needs you" mark: no colour, and the words say it. On cards and rows only the first three show. Never for someone marked do not contact, and not for funding with no date. The List has an **Event** filter with all five.

### 7.2 Next

- `border-foreground`, radius 16, 16px inside. The same words as Today. Orange button, then **Set a reminder** (underlined).
- **No email address:** the orange button is **Call 0400 000 000** (`tel:`), or without a phone **Open their website** or **Open their Instagram**, then "Then press what happened below.", with **Add email** underlined. With neither, **Add email** is the orange button.
- The email button opens the current `EmailWriter` in place, with all its checks: the source of the address, `[gaps]`, the stop line. What's wrong is said under its field, which gets focus. Once Gmail has opened, focus goes to **I’ve sent it**.
- **Set a reminder** opens two fields in place: "Remind us on" and "To do what (optional)", with **Tomorrow**, **1 week** and **1 month** to fill in the date, and **Save reminder** and **Cancel**. When set: "Reminder: Fri 8 Jan. Send the venue list." with **Change** and **Remove**. Once it's due, an outline **Done** takes the place of Remove and finishes the step.
- **Schedule for later** (underlined, under **Open in Gmail**, before Gmail has opened) plans the email for a day instead of now. It opens in place: "Schedule for" (a date, after today), **Tue**, **Wed**, **Thu** (the next three weekdays, read out as "Tuesday, Tue 29 Dec"), a muted line saying what happens, then **Schedule email** (outline) and **Cancel**. The line: "Nothing is sent. On that day they’ll be in Today with an email ready.", then "Your changes to this one are kept only while this page is open." when it's been changed, and "This replaces the reminder for Fri 8 Jan." over a reminder. It's a reminder in the words "Send email" (`EMAIL_STEP`, `lib/sales.ts`), so nothing new is stored: on that day, and never before, they're in Today's "To do" with **Send email**, which opens the email as any step does; a first email planned this way isn't in "Not contacted yet" meanwhile. The email starts afresh on the day unless the page has stayed open: drafts aren't saved. Until then the box says "Email scheduled for Fri 8 Jan." with **Change day** and **Unschedule** (underlined), and on the day **Send email** is the orange button with no **Done**. Sending it, or anything else that clears a reminder, clears it. Never for someone closed, marked do not contact or without an email (the server refuses it too).
- **A funding deadline within 7 days comes before a reminder set for after it,** which is still shown under it. A reminder for before the deadline comes first, and so does any reminder once the deadline has passed.
- Nothing to do: "Nothing to do next." and **Set a reminder**.
- **Do not contact:** a `Notice` danger replaces the whole box: "They asked us not to contact them." No email, no reminder, and only **They replied** and **Just a note** below. Details stay.

### 7.3 What happened, and history

- One press logs it: the note field, then the six buttons (44px, `AdminChip` look, 8px apart). While saving they're `aria-disabled`. "Saved." shows in a polite status line under them, and the note clears.
- **They asked us to stop** marks them do not contact in one press, keeps anything typed as a note, and says "Harbour Lane Records won’t be contacted again." It finishes the step as the others do. The checkbox in Details undoes it.
- **History** (`h3`, `T.h4`): newest first, 16px apart, no icons. Each: what happened (`T.bodySStrong`) and who did it ("Alex", or "Gmail" for what it read; nothing when that admin's account has gone), the date at the right (`T.monoS`), the note below (`T.bodyS`, keeps line breaks). Stage moves are entries too: "Moved to Talking", "Marked as closed: Price", and with a change of track, "Moved to Venues" or "Moved to Venues, Talking". Being marked or unmarked shows too, "Marked do not contact" and "Can be contacted again": never removable, and with no name when their own email did it.
- **Remove** (underlined, `text-muted`) on entries people logged by hand or Gmail found; never on stage moves. It takes a second press: "Press again to remove". Afterwards focus goes to the History heading.
- 10 entries, 3 on phones, then **Show all 24**. None: "Nothing yet."

### 7.4 Details

A `dl`, labels 80px wide in `T.bodyS text-muted`, values `T.bodyS`, 12px apart. **Only filled-in fields show.** The email is plain text, not a link: writing goes through the orange button, which has the Spam Act checks. A website opens in a new tab.

**Their emails** come first, as a list (`SalesEmails`): each with who it reaches in `T.bodySStrong` ("CEO", or "Main email" / "Other email" without one; the main one also says "Main" in `T.monoS`), the address, and "Found: …". Each has **Edit**, and another address also **Make main** (not for someone marked do not contact) and **Remove** (pressed twice). **Add another email** (up to 10) opens the same form: Email, Who it reaches (typed, or a chip: CEO, Founder, Owner, Manager, Booker, Marketing, Partnerships, Accounts; 60 characters), Where we found it. Focus goes into the form, then to the row's **Edit** after saving (the new row's for one added, the main row's after **Make main**), and to **Add another email** after Cancel or Remove. The email writer lists them under **Send to** as radios ("Sam Lee · CEO" for the main one), the main one chosen to start with; it asks where an address was found when nobody has said, and saves it against that address.

**Edit** swaps the list for a form in the same column, one field a row, `SalesField` and `adminInputClass`. It ends with **Save** (outline) and **Cancel**. Focus goes to the first field, and back to **Edit** afterwards.

| Fields | Shown for |
| --- | --- |
| Business, Person’s name, Email, Who the main email reaches, Where we found their email, Phone, Website or Instagram | Everyone |
| Track, Owner, Source, Notes | Everyone |
| Type of event, Event month, Next event date, Event name, Event link | Hosts, venues, sponsors |
| Expected tickets, Usual ticket price | Hosts |
| Value | Venues, sponsors, funding |
| Deadline | Funding |
| They asked us not to contact them | Everyone, last |

- **Value for hosts is never typed.** Under the two ticket fields, live as you type: "Worth A$420 to us in booking fees." It comes from `calculateBookingFeeCents(price) × tickets`. One field empty: "Add tickets and a price to see the value." Price 0: "Free tickets have no booking fee."
- Changing track says before saving: "They’ll move to Contacted in Venues." It's the same stage if the new track has one, or else Contacted.
- A deadline within 7 days is a step in Today. A passed one shows two dots and "Deadline passed" beside it.
- **Someone else changed them meanwhile:** "Someone else changed Phone and Notes just now. Check what’s here, then save again." Each of those fields says what it was changed to, and the first gets focus.
- The board has only the first 500 letters of notes, so they can't be edited until the record has loaded.
- Field errors as now. "Someone with this email is already in sales." comes from the server.
- **Delete** (`adminTextButtonClass`, `text-danger`) is last in the form, with today's second press: "Press again to delete them and their history". Deleting is rare, so it isn't on the main record.

### 7.5 Sheltüh account

Hosts and venues only. `h3` "Sheltüh account", under a 1px line, 24px from Details.

| State | What shows |
| --- | --- |
| Not linked | "Not linked yet." and an underlined **Link their account** |
| Linking | `AdminSearch` in place, "Find an organiser", filled with their email or business and already searched (approved organisers, 5 at most). One button a result: name, contact email below. One press links. **Cancel** |
| No match | "No organiser found. Try another name." |
| Linked | Name, "2 live events · 64 tickets sold" (`T.monoS`), "Next event Sat 13 Mar" or "No event coming up". **Open organiser** (to `/admin/organisers?status=approved&q=…`) and **Unlink** |
| Loading | "Loading their account…", `T.bodyS text-muted` |
| Failed | "Couldn’t load their account." and **Try again**. The rest of the record works |
| Account closed | "This account is closed." and **Unlink** |

Totals only. No buyer names, emails or orders.

**Suggested move (hosts):** when their account is ahead of their stage, the Next box says "Their event is live" with the orange **Move to Listed**, or "They’ve sold their first ticket" with **Move to Selling**. It's also a step in Today, done in one press. It never moves by itself, never suggests going back, and a reply still comes first.

### 7.6 Record states

| State | What shows |
| --- | --- |
| Couldn't save | `Notice` danger beside the part that failed. Typed text stays. If the record has closed, the page says it (§3.4) |
| Someone else deleted them | `Notice` danger: "This person isn’t in sales any more.", and only ✕ |
| Long name | Wraps. ✕ stays at the top right |
| Long email or link | Wraps anywhere (`[overflow-wrap:anywhere]`) |

## 8. Adding people

`Sheet`, "Add people", `dismissLabel="Cancel"`. It starts on the Pipeline's or List's track, otherwise Hosts.

The label of each shows above its chips, in `T.bodySStrong`.

1. `AdminChips label="Add them to"`: the four tracks.
2. `AdminChips label="How many"`: **One person** (chosen), **Paste a list**. What's typed in one is kept when switching.

**One person,** 16px apart: Business, Person's name, Email, "Where did you find their email?" (only once there's an email), "How did you find them?" (the four sources, plus Not set). **Add** (orange, full width). At least one of business, name or email: "Enter a business, a name or an email."

Everything else can wait for the record. The owner is whoever adds them.

**Paste a list:** as now, plus "How did you find them?", which applies to everyone in the list. The button counts: "Add 24 people".

Toast: "Fernway Hall added to venues.", or "22 added. 2 skipped: already in sales." If the only person is already there: `Notice` danger in the sheet, "They’re already in sales." The view stays where it is; focus returns to **Add people**.

## 9. Numbers

For the whole team. Plain figures, no charts beyond a bar.

```
1440
Against targets
              Hosts            Venues           Sponsors         Funding
This week     {n} of {target}  {n} of {target}  {n} of {target}  {n} of {target}
This month    {n} of {target}  {n} of {target}  {n} of {target}  {n} of {target}
{n} emails and {n} replies this week.

Value
              Hosts            Venues           Sponsors         Funding
Still open    A${n}            A${n}            A${n}            A${n}
Won           A${n}            A${n}            A${n}            A${n}

[Hosts] Venues  Sponsors  Funding

Stage to stage                                Where wins come from
To contact to Contacted      {n} of {total}   Introduction     {n} of {total} won
▬▬▬▬▬▬▬▬▬▬▬▬────────                          Met in person    {n} of {total} won
Contacted to Talking         {n} of {total}   Cold             {n} of {total} won
```

- **Against targets** and **Value:** real tables, `T.h4` headings, first column 160px, four equal columns, figures in `T.monoM`, `border-surface-border` lines, a `border-foreground` line under the head. A week is Monday to Sunday, Melbourne time. Its target is five times the daily one; a month's is the daily one times its weekdays. A target of 0 shows only the count.
- Table note: "Weekly and monthly targets count weekdays."
- **Value** is a plain total, not weighted by a guess. "Still open" is everyone who isn't won or closed. Add "{n} without a value" in `text-muted` below a figure when there are any.
- **Stage to stage** and **Where wins come from** are for one track, chosen by the chips above them. Two columns, 48px apart, from 1024px. In "{n} of {total}", the total is everyone who ever reached that stage, and {n} is how many went on to a later one (not Closed).
- **A percentage shows only when the total is 20 or more,** after the figure: "{n} of {total} (…%)". Below that, only the figure. No arrows, no comparisons, no best or worst.
- Bars: 8px, `ProgressBar track="bg-hover"`, under stage rows only, and only from 20 people.
- **390:** the four-column tables turn around: one row per track, columns This week and This month, or Still open and Won. The rest stacks, 32px apart. No sideways scrolling.

| State | What shows |
| --- | --- |
| Nobody yet | `AdminEmpty`: "No numbers yet", "They’ll show up once you’ve contacted someone." |
| A track with nothing | "Nobody has moved yet." and "No wins yet." |
| Before moves were recorded | Below Stage to stage: "Counted from {date}, when we started recording moves." |

## 10. Motion

| What | How | Reduced motion |
| --- | --- | --- |
| Drawer and sheets | As built: 200ms, ease-out | None |
| Dragged card | Follows the pointer, no easing | Same |
| Card put back | 150ms ease-out to its place | At once |
| Next card changes | `fade-in`, 150ms | At once |
| Stage opens on a phone | Chevron turns, 150ms. The content just appears | At once |

Nothing else moves. No celebration on a win.

## 11. Files

| File | Change |
| --- | --- |
| `app/admin/sales/page.tsx` | Renders `SalesCrm` in a Suspense boundary (`useSearchParams`) |
| `components/admin/sales/SalesTracker.tsx` | Replaced by `SalesCrm.tsx`: loading, the address, which sheet is open, toast |
| `SalesToday.tsx`, `SalesPipeline.tsx`, `SalesCard.tsx`, `SalesList.tsx`, `SalesNumbers.tsx`, `SalesMoveSheet.tsx`, `SalesAccount.tsx` | New |
| `SalesPersonSheet.tsx` | Becomes the drawer in §7. `EmailWriter` moves across unchanged |
| `SalesAddSheet.tsx`, `SalesTargetsSheet.tsx` | §8; a fourth target |
| `SalesMailBar.tsx` | Splits: found and problems above the queue, settings at the foot, counts to Numbers |
| `components/admin/AdminFrame.tsx` | `/admin/sales` opens as the editor does (§3.1) |
| `components/dashboard/ui/DashDrawer.tsx` | `size?: "md" \| "lg"`; `md` stays the default |
| `components/ui/InitialsAvatar.tsx` | `xs`, 24px |

Existing tests check today's wording and the three columns (`SalesTracker.test.tsx`, `SalesMailBar.test.tsx`, `AdminFrame.test.tsx`, `e2e/admin.spec.ts`). Change them to the new behaviour; keep every Spam Act and do-not-contact check.

## 12. What the design needs from the data

0. The day of their next event, its name and link, typed by an admin; and for linked people the days of their next and last published events.
1. Track `venue`; each track's own stages; Closed with a reason, a date and a short note.
2. **Stage moves recorded with a date and who made them.** History and Numbers depend on it.
3. **Usual ticket price for hosts.** The value can't be worked out from expected tickets alone.
4. A list of admins (id and name) for owners. Adding someone, or making first contact with someone who has no owner, makes that admin the owner.
5. Who logged each entry.
6. For linked people: live events, tickets sold, next event, and the suggested stage, on the board data so Today can show it. Totals only.
7. Rules in `lib/sales.ts`, shared by all views: the order of the queue, quiet days per stage, "ask again" for Not now, suggested moves, deadlines.
8. **Someone moved past To contact with nothing logged** counts as contacted from the day they were moved, for follow-ups and for the target. Otherwise the board says Contacted while Today says "Not contacted yet".
9. People already marked closed, with no reason, show "Closed" and no reason. Don't invent one.

## 13. Left out

- **A quiet filter.** The default sort and the board's order already put quiet people first.
- **Weighted "expected value".** It needs a made-up chance for each stage. A plain total is honest.
- **Dragging to Closed, and reordering cards.** §5.
- **Search on every view.** It's in the List.
- **Editing from the List, bulk changes, saved filters, custom columns, export.** Not asked for. Add one when it's missed.
- Email sending, sequences, call recording and lead scoring, as the brief says.

## 14. Checks

- 320, 390, 768, 1024, 1366 and 1440, Light and Dark, and 200% text: nothing scrolls the page sideways.
- With no mouse: add someone, move them, close them with a date, reopen them, and work three people in a row from Today.
- With a screen reader: columns, counts and moves are read once each.
- 300 people pasted into one track: the board, the List and Today stay quick, and "To do" doesn't jump by 300.
- A 200-character name, an email with no spaces, no email at all, no name at all.
- Someone marked do not contact can't be emailed, called or messaged from any view.
