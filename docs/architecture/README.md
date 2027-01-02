# Sheltüh architecture: index

The architecture notes, one file per topic, moved verbatim from the former single
`docs/architecture.md`. Read only the topics a task needs. Start with the
[Overview](overview.md); [Design principles](design-principles.md) and
[Code map](code-map.md) hold the rules and layout every change follows.

A cross-reference written in prose as "Section name" (for example, see "Payment flow")
means the file of that title below (kebab case: `payment-flow.md`); a name that is not
listed here is a `###` heading or a bold label inside one of these files.

## Topics

- [Overview](overview.md) — The system in one diagram: Next.js on Vercel, Supabase Postgres and Auth, Stripe Connect.

### Platform and infrastructure

- [Design principles](design-principles.md) — The browser never touches the database: RLS everywhere, no client grants, all access through lib/server.
- [Tables (`supabase/migrations/`)](tables.md) — Every table, its key and the rules each column and constraint enforces.
- [Database functions (schema `private`)](database-functions.md) — The private.* functions and what each one guarantees atomically.
- [API](api/README.md) — Every /api route, rate limits and Retry-After, version checks, and hosting (region, pooler, CDN).
  - [Hosting: region, database connection, CDN](api/hosting.md) — Sydney region, the transaction pooler and query cancellation, and what the CDN caches for how long.
- [Code map](code-map.md) — Where things live in the codebase: handlers, records, deps, tests and key modules.
- [Sign in with Google and Apple](sign-in-with-google-and-apple.md) — Google and Apple sign-in on the web (Supabase OAuth, PKCE) and in the app (ID tokens).
- [Human check](human-check.md) — Cloudflare Turnstile on the email sign-in, sign-up, reset and resend forms.
- [First load (home, /events and event page)](first-load.md) — Server-rendering the first screen of home, /events and event pages for fast phone loads.

### Payments and tickets

- [Payment flow](payment-flow.md) — Paid checkout end to end: order, embedded Stripe Checkout, webhook, fulfilment and tickets.
- [Booking fee](booking-fee.md) — 6% plus A$0.50 per paid ticket, defined only in lib/fees.ts; changing it safely.
- [Promo codes](promo-codes.md) — Hosts' percentage or dollar-off codes for one event's general admission tickets, one per order.
- [Payouts before paid events](payouts-before-paid-events.md) — Paid Sheltüh-ticketed events can't be submitted or published until the organiser's payouts are set up.
- [Delayed payouts](delayed-payouts.md) — Organisers are paid by Stripe transfer about 2 days after the event ends (separate charges and transfers).
- [Refund policy](refund-policy.md) — Each event's refund policy: no change-of-mind refunds, or refunds up to N days before.
- [Support Sheltüh](support-sheltuh.md) — Optional amount a buyer adds at checkout that goes entirely to the platform; not a donation or fee.
- [Checkout idempotency](checkout-idempotency.md) — Idempotency keys so double clicks and retries never create two orders or Stripe sessions.
- [Checkout pay deadline](checkout-pay-deadline.md) — Card checkouts time out after 15 minutes; how expiry closes the order and Stripe session.
- [General admission holds](general-admission-holds.md) — Paid checkouts hold general admission tickets while the buyer pays, so sell-outs refuse instead of refund.
- [App checkout](app-checkout.md) — Server side of the native app's paid checkout with Stripe PaymentSheet, dark-launched.
- [Buyer email checks](buyer-email-checks.md) — Checking buyer addresses at checkout, and moving an order to a corrected address.
- [Payment checks and alerts](payment-checks-and-alerts.md) — Webhook and payment safety checks (Stripe mode, unsettled payments, disputes) and the ops alerts they raise.
- [Refunds made in Stripe](refunds-made-in-stripe.md) — Refunds are made in the Stripe dashboard; the charge.refunded webhook updates order states.
- [Free tickets](free-tickets.md) — Rate limits on free orders by account, email, visitor and platform, without a CAPTCHA.
- [Waitlist](waitlist.md) — Joining a sold-out event's waitlist and being emailed when tickets free up.
- [Releasing more tickets](releasing-more-tickets.md) — An organiser's one narrow edit on a published event: raising a general admission total.
- [Sequential ticket releases](sequential-ticket-releases.md) — A ticket type that opens only when the one above it sells out.
- [Group tickets](group-tickets.md) — Ticket types admitting several people: one purchase and price, one ticket per person.
- [Ticket transfers](ticket-transfers.md) — "Send ticket to a friend": offers, acceptance, cancellation and door behaviour.
- [Reserved seating](reserved-seating.md) — Optional seat maps, seat holds and seated checkout for concert-style events.
- [Wallet passes](wallet-passes.md) — Add-to-Google-Wallet and Apple Wallet passes for tickets, on only when configured.

### Events

