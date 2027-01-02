[Architecture index](README.md)

## Wallet passes

"Add to Google Wallet" and "Add to Apple Wallet" put one ticket in the
buyer's phone wallet (`lib/server/wallet/*`, `lib/server/handlers/wallet.ts`,
`components/tickets/WalletButtons.tsx`; owner setup `docs/wallet-setup.md`).

**On by configuration, nothing else.** Each wallet is on only when all of its
server-only variables are set and valid (`lib/server/wallet/config.ts`, the
only reader, wired as `Deps.googleWallet` / `Deps.appleWallet`, read once per
instance, as `Deps.clipStorage`):

- Google: `GOOGLE_WALLET_ISSUER_ID` (digits), `GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL`
  (`…gserviceaccount.com`), `GOOGLE_WALLET_PRIVATE_KEY` (the JSON key file's
  `private_key`: an RSA PEM of 2048 bits or more; literal `\n` escapes and
  surrounding quotes accepted, as Vercel holds a pasted value). One option
  only: no whole-JSON variable.
- Apple: `APPLE_WALLET_PASS_TYPE_ID` (`pass.…`), `APPLE_WALLET_TEAM_ID` (10
  characters), `APPLE_WALLET_CERT_PEM`, `APPLE_WALLET_KEY_PEM`,
  `APPLE_WALLET_WWDR_PEM` (base64-encoded PEMs, or raw PEMs), and
  `APPLE_WALLET_KEY_PASSPHRASE` only for an encrypted key. Checked: the
  certificate is current, the key is its key, the WWDR certificate issued it,
  and its subject's `UID` and `OU` (when present, as on Apple's) are this
  Pass Type ID and team. Then, once per instance and before Apple is
  offered, node-forge parses the certificates and key and signs a test
  manifest (`appleSignerProblem`): a value node:crypto accepts but forge
  can't use (forge reads RSA only, so an EC certificate such as WWDR G6, or
  an EC key) turns Apple off, logged naming the variable. `Deps.appleWallet`
  is async and imports the pass builder, and with it node-forge, only when
  an `APPLE_WALLET_*` variable is set. Off from the moment the first of the
  two certificates (the Pass Type ID one or WWDR) expires, logged once
  naming it (`appleWalletGetter`).

All of a wallet's variables unset is quietly off; anything set but missing
or invalid is off and logged once, naming the variables and what's wrong
with them, never a value. No `NEXT_PUBLIC_` flag: the ticket page learns
what's on from the order response (`CustomerOrder.wallet: {google, apple}`,
computed by `getOrderBySession` from `Deps`), so a button can't drift from
the server's configuration. `wallet` is present only when the order's
tickets could be added (`walletEligible`: `paid`, `eventListed`, at least one
ticket), with `false` for a wallet that's off.

