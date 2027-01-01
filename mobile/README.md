# Sheltüh app (Expo)

The native app. The fan side is sign-in first: signed out, it opens on Welcome (Log in, Sign up) and nothing else shows
but the account screens, About and legal, and account deletion. Signed in, it opens on Scene, the map and event feed,
with When, Price and Scene filters, Search, Saved, Me (tickets, profile), event and host pages, the app's own checkout,
and sheltuh.com.au links that open in the app (see Links). At the foot of Me's ⋯ → Host on Sheltüh is Door check-in, the
organiser door scanner (A1 and A2): the event picker, the camera scanner with its results, undo, and the Offline door. Expo SDK 58, Expo Router, TypeScript strict. Its own package and lockfile: run everything
from this folder, never from the repo root.

Every module is an Expo SDK module that Expo Go includes (camera, secure-store, crypto, sqlite, haptics,
keep-awake, NetInfo, image, web-browser, clipboard, and react-native-maps for Scene's map, at the versions in
`node_modules/expo/bundledNativeModules.json`), so it still runs in Expo Go on an iPhone; `expo-dev-client` is
only for the development build (see Builds). The exceptions are the two sign-in libraries (see Continue with Apple
and Google), which only a development or store build has. Don't add another library with its own native code without
changing that plan first. The app's own small native module, `modules/instagram-stories` (see Sharing to Instagram
stories), isn't in Expo Go either; without it the app shares through the phone's share sheet.

Fonts: Instrument Sans and IBM Plex Mono (both OFL, credited in the app), and the owner's licensed Bootzy TM for App
v8's display styles (commercial: see `assets/fonts/BOOTZY.md`).

Scene's map is Apple's on iOS (no key) and Google's on Android. Expo Go brings its own Google key; an Android build of
ours takes one from `GOOGLE_MAPS_ANDROID_API_KEY` as it's built (see The Android map's key). Pins use each event's own pin or its suburb's centre, never Google's coordinates.

## Run it on an iPhone with Expo Go

1. Install **Expo Go** from the App Store and sign in to your Expo account in it.
2. In this folder: `npm ci`.
3. Make `mobile/.env.local` (git ignores it) with the three public values:

   ```
   EXPO_PUBLIC_API_ORIGIN=https://sheltuh.com.au
   EXPO_PUBLIC_SUPABASE_URL=<the project's URL, as NEXT_PUBLIC_SUPABASE_URL on the web>
   EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<the publishable key, as NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY>
   ```

   They're built into the app, so they must only ever be these public values: never a `sb_secret_` key or a
   Stripe secret key. (`app.config.ts` refuses values shaped like the common server-only keys, but that's a safety net,
   not proof a value is public.)
4. `npx expo start --go` (`npx expo login` first links it to your Expo account; without `--go` it waits for a
   development build). With the phone on the same Wi-Fi, scan the QR code in the terminal with the iPhone's
   Camera app and open it in Expo Go. (If the phone can't reach the computer: `npx expo start --go --tunnel`.)

Any Sheltüh account signs in; Door check-in needs an approved organiser's (or an admin's, for Sheltüh-run events).

## Builds

EAS Build, with three profiles in `eas.json`:

