[Architecture index](README.md)

## Sales tracker

`/admin/sales` (`components/admin/sales/`, `lib/sales.ts`): who the team is
talking to about selling tickets, hosting events in their venue, sponsoring or
funding. Four views, kept in the address: Today (the day's targets and one
queue, most urgent first), Pipeline (a board for each track), List (search and
filters) and Numbers. Every admin sees the same people.

- **The sales role.** An account with `app_metadata.role = "sales"` (granted
  in the SQL editor, docs/supabase-setup.md, "Give someone the sales role")
  uses the tracker as an admin does and nothing else. `requireSalesOrAdmin`
  (`lib/server/auth.ts`) guards only `/api/admin/sales/*`; every other admin
  route keeps `requireAdmin` (403 for it), and nothing else reads
  `Caller.isSales` (tests/server/sales-role.test.ts holds the list). In the
  browser `AdminShell` frames `/admin/sales` and the pages under it for the
  role, with Sales as the only place, and refuses every other admin page as
  it does a member's. What it can't do there: search organisers to link an
  account, open one, or link one by id (403: a linked account shows its
  ticket sales; an admin links them, and it can unlink), give a new email
  address, main or other, to someone it didn't add (403: Gmail reads an
  address in a mailbox by who added the person, below; naming, swapping,
  removing or clearing one is fine), see or answer an offer from "found in
  Gmail" that wasn't found in a mailbox it linked (not listed; answering one is
  404), and disconnect a mailbox someone else linked (404). It counts as the team: it
  can own people and is listed with the admins as an owner
  (`SALES_TEAM`, `handlers/sales-board.ts`; the board's field is still
  `admins`). It gets no review emails (`adminReviewRecipients` is admins only).
- **Tables** (`20261229000200_sales_crm.sql`): `private.sales_people`,
  `private.sales_log` (what happened, by hand) and `private.sales_targets`.
  RLS on, no grants; read and written only by `/api/admin/sales*`
  (`lib/server/handlers/sales.ts`), which `requireSalesOrAdmin` guards (an
  admin or the sales role, above).
- **What's next** is worked out, not stored (`stepFor`): a date someone set or
  a reply first, then a follow-up on day 4 and day 11, then stop. A day's
  target counts people first contacted that day in Melbourne, once each. An
  email scheduled for a day is that date with the words "Send email"
  (`EMAIL_STEP`): on the day it's the step to write it, never before, and
  sending it clears the date as any contact does. The server refuses one for
  someone closed, marked do not contact or without an email.
- **It sends no email.** "Open in Gmail" opens Gmail's own window with the
  text filled in, in whichever account is signed in there; a follow-up or an
  answer is copied, and Gmail opens on the emails with that person. The admin
  then says it was sent, unless Gmail is linked (below).
- **Spam Act:** writing to anyone needs where their address was
  found and a line saying how to stop; someone marked do not contact can't be
  written to, or logged as contacted (409).
- **The pipeline** (`20261229000500_sales_pipeline.sql`; design:
  `docs/design/sales-crm.md`). Four tracks (`host`, `venue`, `sponsor`,
  `funding`), each with its own columns (`TRACK_COLUMNS`, `lib/sales.ts`). A
  column is one of the five stages or, inside `talking`, a `step`: send
  `placeOf(column)` to move someone there. The rules for what's next
  (`stepFor`), today's queue, the board and the numbers are pure functions in
  the same file; a host's value is worked out from `lib/fees.ts`, never stored.
- **Where someone is around their own event**
  (`20261230000200_sales_event_cycle.sql`; `eventCycle`, `lib/sales.ts`) is
  worked out, not stored: an event within 6 days is "Event this week", within
  21 "Event soon", up to 14 days after "Just had an event", further off "Event
  later", else "No date known". It goes by the day an admin typed
  (`sales_people.event_on`, with `event_name` and `event_link`) and, for someone
  linked to an approved organiser, the day their next live event starts and the
  day their last published one ended, whichever is nearer; one coming up counts
  before one just been. Today puts replies first, then anyone with an event
  coming up (soonest first), then one just been, then the longest overdue
  (`eventOrder`, `todayQueue`); new people the same way. An event in that
  window is also a step by itself when nothing else is due (`eventStep`:
  "Pitch now" or "Follow up", due today, never late), until we've been in touch
  since it came within 21 days or since it was; not while a reminder is set, and
  never for anyone won, closed or marked do not contact. The List filters by it
  (`?event=`). Without that migration everyone is read with no event and only
  saving one answers 503, so the code may go live first.
