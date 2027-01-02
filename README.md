# Sheltüh

A curated creative-events discovery and ticketing marketplace for
Australia, starting in Melbourne. Live at [sheltuh.com.au](https://sheltuh.com.au).

- **Stack:**
  - Next.js 16 (App Router) + TypeScript + Tailwind CSS v4, hosted on
    Vercel.
  - Supabase: Postgres for data, Auth for accounts.
  - Stripe Connect Express for payments and organiser payouts.
  - Leaflet maps (Mapbox tiles, Esri fallback); Google Places for venue
    search (server-side).
- **More:**
  - [`docs/architecture/`](docs/architecture/README.md): data model, API and
    payment flow, one file per topic.
  - [`docs/PROJECT_CONTEXT.md`](docs/PROJECT_CONTEXT.md): product rules,
    stack and working style.
  - [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) and
    [`docs/supabase-setup.md`](docs/supabase-setup.md): deploying and
    go-live steps.

## What's built

**Attendees, no account needed:**
- `/`: curated event feed; `/search`, `/map` (Scene Map) and `/swipe`.
- `/events/[slug]`: event details, Save and Share, Add to calendar,
  directions, Who's Going, and checkout. Free tickets are issued instantly;
  paid tickets are paid for in Stripe's embedded checkout.
- Tickets by email with a QR code, Apple Wallet and Google Wallet passes,
  and ticket transfers.

**Accounts:** sign up, verify by code, sign in (email and password; Google
and Apple when configured), `/tickets` (My tickets), `/saved`, `/profile`,
`/messages` (member messaging, blocking and reporting), `/following`.

**Organisers** (each one approved by a person):
- `/organisers`: what selling tickets on Sheltüh is, for anyone (signed in or out).
- `/organisers/apply`: apply, see your status, edit and resubmit.
- `/dashboard`: Overview, Events (editor with venue search and pins,
  ticket types with a live fee preview, seat maps, self-publish), Orders,
  Analytics with tracking links, QR codes and printable signs, door
  check-in, Payouts (Stripe Connect) and Profile.

**Admins:** `/admin`: organiser and event review queues, events, orders,
payouts, reports, invites, trending and email tools.

**Also:** an installable web app (PWA). A native iOS and Android app (Expo)
is being planned.

## Run it locally

**Demo mode** (no setup, sample data only):

```bash
npm install
npm run dev
```

**Live mode:** copy `.env.example` to `.env.local` and fill it in from your
Supabase project and Stripe test account (see `docs/supabase-setup.md`).
With the Supabase variables set, the app uses the real API; without them,
it falls back to demo mode.

## Commands

```bash
npm run dev            # dev server
npm run build          # typecheck + production build
npm run lint           # eslint
npm test               # unit + API tests (API tests run against in-process Postgres)
npm run test:e2e       # Playwright browser tests
npm run test:journey   # opt-in end-to-end journeys over HTTP (JOURNEY=1 + TEST_DATABASE_URL; docs/testing.md)
npm run promote-admin -- you@example.com   # grant admin (needs SUPABASE_SECRET_KEY)
npm run seed-dev-data  # load sample events into a dev database
```

`TEST_DATABASE_URL=postgres://user@host:port/db npm test` runs the API tests
against a real Postgres server through the production driver instead of
PGlite. Each test file creates its own throwaway database.

What each test layer covers, and the checks that still need a person
(Stripe test mode, real email, real phones): `docs/testing.md`.

## Layout

```
app/                 pages, plus app/api/** route handlers
components/          UI
lib/api/             browser client for the API
lib/auth/            Supabase Auth in the browser
lib/server/          API logic: handlers, validation, SQL, wiring
supabase/migrations/ database schema — apply in filename order
scripts/             admin promotion, dev seed data
tests/, e2e/         vitest (incl. tests/server API tests), Playwright
```

## Archived work

Old unmerged experiments are kept for reference only. One-off notes from
past merges live in [`docs/archive/`](docs/archive/).
