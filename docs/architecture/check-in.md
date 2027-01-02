[Architecture index](README.md)

## Check-in

Door check-in for an organiser's own events, and by admins for
platform-managed organisers' events (`lib/server/handlers/check-ins.ts`,
`supabase/migrations/20261021000000_ticket_check_in.sql`,
`20261021130000_check_in_followups.sql` and
`20261023000100_review_hardening.sql`, `lib/ticket-code.ts`), with the door
scanner at `/dashboard/[eventId]/check-in` (`components/check-in/*`,
`lib/check-in/*`; design in `docs/design/check-in.md`).

- **The scanner page.** The camera decodes QR codes with the browser's own
  `BarcodeDetector` where it reads QR (Chrome on Android), otherwise with the
  `barcode-detector` ponyfill (ZXing-C++ as WebAssembly), loaded only on this
  page from our own copy under `public/vendor/zxing-wasm/<version>/` (no
  third-party request at the door; cached as immutable, `next.config.ts`).
  Codes can also be typed (`lib/check-in/manual-code.ts`). One request at a
  time, an 8-second timeout, and a result panel per scan: Let in, Don't let
  in, or Not verified (`lib/check-in/door-copy.ts`). An answer the client
  doesn't recognise fails closed (Not verified). A scan that wasn't verified
  keeps its request id for a minute, so scanning that code again replays the
  server's original answer. While live, the camera and the reader are
  watched for stopping without an error (`lib/check-in/camera-watch.ts`): the
  scanner restarts itself once, then says it stopped and offers Resume
  camera, rather than looking live. A reader that keeps answering but never
  finds a code can't be told from an empty frame; the door's notice that few
  tickets are checked in (`lib/check-in/low-scans.ts`) is the backstop. The
  panel for `already_checked_in` offers "Undo check-in" for the ticket's current admission (the result's `checkInId`),
  as well as Undo on undoable rows in Recent scans.
- **The app's door** (`mobile/src/door/`, the native app plan) uses the
  same endpoints and the same rules: `scan-machine.ts` is a port of the
  web's `useDoorScan` (holds, returns, same-code filter, request ids kept
  for a minute through the shared `lib/check-in/unresolved-scans.ts`, fail
  closed), with the web's words from `lib/check-in/door-words.ts`. Its
  Offline door (staff override, off by default) queues let-ins on the phone
  and replays them oldest first, one at a time, yielding to live scans:
  `admitted` is synced; a refusal or an unknown outcome needs review; 404
  and 409 couldn't sync; 401 pauses until someone signs in again; 429 waits
  for Retry-After; no answer or a 5xx backs off. No backend change: see the
  accepted limits below.
- **The code is the ticket.** A ticket code is 8 characters from a 32-letter
  alphabet without 0/O/1/I, split 4-4 (`7KQM-2HXD`): 40 random bits, one
  `crypto.getRandomValues` byte per character (32 divides 256, so
  `byte % 32` has no bias), unique as `tickets`' primary key (a clash is
  retried with fresh codes). The QR
  carries `SH1:` plus the code. Check-in accepts either form, in any case,
  with surrounding whitespace (`parseTicketCode`); anything else is an
  `invalid` scan, not an error. No separate token: the only way to test a
  code is check-in, which needs the organiser's login (or an admin's, for a
  platform-managed organiser's event), only ever covers that organiser's
  events, and is rate-limited.
- **External events** have no Sheltüh tickets: a scan, an undo and the
  summary are a 409 for the owning organiser, or an admin for a
  platform-managed organiser's event (anyone else still gets 404).
  A scan isn't preceded by a read of the event: the `ticket_check_ins_guard`
  trigger refuses the log row, so the whole call rolls back (nothing logged,
  no allowance used) and the API answers 409. An undo reads the event only
  after `undo_check_in` found nothing (it has taken one allowance hit by
  then).
