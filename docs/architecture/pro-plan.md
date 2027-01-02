[Architecture index](README.md)

## Pro plan

(`supabase/migrations/20261229000000_host_plans.sql`,
`lib/server/host-plan.ts`, `lib/server/pro-billing.ts`,
`lib/server/handlers/host-plan.ts`, `lib/server/handlers/insights.ts`,
`lib/api/pro.ts`.) A host is on Free unless an admin gave them Pro or they
pay for it. Nothing that was free depends on the plan: Pro only adds reports.
The ticket fee is the same on every plan (`lib/fees.ts`).

**The check.** `getHostPlan` reads the two private tables; `requirePro`
throws 402 with `code: "pro_required"`. A host has Pro while:

- free access is running (up to the end of its last day in Melbourne), or
- the copy of their subscription says `active` or `trialing` (a cancelled
  one stays `active` in Stripe until the day it was paid to), and it isn't
  more than 3 days past its renewal, or 1 day past a cancelled one's last
  day: later than that Stripe's event was lost, and it reads as `ended`, or
- it says `past_due`, for `PRO_GRACE_DAYS` (14) from when we first saw it.

Any other status, one we don't know included, is Free. Pro is offered
(`billing.available`) to any approved host who doesn't have it, whatever the
copy says: checkout asks Stripe before refusing. Suspended hosts get
none of the reports (`requireApprovedOrganiser`) but keep the plan and portal
routes, so they can cancel. Suspending doesn't cancel a subscription.

**Free access** (`POST /admin/organisers/{id}/pro` and `…/pro/end`): a last
day (today to two years on) and a reason, both on the organiser's log as
"Free Pro access". Only for approved organisers; ending works at any status.
Giving it, and suspending a host, closes the checkout pages they have open.

**Limits.** An account can load 60 of these reports a minute, and 120 of the
free analytics (`REPORT_LIMITS`, `lib/server/report-limit.ts`): 429 with
`Retry-After`, taken after every other refusal. One report runs two queries at
a time, so it never holds the whole pool.

**The reports** (`GET /organisers/me/events/{id}/insights` and
`…/insights/compare`) are counts and times, never a buyer. Sales are defined
as in "Organiser analytics": `paid` orders by when they were placed, tickets
in people, money less partial refunds.

- *Sales pace*: running totals by days before the event, in its own time
  zone, beside the host's 5 newest earlier events that are over, still
  published and sold here. `atThisPoint` compares at exactly the same
  distance, in time that passes; it's null for an event that wasn't live yet
  that far ahead. `usual` needs 3 earlier events of 30 or more tickets that
  were.
- *When tickets sell*: by hour and weekday in the event's zone. `enough` from
  100 orders.
- *Arrivals*: check-ins by quarter hour, with `door` (`lib/door-scans.ts`)
  saying whether tickets were scanned at all. `enough` from 50 scanned.
  Check-in times go 25 months after the event.
- *Ticket releases*: when each type first went on sale, its first and last
  sale, and when it first sold out. A type that was waiting when the event
  went live opened when the one above sold out, or when it was stopped waiting
  (the logged edits: a lock change or an admin's), whichever came first. What
  wasn't recorded is `unknown` or null, never guessed: the order of types
  changed, a change wasn't logged, or the event was taken down and published
  again with no sale before. `sold_out_at` more than 25 hours after the last
  order is the back-fill's time, not the sell-out's, unless a logged edit cut
  the quantity at that moment.
- *Side by side*: each event's whole life, through the same `totals()` as its
  own analytics. No conversion rate unless views were counted all along.

Below the minimums (`INSIGHT_MINIMUMS`) the counts are still sent, and the
screen should draw no conclusion from them.

**The screens** (`components/analytics/pro/`, `components/pro/`,
`components/admin/OrganiserProAccess.tsx`; the sums and wording:
`lib/insights.ts`). They read the plan through `useHostPlan`
(`lib/auth/useHostPlan.ts`), one shared answer per account. Until it says the
host has Pro, can buy it or has a subscription to manage, every page is
exactly as it was, loading and failures included, and no report is asked
for: `tests/ProHidden.test.tsx` compares the markup, and anything new about
Pro should be added to it.

- The four reports are at the bottom of an event's own analytics; side by
  side is `/dashboard/analytics/compare`, linked from the overview. An
  admin's view of someone's analytics has neither.
- `/dashboard/pro` is the host's plan. With nothing to show it's the "not
  here" page. Back from paying it asks for up to half a minute whether
  Stripe has told us, and never offers Pro again meanwhile. A host who isn't
  approved gets a link to it in place of their dashboard if they've ever
  subscribed.
- While Pro is on sale, a host without it sees one line where the reports
  would be, in the event report and the overview. Nowhere else.

**Billing is off** unless `PRO_BILLING=1` and `STRIPE_PRO_PRICE_ID` are both
set (`proBillingFromEnv`). Off, `plan/checkout` is a 404 `billing_off`. It's a
subscription on the platform's own account, bought on Stripe's Checkout page
and managed on Stripe's customer portal; no connected account is involved.
Before each checkout the Stripe price must be active, A$, monthly and
exactly `PRO_PRICE_CENTS` (`lib/plans.ts`, what `/pricing` shows), or nothing
is sold. The customer is recorded before the checkout opens, existing
subscriptions are read from Stripe first, and an open page is reused, so a
host isn't sold two. If it happens anyway the admins are emailed. A page
stays open an hour at most, and one at another price is closed. Opening the
customer portal reads the subscription again too.

**The webhook** (the same endpoint). `customer.subscription.created`,
`.updated` and `.deleted` only say it's time to look: `syncHostPlan` reads the
customer's subscriptions from Stripe and saves the one that counts, so events
may repeat or arrive in any order. Overlapping reads are numbered
(`sync_started`), and an older one never overwrites a newer (`sync_applied`).
If Stripe can't be read it answers 500 and the event comes again. A customer
deleted in Stripe has no subscription, and the next checkout makes a new one.
This runs
whether or not billing is on. Subscription checkouts (`mode: "subscription"`)
are never looked up as orders; a refund or payment intent that no order has
is ignored, as before; a dispute of a Pro payment is emailed as one, not as
an order that can't be found.

**Order of release.** Before the migration every host is on Free, the reports
are 402, giving free access is 503 `pro_unavailable`, and nothing can be
sold (`hostPlansMissing`). An app without this code never reads the tables.
Turning billing on: `docs/DEPLOYMENT.md`, "Selling Pro".

### Accepted limits (Pro plan)

- Access follows the last state read from Stripe; there's no timed check. If
  its events stop arriving, a host whose subscription ended early (refunded
  and cancelled at once, say) keeps Pro until 3 days past the renewal they
  had paid to, and one whose subscription renewed loses it then, until they
  open checkout or the billing page or the next event comes. The admins are
  emailed (once a day at most) when that host next opens the plan page or a
  report.
- Suspending a host doesn't cancel their subscription.
- A renewal's receipt and failed payment emails are Stripe's own (Dashboard
  settings). The app sends none.
- Free access and a subscription can overlap if the free access is given
  second; it doesn't pause what they pay.

