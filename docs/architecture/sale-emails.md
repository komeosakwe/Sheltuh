[Architecture index](README.md)

## Sale emails

An email to an event's host when tickets to it sell
(`20261227000000_host_sale_emails.sql` and `20261227000100_host_sales.sql`,
`lib/server/host-sales.ts`, `lib/server/host-sale-email.ts`,
`deliverHostSaleEmail` in `lib/server/email-outbox.ts`): the event, what sold
by ticket type, the host's share, tickets sold so far out of the total, and a
link to the event's Orders tab. It never names a buyer or an order.

- **Recording a sale.** Trigger `orders_host_sale` writes one row to
  `private.host_sales` in the transaction that makes an order `paid`, so it
  covers the webhook, free bookings, guest confirmations and any path added
  later. That row is all a payment does: no email, no outbox write, no lock
  beyond the order's own, and an error is caught, so an order always
  completes. Orders paid before the migration have no row and are never
  emailed.
- **When it goes.** After the response, once the order's own ticket email has
  gone (`sendOrderEmailsSoon`, that event's email only), and by the outbox
  cron. `private.queue_host_sale_emails` queues at most one live job per
  event: due at once if the event has had no sale email in the last
  **30 minutes** (**3 hours** for an event whose tickets are all free),
  otherwise when those are up. Every sale made meanwhile joins it, so a
  sell-out is one email for the first order and one for the rest. A sale more
  than **48 hours** old is never emailed.
- **Limits** (`HOST_SALE_LIMITS`, `HOST_SALE_EMAILS_DAILY`). Per event,
  **10 in any 24 hours**; the tenth says so, and the next covers everything
  since. Per host, **30 in 24 hours**, of which up to 20 about free bookings
  only (the same numbers bound what's queued for a host at once), and hosts
  take turns in the queue. For
  the platform, **200 a day**, of which up to 100 about free bookings only:
  all email shares one mailbox, and buyers' tickets come first. Over the
  host's or the platform's, a job waits an hour without using an attempt, and
  sales made meanwhile join it. An email known not to have been delivered
  gives its place back (`returnSaleAllowance`). The admins get one ops
  alert a day when the platform's runs out (`raiseOpsNotice`,
  `lib/server/ops-notice.ts`: a log line, a Sentry issue when it's on, and an
  email to `OPS_ALERT_EMAIL`).
- **After every buyer's email.** A run leases `host_sale` jobs last, after
  tickets, reminders and organisers' messages, at most 20 a run.
  `lease_outbox_jobs` without a kind never takes one.
- **At most once per sale.** Other outbox emails may very rarely arrive twice;
  a second "you sold 2 tickets" would read as a second sale, so this one errs
  the other way. `start_host_sale_email` marks the sales just before the mail
  server is called. If nothing was delivered (it refused, or the connection
  failed before the message was handed over: `messageNeverSent`,
  `lib/server/email.ts`), the mark is cleared and the job retries as usual;
  after the last attempt its sales go in the event's next email. If the
  message was handed over and the answer never came, or the worker died, it
  may have been delivered, so it isn't sent again; the Orders tab has every
  sale.
- **Refunds.** Read again at send time and once more just before the mail
  server is called: an order refunded in full by then isn't reported, and an
  email with nothing left isn't sent. A later refund isn't emailed. A partial
  refund doesn't change the amount: the email says it's before any refunds.
- **The amount** is the host's share, after fees: ticket sales less the
  booking fees the host absorbs, as the dashboard counts it, never Support
  Sheltüh. The email shows the ticket prices, any fees the host covers, and
  says it is after fees. Free orders say "Free". A group ticket counts as the
  people it admits.
- **Who.** The organiser account's own confirmed address from Supabase Auth,
  as the welcome emails use, never the public `contact_email`; only while the
  organiser is `approved`. An organiser with no account gets none.
- **The switch.** On by default; Settings, "Notifications", "Sale emails"
  (`components/dashboard/SaleEmailsCard.tsx`,
  `/dashboard/profile#sale-emails`), linked from every sale email's footer.
  Off forgets the sales not reported yet, and sales made while it's off are
  never reported later.
- **Spam Act 2003 (Cth).** A service message: facts about the host's own
  sales, with no offer or promotion, so it needs no consent or unsubscribe
  link; the switch is there anyway. Nothing promotional may be added to it.
- **Deploy order.** The app and the migrations in either order. Without them,
  or with only the first, there are no sale emails, the switch isn't shown
  and everything else is unchanged (one warning in the log). Run the two files
  one after the other, each on its own and off-peak: neither locks both
  `public.orders` and the outbox, so they can't deadlock with a payment or a
  send. Each waits at most 5 seconds for a lock and changes nothing if it
  times out, so it can be run again. The first adds its kind to the outbox's
  checks around the rules already there; a later migration that retypes
  `email_outbox_kind_check` or `email_outbox_kind_key` must keep `host_sale`.
- **Rolling back the app.** Delete the pending jobs, which the earlier release
  never sends and which would show as overdue: `delete from
  private.email_outbox where kind = 'host_sale' and status = 'pending';`.
  Sales recorded meanwhile are only emailed if the app is back within 48
  hours of them.