- `development`: a development build (`expo-dev-client`) for internal install; serve it with
  `APP_PROFILE=development npx expo start` (with the profile unset, the config is the store app's, whose id and
  scheme the installed dev build doesn't have).
  It's a separate app, "Sheltüh Dev" (`au.com.sheltuh.app.dev`, its own keychain, session and Offline door), because
  it runs whatever project a link opens in it. **Never sign it in with a real organiser's or an admin's account,
  and never use it at a door**: point its environment at a test Supabase project.
- `preview`: a release build for internal install (Android APK, iOS ad hoc).
- `production`: the store build (Android App Bundle); `eas submit` sends Android to Google Play's internal track
  as a draft.

The three public `EXPO_PUBLIC_` values are EAS environment variables (plain text visibility) in the matching
`development`, `preview` and `production` environments, never in git or `eas.json`. `app.config.ts` stops a
build whose public values look wrong: an API or Supabase address that isn't a bare origin, a character outside
printable ASCII, or anything shaped like a common server-only key (the same list as `npm run scan-bundle`). It's a
safety net for mistakes, not proof a value is public. A production build (`APP_PROFILE=production`) must also be on
`https://sheltuh.com.au`, https only. That lock comes from eas.json, so only EAS builds have it: a local release
build (`npx expo run:ios --configuration Release`, `run:android --variant release`) isn't production-locked.

Two optional public values belong to the app checkout. `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY` is Stripe's publishable
key (`pk_test_…`, or `pk_live_…`, which a production build requires), the same key as the web's
`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`. With it, Stripe is set up when the checkout opens, so the card field and Google Pay
are there before the first Pay. Without it, they appear only after the first Pay has made the order (the order's key is
used, and it always wins when the two differ). `EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID` (`merchant.…`) turns on Apple Pay.

`EXPO_PUBLIC_EVENT_CHAT=1` turns on event chat, as the web's `NEXT_PUBLIC_EVENT_CHAT`. Unset (the default), the app
never asks the server for an event's chat: no chat row on the event page or the ticket, and a chat link says the chat
isn't available. Turn it on only once the server's is on. `app.config.ts` refuses anything but `1`, `0` or nothing.

`EXPO_PUBLIC_EVENT_ALBUM=1` turns on the event's photo album, as the web's `NEXT_PUBLIC_EVENT_ALBUM`. Photos live in an
event's chat, so it needs `EXPO_PUBLIC_EVENT_CHAT=1` too. Unset (the default), the app never asks for an album: no Photos
button in the chat, no Photos row on the event page or the ticket, and an album link says photos aren't available. Turn it
on only once the server's photos are on. `app.config.ts` refuses anything but `1`, `0` or nothing.

### The Android map's key

The home screen's map is Google Maps on Android, which needs an API key in the app's manifest; without one the map can't
load, and the app can crash as it opens. (iPhones use Apple Maps: no key.) `app.config.ts` reads it from
`GOOGLE_MAPS_ANDROID_API_KEY` when the app is built, and refuses a production build for Android without it. No key is
ever in the repo.

1. In Google Cloud, turn on **Maps SDK for Android** and make a new API key. Not the website's server key
   (`GOOGLE_MAPS_API_KEY`), which must stay secret: this one ships inside the app, where anyone can read it, so its
   limits are its protection.
2. Limit it to the **Maps SDK for Android**, and to **Android apps**: package `au.com.sheltuh.app` with the SHA-1 of
   the Play App Signing certificate (Play Console) and of the EAS upload keystore (`npx eas-cli credentials`). For
   development builds, a second key for `au.com.sheltuh.app.dev`.
3. Add it to EAS as `GOOGLE_MAPS_ANDROID_API_KEY` in the `production` and `preview` environments, with **sensitive**
   visibility. Not "secret": `eas build` also reads the config on your computer, which can't see a secret value.

### Sharing to Instagram stories

After buying, **Share to story** opens Instagram's story composer with the event's card already placed: Meta's
"Sharing to Stories", through our own module (`modules/instagram-stories`: the pasteboard and `instagram-stories://` on
iOS, the `ADD_TO_STORY` intent on Android). Instagram needs to know which Meta app is sharing, so it takes a Meta app's
ID. That ID is public; the app's **secret** is never needed here, so never add it anywhere.

1. At developers.facebook.com, register as a developer and make an app (My Apps, Create app). No Facebook Login or
   other product is needed.
2. In App settings, Basic: add the platforms. iOS: bundle ID `au.com.sheltuh.app`. Android: package
   `au.com.sheltuh.app`. To test on a development build, add `au.com.sheltuh.app.dev` the same way, or make a second
   Meta app for it. Fill in the privacy policy address the page asks for, then switch the app from Development to Live.
3. Copy the **App ID** (digits, top of the page) into EAS as `EXPO_PUBLIC_META_APP_ID`, plain text visibility, in the
   `development`, `preview` and `production` environments.
4. Make a new build. A native module is part of the build: an update to the JavaScript alone can't add it.

Without the ID, the module (Expo Go, an older build) or Instagram on the phone, Share to story opens the share sheet as
before: the card on iOS, the event's link on Android. Copy event link is its own button, because on iOS the card travels
on the clipboard, which a link would replace. `app.config.ts` adds `instagram-stories` to `LSApplicationQueriesSchemes`
and refuses a store or preview build whose ID isn't digits; the module's own manifest declares Instagram's package for
Android 11 and later.

Version numbers are remote and auto-incremented by EAS (`appVersionSource: remote`), and EAS manages the signing
credentials. The Google Play service-account key for `eas submit` goes into EAS with `eas credentials`, never into
git (`.gitignore` covers the usual download names): keep no credentials in the repo.

## Icon and splash

`assets/images/` holds the icon, the Android adaptive icon (foreground, monochrome for Android 13 themed icons,
background `#000000` in `app.config.ts`) and the splash image (`expo-splash-screen`, black, `imageWidth` 144). The
store app is a signal-orange Ü on black; "Sheltüh Dev" is a black Ü on cream with a DEV band (`-dev` files), so it's
never taken for the store app. `__tests__/app-icon.test.ts` checks both profiles, and that the store icon is
1024×1024 with no alpha channel (the App Store refuses one).

They're generated, never hand-edited: `node scripts/make-icons.mjs` redraws them all from `../public/brand/sheltuh-u-upper.svg` (the wordmark's own Ü); commit the PNGs. Brand rules
(`docs/design/brand-guidelines.md`): only the supplied artwork, never a retyped Ü or wordmark; black, white, cream
and signal orange only; never stretched, rotated or recoloured otherwise; and at least the width of the two dots
of clear space around the mark. Expo Go shows its own icon and splash: these appear only in EAS builds.

