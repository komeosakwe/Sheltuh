# Runbooks

Written steps for two things worth having ready before they're needed:
[cancelling an event and refunding everyone](#cancelling-an-event-and-refunding-everyone),
and [backing up and restoring the database](#backing-up-and-restoring).
Try each once in test mode, on the preview site and its own database.

## Cancelling an event and refunding everyone

The app has no "cancel event" button. Cancelling is: tell the buyers, take
the event down, refund every payment in Stripe, check nobody was missed.

1. **Agree it in writing with the organiser**, and note who decided and when.
   Buyers of a cancelled event are owed a full refund, booking fee included.

2. **Tell the ticket holders, while the event is still published.** The
   organiser's dashboard → the event → "Message ticket holders". Say it's cancelled, that
   everyone is refunded in full to the card they paid with, and that banks
   usually take 5 to 10 business days. One message a day per event, three in
   all, so write it carefully. Wait until the event's message history shows
   it sent: unpublishing stops any not yet sent. Buyers who turned off that
   organiser's messages don't get it: email those from the event's Orders tab
   (about the cancellation only).
   - If sales have to stop at once, do step 3 first and email the buyers from
     the event's Orders tab instead (about the cancellation only).

3. **Unpublish the event.** Admin → Events → the event → Unpublish, with
   "Event cancelled" as the reason. Sales stop straight away, the page can
   take a few minutes to go. A payment already under way is refunded
   automatically and its buyer is emailed.

4. **List what to refund** (Supabase → SQL Editor; it only reads):

   ```sql
   select o.id, o.stripe_payment_intent_id, o.total_cents, o.amount_refunded_cents, o.payout_method
     from public.orders o
    where o.event_id = 'THE-EVENT-ID' and o.status = 'paid' and o.total_cents > 0
    order by o.created_at;
   ```

   Keep the result with your notes. Free tickets have nothing to refund.

5. **Refund each payment in full, in Stripe** (Payments → search the
   `pi_…` → Refund):
   - `payout_method` is `destination`: tick **both** "Reverse transfer" and
     "Refund application fee", so the organiser's share comes back from them;
   - `payout_method` is `transfer`: tick neither. If the organiser has
     already been paid for the event, follow "Delayed payouts" in
     [`supabase-setup.md`](supabase-setup.md) to reverse their transfer.

   For more than a few, the [Stripe CLI](https://docs.stripe.com/stripe-cli)
   does the same, one line per payment. The key makes a repeated line refund
   once, not twice (keep the same key; Stripe remembers it for a day):

   ```sh
   # destination
   stripe refunds create --live --idempotency "cancel-pi_123" -d payment_intent=pi_123 -d reverse_transfer=true -d refund_application_fee=true
   # transfer
   stripe refunds create --live --idempotency "cancel-pi_123" -d payment_intent=pi_123
   ```

   Do one, check it in Stripe and in the app, then the rest. Refund from the
   list, not from memory. A refund needs the money to be there: if Stripe
   says the balance is too low, top it up (Stripe → Balances) and carry on.

6. **Check.** Each full refund marks its order refunded and voids its
   tickets by itself, usually within a minute. Run step 4 again: it should
   return nothing. Then Admin → payment exceptions
   (`GET /api/admin/payment-exceptions`): settle anything open for this event.
   A refund that fails, or that Stripe refuses, opens one and emails the
   admins.

7. **Afterwards.** Stripe keeps its processing fee on a refunded payment:
   record the cost. Keep the list, the message and the dates with the event's
   notes.

A postponed event is different: buyers who can't make the new date are
refunded one at a time (step 5), the rest keep their tickets.

## Backing up and restoring

### What is kept where

| What | Where | Backed up by |
|---|---|---|
| Accounts, events, orders, tickets, photos | Supabase Postgres | Supabase's own backups, and your exports |
| Event clips (video files) | Supabase Storage | **Not** in a database backup: keep the originals |
| Payments, refunds, payouts | Stripe | Stripe |
| Code and migrations | GitHub | Every clone |
| Settings and secrets | Vercel, and your password manager | The password manager |

### Setting it up

1. Supabase → the project → Database → Backups: see what the plan includes
   and how far back it goes. Daily backups need a paid plan; point-in-time
   recovery is an add-on that narrows what can be lost from a day to minutes.
   Decide how much you can afford to lose once tickets are on sale.
2. Once a month, and before any large migration, take an export too, so a
   copy exists outside Supabase. Use the **session** connection string
   (Connect → Session pooler), typed at the prompt, never saved in a file:

   ```sh
   read -rs DB_URL
   pg_dump "$DB_URL" --format=custom --no-owner --file "sheltuh-$(date +%F).dump"
   ```

   It holds personal information: store it encrypted, limit who can open it,
   and delete it after 90 days.
3. Twice a year, restore one into a new, empty project and open the site
   against it. A backup nobody has restored isn't known to work.

### Restoring

1. **Stop and write down the time** it went wrong, and what's wrong. If only
   a few rows are wrong, don't restore everything: restore a copy to a new
   project and copy those rows back.
2. **Stop new orders** while you work: pause the project in Vercel (its docs,
   "Pausing a project"). Don't delete anything.
3. **Take an export of the database as it is now** (above), even if it's
   damaged: it has the newest orders.
4. **Restore**: Supabase → Database → Backups → the last good backup, or the
   minute before the problem → Restore. The project is offline while it
   runs. Prefer restoring to a new project when that's offered: the old one
   stays as it was. Then `DATABASE_URL` and the Supabase variables in Vercel
   have to point at the new one, and the site be redeployed.
5. **Check the schema matches the code**:
   `npx supabase migration list`. If the backup is older than the last
   migration, run the missing ones, in order, before the site is back.
6. **Bring back what happened since the backup.** Stripe still has it:
   - in Stripe → Payments, filter from the backup's time to now;
   - an order that's in the database but not paid settles when its event is
     sent again: Developers → Webhooks → the endpoint → the event → Resend
     (Stripe keeps recent events only), or by itself within about an hour,
     with an alert, if it's under two weeks old;
   - a payment whose order isn't in the database at all can't be settled by
     resending. Copy the order from step 3's export, or refund the payment in
     Stripe and tell the buyer;
   - refunds since the backup: resend their `charge.refunded` events, or the
     tickets still work at the door.
7. **Check before reopening**: sign in, open an event, open a recent order's
   tickets, scan one, and look at Admin → payment exceptions. Then resume the
   project and watch the next real order go through.
8. **Afterwards**: write down what was lost and for how long. If personal
   information was exposed or lost, check whether it has to be reported under
   the Notifiable Data Breaches scheme: an assessment has to be finished
   within 30 days.
