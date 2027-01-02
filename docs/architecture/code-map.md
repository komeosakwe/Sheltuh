[Architecture index](README.md)

## Code map

- Pro plan: see its section; tests `tests/server/host-plan.test.ts`,
  `…/host-plan-before-migration.test.ts` and `…/insights.test.ts`.
- `lib/server/handlers/*`: one function per route. Each takes
  `(request, params, deps)`, so tests can pass a real test database and a
  fake Stripe.
- `lib/server/records.ts`: the SQL that reads each record, and the
  row → API-shape mappers.
- `lib/server/deps.ts`: the production wiring (postgres.js, Supabase Auth,
  Stripe, SMTP), read from env.
- `lib/api/*`: the browser-side client for the same routes.
- Usernames: rules `lib/username.ts` (browser-safe) and
  `lib/server/username-input.ts`, handlers `lib/server/handlers/usernames.ts`
  (routes `app/api/me/username/route.ts`, `…/check/route.ts`), client
  `setMyUsername`, `clearMyUsername`, `checkUsername` in `lib/api/me.ts`,
  schema `supabase/migrations/20261201000100_member_usernames.sql`; tests
  `tests/server/usernames.test.ts`, `tests/username.test.ts`.
- Account summary (`GET /api/me`): `lib/server/handlers/me.ts` (`getMe`),
  route `app/api/me/route.ts`, client `lib/api/me.ts`, type `AccountSummary`
  in `lib/api/types.ts`, index in
  `supabase/migrations/20261201000000_member_upcoming_index.sql`; tests
  `tests/server/me.test.ts`.
- My tickets (`GET /api/me/tickets`): `lib/server/handlers/my-tickets.ts`
  (`listMyTickets`; its own file so the `issued_code` source scan covers it),
  route `app/api/me/tickets/route.ts`, client `listMyTickets` in
  `lib/api/me.ts`, types `MyTicketsPage` / `MyTicketItem` in
  `lib/api/types.ts`, index in
  `supabase/migrations/20261205000000_member_refunded_orders_index.sql`;
  tests `tests/server/my-tickets.test.ts`, `tests/api-me.test.ts`. The page:
  `app/(account)/tickets/(list)/page.tsx` over `components/tickets/MyTicketsList.tsx`
  (cards' words in `lib/my-tickets.ts`, demo `sampleMyTickets` in
  `lib/sample-order.ts`); tests `tests/my-tickets.test.ts`,
  `tests/MyTicketsList.test.tsx`, `e2e/my-tickets.spec.ts`.
- Organiser dashboard summaries (`GET /api/organisers/me/overview`,
  `GET /api/organisers/me/events/summary`):
  `lib/server/handlers/organiser-summary.ts` (`getMyOverview`,
  `getMyEventsSummary`; reuses `organiserPeriod` and `viewsTrackedSince` from
  `handlers/analytics.ts`), routes `app/api/organisers/me/overview/route.ts`
  and `app/api/organisers/me/events/summary/route.ts`, client
  `lib/api/organiser-summary.ts`, types `OrganiserOverview`,
  `OrganiserEventSummaryPage`, `OrganiserEventSummary`,
  `OrganiserEventPerformance`, `OrganiserEventStage` in `lib/api/types.ts`;
  tests `tests/server/organiser-summary.test.ts`.
- Delayed payouts: `supabase/migrations/20261119000000_delayed_payouts.sql`;
  `lib/server/order-transfers.ts` (the job), `lib/server/handlers/payouts.ts`
  (cron, organiser and admin routes), the session shape in
  `lib/server/checkout-attempts.ts`, the refund handling in
  `lib/server/handlers/orders.ts`; `getMyPayouts` in `lib/api/organisers.ts`,
  `adminListTransfers` and `adminTransferAction` in `lib/api/admin.ts`; tests
  `tests/server/order-transfers.test.ts`.
