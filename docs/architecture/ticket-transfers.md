[Architecture index](README.md)

## Ticket transfers

"Send ticket to a friend" (`supabase/migrations/20261203000000_ticket_transfers.sql`,
`lib/server/handlers/ticket-transfers.ts`, `lib/server/ticket-transfers.ts`,
`lib/ticket-transfer-rules.ts`). Dark-launched behind
`NEXT_PUBLIC_TICKET_TRANSFERS` (`lib/ticket-transfers-flag.ts`): off stops new
sends only; offers already made can be viewed, accepted, declined and
cancelled, received tickets keep working at the door, and sent tickets stay
sent. Built in stages: the database, the API, the door, the redaction, the
UI, the emails, the organiser's view and the admin log (below) are in;
reminders to holders and recipients' wallet passes follow.

**The emails** (`lib/server/ticket-transfer-email.ts`, on the shared 1120 kit
`lib/server/email-kit.ts`, to Latte's frames; the ticket is the ticket
email's own poster ticket, `ticketCard`, Figma "Ticket email v3"). Each is an outbox job
(`transfer_offer`, `transfer_accepted`, `transfer_declined`,
`transfer_expired`, `transfer_ticket`), drained after the organiser emails in
the cron and, kind by kind, straight after a send, accept or decline
(`sendTicketTransferEmailsSoon`: the five kinds share one `DRAIN_BUDGET_MS`,
30 s, so the routes' `maxDuration` of 60 s covers the whole run). The names
quoted in them are held to the person-name rules (`parsePersonName`) and,
for the sender's and the holder's, refused if only Sheltüh may use them
(`isReserved`, as for member names: "Sheltüh Support", "Admin"):
- **The offer**, to the address typed: the poster ticket *locked* (a faded
  pattern that doesn't decode, `public/email/ticket/qr-locked.png`, checked
  with ZXing; no code of any kind; no organiser's ticket note, which is for
  holders), Accept and Decline
  (`/tickets/accept#token=…`, `&decline=1`), "How it works", "Don't forward
  this email: whoever accepts first gets the ticket.", the event's details
  ("View event page"), host and "Before you go" (the organiser's rows as plain
  lines, "Entry: …", as Latte draws the box). The link's token (32 random bytes) is minted per
  attempt by the worker, its hash stored first; earlier copies stay valid.
- **Accepted** (who now holds it, the accepting address masked only when it
  isn't the one typed), **declined** and **expired** (the QR still works;
  "Send to a friend" until the cut-off; if the ticket was checked in
  meanwhile, only "It's been checked in at the door, so it can't be sent
  on."), to the order's current
  `buyer_email` (a holder's re-send: the address they accepted with).
- **The recipient's ticket**, to the accepting account's address, in the
  offer's pattern: "From {sender}", "Your ticket to {EVENT}.", the live poster
  ticket with their issued code and its QR (`cid:`), their
  received page, the details and "Before you go"; no order, amounts, or
  "ticket n of N". Its footer, like the offer's, names the sender ("…because
  {sender} sent you a ticket on Sheltüh.").
- **The buyer's ticket email** (built or resent after the send) shows a sent
  ticket as sent ("Sent to {name} · accepted {date}", "This QR code no longer
  works"): no code, no QR, no wallet link; the wallet badges are the first
  ticket still theirs; numbers are kept. It offers "Send a friend their
  ticket" only while sending is open (`ticketSendingOpen`: the flag, the
  ticket's price allowed, before the cut-off). Accepted risk (owner decision,
  14 Dec 2026, "all QRs in the email"): the buyer's original ticket email,
  sent before the transfer, keeps every ticket's original QR; the door refuses
  a sent-on ticket's old code as `transferred`.

Every kind is checked against its transfer's state when the job is read and
again straight before the mail provider (`stillToSendTransfer`: the lease,
and an offer still pending, unexpired and before the cut-off with its order
paid and event published; a decision still that decision, to the sender's
current address, and for declined and expired the ticket still the sender's
(`SENDER_STILL_HOLDS`: the order paid and no current holding but the sender's
own, so a late notice never says "Your QR code still works" after the ticket
was sent again and accepted, or refunded) and not sent again since
(`NOT_SENT_SINCE`: no later offer of the ticket, including a send that
expired this overdue offer in its own transaction); a ticket still the
current holding of a paid order): a change meanwhile defers it a minute, and
the next read skips it. No token is minted for an offer that isn't open: the
insert itself checks the offer's state. Names are escaped as quoted text; none
becomes a link. Logs name the job id only.

**The owner's rules** (`TICKET_TRANSFER_RULES`, each passed to the database
as a parameter, so a change is one line with no migration): paid and free
tickets; until 2 hours before the event starts (send and accept; accept reads
the event's current start, so an event moved earlier closes its offers); once
per ticket; recipients can't send it on; an offer lasts 72 hours or until the
cut-off, whichever is first; the sender can cancel before it's accepted. No
money moves through Sheltuh.

**Identity.** `public.tickets` rows and codes never change: `tickets.code`
stays the ticket's identity (its primary key, its "ticket n of N" place and
the check-in log's key). All transfer state is in `private.ticket_transfers`.
Accepting writes a new `issued_code` and `wallet_serial` on the transfer row.
The door admits a ticket's live credential: its current holding's
`issued_code`, else `tickets.code`. So every existing reader of
`tickets.code` (the order page, the wallet routes, the ticket email and its
resends, the email change's resend, reminders) can only ever see the original
code, which stops working once the ticket is accepted; the order page and the
wallet routes also leave a sent ticket out altogether (below).
`tests/server/ticket-transfer-invariants.test.ts` scans the source: only the
migration and the transfer modules read `issued_code`.

**Who may send** (owner decision D1): the paying browser (the order access
token in `x-order-access`) unless support has changed the order's email (the
token may be on a device the old address's holder uses; the API and, under
the order's lock, `create_ticket_transfer` / `cancel_ticket_transfer` refuse
it: `owner_only`), or a signed-in account with a verified email equal to the
order's `buyer_email`, ignoring case (never +tag or Gmail-dot folding). The
order's link alone sees only that a ticket is on offer or was sent, and can't
send or cancel; its 403 names the buying address masked only where the page
shows it (a settled order whose email was never changed). **Who may accept** (O1): any signed-in account with a verified email
(the recipient's ticket email goes to it), not necessarily the address it was
sent to: the link's token is the capability (hashed at rest, one acceptance,
an expiry, never logged, lookups rate-limited). Not the buyer's own account
(by email), nor the sender's (`own_ticket`). The account that accepted, its
email then, the name it confirmed and when the organiser notice was shown are
recorded. Declining needs no sign-in.

**The ticket page** (`GET /orders/by-session/{id}`, and every answer that's
its order: `ticketPageOrder`): each ticket has `ticketNumber` (type, then
code: stable whatever is sent on, and the wallet routes' `?ticket={n}`); an
offer in progress is the ticket's `transfer` (its status and expiry; with
control also its id, the recipient's name and masked address, and
`canCancel`); a ticket sent and accepted moves to `transferredTickets` with
when (with control also the confirmed name, and the accepting address masked
only when it isn't the one the sender typed, D4), and never a code (the SQL leaves the code out; the mapper drops any entry
with `sent` from `tickets` too). While the flag is on, `transfers` says
whether this request may send (`sign_in`, `closed`, `unlisted`) and each
ticket's `canSend`. With control (and only then) it also carries the
buyer's name, `buyerName` (never once support has changed the order's
email, and not for the paying browser after the event ends: see "Organiser
orders"); control is worked out at most once per answer, and only when the
order may show a name or sending needs it. The wallet routes 404 a sent ticket's number (looked up by
number, not position, and the serial query excludes it), and every other
ticket keeps its number and serial.

**The recipient** sees only that ticket: the offer (`TicketOffer`), and once
accepted their received ticket (`ReceivedTicket`, by the transfer's id, the
accepting account only) with their own code while it's valid, a transfer
reference (`#` + 8 hex of the transfer's id) and never the order's id or
reference, the buyer's name or email, amounts or the order's other tickets.
My tickets (`GET /me/tickets`) lists each ticket the account accepted on the
same terms, without the code: valid and upcoming while they hold it and the
event hasn't ended; `void` (and past) once its order is refunded or it's sent
on. One difference: a list card keeps the published event's public details
(date, venue, photo) when it's void, where the received page drops them. The sender's order card counts only the tickets they still hold, and is
past once every one has been sent.

**The door.** `check_in_ticket` looks a code up as a ticket's code, else as an
issued code. A scan whose credential isn't the live one is `transferred`
("Don't let in. This ticket was sent to someone else."; nothing marked, one
log row, described like `not_admissible`, decided under the ticket's lock and
before `not_admissible`). A scan row that names a ticket (every result but
`invalid`) keeps the scanned credential's last four (`scanned_last4`), shown
in the recent list and when undoing; `invalid` and undo rows, and rows from
before the migration, have none. A request id replayed with the ticket's
other credential is a `conflict`, as for another ticket. Older door clients
show an unknown outcome as Not verified (fail closed).

**Who's Going, GET /me and My tickets** use `member_held_tickets`: a member who gave
away every ticket for an event can't opt in, and their opt-in is removed when
the transfer is accepted (so they can't keep messaging its attendees); a
recipient can opt in; `upcomingCount` counts held tickets (given-away ones
out, received ones in), and My tickets' `section` is upcoming only for them.

**The organiser and support.** The event's Orders view lists each order's
tickets sent on with their current holder's name and email, under the buyers'
rules and the holder's own notice (`holders`: "Organiser orders"); pending
offers aren't shown. Support's log is `/admin/ticket-transfers`
(`components/admin/TicketTransfersAdmin.tsx`, linked from the admin hub and
from Emails' "Find an order"): every offer newest first, or an order's or a
transfer's by its reference (`?reference=`), status in words, the sender, the
recipient's and the accepting address masked only, and "Cancel offer" with a
reason for one still waiting (an accepted one can't be undone in v1).

**Refunds** (D9): a refund of the buyer's order voids the recipient's ticket
(the order isn't paid: `not_admissible` at the door, `void` on the received
page). The recipient isn't emailed in v1.

**Expiry** is lazy (a send expires the ticket's overdue offer first; an
accept of an overdue one expires it) and swept by the email cron
(`expire_ticket_transfers`, 200 a run), each queueing the sender's
`transfer_expired` email.

**Limits** (`TICKET_TRANSFER_LIMITS`): sends 20 an hour per client, 10 a day
per order, 10 a day per signed-in account; 3 offers a day per recipient
address across all senders (bucket `ticket_transfer_to:` and 40 hex of
`email_recipient_hash`, the bucket's 64-character limit); 300 offers a day
platform-wide (the shared Workspace SMTP quota); views 60, accepts 30,
declines 30 and cancels 30 an hour per client; accepts 10 an hour per account;
admin cancels 30 an hour; 5 offers per ticket (any outcome), 20 pending per
signed-in sender, 10 received tickets per account per event. The per-client
limits fail open, logged, without a client IP or `STRIPE_WEBHOOK_SECRET`.

**Locks**: event (share), order (share), ticket (update), transfer (update),
then outbox and rate-limit rows, in every step; the rate-limit hits last,
rolled back with any refusal. `check_in_ticket` takes the same prefix;
`record_payment_refund` takes the order first (for update), so a refund and a
transfer step serialise on the order; the sweep locks transfer rows only, with
`skip locked`. An accept first takes a transaction advisory lock on its
account (`ticket_transfer_accept:` and the user id), before any row lock (so
it can't join a lock cycle): one account's accepts run one at a time, and the
held cap (10 per event) is enforced exactly. The pending cap (20 per sender)
isn't locked: two sends of different tickets at the same instant can both
pass it, bounded by the account's 10 sends a day. A signed-in sender's or
canceller's email is re-checked against the order's `buyer_email` under the
order's lock (`owner_only`), so an email change after the API's check can't
let the old address's account through. `tests/server/ticket-transfer-races.test.ts`
(real Postgres) races accept against accept, cancel, decline, a check-in, a
refund, an opt-in and the sweep, two accepts of one account at the cap less
one, and two sends.

**The UI** (Latte's 1120 frames; the full ticket is the poster ticket, `components/tickets/FullTicket.tsx`, which the emails draw too since Dec 2026):
- **Sending**, on the ticket page (`/checkout/success`, `components/CheckoutConfirmation.tsx` and
  `components/tickets/MyTicketView.tsx`): Manage order's "Send ticket to a friend" and the full-screen ticket's
  Send, for a ticket the API says `canSend`, open `components/tickets/SendTicketDialog.tsx` (the 480 dialog
  from 768, the bottom sheet below: their name, their email, the sender's own name, and a Privacy Policy link).
  A ticket on offer keeps its QR with a "Waiting for Sam to accept" strip and Cancel; a sent one is the
  Transferred ticket card (no code). A toast (`components/ui/Toast.tsx`) confirms a send or cancel. Signed in,
  the page's `GET /orders/by-session/{id}` also sends the account's bearer token (`getOrderBySession`'s
  `getToken`), so the buyer signed in with the buying email gets control, and the order is read again
  (quietly) when an account signs in after it was read. Without control, Manage order's row says to sign in
  (or switch account) with the buying email; the order id waits in this tab's sessionStorage under
  `sheltuh:return-order` (`lib/ticket-transfer-return.ts`), and the sign-in's `next` carries only
  `/checkout/success?send={n}` (never the order id: OAuth puts `next` in Supabase's redirect URL). `?send={n}`
  brings ticket n into view and opens Send for it once the order says it can be sent.
- **Accepting**, `/tickets/accept#token=…` (`app/(account)/tickets/accept`, `AcceptTicketFlow`), in the
  account frame: the token is read from the fragment (`useFragmentToken`, `lib/link-token.ts`; `&decline=1`
  from the email's Decline opens the decline question) and taken out of the address bar, then kept only in
  this tab's sessionStorage under `sheltuh:ticket-offer` for the sign-in round trip: never a query string,
  cookie or localStorage. It's forgotten once used, once the server says it can't be, and on the person's own
  Sign out (`AuthContext.signOut`, global); the page's Switch account signs out locally and keeps it. Opening
  only reads (`POST /ticket-transfers/view`). The full ticket shows with its QR locked (a placeholder that
  encodes nothing, and no code of any kind). Signed in: "Your name" (shared with the organiser, said so) and
  Accept, then `/tickets/received/{transferId}` (`ReceivedTicket`, account-gated: the recipient's own QR, no
  order data, the transfer's reference).
- **Headers and analytics**: `next.config.ts` sends `Referrer-Policy: no-referrer` and
  `X-Robots-Tag: noindex, nofollow` for `/tickets/accept` and `/tickets/received/:path*` (and their pages'
  metadata says the same). Analytics never keeps a fragment, and replaces the id in
  `/tickets/received/{id}` with `[transferId]` (`sanitizePathname`, `lib/analytics-privacy.ts`).

### Accepted risks (ticket transfers)

- **A forwarded or leaked offer link** (O1, the owner's choice): whoever
  accepts first with any verified account gets the ticket, and in v1 it can't
  be undone. Mitigations: one acceptance; 72 hours or the cut-off; the sender
  can cancel until then; the sender is told who accepted (masked address when
  it differs); the token only ever in a fragment, hashed at rest and never
  logged; the limits above. The data model supports an admin reversal later
  (a new transfer back to the buyer superseding the holding).
- **Resale and refund fraud** (D9): sell, send, then get refunded voids the
  recipient's ticket. Recipients can't send on; organisers and support see
  transfers (the organiser's Orders view and the admin log); the ToS covers
  resale (the owner's wording).
- **Static wallet passes** keep showing the sender's old QR; the door says
  "sent to someone else".
- **Code collisions**: issued codes and new ticket codes share one space
  (the unique index, accept's check and `tickets_code_not_reissued`); an
  insert and an accept of the same 40-bit value at the same instant is a
  negligible race.
- **Deploy order**: the ticket page's query reads `private.ticket_transfers`,
  so the migration must be applied before this release runs (it is additive:
  the previous release runs with it applied).
- **A deadlock between an accept and the buyer deleting their account at the
  same instant** is possible (the deletion locks the account, then its
  profile, then sets the transfer's `sender_user_id` to null; the accept
  locks the transfer, then the buyer's profile, to serialise with
  `set_going`, and removes their Who's Going row): Postgres aborts one, which
  is retried.
- **Typed details** (the sender's and recipient's names, the recipient's
  address) are kept on accepted offers; support can blank them on any decided
  offer on request (`details_redacted_at`, placeholders only, once;
  `docs/supabase-setup.md`).
- **Admin list's sender**: a buyer whose account was deleted since reads as
  the paying browser.
- **`member_held_tickets` isn't inlined** (it pins `search_path`), so
  `set_going` reads all of one member's held tickets to ask about one event:
  bounded by one person's tickets.
- **Privacy**: new personal data: the sender's typed name; a third party's
  typed name and email (deleted 30 days after the event unless accepted); the
  holder's confirmed name and email (shown to the organiser, with notice,
  for 12 months after the event). Support withdraws a holder's details on request
  (`holder_details_withdrawn_at`, `docs/supabase-setup.md`). The Privacy
  Policy wording is the owner's.


