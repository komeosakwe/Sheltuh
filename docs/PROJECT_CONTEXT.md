# Sheltüh — Project Context

Standing context for anyone (human or agent) working in this repo. Loaded into
every Claude Code session via `CLAUDE.md`. Keep it current when facts change.

Business context, legal status, plans and roadmaps live in the owner's
private repo `komeosakwe/Sheltuh-Priv`; ask the owner for access.

## What Sheltüh is

A curated creative-events discovery and ticketing marketplace, Melbourne-first.

**Naming:** "Sheltüh" in branding; "Sheltuh" anywhere umlauts aren't supported
(domains, legal, code identifiers, package names).

## Brand

All design and UI work follows the owner's brand guidelines, summarised in
`docs/design/brand-guidelines.md`: black, white, cream `#FFFAE7` and signal
orange `#FF4800`; Bootzy for display headlines, Instrument Sans for headings and
body, IBM Plex Mono for functional details; the two-dot and Ü marks; supplied
logo artwork only. They take priority over older `docs/design/` direction.

## Booking fee

**6% of the ticket price + A$0.50 per paid ticket**, in `lib/fees.ts` (used
by both the UI and the checkout API). The A$0.50 keeps cheap tickets
profitable, because Stripe's processing fee (roughly 1.7% + A$0.30 on
Australian cards) comes out of the platform's share. Free tickets carry no
fee, and paid tickets cost at least A$1.00. A fee change applies to new
checkouts only: existing orders keep the fee recorded on them (see
`docs/architecture/booking-fee.md`, "Changing the booking fee").

## Organisers see buyers' names and emails

Each event's organiser gets an Orders tab with the name and email of the
people who bought tickets (an export too), for 12 months after the event
ends. Buyers are told at checkout; organisers may use the details only for
the event, and need consent for marketing email (Spam Act). Orders from
before the feature are never shared. No self-serve withdrawal yet: support
clears a buyer's details on request (`docs/supabase-setup.md`). See
`docs/architecture/organiser-orders.md`.

## Production stack (live, with paying customers)

| Concern     | Choice                  | Note |
| ----------- | ----------------------- | ---- |
| Frontend + API | Next.js 16 (App Router) | The API is this app's own route handlers (`app/api/`) |
| DB / Auth   | Supabase                | Postgres (Sydney region) + Supabase Auth |
| Payments    | **Stripe Connect** (Express) | Connect specifically, for marketplace split payouts |
| Maps        | Leaflet, Mapbox Streets tiles | Mapbox when `NEXT_PUBLIC_MAPBOX_TOKEN` is set, Esri tiles (free, no key) as the fallback; see `docs/maps.md` |
| Venue search | Google Places API (New) | Server-side only (our own proxy routes, server-only key `GOOGLE_MAPS_API_KEY`). Google's terms: we store only the place id and never use Google's coordinates; pins on our maps are the organiser's own. Quotas and a budget alert in `docs/DEPLOYMENT.md` |
| Hosting     | Vercel                  | Pro plan needed once selling tickets (Hobby is non-commercial) |

Go-live steps: `docs/supabase-setup.md`. Design: `docs/architecture/README.md` (one file per topic).

## Current state (29 Dec 2026)

Verify against git and GitHub before relying on this; it goes stale fast.

**Built, not merged or live** (merge only when the owner says so; database
changes are applied by the owner before the code that needs them):

| Branch (`claude/...`) | What it adds | Database change first |
| --- | --- | --- |
| `app-complete` | The native app, including in-app checkout (card, Apple Pay, Google Pay), seat picker, payment switch and limits, "I'm going" count, promo codes, sharing | Yes, the app's migrations |
| `ga-ticket-holds` | 20-minute holds on general admission tickets while a buyer pays | Yes |
| `share-counts` | Counts of shares per event and share method | Yes |
| `audit-combined` | Server hardening, security headers, admin two-step sign-in, self-serve account deletion, retention jobs | Yes |
| `audit-wave3` | Further hardening on top of `audit-combined`, secret scanning in CI | No (after `audit-combined`) |
| `local-token-check` | Optional local check of sign-in tokens on read-only routes; off unless switched on | No (after `audit-wave3`) |
| `events-first-screen` | /events first screen rendered on the server | No |
| `minimal-cleanup-2`, `minimal-cleanup-host` | Duplicate and leftover text removed on fan, host and admin pages | No |
| `schema-guard-tests`, `map-controls-test` | Tests only | No |
| `beehiiv-newsletter`, `stripe-standin` | Newsletter; load-test stand-in | No |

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

## Compliance in code

The product is in scope of the Privacy Act 1988 (Cth) / APPs, Australian
Consumer Law and the Spam Act 2003. In code that means:

- collect only the personal info we need;
- keep privacy/ToS links reachable from any form that collects data;
- show all-inclusive prices (ACL: buyer-payable totals);
- any marketing email needs consent + unsubscribe (Spam Act).

## Working style

- Direct and implementation-oriented: lead with the usable artifact (code,
  docs, structured output); skip preamble.
- Cost-aware: weigh infra/tooling against a small budget before adding
  services. Prefer free tiers and fewer vendors.
- Pragmatic about scope: defer features to shorten time-to-first-organiser.