The script needs Playwright on the machine, not in the app's packages: `npm i -g playwright` (it finds a global
install by itself, or one on `NODE_PATH`). The first run without its browser stops and prints the exact
`node …/playwright/cli.js install chromium` command for the same Playwright it loaded, so the versions always match.

## Try the door with real tickets

1. On the web, as that organiser, publish a free test event (Sheltüh tickets, starting within 12 hours) and claim
   a free ticket for it with an email you can read. The ticket email has the QR code.
2. In the app, open the event under "Door check-in" and allow the camera.
3. Scan the QR (on another screen, or printed): **Let in**, a buzz, and the count goes up. Scan it again after 3
   seconds: **Don't let in, Already checked in**, "Checked in on this phone … sec ago", with Undo check-in.
4. Undo it (a reason of 3 or more characters), then scan again: Let in.
5. Offline door: turn on "Offline door", then Airplane Mode. Scan a ticket: amber **Offline, Can't verify**.
   "Let in, check later" queues it ("1 let in offline, waiting to sync"); scanning it again is refused ("Scanned
   on this phone"). Turn Airplane Mode off: it syncs within a few seconds (or straight away on coming back to
   the app). A ticket that was already checked in shows under "Needs review".
6. Sign out from the picker with a let-in still waiting: the warning says how many would be deleted.

## Layout

