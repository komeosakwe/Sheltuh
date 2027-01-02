[Architecture index](README.md)

## Buyer email checks

A mistyped address used to mean tickets nobody could receive, and nobody but
support could fix it. Now every address a checkout takes is checked before
anything is written, the paying browser can move its order to the right
address once, and support can at any time while the order's ticket email
job still exists (support finds the order through it; sent jobs are purged
after 90 days: see "Support's change")
(`20261130000000_order_email_changes.sql`; owner decisions 1–12 and Q1–Q7).

**The checks** (`lib/server/email-domain.ts`, over `lib/email-typos.ts`,
which the checkout UI shares for its "Did you mean …?" hint). For every
checkout email, paid or free, general admission or seated, and every new
address of a change, in order:
1. the format (`isPlainEmailAddress`): 400 `fieldErrors.buyerEmail` (a
   change: `fieldErrors.email`);
2. a special-use name (`isSpecialUseDomain`: `.internal`, `.local`,
   `.localhost`, `.test`, `.invalid`, `.example`, `home.arpa`, `.onion`,
   and anything under them) can't receive email: 400 `email_no_mail`
   before any lookup (so the host's resolver is never asked about them),
   for support's change too;
3. a domain on the hand-picked typo list (`EMAIL_TYPO_DOMAINS`: gmial.com,
   gmail.con, gmail.com.au, hotmial.com, bigpond.con …) is refused, 400
   `code: "email_typo"` with `suggestion` (the address with the domain
   corrected, the part before the `@` as typed), even if the domain has a
   mail server: a typo domain's mail server isn't the buyer's. Support's
   change skips this list (they've checked the address with the buyer);
4. a known provider (`KNOWN_MAIL_DOMAINS`: Gmail, Outlook, Yahoo, iCloud,
   the Australian ISPs …) is accepted without DNS;
5. anything else is looked up (`Deps.mailDomain`, `lib/server/mail-domain.ts`,
   Node's own resolver, no dependency): MX, or with no MX an A or AAAA
   record (RFC 5321's fallback), accepts; NXDOMAIN, a null MX (RFC 7505) or
   neither record is 400 `code: "email_no_mail"` (with a `suggestion` when
   the domain is one edit from a popular provider). Each query has one try
   of 1.5 seconds and the whole lookup 2.5 seconds; a timeout or DNS error
   is accepted (fail open). Definite answers are cached in memory per server
   instance for 10 minutes (at most 1,000 domains).

A per-client allowance (`email_domain_lookups`, 30 per 10 minutes, on
`take_client_rate_limit`) bounds the lookups one client can cause, because
a refused email never reaches the checkout limits; over it the lookup is
skipped and the address accepted. It fails open without a client IP or
`STRIPE_WEBHOOK_SECRET`. A paid checkout's replay is answered before any of
this. `EMAIL_DOMAIN_CHECKS=off` (server-only) leaves the format as the only
check: the switch for a typo-list false positive or a DNS problem on the
host (and what the journey harness runs with: its buyers are
`@journey.test`). Only the domain is ever looked up; neither the address nor the domain
is logged. The 400's message never repeats the address.

**Stripe.** A paid order's address prefills Stripe's form
(`customer_email`, as before), and the webhook keeps ours over what Stripe
reports (Payment flow, step 3). Stripe's own receipt, if receipts are on,
goes to the address Stripe has and isn't updated by a change (owner
decision Q6).

**The order access token** (`lib/server/order-access.ts`). The order id
can't tell the paying browser from anyone else: the ticket email's "View
your ticket(s)" link carries it, so whoever got a mistyped email has it
too. The token is HMAC-SHA256 of the order id under its own label
(`sheltuh/order-access/v1`), salted from `STRIPE_WEBHOOK_SECRET` as the
client and order keys are: nothing is stored, and neither stored key can be
turned into it. Only a paid checkout's own answer carries it
(`CheckoutResult.orderAccess`: the 201, and a replay to the same client; a
replay from another client is a 409 with nothing). A replay to a request
with no client key (no client IP, or no `STRIPE_WEBHOOK_SECRET`) has no
token (`replayAccessSecret`): such an attempt is bound to no client, so its
replay could reach anyone else without one who has the Idempotency-Key. The
same goes for a reused order's 201 (a retry of an attempt that failed, as
after a 503): it's a replay of that attempt, so it carries the token only
for a client with a key. The browser keeps it in
localStorage, keyed by a SHA-256 of the order id (`orderAccessKey`,
`lib/order-fingerprint.ts`: the full digest, so two orders never share an
entry; never the id itself), with each save and removal reading the list
again straight before writing it (`lib/order-access.ts`, the frontend's), and sends it in the `x-order-access` header, never in a
URL. It's compared in constant time. No secret, no token (every change is
then a 404). Rotating the secret invalidates every token.

**What the confirmation page sees** (`GET /orders/by-session/{id}`,
`withOrderEmail` in `lib/server/order-email-view.ts`). With the token, for a
paid card order whose event hasn't ended: the full `email` and `emailChange`
(`{allowed: true}`, or `{allowed: false, reason}` with `order_not_paid`,
`changed_by_support`, `ticket_scanned` or `email_already_changed`, from
`private.order_email_change_block`). Once the event has ended, the token
shows what anyone sees (below), with `emailChange: {allowed: false,
reason: "event_ended"}`: the token stays in that browser's storage for up
to 180 days, on a device that may not stay the buyer's, and after the event
there's nothing left to fix. Once support has changed it (any support
entry in the log, not only the newest), the paying browser too gets neither the address nor the masked one, only
`emailChange: {allowed: false, reason: "changed_by_support"}`: its token may
be on a device the old address's holder still uses (often why support was
asked). Without the token: the masked address as before, until the email
has been changed (by anyone); after that, none (owner decision Q7), so the
old address's holder doesn't learn the new one. The browser forgets its
token (`forgetOrderAccessIfFinal`, `lib/order-access.ts`) as soon as the
server says `event_ended`, `ticket_scanned` or `changed_by_support`, in a
read or a change's 409: none of them can ever be changed from there again.
One exception (see "Ticket transfers"): the token is also the paying
browser's proof of control for sending the order's tickets, so after
`ticket_scanned` it's kept while the order still says this browser may send
a ticket (`transfers.canSend`) or cancel an offer (an offer's `canCancel`):
`neededForTickets` in the ticket page's `needsAccessForTickets`. A buyer of
four who's been scanned in can still send the other three from that phone.
`event_ended` and `changed_by_support` still end it (the server stops
honouring it for sends then anyway).
The change's own 200 is the same `CustomerOrder` as the read (`withWallet`
included), so the page keeps its wallet buttons.

