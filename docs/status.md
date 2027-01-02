# Snapshot — verify against git and GitHub

Branch status and load-test results as last recorded. Not imported into any
agent's context: it goes stale fast, so check `git branch -r`, open pull
requests and `supabase/migrations/` before relying on it.

## Branches (recorded 29 Dec 2026; merge status rechecked against origin/main 2 Jan 2027)

**Built, not merged or live** (merge only when the owner says so; database
changes are applied by the owner before the code that needs them):

| Branch (`claude/...`) | What it adds | Database change first |
| --- | --- | --- |
| `app-complete` | The native app, including in-app checkout (card, Apple Pay, Google Pay), seat picker, payment switch and limits, "I'm going" count, promo codes, sharing | Yes, the app's migrations |
| `share-counts` | Counts of shares per event and share method | Yes |
| `audit-combined` | Server hardening, security headers, admin two-step sign-in, self-serve account deletion, retention jobs | Yes |
| `audit-wave3` | Further hardening on top of `audit-combined`, secret scanning in CI | No (after `audit-combined`) |
| `local-token-check` | Optional local check of sign-in tokens on read-only routes; off unless switched on | No (after `audit-wave3`) |
| `schema-guard-tests`, `map-controls-test` | Tests only | No |
| `beehiiv-newsletter`, `stripe-standin` | Newsletter; load-test stand-in | No |

**Merged and applied:** `ga-ticket-holds` (20-minute holds on general
admission tickets while a buyer pays; migration
`20261230000000_ga_ticket_holds.sql`). Also merged (no database change):
`events-first-screen` (/events first screen rendered on the server),
`minimal-cleanup-2` and `minimal-cleanup-host` (duplicate and leftover text
removed on fan, host and admin pages).

Merged since 22 Dec: `organiser-picture-required`, `event-photo-sizes`,
`editor-choice-fix` (new events default to **organiser pays** the booking
fee), `web-going-squares`, `home-spacing`, `ops-basics`, `sales-crm`,
`pro-insights` (switched off).

`stripe-standin` changes `instrumentation.ts`, as `ops-basics` did, so merging
it needs a manual resolve.

## Load testing (k6, 21 Dec 2026)

- **Browsing the live site, read-only:** up to 800 virtual users, about
  500 requests a second, no failed requests, median about 0.1 s, 95th
  percentile about 0.75 s.
- **Checkout rush** (300 tickets, against a Stripe stand-in on a scratch
  database, never production): without holds, up to 1,000 buyers meant up to
  379 charged and then refunded. With holds (`ga-ticket-holds`) the final
  1,000-buyer run had 0 refunds, no overselling and 285 of 300 sold; the rest
  were held by abandoned checkouts and free up within 20 minutes.
- **Capping how much of an event can be held brought the refunds back**
  (259 to 365 in the same test), so there is deliberately no such cap.
- **Not tested:** real Stripe in test mode, and the native app on a real build.
- The scripts are on `claude/stripe-standin`. Never load-test checkout against
  production.