- **A trigger** (`private.sales_people_rules`) runs on every write, whoever
  makes it. It clears a step the column has no place for and the closing
  details of someone open, gives a new person to whoever added them and an
  unowned one to whoever first contacts them, and records each change of track,
  stage or step in `private.sales_moves`. Who did it travels in
  `sales_people.moved_by`, which is always emptied again: a query is one
  statement (`lib/server/db.ts`), so nothing else could carry it.
  `sales_moves.by_hand` says whether an admin did it, also once their account
  is gone. A move Gmail made isn't contact by itself: only what it logged is,
  so removing that entry takes the contact back.
- **Its API** (`/api/admin/sales`, admins only, `private, no-store`):
  `GET board` is everyone as a card, with what's been done summed up
  (`SalesActivity`) but no history; `GET people/{id}` adds their log, moves and
  `marks` (below);
  `PATCH people/{id}` takes `was`, what the changed fields showed on screen, and
  saves nothing if one has changed since (409, `code: "person_changed"`).
  Closing needs a reason, "not now" a later day, and "other" a note. A linked
  organiser account shows totals from `organisers`, `events` and
  `ticket_types`: orders and buyers are never read. The board has the first 500
  characters of someone's notes (`notesCut` says there's more), which only the
  List's search reads, and the first 300 of their latest entry's: whole ones
  could pass Vercel's 4.5 MB limit on an answer. Every other answer has them
  whole, and only those may be shown as the notes or edited: changing long notes
  without `was.notes` is 409 `person_changed`. `GET /api/admin/sales` is what the page
  before this one loads: it's kept only for tabs open during the deploy, and
  can go in the release after.
- **`updated_at`** is what Gmail compares an email's time with, so only a change
  an email could undo moves it: stage, closing, reminder and address
  (`TIMED_FIELDS`, `lib/server/handlers/sales.ts`). Moving it for a note would
  hide a reply that hasn't been read yet.
- **Someone closed** opens again when they reply or we meet, logged by hand or
  read from Gmail. Our own email, call or message opens only someone who said
  "not now", from the day they said. Gmail's reply opens them at once, even with
  Claude off or down. If Claude then says it was automatic, `sort_sales_reply`
  closes them exactly as they were (`sales_people.reopened_from`), as if it had
  never come, unless an admin has moved them or set a reminder since. A reply
  Claude never sorts, like an organiser's, leaves them open.
- **Without that migration** the page and its API answer 503. Emails with people
  in the tracker are still logged, and a venue found in Gmail is offered as a
  sponsor. Run the SQL before deploying the code.
- **One inbox is one person**, however its address is written
  (`private.email_key`): a unique index, `sales_people_inbox_key`. A second one
  is refused (409), or skipped and counted in a pasted list, and Gmail doesn't
  offer one either.