**Where it's offered.** The ticket page (`components/CheckoutConfirmation.tsx`)
shows `WalletButtons` for each ticket, under the ticket stubs, when
`order.wallet` has a wallet on (and the event is listed); each button links
the route with the ticket's number, kept from the API's order even where
seated tickets are listed by seat. The ticket email
(`lib/server/ticket-email.ts`) puts "Add to Apple Wallet" / "Add to Google
Wallet" buttons under each ticket's card (black text buttons until the
official badge artwork is added: docs/wallet-setup.md), and after its
entry code in the plain text (`ticketWalletLinks`, `walletPassLink`): only
for a paid order of a published event (the routes' own rule) and only for
the wallets that are on, which the outbox reads on every attempt
(`{ google: !!deps.googleWallet(), apple: !!(await deps.appleWallet()) }`),
so a resend follows the configuration and the event as they stand then.
Tests: `tests/CheckoutConfirmation.test.tsx`, `tests/server/ticket-email.test.ts`,
and `tests/server/wallet-passes.test.ts` ("the ticket email's wallet links"),
which follows each emailed link into the route and checks the pass is the
ticket the email shows under that number.

**The capability and the rules are the ticket page's.**
`GET /api/orders/by-session/{orderId}/wallet/google?ticket={n}` and
`…/wallet/apple?ticket={n}` read the order with the page's own lookup
(`lookupCustomerOrder`, shared with `getOrderBySession`), so a pass is only
ever a ticket the page shows. In order, every answer `private, no-store`:

1. an id not shaped like an order id: 404, no query;
2. the wallet is off: 404 (`"Google Wallet passes aren't available."` /
   `"Apple Wallet passes aren't available."`), no query. A 404 rather than a
   503: the route simply isn't there until it's configured, and the page never
   links to it;
3. `ticket` missing or not 1–9999 (no leading zero): 400 `fieldErrors.ticket`;
4. one hit on the client's allowance (`WALLET_RATE_LIMITS.perClient`: 30 a
   minute, bucket `wallet_pass` on `take_client_rate_limit`, keyed and failing
   open as the payment page's limit: see "Payment flow"; no migration), for
   every well-formed request, unknown orders included; over it, 429;
5. unknown, not `paid` (pending, failed, refunded, refund pending: a refunded
   order's tickets are void), or the event not published (unpublished, in
   review, rejected, removed: the page's "no longer listed"): 404 `"Order not
   found."`. Free orders are the same: a member's is `paid` at once, a
   guest's once its emailed link is confirmed (`pending`, so 404, until
   then);
6. one hit on the order's allowance (`WALLET_RATE_LIMITS.perOrder`: 60 a
   minute however many clients ask, bucket `wallet_pass:order`, keyed on an
   HMAC of the order id as the payment page's `paymentPerOrder`), only for an
   order that's found; over it, 429. It bounds the passes signed for one
   order id spread across many addresses;
7. a `ticket` past the order's last: 404 `"Ticket not found."` (the holder
   of the order id already knows how many tickets it has). `n` is the
   ticket's number on the page and in the email (ticket type, then code,
   1-based), never its code, so the code isn't in these routes' URLs. It
   *is* in the URL the Google route redirects to: the save link's JWT
   carries the object, barcode included, signed but not encrypted. That URL
   goes from our 302 to the browser and Google only (`no-referrer`). Inserting
   objects with Google's REST API first and sending a "skinny" JWT of ids
   would remove it (not built: it needs an OAuth token exchange);
8. then one read of the ticket's `wallet_serial` and the event's id,
   current title and street address (the page's response leaves the address
   out; the email shows it), again only while it's published.

Writes nothing but the counters; logs nothing about the order. The order id
is in the path, as for every `/orders/by-session` route (the page's own
URL); the routes are linked from `/checkout/*` pages (`no-referrer`), and
the Google redirect sets `Referrer-Policy: no-referrer` itself, so Google
never gets the URL as a Referer.

