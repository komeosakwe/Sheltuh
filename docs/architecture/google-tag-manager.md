[Architecture index](README.md)

## Google Tag Manager

Owner decision (30 Dec 2026): Google Tag Manager, for Google Analytics (GA4) and Google Ads conversions (which ads
led to ticket sales). This adds Google as an ad vendor beside "Marketing analytics" above; PostHog's rules are
unchanged. Code: `lib/google-tag.ts`, `components/analytics/GoogleTagManager.tsx` (rendered by `app/layout.tsx`).

- **Off unless configured.** `NEXT_PUBLIC_GTM_ID` must be a container id (`/^GTM-[A-Z0-9]+$/`); unset or another
  shape, nothing loads and nothing is pushed. Also off in demo mode, on Vercel preview and development
  deployments (`VERCEL_ENV`, or `NEXT_PUBLIC_VERCEL_ENV` in the browser), and for a browser that sends Do Not Track
  or Global Privacy Control. Production only in Vercel; baked in at build time.
- **Where.** An allowlist (`isGoogleTagPath`): home, /events and event pages (with their seat and share pages),
  search, map, swipe, community, the information pages and organisers' public pages. Never accounts, tickets,
  admin, the organiser dashboard (door scanner included), messages, sign-in, invites, waitlist, following and
  holder-message links, members' profiles or any other checkout page. The order page (`/checkout/success`) loads it
  only in the tab that started that order's paid checkout (sessionStorage, by order fingerprint), so the ticket
  page opened from the email or at the door never does. A document first loaded at `/checkout/pay` never loads it
  (that page's CSP doesn't allow Google). Once loaded it stays for the visit (a script can't be removed): later
  pages that aren't allowed get no page view, and their address is reduced to the first path segment.
- **When.** `next/script` `lazyOnload` (browser idle, after the page's own resources) for phone speed;
  `afterInteractive` on the order page, so a buyer who closes it soon after "You're in" is still counted.
- **What Google sees of the address.** `googleTagPageLocation`: `sanitizeUrl` (people's ids and ticket codes out of
  the path, only `utm_*` kept) plus Google's ad click ids (`gclid`, `gbraid`, `wbraid`, `dclid`). Never
  `session_id` (the order id), tokens, the suburb or search words. Pushed as `gtag('set', {page_location})` and as a
  `page_location` data layer value, with a `sheltuh_page_view` event on allowed pages. **The container must use it**
  (below), or GA4 would report the raw address, `session_id` included.
- **Events.** `begin_checkout` when checkout starts (event page or seat picker). `purchase` once, when the order
  page shows a paid order to the tab that started it (deduped in sessionStorage; a reload never repeats it):
  `{ecommerce: {transaction_id, value, currency: "AUD", items: [{item_id: event slug, item_name, quantity}]}}`,
  `value` the server's all-inclusive `totalCents / 100`, `transaction_id` 32 hex characters of a SHA-256 of the
  order id (never the reference or the id). No name, email, phone or ticket code. Free orders aren't pushed (not a
  sale; counting them would train Ads on free sign-ups). Each event is preceded by `{ecommerce: null}`.
  The For organisers funnel (`lib/organiser-tracking.ts`, sent to PostHog too): `organiser_cta_click` with
  `cta_location` (`hero` or `end`) when "Create your event" on `/organisers` is pressed, and
  `organiser_application_submitted` with `resubmitted` (true for a rejected application sent again) when the API
  accepts an application on `/organisers/apply`. Nothing about who: no name, email or id.
- **CSP.** Only `/checkout/pay` has a script policy (`lib/csp.ts`, Report-Only); every other page has only
  `frame-ancestors 'none'`, so nothing is added. The tag takes the page's nonce when one exists. Built-in tag
  types only in the container: custom HTML tags would need `'unsafe-inline'`, which is never added.
- **Container setup (the team, in GTM).** A Google tag for the GA4 measurement id with configuration parameter
  `page_location` = Data Layer Variable `page_location`, fired on Custom Event `sheltuh_page_view` (send page view
  off on Initialization; GA4's enhanced measurement "page changes based on browser history events" off). GA4 Event
  tag `purchase` (and `begin_checkout`) on Custom Event `purchase`, "Send ecommerce data" from the data layer. Google
  Ads Conversion Tracking tag on Custom Event `purchase`: value `{{DLV ecommerce.value}}`, transaction id
  `{{DLV ecommerce.transaction_id}}`, currency `AUD`. Conversion Linker on All Pages. Check in Tag Assistant that
  no request carries `session_id`.
- **Tests.** `tests/google-tag.test.ts`, `tests/GoogleTagManager.test.tsx`, `e2e/google-tag.spec.ts` (the e2e server
  sets `GTM-E2ETEST`; the test browser can't resolve Google's hosts, `playwright.config.ts`).