- Promo codes: `lib/promo-codes.ts` (the code's form and the price maths,
  client-safe), `lib/server/promo-codes.ts` (the read, the lines' prices, the
  try limit, the one refusal), `lib/server/handlers/promo-codes.ts` (the lookup
  and the host's routes), `createCheckout` in `lib/server/handlers/orders.ts`,
  schema `supabase/migrations/20261228000000_promo_codes.sql`; tests
  `tests/promo-codes.test.ts`, `tests/server/promo-codes.test.ts`.
- Before you go: `lib/before-you-go.ts` (limits and checks, client-safe),
  `parseBeforeYouGo` in `lib/server/event-input.ts`, `beforeYouGoOf` in
  `lib/server/records.ts`, schema
  `supabase/migrations/20261204000000_event_before_you_go.sql`; tests
  `tests/server/before-you-go.test.ts`.
- Text direction in event text: `lib/text-direction.ts` (the bidi controls,
  pure), `parseEventInput` in `lib/server/event-input.ts`,
  `requireTicketTypes` in `lib/server/validation.ts`, `shownText` in
  `lib/server/records.ts`; tests `tests/text-direction.test.ts`,
  `tests/server/event-text-direction.test.ts`.
- Support Sheltüh: `lib/support.ts` (amounts, label and copy, client-safe),
  `parseSupportCents` in `lib/server/order-input.ts`, the session line in
  `lib/server/checkout-attempts.ts`; tests
  `tests/server/support-sheltuh.test.ts`.
- Embedded checkout: `lib/server/handlers/orders.ts` (`createCheckout` and
  its seated branch create the embedded sessions; `getOrderPayment` serves
  `GET /api/orders/by-session/{orderId}/payment`, route
  `app/api/orders/by-session/[sessionId]/payment/route.ts`);
  `lib/server/stripe-keys.ts` (the publishable key must match the secret
  key's mode), wired as `Deps.stripePublishableKey` in `lib/server/deps.ts`;
  `lib/api/orders.ts` `getOrderPayment`; the payment page
  `app/checkout/pay/page.tsx` with its client components and the Stripe.js
  loader (`components/checkout/*`, `lib/stripe/*`); tests
  `tests/server/order-payment.test.ts` and `tests/server/stripe-keys.test.ts`.
- Checkout pay deadline: `CHECKOUT_PAY_MINUTES` in `lib/checkout-window.ts`
  (re-exported, with `SEAT_HOLD`, by `lib/api/types.ts`); `getOrderPayment`,
  `closePendingCheckout` and `closeStripeSession` in
  `lib/server/handlers/orders.ts`; the sweeper
  `lib/server/handlers/checkout-expiry.ts`, route
  `app/api/cron/checkout-expiry/route.ts`, scheduled in `vercel.json`;
  `supabase/migrations/20261123000000_checkout_pay_deadline.sql`; tests
  `tests/server/checkout-expiry.test.ts`.
- Buyer email checks: `lib/email-typos.ts` (typo list, known providers, the
  one-edit hint; client-safe); `lib/server/email-domain.ts` (the checks) over
  `lib/server/mail-domain.ts` (`Deps.mailDomain`, `Deps.emailDomainChecks`);
  `lib/server/order-access.ts` (the token); `lib/server/order-email-view.ts`
  (what the confirmation page sees); `lib/server/handlers/order-email.ts`
  (`changeOrderEmail`, `adminChangeOrderEmail`; routes
  `app/api/orders/by-session/[sessionId]/email/route.ts` and
  `app/api/admin/emails/[jobId]/change-email/route.ts`);
  `supabase/migrations/20261130000000_order_email_changes.sql`;
  `changeOrderEmail` and `getOrderBySession(id, orderAccess)` in
  `lib/api/orders.ts`, `adminChangeOrderEmail` and
  `adminListEmailJobs(…, reference)` in `lib/api/admin.ts`; tests
  `tests/email-typos.test.ts`, `tests/server/email-domain.test.ts`,
  `tests/server/order-access.test.ts`, `tests/server/buyer-email-checks.test.ts`
  and `tests/server/order-email-change.test.ts`.
- Account invites: `lib/server/handlers/invites.ts`; `lib/server/auth-admin.ts`
  (the only reader of `SUPABASE_ADMIN_INVITE_KEY`), wired as `Deps.authAdmin`;
  `lib/server/invite-email.ts`; `lib/api/invites.ts` and the invite functions
  in `lib/api/admin.ts`; the pages `app/admin/invites/page.tsx` →
  `components/admin/InvitesAdmin.tsx` (`InviteForm.tsx`, `InviteQueue.tsx`)
  and `app/invite/page.tsx` → `components/invites/*` (`InviteFlow.tsx`,
  `InviteCreateAccount.tsx`, `InviteJoin.tsx`, `invite-problems.ts`); tests
  `tests/server/invites.test.ts`, `tests/server/auth-admin.test.ts`,
  `tests/server/invite-email.test.ts`, `tests/InviteFlow.test.tsx`,
  `tests/InvitesAdmin.test.tsx`, `e2e/invite.spec.ts`.
- Organiser links: `supabase/migrations/20261111000500_organiser_invite_links.sql`;
  `lib/server/handlers/organiser-links.ts`; `lib/api/organiser-links.ts` and
  the link functions in `lib/api/admin.ts`; `lib/invites.ts` (the 7 days,
  the join path, the unavailable copy); `components/admin/OrganiserLinksAdmin.tsx`
  (on `/admin/invites`); `app/organisers/join/page.tsx` with
  `components/organisers/OrganiserJoinFlow.tsx`; the welcome in
  `components/dashboard/JoinedWelcome.tsx` (on the Overview); tests
  `tests/server/organiser-links.test.ts`, `tests/OrganiserLinksAdmin.test.tsx`,
  `tests/OrganiserJoinFlow.test.tsx`, `e2e/organiser-links.spec.ts`.
- `lib/auth/AuthContext.tsx`: Supabase Auth in the browser. Supabase's SDK
  isn't in every page's JavaScript (only `lib/supabase/browser.ts`,
  `lib/auth/end-every-session.ts` and `lib/auth/oauth-exchange-error.ts`
  import it in the browser, and nothing every page loads imports them):
  `lib/supabase/lazy-browser.ts` loads the client at once when this
  browser's session key is in localStorage, and otherwise on the first
  account action, on the sign-in forms (`usePreloadAuth`), or when another
  tab stores a session (the `storage` event; also checked on `pageshow` and
  when the tab is shown again). `lib/auth/end-every-session.ts` downloads
  with it, and Sign out's 15-second limit starts before either. A failed
  download is `AuthConnectionError` (`lib/auth/connection-error.ts`, "Couldn’t
  connect…"); for a stored session the person isn't shown signed out but
  `accountLoadFailed` (`components/auth/AccountLoadFailed.tsx`, Try again;
  retried when back online). ESLint keeps `getSupabaseBrowserClient` to
  `lazy-browser.ts`. A signed-out visitor browsing never downloads the SDK.
  Tests `tests/AuthLazyClient.test.tsx`, `tests/AccountLoadFailed.test.tsx`.
- Human check (see that section): `lib/auth/turnstile.ts` (the site key,
  the script loader, the captcha-failure copy), `lib/auth/useHumanCheck.ts`,
  `components/auth/HumanCheckField.tsx`; tests `tests/HumanCheck.test.tsx`,
  `tests/AuthContextCaptcha.test.tsx`, `tests/turnstile.test.ts`,
  `e2e/turnstile.spec.ts`.
- Sign in with Google and Apple (see that section): `lib/supabase/browser.ts`
  (`flowType: "pkce"`, `detectSessionInUrl: false`); `lib/auth/oauth.ts`
  (the provider flag, the callback URL and safe `next`, callback parsing,
  the error copy); `lib/auth/AuthContext.tsx` `signInWithProvider` and
  `completeOAuthSignIn`; `components/auth/OAuthButtons.tsx` on `/login` and
  `/signup`, with `lib/auth/in-app-browser.ts`; `app/auth/callback/page.tsx`
  → `components/auth/OAuthCallback.tsx`; the `/auth/:path*` headers in
  `next.config.ts`; `scripts/apple-client-secret.ts` (run as
  `npm run apple-client-secret`); design `docs/design/social-sign-in.md`;
  tests `tests/oauth.test.ts`, `tests/AuthContextOAuth.test.tsx`,
  `tests/OAuthCallback.test.tsx`, `tests/supabase-pkce.test.ts`,
  `tests/apple-client-secret.test.ts`. In the app: `mobile/src/auth/`
  `social-sign-in.ts` (the SDKs), `google-sign-in-module.ts` (the dynamic
  import), `AuthProvider.tsx` `signInWithProvider`, `useOfferedProviders.ts`,
  `ProviderButtons.tsx`, `GoogleButton.tsx`, `provider-copy.ts`,
  `auth-errors.ts` `socialSignInErrorCopy`; `mobile/src/config/env.ts` (the
  flag and client IDs, and the build's checks on them);
  `mobile/app.config.ts` (`signInPlugins`, `assertReleaseEnv`,
  `privacyManifest`); tests `mobile/__tests__/social-sign-in.test.ts`,
  `provider-buttons.test.tsx`, `provider-sign-in-routes.test.tsx`,
  `auth-provider.test.tsx`, `app-config.test.ts`, `env.test.ts`.
- Publishing events (see that section): `lib/server/handlers/event-publish.ts`
  (route `app/api/events/[eventId]/publish/route.ts`; kept free of the suburb
  table), `lib/server/payouts-refusal.ts` and `lib/server/location-refusal.ts`
  (the 409s), the review switch, unpublish reason, `recent` list and summary
  count in `lib/server/handlers/admin.ts`, `buildEventPublishedEmail` in
  `lib/server/admin-review-email.ts`, `sendSelfPublishEmailsSoon` in
  `lib/server/email-outbox.ts`; clients `publishEvent` / `publishConflictCode`
  in `lib/api/events.ts` and `adminSetEventReviewRequired` /
  `adminUnpublishEvent` in `lib/api/admin.ts`; tests
  `tests/server/event-publish.test.ts` (fixture `selfPublishedEvent`).
- Venue location (see that section): `lib/server/places.ts` (the Google
  Places client, wired as `Deps.places`), `lib/server/handlers/places.ts`
  (routes `app/api/places/{autocomplete,details}/route.ts`, and
  `verifyVenuePlace` for event saves), `parseLocation` in
  `lib/server/event-input.ts`, `isPinNearLocality` in `lib/location.ts`,
  `lib/maps.ts` (the Google and Apple links), `lib/api/places.ts`,
  `components/dashboard/VenuePinMap.tsx`, `components/events/EventLocation.tsx`;
  tests `tests/server/places.test.ts`, `tests/server/event-location.test.ts`
  (`FakePlaces` in `tests/server/helpers/api.ts`), `tests/maps.test.ts`,
  `tests/VenuePinMap.test.tsx`, `tests/EventLocation.test.tsx`.
- `tests/server/*`: API tests against a real Postgres. By default that's
  PGlite in-process. With `TEST_DATABASE_URL=postgres://…` set, they run
  against a real server through the production driver.
- `journey/`: the opt-in journey harness (`npm run test:journey`): the real
  route modules over HTTP with local stand-ins for Supabase Auth, SMTP and
  Stripe. What each test layer covers: `docs/testing.md`.
- `app/dashboard/[eventId]/check-in/page.tsx` → `components/check-in/*`: the
  door scanner (`DoorConsole` wires the summary, `useDoorScan`'s scan rules,
  the camera, `ResultPanel`, `RecentScans` and `UndoCheckInDialog`).
  `lib/check-in/*`: its framework-free parts (QR detection, decode
  de-duplication, typed-code parsing, words, timings, sound and vibration,
  wake lock). `public/vendor/zxing-wasm/<version>/`: the vendored ZXing
  WebAssembly decoder and its licences.
- `lib/seating/*`: reserved seating's pure modules, shared by the browser
  and the API: `template.ts` (the map's shape and validator), `availability.ts`
  (the bitmap), `format.ts` (how a seat is said). `lib/sample-seat-maps.ts`:
  the demo's seated sample.
- Wallet passes (see that section): `lib/server/handlers/wallet.ts` (routes
  `app/api/orders/by-session/[sessionId]/wallet/{google,apple}/route.ts`);
  `lib/server/wallet/` (`config.ts`, the only reader of the wallet variables,
  wired as `Deps.googleWallet` / `Deps.appleWallet`; `pass-content.ts`;
  `google.ts`; `apple.ts`; `brand.ts`; `images.ts`, generated);
  `lookupCustomerOrder` and `walletEligible` in `lib/server/handlers/orders.ts`;
  `lib/api/orders.ts` `walletPassUrl`; `components/tickets/WalletButtons.tsx`;
  `scripts/render-wallet-images.ts` → `public/wallet/`; tests
  `tests/server/wallet-passes.test.ts`, `wallet-google.test.ts`,
  `wallet-apple.test.ts` (helpers `tests/server/helpers/wallet.ts`) and
  `tests/WalletButtons.test.tsx`.
- Member photos (see that section): `lib/server/handlers/profile-photos.ts`
  (routes `app/api/profiles/me/photos/route.ts`,
  `app/api/profiles/me/photos/[photoId]/route.ts`,
  `app/api/profiles/[profileId]/photos/[photoId]/route.ts`);
  `encodeMemberPhoto` in `lib/server/avatar.ts`; `photosOf`, `photoUrls` and
  `toMemberPhotos` in `lib/server/records.ts`; `parsePhotoDescription` in
  `lib/server/member-profile-input.ts`; `lib/member-photo-rules.ts` (limits);
  `lib/member-photos-flag.ts` (`NEXT_PUBLIC_MEMBER_PHOTOS`);
  `uploadMyPhoto`, `describeMyPhoto` and `deleteMyPhoto` in
  `lib/api/profiles.ts`; tests `tests/server/profile-photos.test.ts`.
- `components/tickets/TicketQr.tsx` / `lib/ticket-qr.ts`: the ticket QR,
  as inline SVG on `/checkout/success` and as a PNG in the ticket email.
- Event QR codes (see "Event QR codes"): pages
  `app/dashboard/events/[id]/qr/page.tsx` and `…/qr/sign/page.tsx` over
  `components/dashboard/EventQrCode.tsx` and `EventQrSignPage.tsx` (shared
  `EventQrFrame.tsx`, `useEventQr.ts`, `LinkQrImage.tsx`, the sheet
  `EventQrSign.tsx`); `lib/link-qr.ts` (symbol, SVG, PNG layout, file name,
  short address), `lib/link-qr-png.ts` (browser PNG), `lib/qr-sign.ts` (the
  sign's words), `ensureQrTrackingLink` in `lib/api/analytics.ts`, `.qr-sign`
  and the print rules in `app/globals.css`; tests `tests/link-qr.test.ts`,
  `tests/link-qr-decode.test.tsx`, `tests/qr-sign.test.ts`,
  `tests/api-qr-tracking-link.test.ts`, `tests/EventQrCode.test.tsx`,
  `e2e/organiser-qr.spec.ts`.
- Organiser profile cover and categories: covers in
  `supabase/migrations/20261128000000_organiser_covers.sql`,
  `lib/server/organiser-cover.ts` (re-encoding, sharing `decoder` and
  `inEncodeSlot` from `lib/server/avatar.ts`),
  `lib/server/handlers/organiser-covers.ts` and `adminRemoveOrganiserCover`
  in `lib/server/handlers/admin.ts`; categories in
  `supabase/migrations/20261128000100_organiser_tags.sql`,
  `lib/api/organiser-tags.ts` (the list and rules, shared with the
  dashboard), `lib/server/handlers/organiser-tags.ts` and
  `adminRemoveOrganiserTags`; client wrappers in `lib/api/organisers.ts`
  and `lib/api/admin.ts`. Tests: `tests/server/organiser-covers.test.ts`,
  `tests/server/organiser-tags.test.ts`, `tests/organiser-tags.test.ts`,
  `tests/organiser-cover-url.test.ts`.
- Formatted text (see that section): `lib/formatted-text.ts` (syntax,
  `formatRuns`, `plainText`, `hasFormatting`, `visibleChars`, `toggleFormat`),
  `components/ui/FormattedText.tsx` (rendering),
  `components/dashboard/FormattingToolbar.tsx` (`useTextFormatting` and the
  toolbar); tests `tests/formatted-text.test.ts`,
  `tests/FormattedText.test.tsx`, `tests/FormattingToolbar.test.tsx`,
  `tests/server/formatted-text.test.ts`, `e2e/dashboard-editor.spec.ts`.
- Link previews: `lib/share-metadata.ts` builds title, description,
  canonical, Open Graph and Twitter/X metadata from public fields only;
  `lib/server/share-metadata.ts` is live mode's server-side read for
  `generateMetadata` on `/events/[slug]` (`status = 'published'`, as
  `GET /api/events/slug/{slug}`) and `/organisers/[organiserId]`
  (`status = 'approved'`). Anything
  not public gets one noindex "not found"; a database error gets a generic
  title, never a 500. Absolute URLs come from `NEXT_PUBLIC_SITE_URL`, never
  the Host header. `next.config.ts` sets `htmlLimitedBots: /.*/`, so every
  user agent gets the metadata in `<head>` (Next otherwise streams it into
  the body for agents outside its bot list, which most messaging apps are).
  Event and organiser pages set no `images` in their metadata: Next uses a
  segment's own `opengraph-image` / `twitter-image` file only when the page
  has no `images` property at all. Those files draw a 1200 x 630 card
  (`lib/server/share-card-render.tsx`): an event's cover photo under an ink
  scrim with its title, date and place and the wordmark, or Signal Orange
  without a photo; an organiser's name and logo on Signal Orange. The photo
  or logo is read from the database (`lib/server/share-card-data.ts`; sharp
  re-encodes it, since Satori can't draw WebP), under the same visibility
  rule as the metadata; anything else gets the plain brand card. The
  image's `id` (`generateImageMetadata`) is a hash of what the card shows,
  so its URL changes when the card does. Pages with nothing of their own
  inherit the site's `app/opengraph-image.tsx`.
- Story card ("Story card"): rules `lib/story-card.ts` (browser-safe), photo
  work `lib/server/story-card-photo.ts`, drawing
  `lib/server/story-card-render.tsx`, live read
  `lib/server/story-card-data.ts`, handlers
  `lib/server/handlers/story-card.ts` (`getStoryCard`, `getDemoStoryCard`,
  `storyCardRoute`), route `app/events/[slug]/story-card/route.ts`, fonts
  `app/fonts/og/InstrumentSans-*.ttf`, tracing `next.config.ts`
  `outputFileTracingIncludes`, previews `scripts/preview-story-cards.ts`;
  tests `tests/story-card.test.ts`, `tests/server/story-card-render.test.ts`,
  `tests/server/story-card.test.ts`.