- [Publishing events](publishing-events.md) — Approved organisers publish straight away; which events still go to the admin review queue.
- [Before you go](before-you-go.md) — Organiser-written label and value rows (entry, age, extras) shown on the event page.
- [Ticket note and last entry](ticket-note-and-last-entry.md) — Optional line printed on every ticket and an optional last-entry time.
- [Age restriction and sections](age-restriction-and-sections.md) — Optional age restriction and organiser-written sections for the event page, and when they may change.
- [Event listing fields](event-listing-fields.md) — City, postcode, summary, access details and other fields search and the event page need; listing requirements.
- [Event categories](event-categories.md) — The seven stored categories, the five the app offers, and how old values keep working.
- [Live edits](live-edits.md) — Which details an organiser may change on a published, on-sale event without re-review.
- [Dates of the same event](dates-of-the-same-event.md) — Same event on several dates or cities shown as one card, worked out from the events.
- [External ticketing](external-ticketing.md) — Events whose tickets sell on another site, which Sheltüh lists and links to.
- [Photo focus](photo-focus.md) — Where an event photo's subject is, so crops keep it in view; banner crop choice.
- [Event photo sizes](event-photo-sizes.md) — Server-made WebP copies of event photos at fixed widths, and which surface asks for which.
- [Formatted text](formatted-text.md) — Bold, italic and underline markers in event descriptions and organiser bios, stored as plain text.
- [Event clips](event-clips.md) — One optional silent short MP4 per event in a private storage bucket.
- [Events: state and time zone](events-state-and-time-zone.md) — Events anywhere in Australia: stored state and time zone, and how times display.
- [Venue location](venue-location.md) — An event's confirmed venue: Google place plus organiser pin, shaped by Google's terms.

### Fans and social

- [Who's Going](whos-going.md) — When a member appears on an event's Who's Going list, the organiser's setting, and Interested.
- [Messages](messages.md) — Direct messages between members who met on a Who's Going list: requests, blocks and reports.
- [Member profiles](member-profiles.md) — Opt-in member profiles behind clickable Who's Going names: fields, visibility and photo.
- [Member photos](member-photos.md) — Up to six extra photos on a member profile, with their rules and storage.
- [Usernames](usernames.md) — Optional @username a member sets: rules, uniqueness and where it shows.
- [Favourites](favourites.md) — A signed-in member's private list of favourited published events.
- [Story card](story-card.md) — The "I'm going" Instagram story card a ticket holder shares, and the share prompt.
- [Following organisers](following-organisers.md) — Members follow organisers and can be emailed about their new events.

### Organisers

- [Organiser analytics](organiser-analytics.md) — Organiser event reports: page views, sales and tracking links, plus admin access.
- [Pro plan](pro-plan.md) — Free and Pro host plans: Pro only adds reports; billing and admin grants.
- [Event QR codes](event-qr-codes.md) — A published event's poster QR code page and printable sign for organisers.
- [Organiser orders](organiser-orders.md) — Organisers see buyers' names and emails for 12 months after the event, with export and safeguards.
- [Organiser dashboard summaries](organiser-dashboard-summaries.md) — The two summaries behind the organiser dashboard's Overview and Events tab.
- [Check-in](check-in.md) — Door check-in by organisers (and admins for platform-managed events), with the scanner.
- [Organiser profiles](organiser-profiles.md) — Public organiser profiles: social handles, application review and what's shown.
- [Organiser addresses](organiser-addresses.md) — Short readable organiser page addresses (slugs), set once by the database on approval.

### Admin and sales

- [Admin authoring](admin-authoring.md) — Admins create and edit events for any organiser, including platform-managed organisers.
- [Sales tracker](sales-tracker.md) — The /admin/sales tracker of venue, host and sponsor leads, the sales role and Gmail sync.
- [Account invites](account-invites.md) — Admins invite organisers and members by email, plus forwardable organiser links.

### Email

- [Admin review emails](admin-review-emails.md) — Emails to admins when something awaits review or an event went live without one.
- [Onboarding emails](onboarding-emails.md) — Member welcome, organiser welcome and organiser next-steps emails, each sent once.
- [Sale emails](sale-emails.md) — Email to an event's host when tickets sell, never naming a buyer.
- [Hand-sent admin emails](hand-sent-admin-emails.md) — Admins send one templated email to one address, with a live preview.
- [Event reminders](event-reminders.md) — One reminder email per ticket holder the day before or morning of the event.
- [Messages to ticket holders](messages-to-ticket-holders.md) — An organiser emails everyone holding a ticket for their event, never seeing addresses.

### Search, SEO and analytics

- [Trending](trending.md) — The home page's Trending section: database snapshot, ranking and Sheltüh-ticketed first.
- [Search engines](search-engines.md) — What crawlers get without JavaScript: server-rendered event and organiser pages, JSON-LD, sitemap and robots.
- [Location (near you)](location-near-you.md) — Ordering search results by distance from a suburb, browser-only with no server location.
- [Usage analytics (PostHog)](usage-analytics-posthog.md) — PostHog usage and retention analytics plus Vercel Web Analytics, off unless switched on.
- [Marketing analytics](marketing-analytics.md) — Where signups and sales come from: PostHog with UTM campaign tags, no ad pixels.
- [Google Tag Manager](google-tag-manager.md) — Google Tag Manager for GA4 and Google Ads conversions, off unless configured.

### Not built yet

- [Not built yet](not-built-yet.md) — Known gaps and deferred work, by feature.