- **Who.** The approved organiser who owns the event (`requireApprovedOrganiser`;
  ownership is checked again inside `check_in_ticket`), and admins for events
  of platform-managed organisers (no owner account; owner decision, 21 Oct
  2026), whatever that organiser's status. Anyone
  else's event is a 404, an admin's included (an organiser's event, or one
  that doesn't exist); a non-admin without an approved organiser a 403;
  signed out a 401. An admin who also owns an organiser checks in for its
  events as usual. For an admin, the API reads the event first and passes
  the platform-managed organiser to `check_in_ticket` / `undo_check_in`, so
  the same atomic step, idempotency, per-account rate limit (the admin's)
  and log apply, with the admin as the acting account. The database enforces
  the split whatever the API does: `ticket_check_ins_guard` refuses a
  check-in row for a platform-managed organiser's event unless its actor is
  an admin (`auth.users.raw_app_meta_data ->> 'role'`, the `app_metadata`
  the API reads), and one by an admin who isn't the owner for an organiser's
  event (`ticket_check_ins_actor_allowed`; the API answers 404, nothing
  logged or counted). The door page lets an admin straight through to the
  console; the API decides. A per-event staff table (scanner or supervisor)
  is the planned way to add door staff.
- **Outcomes** (`POST …/check-ins {code, requestId}`, always 200):
  `admitted` (the ticket is now checked in; carries the `checkInId` to undo),
  `already_checked_in` (with the first check-in time, and the `checkInId` of
  the ticket's current admission so the door can undo it from there; absent
  when there's none on record; re-entry is refused),
  `not_admissible` (its order isn't `paid`, e.g. refunded in Stripe: the
  ticket is void), `other_event` (one of the organiser's other events, named),
  `transferred` (the ticket was sent to someone who accepted it and this
  isn't its live code: nothing marked; see "Ticket transfers") and `invalid`
  (malformed, unknown, or another organiser's ticket). A recipient's issued
  code is looked up as its ticket. Every outcome but `invalid` also returns
  the ticket type, "ticket n of N" in the ticket email's order (ticket type
  id, then code) and the scanned code's last four characters (also kept on
  the log row, `scanned_last4`, for the recent list and undo).
- **Errors mean "couldn't verify".** 400 (`code` not a string, `requestId` not
  a uuid), 404, 409 (a request id reused for another code), 413 (body over
  1 KB), 429 or a network failure: nothing was marked, and the scanner must
  say verification is unavailable, never that someone is in.
- **Retries are safe.** The client sends a fresh uuid per scan and reuses it
  for that scan's retries. A request id already logged for the event returns
  the original result unchanged, with no new row: a retry after a lost
  response says `admitted`, not `already_checked_in`. A replayed
  `already_checked_in` carries the admission it saw only while that's still
  the ticket's current one. The submitted code must resolve to the logged
  one (the organiser's ticket, or nothing for an `invalid` row), else 409
  with nothing logged: a retry always resends its own code, so a different
  one is a client bug or tampering, and replaying would describe another
  ticket.
- **Atomic and race-free.** One transaction: event (key share), the caller's
  rate-limit row, an advisory lock on (event, request id), the order (share),
  the ticket (update). Two scans of one ticket at once: exactly one is
  admitted. `fulfil_order` and `record_payment_refund` lock the order first
  and never lock tickets, so a refund and a check-in can't deadlock: whichever
  commits first wins, and a refund that wins makes the scan `not_admissible`.
- **Check-in ids are random.** `checkInId` (an admission's, a log entry's,
  an undo's) is the log row's `public_id`, a uuid. The log's sequential key
  never leaves the database: consecutive ids would show an organiser how
  many check-ins the whole platform logged in between. Undo looks an
  admission up by (event, public id); anything that isn't a uuid, an old
  numeric id included, is a 404 without a query.
- **Undo** (`POST …/check-ins/{checkInId}/undo {reason}`): reverses an
  admission, with a required reason (3–200 characters counted in code
  points, `MIN_UNDO_REASON_LENGTH` / `MAX_UNDO_REASON_LENGTH` in
  `lib/api/types.ts`, shared by the API and the dialog; cleaned like a
  message). Returns `undone`, `not_checked_in` (undone already) or
  `superseded` (admitted again since); 404 if it isn't an admission of this
  event. Logged with the reason.
- **Rate limit**: 600 check-ins and undos per account per 5 minutes
  (`take_rate_limit`, bucket `check_in`; `CHECK_IN_LIMIT`), then 429 with
  nothing logged. Retries count.
- **Summary** (`GET …/check-ins`): checked in and sold (tickets of `paid`
  orders) per ticket type with capacity, and the newest 20 log entries
  (result, time, ticket type, last four characters of the code, an undo's
  reason, whether an admission can still be undone, and, for a seated
  ticket of this event, its seat: `seat {section, row, seat, kind}`, absent
  otherwise, including for `other_event` entries and once a refund has
  freed the seat).
- **Privacy.** A scan shows no buyer identity: no name, email or order id,
  anywhere in check-in (the organiser's Orders view, a separate feature, is
  where buyers' names are, and check-in does not read it). The log stores the event, ticket code (never the
  text of an invalid scan), acting account, result, an undo's reason and the
  time, and responses show only codes' last four characters. Every response
  is `private, no-store`. Deleted 25 months after the event ends
  (`purge_analytics`).

### Accepted limits (check-in)

- **One shared organiser login.** Everyone on the door signs in as the
  organiser (or, for a platform-managed organiser's event, as an admin), so
  the log can't tell door staff sharing a login apart, and they share one
  rate limit (600 per 5 minutes, roughly 2 a second sustained; enough for a
  few doors, not for a large venue's opening rush). Per-event staff accounts
  are the planned fix.
- **No offline mode on the web.** Every scan needs the server; without a
  connection the web's scanner can only say verification is unavailable.
- **The app's Offline door trades certainty for a moving queue.** With the
  per-phone "Offline door" switch on (off by default) and Sheltüh
  unreachable (no answer, the 8-second timeout, or a 5xx), staff may let
  someone in to be checked later. It's never shown as "Let in": that only
  ever comes from the server. Limits:
  - **Two offline phones can both let in one copied ticket.** Each phone
    only knows what it scanned itself (its guard refuses a code it already
    admitted, let in or had refused), and the app never downloads the
    event's codes or hashes. The second let-in is flagged when it syncs:
    the server answers `already_checked_in` and the phone lists it under
    Needs review (last four characters, ticket type, the answer, when it
    was let in).
  - **The counters leave out unsynced let-ins.** The counts are the
    server's; the phone says how many of its own let-ins are still
    waiting ("Plus 3 let in offline on this phone").
  - **The log shows the sync time**, not the time staff let them in: the
    replay is an ordinary check-in with the original scan's request id.
  - **Replays share the account's rate limit** (600 per 5 minutes) with
    every live scan on every phone on that login. Each phone paces its
    replays (at most one a second, and 300 in any 5 minutes), pauses them
    for the Retry-After of any 429 it sees, live or replayed, and keeps
    that wait across a restart. Several phones replaying at once after an
    outage can still use up the allowance between them, so live scans
    there may get "Too many scans" (Not verified) until it frees up.
  - **The guard only remembers while the switch is on.** Codes are
    recorded for the guard only while "Offline door" is on, so a code
    scanned before it was turned on isn't refused offline.
  - **A fabricated QR in the ticket format is accepted offline** if staff
    let it in: the phone can only check the format. Its sync answers
    `invalid` and it's listed under Needs review.
  - **When an event's 2,000 rows are full, the oldest settled ones go**
    (synced let-ins, reviewed ones, and the guard's record of the server's
    answers), so the guard can forget the oldest codes it saw at a very
    large event.
  - **Unsynced let-ins exist only on that phone.** Signing out on
    purpose, from the door or from the app's Me tab (the same account and
    session; both warn with the number first), or another account signing
    in deletes them, and Sheltüh never checks them. A session that simply
    expires keeps them, encrypted, for the same account.
  - **At most 2,000 per event per phone** are kept; when every one of
    them is still waiting to sync or needs review, the phone refuses new
    offline let-ins rather than drop any.
  - Storage: SQLite in the app's sandbox, each row AES-GCM encrypted with
    a key in the keychain (`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`), bound to
    the account, event and kind; a stored code is cut to its last four
    characters 24 hours after it settles (`mobile/src/door/offline/`).
    Not encrypted, because SQLite queries them: the account's user id,
    event ids, each row's kind, state and times, and the on/off settings.
    `secure_delete` is on and a wipe VACUUMs. A wipe deletes the key
    first; if the rest fails, a keychain marker makes the next sign-in
    finish it, whoever signs in.
  - NetInfo checks reachability with a HEAD of the API's own origin
    (there's no health route), not Google's `generate_204`.
- **A screenshot of a QR admits whoever arrives first.** The code is a
  bearer credential: a copied ticket gets in once, and the real holder then
  sees `already_checked_in` (with the time, so staff can judge). Undo
  (offered right on that refusal panel) plus a manual decision is the remedy.
- **Only paid orders admit.** A refunded order's tickets are refused; a
  partial refund leaves them valid (see "Refunds made in Stripe"); a
  disputed order stays `paid` and admits.
- **Timing.** An unknown code and another organiser's ticket return the
  same bytes, but the second does one more lookup's work; telling them
  apart by response time would need many precise measurements against a
  rate-limited endpoint, by an organiser.
- **A retried undo** whose response was lost says `not_checked_in` rather
  than `undone` (undo has no request id): the ticket's state is the same.