**What a pass shows** (`lib/server/wallet/pass-content.ts`, built once per
request so the two can't disagree): the event's current title (as the
email; Google's class is shared by every ticket for the event, so it can't
be one order's snapshot, and the passes are only made while the event is
published), date and time in the event's zone (`passTimeZone`: the
ticket page's `eventTimeZone`, Melbourne when absent), venue name and address, ticket type, the ticket's number ("n of N", when the order has more than one ticket), the seat, the
QR carrying exactly the existing payload (`ticketQrPayload`: `SH1:` + code;
none for a code that isn't canonical, as the email) with the code as its
alternate text, and the order's short reference. Nothing about the buyer:
no email, name or order id. Both wallets draw their own QR from the
payload, so the symbol differs from the email's (level H with the centre
ü; the wallets can't carry a logo) but scans to the same text, which
check-in already accepts. The look is the designer's 20 Nov 2026 frames: a
white pass, black values and labels, Signal Orange only in the marks
(`lib/server/wallet/brand.ts`); images in `public/wallet/`
(`scripts/render-wallet-images.ts`). What the code sets and what each
wallet draws itself, and what isn't built (the refund policy line):
`docs/wallet-setup.md`, "What the passes look like". The image band is the
event's photo, with the Sheltüh band as the fallback (below, "The image
band"). A pass is static, so one saved before a change of look
keeps the old one.

**Google** (`lib/server/wallet/google.ts`, no dependency): a "Save to Google
Wallet" JWT, RS256 over node:crypto with the service account's key, `iss`
the service account, `aud` `google`, `typ` `savetowallet`, `origins`
`[NEXT_PUBLIC_SITE_URL's origin]`, and the payload's `eventTicketClasses` and
`eventTicketObjects` inline: class `{issuerId}.sheltuh-event-{eventId}`
(`reviewStatus` `UNDER_REVIEW`, event name, venue, `dateTime` as the venue's
local time with its offset, logo and hero image URLs on the site, a
"Contact support" link, and `classTemplateInfo.cardTemplateOverride`: the
card's rows, Date, Time and Ticket, then the seat or the ticket's number,
each naming one of the object's text modules by id; unverified against Google until the owner's
test save, `docs/wallet-setup.md`), object
`{issuerId}.sheltuh-ticket-{serial}` (`serial`: the ticket's
`wallet_serial`, a random uuid stored with it, as 32 hex characters, so the
same ticket is always the same object and the id says nothing about the
code: a serial hashed from the code could be reversed by trying all 2^40
codes, and a pass's id can never change once saved; ids keep to
`[A-Za-z0-9._-]`), barcode `QR_CODE`. The route answers 302 to
`https://pay.google.com/gp/v/save/{jwt}`. **One ticket per JWT**, not the
order: the JWT travels in a URL, a typical ticket's is about 3.6 KB (a test
holds it under 5 KB at the longest field lengths; a card row's value is cut
at 40 characters for that), and a whole order's (10
seats, or more general admission tickets) could pass what browsers and
Google's front end reliably accept (the exact limit is unverified); it also
matches Apple's one pass per ticket.

**Apple** (`lib/server/wallet/apple.ts`): a `.pkpass` per ticket, built
here: `pass.json` (`formatVersion` 1, the Pass Type ID and team, the serial
above as `serialNumber`, `organizationName` "Sheltüh", `description`,
`groupingIdentifier` per event, `sharingProhibited`, the colours,
`relevantDate` and `relevantDates`, an `eventTicket` with header (date),
no primary field (nothing over the strip image), secondary (event, time),
auxiliary (venue, ticket; the ticket's number and the seat on a second
row) and back fields, and
`barcodes` with the QR payload and `altText`); the images;
`manifest.json` (SHA-1 of each file); and `signature`, a detached PKCS #7
SignedData over the manifest (SHA-256, with contentType, messageDigest and
signingTime attributes) by the Pass Type ID certificate, carrying it and the
WWDR intermediate. The zip is written by `zipStore` (stored entries, a fixed
1980 timestamp). 200 `application/vnd.apple.pkpass`, `Content-Disposition:
attachment; filename="sheltuh-ticket-{n}.pkpass"`, `nosniff`.

**The image band** (`lib/server/wallet/event-image.ts`): the event's photo
(`event_images`) in Apple's strip and Google's hero, the Sheltüh band
(`images.ts`, `GOOGLE_HERO_PATH`) otherwise. **A pass is never refused for
its picture**: every failure below falls back to the stand-in. The route's
ticket read takes the photo's version and focus point (by primary key, not
its bytes) and builds its path, `/api/events/{eventId}/image?v={version}`, as
`EVENT_COLUMNS` does; only that exact shape for the ticket's own event is
used (`walletImageVersion`), so no other host, path or event is ever read or
sent to Google.

- Apple (`appleEventStrip`, after the rate limits and the order lookup): the
  bytes are read from the database by event id and that version, while the
  event is published, never fetched over HTTP (as the preview cards read
  photos, `share-card-data.ts`), so there is no request to forge, host to
  allow or redirect to follow. Over `WALLET_IMAGE_MAX_BYTES` (5 MB; the table
  caps a photo at 2 MB) the query returns no bytes. The bytes must sniff as
  the stored `content_type` and pass `loaderFormat`, then `cropAppleStrip`
  cover-crops them around the focus point (the middle without one) to the
  stand-in's own sizes (375 × 98, 750 × 196, 1125 × 294), flattened on white,
  as 256-colour PNGs keeping only IHDR, PLTE, tRNS, IDAT and IEND, in a
  shared decode slot (`inEncodeSlot`; a full queue falls back). The read and
  crop have `WALLET_IMAGE_TIMEOUT_MS` (3 s) together, and sharp's own
  timeout. The three files replace the stand-in's in `buildApplePass`, so
  the manifest hashes and the signature cover them. Strips are kept in an
  in-memory LRU (`APPLE_STRIP_CACHE_SIZE`, 16, per instance) keyed by the
  path and focus point; failures aren't cached. A failure is logged as one
  line naming its kind only (no URL, id or error text).