**The buyer's change** (`POST /orders/by-session/{id}/email`,
`lib/server/handlers/order-email.ts`). Once per order (decision 4: the
partial unique index), only for a paid card order, before the event ends,
before any of its tickets has been admitted at the door (an undone
admission still counts), and never after a support change (409
`changed_by_support`, "Contact support to change this email again": only
support changes it from then on). In order: the id's shape (404, no query); one hit
on the client's allowance (`order_email_change`, 10 an hour, 429); the
token, else 404 with the same body as an unknown order; one hit on the
order's allowance (`order_email_change:order`, 5 a day, keyed on an HMAC of
the order id, taken only with the token so the link's holder can't use up
the buyer's attempts); the checks above; then
`private.buyer_change_order_email`, which re-checks everything under the
locks. An address with a confirmed account is refused (decision 6), 409
`email_has_account` worded "Contact support to use this address" without
saying an account exists (Q3), unless it's the signed-in caller's own
confirmed address (Q1: the handler passes the caller's id only when their
verified email is the new address, and the database refuses any other
account). The same address ignoring case is `unchanged`: nothing written,
the change still available. A change makes the ticket email pending again
(due now, fresh attempts) and sends it straight after the answer, to the new
address only. Nothing more is sent to the old address, except a send
already in flight when the change commits. The change takes the ticket
email job's lease in the same transaction, and a worker reads again, straight
before calling the mail provider, that the lease is still its own and in
date and that the order is paid with the address it's about to send to
(`stillToSend`, `lib/server/email-outbox.ts`): a worker that read the old
address before the change sends nothing, and the job, pending again, goes
to the new address. What's left is the moment between that read and the
provider accepting the message (a single query's round trip, then the SMTP
hand-off): a change that commits then can't stop it, nor recall a message
the provider already has (or a reminder or organiser message read before
the change); the worker's finish is `lease_lost` and the ticket email goes
again, to the new address. The QR codes and ticket codes
don't change (decision 8). The log keeps both addresses masked.