- `src/app/`: the screens (Expo Router), in two groups that keep their URLs. `(fan)/` shows only to a
  signed-in account (or a stored session that's offline), and Welcome (`welcome.tsx`) otherwise: `(tabs)/` (Scene `index.tsx`, `search.tsx`, `me.tsx`, with the app's own tab bar), `events/[slug].tsx`, and
  `account/` (a fan's own sign-in, create an account, confirm the email, reset the password; see Fan accounts),
  `settings/` (Me's ⋯ menu: Account, Edit profile, Privacy, Blocked people, Help) and `people/` (a member's
  profile, reporting them or an event, your followers and following). Who's going is a sheet over the event page.
  `(host)/` is the door's side: sign in, reset password, `door/` (the picker) and `door/[eventId]/` (the event's
  counters and the scanner), behind `Stack.Protected` (signed out, `/door` goes to `/sign-in`; signed in,
  `/sign-in` goes to `/door`). An offline session's retry shows only there; the fan side opens with what the phone has.
  `acknowledgements.tsx` is About and legal (the site's privacy, terms and help pages, account deletion in the app, and
  the fonts' licence), reached from Me's Help.
- `src/fan/`: the fan side. `paged-events.ts` (reading the feed page by page; no React), `event-cache.ts` (the
  in-memory copy an event page shows at once), `filters.ts` (When, Price and Scene: what the API filters and what
  the phone checks), `useEventFeed`, `useEvent`, `checkout-link.ts` (where Get tickets goes, with a tracking
  link's `?ref=`), and the components: `EventCard`, `EventRow`, `SceneFilters`, `DayStrip`, `BuyBar`,
  `EventImage`, `CategoryTag`, `EventExtraPhotos` (the page's More photos), `EventSections` (the host's
  links, lineup, playlist and own sections, in their order), `EventHost` (their bio and links) and `MoreEvents` (More from
  the host, Similar nearby). `checkout/`: the checkout, a promo code
  (`usePromoCode.ts`: checked with the server, which prices the order again), and what follows it (`YoureGoing`: "You’re
  in.", then the story card in `StoryFrame`; `done-share.ts`). `member/`: a signed-in fan's saved events and followed hosts (`MemberProvider`,
  `useMember`, the sign-in prompt), and Saved's hosts. `account/`: the settings pages (Edit profile's photo and cover: `pick-image.ts` opens the system's
  picker, crops and shrinks a JPEG copy, and never keeps it); `people/`: the who's going list, profiles, block, and
  reporting a person or an event; `tickets/`: My tickets, and sending one. Prices come only from the web's `lib/pricing` and `lib/fees` (through
  `src/shared`); `__tests__/event-card.test.tsx` fails on fee maths in this folder.
- `src/ui/`: shared components: `AppText`, `Button`, `Chip`, `Sheet`, `TabBar`, `Icon`, `StateMessage`, ….
- `src/auth/`: Supabase auth, the encrypted session storage (AES-GCM, its key in the keychain) and the provider.
- `src/api/`: the app's own client for Sheltüh's API (it names itself `Sheltuh-app/<version> (<os>)`),
  `events.ts`: the fan side's public calls, never with the door's token, and `checkout.ts`: a signed-in fan's
  checkout (paid in the app's own screen with Stripe's card field, Apple Pay or Google Pay, an Idempotency-Key per
  attempt from the web's
  `lib/checkout-attempt-runner.ts`; free tickets are never asked for twice by themselves, `src/fan/checkout/free-booking.ts`), its payment view and cancel, the order, and Me → Tickets.
- `src/door/`: the door. `picker.ts` (which events the picker offers); `scan-machine.ts` (the web's scan rules,
  ported: no React, no native module); `door-words.ts` (the web's words, plus the Offline door's);
  `CameraScanner` (and `useDoorCamera.ts`: when the camera is live, stuck or restarted), `ResultPanel`, `ManualEntry`, `RecentScans`, `UndoSheet`, `Counters`, `DoorSettings`,
  `NeedsReview`.
- `src/door/offline/`: the Offline door (staff override). `store.ts` (SQLite rows, each AES-GCM encrypted, the key
  in the keychain; pruning, the 2,000 cap, the wipe), `guard.ts` (the codes this phone already admitted, let in
  or refused, per event and account), `queue.ts` (one event's let-ins and Needs review), `sync.ts` (the replay),
  `offline-door.ts` and `OfflineDoorProvider.tsx` (the account's, bound to the phone), `device.ts` (expo-sqlite,
  SecureStore, expo-crypto).
- `src/theme/tokens.ts`: the web's design tokens (`__tests__/tokens.test.ts` checks them against
  `../app/globals.css`), and `fanLook`: the fan side's look where the spec (`docs/design/app-fan-b1.md` §9)
  differs from the Figma, each a one-place switch.
