[Architecture index](README.md)

## Promo codes

A host's code takes a percentage or a dollar amount off tickets of one event
(`supabase/migrations/20261228000000_promo_codes.sql`, `lib/promo-codes.ts`,
`lib/server/promo-codes.ts`, `lib/server/handlers/promo-codes.ts`). General
admission only, one code per order.

- **The price.** The server lowers `unitPriceCents` in the order's own lines
  before anything else is worked out, and keeps the full price beside it
  (`OrderLineItem.promo`: `codeId`, `code`, `fullPriceCents`, on the lines the
  code made cheaper). Fees, Stripe's amounts, refunds, payouts, emails and
  analytics read those lines or the order's totals, so none of them knows
  about codes. The client sends the code's text and nothing else that counts.
  The maths is `promoPriceCents` (`lib/promo-codes.ts`), per ticket (per group
  for a group ticket): only 100% off makes a ticket free, with no fee.
  Everything else stops at A$1.00 (`MIN_PAID_TICKET_CENTS`), a dollar amount
  above the ticket's price included; a percentage's discount is rounded half
  up to the cent. A ticket that ends up no cheaper isn't covered, nor is a
  group ticket by a 100% code (`ticket_types_group_paid`). The database
  refuses an order that breaks this (`orders_promo_code_price`). The booking fee is
  worked out on the discounted price, whoever pays it.
- **At checkout** (`createCheckout`). `promoCode` is part of the attempt's
  fingerprint (last, only when there is one, so a basket without a code hashes
  as before), and a repeat of a request is answered before the code is looked
  at: a replay keeps its first answer even once the code has ended. Then the
  code is read, with the attempt's own kept order left out of its uses, and
  the lines are priced. A refusal looks at the attempt once more, so a double
  click that loses the last use to its twin gets the twin's answer. A code that
  makes the whole order free takes the free path (see "Free tickets"), with
  every limit there; Support Sheltüh is then refused. One that makes some of
  the tickets free while others still have to be paid for is refused (400
  `promo_code_free_tickets_alone`, `refuseFreeBesidePaid`; the database too):
  the free tickets a person can have are counted on wholly free orders. A seated checkout with a
  code is refused. A checkout without one never reads the codes.
- **The limit.** Uses are counted, never stored (`promo_code_uses`), and only
  for a code with a limit: `paid`
  orders with the code, and `pending` ones with something to pay. The pending
  order is the reservation, so an order that expires, fails, is cancelled or is
  refunded in full gives its use back with nothing to undo; a part refund
  doesn't. A guest's unconfirmed free booking holds none. One order is one use,
  however many tickets.
- **The binding check** is the `orders_promo_code` trigger, on every insert
  into `orders` whose lines carry a code, whichever path makes it. It locks the
  code's row, then reads its state in the next statement, so the count includes
  the orders it waited for: buyers after the last use are decided one at a
  time. It also sets `orders.promo_code_id`. Lock order: the event, the code,
  then ticket types and seats. The app's look before it is only for a friendly
  answer; the trigger's refusal is the same 409.
- **One client's share.** A client's unpaid card orders can hold at most half
  of a limited code's uses, rounded down, at least one and never more than
  five: past that its next checkout is a 409 `promo_code_busy` ("try again in a few minutes"),
  so unpaid checkouts from one place can't hold all of a code with more than one use.
  The same trigger decides it (`orders_promo_code_client`), under the code's
  lock, so checkouts at once can't pass it together; the app looks first
  (`clientHoldsItsShare`), before the checkout limits are taken, so waiting
  for a code doesn't use up a connection's checkouts. The client is the
  checkout attempt's `client_key`, found by `checkout_attempts_order_idx`;
  without a client IP there's no such limit. Paid orders and a code without a
  limit aren't counted.
- **A payment is never refused over a code.** `fulfil_order` doesn't look at
  it, so a checkout opened before the code was turned off, ended or had its
  limit lowered is charged, and honoured, at the price it was opened at.
- **A guest's free booking** is checked again when its link is confirmed
  (`confirm_free_order`): the code must still be on and have a use left, and
  the ticket must still cost what it did (or have become free). The last day is
  judged at the time of booking, not of confirming. Otherwise 409, and nothing
  is issued. With no use left (409 `promo_code_busy`) the booking stays as it
  is and the link still works, since a use may come back (a refund, or a
  higher limit); any other refusal ends the booking. Any later migration that redefines `confirm_free_order` must keep
  both checks.
- **Guessing.** Every code that can't be used gets one identical answer (409
  `promo_code_invalid`, `PROMO_CODE_INVALID`): no such code, off, ended, used
  up, another event's, or not for these tickets. The lookup is a POST, so a
  code is never in a URL, and codes are never logged. 60 wrong tries per client
  per 10 minutes (`PROMO_CODE_LIMIT`), lookups and checkouts together. Each try
  takes its hit before the code is looked at, so tries at once can't get past
  the limit, and a code that can be used for the basket gives that one hit back
  (`giveBackOneHit`; a counter never goes below 1), so buyers sharing one
  address don't use the limit up. Lookups of any code also have a far looser
  limit, 600 per client per 10 minutes (`PROMO_LOOKUP_LIMIT`). Both fail open,
  logged, without a client IP or the secret, as the checkout's other limits.
  Wrong codes are counted per event as well, across every client: more than
  300 in 10 minutes (`WRONG_CODE_ALERT`) emails the admins, at most once an
  hour per event, without the codes. That count never refuses anyone.
- **The host's side.** At most 20 codes an event (`MAX_PROMO_CODES_PER_EVENT`),
  3 to 20 letters and digits, stored in upper case. On/off, the limit and the
  last day can change; the code, its discount and its tickets can't. The last
  day runs to midnight in the event's own zone. A code any order has used can't
  be deleted (the orders' foreign key), only turned off.
- **Either deploy order works.** Before the migration no code is valid, the
  host's routes answer 503 `promo_codes_unavailable`, and checkouts without a
  code are unaffected (`promoCodesMissing`). After it, an app without this
  feature makes orders as before.

### Accepted limits (promo codes)

- An open card checkout holds its use until it's paid, cancelled or closed at
  its 15-minute deadline (by the sweep within about 2 minutes more), so a
  nearly used-up code can refuse buyers while others are paying. It's held for
  longer while the payment isn't settled: Stripe can't be asked, or has the
  payment but it hasn't cleared ("Checkout pay deadline").
- The try limit and the share of a limited code are per connection, so buyers
  sharing one address share them: a small code can be busy for one of them
  while another pays, and wrong codes from one count for all.
- A code with only a few uses can be held by unpaid checkouts, for as long as
  new ones are opened: each closes at its deadline, as above, but nothing
  limits how long a code can be held in all. A host can raise the code's limit
  meanwhile, or turn it off and make another.
- If the app is rolled back after the migration, a guest confirming a free
  booking whose code has ended gets a generic error; nothing is issued.