- Google (`googleEventHeroUri`): the object's `heroImage` is the photo's
  absolute URL by the ticket email's rule (`eventImageEmailUrl`: same
  origin, https only), with the event title (cut at 40 characters) as its
  `contentDescription`; Google fetches it from the public image route and
  crops it to its banner. On the object, not the class: the class is per
  event, but Google keeps the first class it was given, so the class keeps
  the stand-in hero and the object's photo shows over it. If the photo would
  take the save URL over `GOOGLE_SAVE_URL_MAX` (5120 characters; only
  near-maximum field lengths), the JWT is signed again without it.

**The dependency: `node-forge`** (runtime, pinned exactly to `1.4.5`) and
`@types/node-forge` (dev).
Node can't make PKCS #7, so forge makes the signature, and nothing else of
it is used; only `lib/server/wallet/apple.ts` imports it (the configuration
is read with node:crypto). The two wallet routes import that module; every
other route reaches it only through `Deps.appleWallet`'s dynamic import, so
forge is loaded there only when an `APPLE_WALLET_*` variable is set. Chosen over `passkit-generator`, which wraps forge and adds `joi`
(five more packages), `tslib` and a zip library. forge has no dependencies,
is pure JavaScript (fine in Vercel's Node runtime), BSD-3-Clause (or GPL-2.0,
our choice), Digital Bazaar's. 1.4.5 clears every advisory `npm audit` listed
against earlier versions (December 2026). This code never asks forge to
verify a signature (the tests verify with node:crypto). Guardrails: the
version is pinned exactly, and an ESLint `no-restricted-imports` rule
(`eslint.config.mjs`) refuses `node-forge` anywhere but
`lib/server/wallet/apple.ts` and `tests/server/helpers/wallet.ts`. **Revisit**
when an advisory names this version (update the pin and re-run the wallet
tests), or if anything ever needs to verify a signature (use
node:crypto, never forge).

### Accepted limits (wallet passes)

- **No updates in v1.** No Apple web service (no `webServiceURL` or
  `authenticationToken`) and no Google REST API: a saved pass never changes.
  If the event's time or venue changes, or the order is refunded, the pass in
  the wallet still shows what it showed (its image band included: a photo
  replaced later reaches only passes added after). Google keeps a class as it was
  first saved: an event's later edits (an organiser's or a moderation edit
  by an admin, its title included) reach neither saved passes nor new saves
  of the same event's tickets (the class id is per event). The
  door is the authority: check-in refuses a refunded order's code
  (`not_admissible`) whatever a wallet shows. A later option: Apple's pass
  web service (`webServiceURL`, push updates through APNs) and Google's REST
  API (`eventTicketClass.patch`, `eventTicketObject.patch`, voiding objects
  on refund).
- **Google's save page before publishing access**: only accounts listed in
  the Pay & Wallet Console can save passes, as test passes, until Google
  approves publishing access (`docs/wallet-setup.md`).
- **Unverified against the real services** (no credentials here): that
  Google accepts the inline class and object as built (field names from
  Google's REST reference, from memory) and renders the logo and hero (the
  object's own `heroImage` shown over the class's, and how Google crops a
  photo that isn't its banner's shape); that
  iOS Wallet accepts the pass (the signature is checked against a test chain
  with node:crypto and `openssl cms -verify`, not against Apple's WWDR); the
  look of both. `docs/wallet-setup.md` has the checks to run.
- **Text buttons** until the official badges are added
  (`docs/wallet-setup.md`, "Official badges").