**Support's change** (`POST /admin/emails/{jobId}/change-email`, at
`/admin/emails`, where an order is found by its reference). Any time (after
the event, after a scan, after the buyer's change) and to any address, an
account's included (Q2), but the address must pass the format and DNS, and
a reason is required and logged with the admin. The reason may not contain
an email address (400 `fieldErrors.reason`, "Leave email addresses out of
the reason"; tested on its NFKC form, so a full-width "＠" or "．" counts):
it is kept in full and shown to every admin, while the log keeps addresses
masked. The 200 is `{result, job}` (`AdminOrderEmailChangeResult`:
`changed`, or `unchanged` for the same address). 20 an hour per admin, taken only for a change made
and undone with it. A support change ends self-serve changes for good (see
above). Support checks the caller paid for the order first (the runbook,
`docs/supabase-setup.md`, "Buyer email changes": the payment's date, amount,
card's last 4 and the card's expiry against Stripe; the expiry because the
old address's holder has the ticket email, and may have Stripe's receipt).
The admin search finds an order by its
ticket email job, and sent jobs are purged after 90 days, so an order whose
ticket email was sent more than 90 days ago can't be found or changed there
("Not built yet"). The previous address isn't told of a support change
(owner decision; an open item below).

**What follows the new address by itself.** Everything that emails or
matches a buyer reads `orders.buyer_email` when it runs: resends, the
day-before reminder, organiser messages to ticket holders (but one queued
before the change isn't sent to the new address: below), the organiser's
Orders view and its export, and Who's Going (`set_going` matches a paid
order's email, so the new address's account can opt in). No index or other
table holds the address.

**For the Privacy Policy** (Q5; wording is the owner's): the domain of the
address a buyer types is looked up in public DNS (only the domain, never the
address, and nothing is kept beyond a short in-memory cache); a change of an
order's email is logged with both addresses partly hidden (`m***@example.com`),
who made it and, for support, why, kept as long as the order; the full
address is shown back to the browser that paid, on the confirmation page;
and the device that paid keeps a token for the order in its browser storage.

### Accepted risks (buyer email checks)

- **The old address keeps working tickets** (decision 8). The first ticket
  email goes out within seconds of payment, so a mistyped address almost
  always has the tickets (QR codes and the ticket page's link) before
  anyone can change it. A change re-sends to the new address but revokes
  nothing; the first scan wins, and a scan by the wrong holder ends
  self-serve changes (support can still change the address).
- **The token can be lost**: another device, cleared storage, a private
  window, or the iOS installed app versus Safari (a redirect-based payment
  method can return outside the app's window). All of these go to support.
  Rotating `STRIPE_WEBHOOK_SECRET` invalidates every token.
- **A script injected into our pages could read the token**, the same
  exposure as the Supabase session, also in localStorage. An HttpOnly,
  SameSite=Strict cookie scoped to the order's API path would avoid it, but
  is a new pattern; not now.
- **Account-existence oracle.** The 409 `email_has_account` says that some
  confirmed account has the address (the wording doesn't, but the code
  does), and a refusal doesn't use up the order's one change. The per-order
  limit is a one-day window that renews, so one card purchase can test 5
  addresses a day, every day, for as long as its order stays changeable
  (until the event ends, a ticket is scanned, or the change is used), and
  more purchases test more; 10 an hour per client also applies. Accepted:
  each order is a real card purchase, and the answer is only "some account
  has it".
- **DNS on the host** is unverified for latency and availability on Vercel.
  It fails open, and `EMAIL_DOMAIN_CHECKS=off` turns it off. A domain the
  buyer chooses makes our resolver query that domain's DNS servers (only the
  domain leaves us).
- **A typo-list false positive blocks a real address at checkout**; only
  the switch lifts it (support can't bypass it at checkout). The list is
  hand-picked and tested against the known-good list.
- **Stripe may let the buyer edit the prefilled email** (unverified, sandbox
  checklist item 12); our address wins either way.
- **Jobs queued before a change keep the old address's recipient hash**: a
  rare duplicate day-before reminder. An organiser message queued before the
  change is sent to neither address (`deliverHolderMessage` compares the
  order's address's hash with the recipient's: skipped as "the order's
  email changed after the message was queued"), unless the old address
  still holds another paid order for the event, which it then goes to. A
  message sent after the change reaches the new address as usual.
- **The previous address isn't told of a support change** (owner decision:
  no notice email). Its holder learns of it only from the confirmation page
  no longer showing the address. Open item if support changes turn out to be
  abused.
- **One secret for many keys.** The order access token is derived from
  `STRIPE_WEBHOOK_SECRET`, as the client and order keys are; a separate
  `ORDER_ACCESS_SECRET` (rotated on its own, without touching the webhook)
  isn't built. Open item.
- **A Who's Going opt-in made by the old address's account isn't withdrawn**,
  as with refunds today.
- **Two scans**: the account check reads `auth.users` by `lower(email)` (as
  invites do), and the admin's reference search is a prefix match on the
  outbox's order ids. Both are fine at this size.
- **Stripe could refuse a `customer_email` our pattern accepts**: the
  checkout's existing 500 path.
- **A paid `buyerEmail` stays optional on the API for one release**, for
  pages cached before the UI asks for it.
- **Migration order.** Written as `20261127000000`; renamed to
  `20261130000000` when merged, because production had already applied
  `20261128000000`, `20261128000100` (organiser profile) and
  `20261129000000` (event banner fit), and an older version applied after
  them would be refused by `supabase db push` without `--include-all` and
  break the SQL editor runbook's filename order. No project ran it under the
  old name.