- `src/shared/index.ts`: the only way into the web's code (`../lib`). `shared-modules.json` lists the files that may
  come through; ESLint stops any other file importing `@/…`, and the web's `tests/shared-with-mobile.test.ts` keeps
  those files free of React, Next, Node and server code.

## The fan side

The event page reads the going count and records a view (once per event per run) and an external ticket tap, all
without a token. Share sends the public page link without `?ref`. Links in hosts' text open in the in-app browser,
https only, and so do our own pages (`src/ui/legal.ts` `openSitePage`: privacy, terms, refunds, help); only an address
the browser can't open goes to the phone's own. The location sheet copies the address with expo-clipboard. Host pages live at
`(fan)/organisers/[organiserId]`.

Who's going: someone going without a who's going profile gets **Add yourself** in place (`people/AddYourself.tsx`, on the
event page and after buying), starting from the name on their ticket (`ticketName` in `GET /events/{id}/going/me`). "I'm
18 or older" is never ticked for them, and nothing is shown until they press it.

Search: suggestions after a 300 ms pause from 2 characters; recent searches are stored only on the phone, in the
cache directory, and go with the session, however it ends (`src/auth/account-data.ts`).

## Fan accounts

The same Sheltüh accounts as the web, by email and password or Continue with Apple or Google (below), all in the app: sign in, create an account (the web's
rules for the password, then the code Supabase emails to confirm the address, which signs it in), and reset the
password by emailed code. They live at `(fan)/account/`, never the door's `/sign-in` (whose guard sends a signed-in
account to the door); signing in closes them and lands back where the fan was. One session for the app: the door and
the fan side share it, so Me's Log out signs the door out too, and is the door's own sign-out
(`useAccountSignOut`, `src/door/sign-out.ts`): it warns with the number when Offline door let-ins haven't synced
(counted from the phone's door store for this account), then wipes the door's store and recent searches as part of
sign-out's cleanup. Only a session that ends by itself keeps unsynced let-ins, encrypted, for the same account.

**Launching without a connection.** Supabase refreshes an expired session before it reports it, and retries for about
25 seconds with no signal. The app reads whose session is stored at once and, with no report after 2 seconds
(`LAUNCH_WAIT_MS`), opens as that account, offline; the refresh finishes behind it and signs in, or, if Supabase refuses
it, signs out and wipes. Until then the opening shows, never Welcome.

**Tickets with no signal.** The tickets list, each ticket opened, and the tickets of the next 5 events starting within 7
days (`src/fan/tickets/save-ahead.ts`, read one at a time as the list loads in Me or Tickets) are kept encrypted on the
phone. **A payment the app is closed on**: the order's id, event and account are kept encrypted until it's settled
(`src/fan/checkout/pending-payments.ts`), and the next launch looks it up and says how it went. **A free booking
whose answer was lost**: the basket's ids and counts and the event's earlier order ids, kept encrypted until it's settled
(`src/fan/checkout/lost-bookings.ts`), so the next try looks for it first. A sign-out or another account wipes all three.

`MemberProvider` (in `(fan)/_layout.tsx`) holds the account's saved event ids and followed host ids (`src/api/member.ts`:
`/favourites/ids`, `/me/following/ids`), read on sign-in and again on coming back to the app (at most once a minute).
`useMember()` gives `signedIn`, `status`, `loaded`, `ownOrganiserId`, `refresh`, `isSaved`/`toggleSave`,
`isFollowing`/`toggleFollow`, `isPending` and `requireMember(reason)`. A toggle shows at once, with one request per
id; a failure is undone and said in an alert, one at a time (403 "Confirm your email to follow hosts", 409 the limit,
429 too many tries); a 401 re-checks the session first. With a
stored session that can't be refreshed (offline) they say so instead, and while the session loads they're busy. A
follow never sends `notifyNewEvents`: a new follow's emails stay off (Spam Act). Everything clears on sign-out or
another account.