- **More than one address** (`20261231000060_sales_named_emails.sql`;
  `lib/server/handlers/sales-emails.ts`): `sales_people.email` stays someone's
  main address, with a short name in `email_label` ("CEO"); their others are
  `private.sales_person_emails`, each with its name and where it was found, in
  order, at most 10 (`MAX_SALES_EMAILS`). `/api/admin/sales/people/{id}/emails`
  adds one (`POST`); `…/emails/{emailId}` changes it or, with `{main: true}`,
  swaps it with the main one, names and sources included
  (`private.make_sales_email_main`; not for someone marked do not contact, and
  `updated_at` doesn't move), or removes it (`DELETE`). One inbox is still one
  person, main or not: a unique index on the others' `email_key` and a trigger
  on each table (`sales_people_address_free`, `sales_person_emails_rules`),
  under a lock on the address, refuse it (409), and a new person at someone's
  other address is skipped as one at their main address is. Someone with others
  keeps a main one (400). Do not contact covers every address: any of theirs
  asking to stop marks them (`private.stop_sales_address`), one that asked and
  was deleted can't be another address of anyone who may be contacted, nor can
  someone with one be unmarked (409), and when someone marked loses one, or is
  deleted, each is remembered as the main one is. Gmail reads every address of
  each person: what we send to any of them and what comes back from any is
  theirs (an email to two of them is logged once), a reply counts once we've
  written to any of their addresses, a request to stop counts for the address
  that wrote, and none of them is offered as someone new. A person's addresses
  are read as one (`sales_mail_checks.email` holds them sorted), so one added or
  changed is read from the start. Without that migration everyone has one
  unnamed address and the board reads `emails: []`; saving another, or a name,
  answers 503.
- **Do not contact:** everyone who marks or unmarks someone is kept in
  `private.sales_marks`, with when, and shown in their record (`marks`; `by` is
  null when their own email asked). Only a caller whose screen showed the mark
  can take it off: `was.doNotContact` must be `true`, or it's 409
  `person_changed`. Nobody who may be contacted can have an address or phone
  number that asked us to stop (below): `private.sales_people_stopped` checks
  it in the transaction that saves, so it holds whatever else is being saved.
  A stop read from Gmail counts for the address that wrote it
  (`private.stop_sales_address`), even if its person was given another address
  or deleted while it was being read.
- **Personal details:** names and work contact details of people we approach.
  Deleting a person (`private.delete_sales_person`) deletes their history and
  any offer of them from Gmail. Nothing is deleted by itself.
- **Who added and deleted whom** (`20270106000000_sales_people_history.sql`):
  `private.sales_people_history` keeps one row for each person added (a
  trigger, `sales_people_added`, by `created_by`, however they were added) and
  each deleted (`private.delete_sales_person(person, by)`, in the same
  transaction as the deletion; `lib/server/sales-history.ts`): when, by which
  account, their track and a keyed hash of their main address
  (`private.sales_address_hash`), never the address or a name. It's never
  changed or removed (a trigger refuses both) and no API reads it: the owner
  reads it in the SQL editor. The one-argument `delete_sales_person`, which the
  code from before it calls, records a deletion by nobody known. Without that
  migration people are deleted as before and nothing is recorded (logged once).
- **What outlives a deletion** is a hash of the address, in
  `private.sales_found` (`20261229000400_sales_mail_privacy.sql`), so Gmail
  doesn't offer them again. If they were marked do not contact it's marked
  `stopped`, and adding that address again is refused (409), or skipped and
  counted in a pasted list. So is their old address when it's changed or
  cleared, by a trigger (`sales_people_address_changed`), also when the same
  change unticks do not contact. The phone number of someone marked
  who has no email is refused for anyone else who may be contacted, while they're
  in sales and, remembered the same way, once they're deleted or it's changed.
  However it's written: `private.sales_phone_key` (+61 as 0, a mobile's missing
  0, no extension; two numbers in one field aren't told apart). Someone with an
  email is remembered by that alone: a venue's number can be a colleague's too.
  An address is a hash of `private.email_key`, so one Gmail address written with other dots or a `+tag` is the same person. Both are
  keyed with a random key the migration made (`private.sales_hash_key`): it works
  with the Gmail link off and no setting changes it. Never delete that row, or
  everyone who asked us to stop is forgotten. If one of them asks us to write
  after all: `delete from private.sales_found where address_hash =
  private.sales_address_hash('<their address>')`, or
  `private.sales_phone_hash('<their number>')`. `20261229000500` needs that
  migration and stops, changing nothing, without it. With neither, someone marked
  do not contact can't be deleted (409), as nothing would remember them.

### Sales tracker: Gmail

Off until `SALES_GOOGLE_CLIENT_ID`, `SALES_GOOGLE_CLIENT_SECRET` and
`SALES_MAIL_KEY` are set; Claude's part until `SALES_CLAUDE_API_KEY` is
(docs/DEPLOYMENT.md, "Sales tracker's Gmail link"). Off, the page shows only
the week's counts and the cron does nothing.

- **Read-only.** The one permission asked for is `gmail.readonly`
  (`lib/server/sales-mail.ts`). An admin links a mailbox at the site's own
  domain through Google's page and comes back to `/admin/sales/connected`
  (never one of the site's own, `Deps.siteAddresses`: `EMAIL_FROM` and the
  support address. Those are refused, and one that becomes one stops being
  read. The account in `SMTP_USER` can be a person's own with those as aliases,
  so it can be linked, and the site's mail in it is left alone as below;
  `Deps.smtpLogin`); the
  link is signed for that admin, lasts 10 minutes and uses PKCE. The refresh
  token is stored encrypted (AES-256-GCM, bound to the mailbox). Disconnecting
  deletes it with the people only found in that mailbox, and takes back
  Google's permission; when Google can't be told, the page asks the admin to
  remove it in the mailbox's Google account.
- **Only sales mail.** Left alone, whoever is in the tracker:
  - mail from one of the site's own addresses, or written to one and not to the
    linked mailbox (tickets, orders, support), and anything marked automatic
    that we sent;
  - mail from someone this mailbox hasn't written to before. That's per
    mailbox: write to someone and have them answer in the same one. Someone who
    writes first is logged by hand;
  - in the mailbox that is `SMTP_USER`, everything sent that wasn't written in
    Gmail itself (a Message-ID at `mail.gmail.com`), and its bounces: the
    site's older emails aren't marked automatic, and Gmail can put the
    mailbox's own address in their From;
  - for Claude, replies from people won, marked do not contact, linked to an
    organiser account or at an organiser's contact or sign-in address (logged,
    never opened; checked again just before each is, so one of these asking us
    to stop has to be marked do not contact by hand), and, when looking for new people, answers to someone else's email.

  Known limits: a sender is who Gmail delivered the email as from (bounces only
  count from Google's own address, and for someone this mailbox wrote to);
  sales emails sent from the `SMTP_USER` mailbox with another mail app aren't
  counted, as they look like the site's; and an out-of-office reply without the
  usual headers counts as a reply until Claude sorts it.
- **Whose emails a mailbox is read for** (`searchedIn`,
  `lib/server/sales-sync.ts`): by who added each person (`created_by`), as
  they are at the time of the run. A mailbox is searched for someone its
  linker (`connected_by`) added, and, when an admin linked it, for anyone an
  admin added. So a sales account's people are read only in its own mailbox,
  and an admin's mailbox is never read for an address a sales account chose:
  only an admin, or whoever added someone, can give them a new address
  (`mayGiveAddress`, `handlers/sales.ts`). That covers the cron and the runs
  straight after linking or adding someone from "found in Gmail". Logging, bounces and Claude's sorting all go by it. Someone whose
  adder is no longer on the team (another role, banned, deleted, or gone so
  `created_by` is null) isn't read in any mailbox, and a mailbox whose linker
  isn't on the team isn't opened at all: disconnect it, or it shows as not
  read for over an hour (below).
- **Each run** (`runSalesMail`, `lib/server/sales-sync.ts`; the `sales-mail`
  cron, and right after linking) takes one mailbox at a time under a lease:
  1. logs emails to and from the addresses in the tracker it's read for (a
     year back the first time), matched on the headers, once per person by Message-ID
     (`private.log_sales_mail`), and moves the person on. An email to several
     of them is logged for each, and counts as one in the week's total. An
     entry logged by hand takes on its email instead of being counted twice;
  2. notes automatic replies, newsletters (`List-Unsubscribe`, `List-Id`,
     `Precedence: bulk`) and bounces, which aren't replies. One that came
     through a group address at the site's own domain is an ordinary email;
  3. has Claude sort each reply into a label and one line
     (`private.sort_sales_reply`); a request to stop sets do not contact. It's
     given what they wrote, above or below the quoted email, or all of it when
     that leaves nothing. Its line is kept without links, codes, addresses and
     phone numbers;
  4. has Claude look at the start of sent emails (90 days back the first time,
     or from when it was linked for the `SMTP_USER` mailbox) to one person who isn't in the tracker, and offers the sales ones under
     "found in Gmail". Members, buyers and organisers are never looked at.
     Someone added from there has their emails read straight away. An admin
     sees and answers every offer; a sales account only those found in a
     mailbox it linked (`offersOnlyFrom`, `handlers/sales-mail.ts`: the list,
     and so its count, leaves the others out, and answering one is 404), as
     an offer sums up someone's sent email.
- **A lot of mail** is read the oldest first, in stretches of at most 100
  emails (`readSince`). Each finished stretch moves the person's
  `sales_mail_checks.checked_at`, or the mailbox's `searched_at` for sent mail,
  so a run that's out of time carries on from there next time.
- **The site's own emails** all say `Auto-Submitted: auto-generated`
  (`mailOptions`, `lib/server/email.ts`).
- **Spam and Trash aren't read:** Gmail leaves them out of a search. A reply
  that went to Spam is only picked up if someone moves it to the inbox within
  about an hour.
- **What's kept:** the date, a hash of the Message-ID, Gmail's id and Claude's
  line. Never an email's subject or text. An address that isn't sales is kept
  as a keyed hash only (`private.sales_found`), so it isn't looked at again.
- **What Claude gets:** the reply's own words, or a sent email's subject and
  start, and not who it was to; addresses and phone numbers are taken out. It
  can only answer in a fixed shape, so nothing written in an email can make it
  do anything (`lib/server/sales-claude.ts`).
- **Failure:** a check that doesn't finish is tried again next run, from the
  same place: the mailbox's `checked_at` only moves once everything was read.
  A token Google refuses shows "connect it again" and is reported to Sentry
  once. When the last good check is over an hour old (`STALE_MAILBOX`), the
  page says since when, and Sentry gets a report once a day. Claude failing is
  separate (`sorting_failed_since`, `SORTING_DOWN`): the emails still count as
  read, and after an hour the page says replies have no summary, with a Sentry
  report once a day. Nothing from an email is logged or reported.
  - One email Gmail can't give (asked twice) is passed over; more than three in
    a stretch, and the check fails.
  - Bounces are read from the last good check on, so none is missed when a run
    is out of time before them. Hostile mail can't hold a run up: the patterns
    in `sales-mail.ts` take time in step with the length, which is capped.
  - Claude down, over a limit or refusing the key stops its part for that run
    and uses up nothing. When it only fails on some emails, it's asked about a
    fixed test line (`claudeWorks`): if it answers, it was the emails. A reply
    is then given up on after three tries and stays without a summary; a batch
    of sent emails is halved until each one behind it is alone, and only those
    are left out. At most 60 questions a run (`MAX_CLAUDE_CALLS`), plus that
    test, and one email at a time in the run after a failed one.