Tabs: Map (Scene), Search, Saved and Me; Host on Sheltüh (`post.tsx`) opens from Me's ⋯. Scene's items are a host row (Follow), the card and an action row (the
going count only when the API sends it, Save, Share). Saved lists `GET /favourites` (an unsaved row stays until the
tab is left). Post shows the account's host state from `GET /organisers/me`; the host application and B5's poster
aren't in the app yet, so their entries are hidden (never a web hand-off).

## Continue with Apple and Google

Native only (`src/auth/social-sign-in.ts`): Apple's sheet (iPhones), Google's account picker (Android) or Google's
page in the iOS system sign-in sheet, then the ID token goes to Supabase (`signInWithIdToken`). Off unless the build's
EAS environment sets `EXPO_PUBLIC_AUTH_PROVIDERS` (`google,apple`), with Google's two public client IDs
(`.env.example`). Neither works in Expo Go: test them on a development build. Design and accepted risks:
`docs/architecture.md`, "In the app (native ID tokens)"; console setup and smoke tests: `docs/supabase-setup.md`;
EAS values per environment: `docs/DEPLOYMENT.md`.

**Development uses its own Google Cloud project.** A development build runs whatever project a link opens in it, so
its Google tokens must be ones only the test Supabase project accepts:

- The `development` environment (and `.env.local`) takes a **test** Google Cloud project's web client (the one the
  test Supabase project's Google provider lists) and its iOS client for `au.com.sheltuh.app.dev`; Android's client
  for `au.com.sheltuh.app.dev` (the development keystore's SHA-1) lives in that project too.
- `preview` and `production` take the production Google Cloud project's web client and its iOS client for
  `au.com.sheltuh.app`. The production project never registers `au.com.sheltuh.app.dev`, and the production Supabase
  project lists only production's client IDs.
- Set `GOOGLE_PRODUCTION_WEB_CLIENT_ID` (production's web client ID; not `EXPO_PUBLIC_`) in the `development`
  environment and in `.env.local`: `app.config.ts` then refuses a development build whose Google client IDs are from
  production's project. The check runs only when the config is a development build's: EAS's `development` profile,
  or locally `APP_PROFILE=development npx expo start` (a plain `npx expo start` builds the store app's config, so
  it isn't checked).

A build that offers Google declares the name in Apple's privacy manifest (Google's token carries it); the store
answers are in `docs/app-store-setup.md` §4.

## Links

Store and preview builds (never the development build) claim `https://sheltuh.com.au` links: iOS through
`associatedDomains`, Android through verified App Links (`app.config.ts`); the site serves the matching files
(docs/architecture.md, "App links"). Every link, the app's own `au.com.sheltuh.app://` scheme included, goes through
one allowlist (`src/fan/deep-link.ts`, from `src/app/+native-intent.tsx`):

- `/events/{slug}` opens the event page, keeping only a well-formed `?ref=`, which the page passes on to checkout.
- `/events/{slug}/seats` opens the app's seat picker (`(fan)/seats/[slug]`), keeping `?ref=` too. On Android an event's
  other subpaths (`/calendar.ics`, `/story-card`) open the event page: App Links can't leave them out. On iOS they, and `?ref=` tracking links, stay on the web.
- `/organisers/{uuid}` opens the host page.
- Anything else lands on Scene: never the door, sign-in, reset password or the fan's `account/` screens, and never
  another site. A
  sheltuh.com.au page the app doesn't show that still reaches it also opens in the in-app browser.

Links to anything else (checkout, tickets, invites, `/organisers/apply`, account, dashboard) stay on the web. Links
can't be tried in Expo Go or a development build. They need the owner's Apple Team ID and Android signing
fingerprint on the site (`APPLE_TEAM_ID`, `ANDROID_APP_CERT_SHA256`; docs/DEPLOYMENT.md), then an EAS preview build
on iOS. Production lists only Play App Signing's fingerprint, so on Android only an install from Play (the internal
track will do) is verified; a preview APK's links open in the browser. iOS fetches the site's file, through Apple's
CDN, when the app is installed or updated.

## The door picker

The events an account can check in: its own live and sold-out events (`GET /api/organisers/me/events/summary
?filter=live`), and for an admin also Sheltüh-run ones (`GET /api/admin/events?status=published
&platformManaged=1&upcoming=1`). Sheltüh-ticketed only, from 12 hours before the start until the end, grouped
On now / Today / Later, with "today" in the event's own time zone. It reloads (at most every 30 seconds) when the
list or the app comes back into view, and when time passes the point where the pages it read could miss an event;
an account with more events than one load reads gets "Load more events". A 403 is "For approved organisers". A 401
re-checks the session with Supabase, which ends it only if it's really over: the app never signs out on a
session that might still be good (no connection, a refresh that couldn't reach Supabase). Opening the app without a
connection when the stored session needs a refresh gives "Couldn’t reach Sheltüh" with Try again at the door, not sign-in.

## Accepted risks

- **A shared door login is the whole organiser account.** Everyone on the door signs in as the organiser, so a
  door phone can reach everything the account can on the website too, the Orders tab with buyers' names and
  emails included. Organisers should sign their door phones in themselves, and an admin account must never be
  used on a phone Sheltüh doesn't control. Per-event staff accounts are the real fix (docs/architecture.md,
  "Accepted limits (check-in)"). The door's sign-in is email and password only: an organiser who signed up with
  Apple or Google sets a password with "Forgot password?" for a shared phone. If they signed in with Google on a
  shared phone anyway (from Me), they remove their Google account from it after the event (Android: Settings →
  Accounts; iPhone: sign out of Google in Safari).
- **A sign-out or a new password on the website signs out every door phone.** Signing out in the app ends only
  that phone's session, but the website's sign-out and a password reset end every session of the account. That's
  also the remedy for a lost phone.
- **The session file is in the phone's backups.** It's in the app's documents folder, so an iCloud backup holds
  it, but only as AES-GCM ciphertext: its key is in the keychain with "this device only", so it never leaves the
  phone and a backup restored elsewhere can't read it (the app then just asks to sign in).
- **The Offline door's database is in the phone's backups too**, as the session file is. The codes, request ids
  and answers are AES-GCM ciphertext under their own this-device-only keychain key, so a backup restored
  elsewhere can't read them (the phone deletes rows it can't read). The account's user id, event ids, each row's
  kind, state and times, and the on/off settings are plain, because SQLite queries them. NetInfo checks the
  connection with a HEAD of the API's own origin, never Google's. Its own limits (two offline phones can both let in one copied ticket,
  flagged at sync; the counts leave out unsynced let-ins) are in docs/architecture.md, "Accepted limits
  (check-in)". A 401 at the door is "Check again", as in the picker: let-ins wait for the same account.
- **The project's CAPTCHA must stay off while the app exists.** The app has no human check, so with Supabase's
  CAPTCHA protection on, sign-in, sign-up, a new sign-up code and password reset from the app fail (they say so).
  Turning it on needs a human-check bridge in the app first.
- **A reset code's session can outlive a crash.** Checking a reset code signs in for a moment; the app ends that
  session when the new password is set, on "Send a new code" and when the screen closes, but not if the app is
  killed in between, when the next start finds it signed in.

## Checks (as CI's `mobile` job)

The Offline door's tests run real SQLite through Node's own `node:sqlite` (Node 22.13 or later; it prints an
"experimental" warning) and real AES-GCM through Node's crypto.

```
npx expo install --check
npm run typecheck      # the router's types, then tsc for the app and for the tests
npx eslint .
npx jest
npx expo export --platform ios --platform android
npm run scan-bundle
npx expo-doctor
```
