[Architecture index](README.md)

## Sign in with Google and Apple

People can create an account or sign in with Google or Apple as well as
with an email and password. On the website it's Supabase Auth's own hosted
OAuth, and it's **browser-only**: no route, handler, `lib/server`, migration,
RLS or grant changed. The native app uses the providers' SDKs instead ("In
the app (native ID tokens)" below), with no server change either. The API
already accepts any Supabase access token (`lib/server/deps.ts`
`verifyAccessToken` → `getUser`). A Google or Apple user whose provider
email is verified (the normal case) arrives with `email_confirmed_at`
already set, so `requireVerifiedCaller`, Who's Going,
the waitlist and follows work for them at once. An unverified provider email
gets Supabase's confirmation email and the callback's "Verify your email
first" copy (`provider_email_needs_verification`) instead of a session.

**Off by default.** The buttons render only when Supabase is configured
**and** `NEXT_PUBLIC_AUTH_PROVIDERS` lists the provider (`google`,
`apple`, or `google,apple`; `lib/auth/oauth.ts` `enabledOAuthProviders`).
Demo mode, previews and providers not yet set up show none. The flag must
list only providers enabled in the Supabase project, or Supabase answers the
redirect with a raw JSON error page. It's baked in at build time: set it for
**Production only**, then redeploy.

### The flow (redirect + PKCE)

1. `/login` or `/signup` → "Continue with Google" / "Continue with Apple"
   (`components/auth/OAuthButtons.tsx`) → `AuthContext.signInWithProvider`
   → `supabase.auth.signInWithOAuth`. The browser client uses
   `flowType: "pkce"` (`lib/supabase/browser.ts`): auth-js keeps a code
   verifier in **this origin's** localStorage and sends only its S256
   challenge. `redirectTo` is `${window.location.origin}/auth/callback?next=…`
   (`oauthCallbackUrl`), from the tab's own origin, not
   `NEXT_PUBLIC_SITE_URL`, because that's where the verifier is. Google also
   gets `prompt=select_account`: signing out of Sheltüh doesn't sign anyone
   out of Google, so on a shared device the next person would otherwise get
   the last person's account without being asked.
2. Full-page redirects: Supabase's `/auth/v1/authorize` → Google or Apple →
   Supabase's `/auth/v1/callback` (the only return URL registered with
   Google and Apple) → our `redirectTo` with `?code=…`, or with an error in
   the query or the fragment.
3. `/auth/callback` (`app/auth/callback/page.tsx` →
   `components/auth/OAuthCallback.tsx`, a client page) reads the URL once
   (in an effect behind a ref, because React Strict Mode runs effects twice
   in development and a code works once), strips it from the address bar
   (`history.replaceState`), calls `exchangeCodeForSession` once, then
   `router.replace`s to `next`, or `/dashboard` (as LoginForm and
   VerifyForm). `detectSessionInUrl` stays off, so no other page ever
   exchanges a code.
4. A failure shows only our own copy (`OAUTH_ERROR_COPY`), per Supabase
   `error_code` (cancelled, banned, sign-ups disabled, unverified provider
   email, started in another browser, expired or used, network). The URL's
   `error_description` is never rendered: anyone can put any text in a link.
   There's no retry button (auth-js deletes the verifier after a failed
   exchange): "Back to sign in" (carrying `next`) and "Use email instead".

Why a client page and not a `route.ts`: the verifier and the session live
in localStorage, which a server route can't read or write without moving
sessions to cookies (`@supabase/ssr`), a rewrite of working auth the
bearer-token API doesn't need. Popups and the providers' own JavaScript
(Sign in with Apple JS, Google Identity Services with `signInWithIdToken`)
were rejected for v1: popups fail on phones and in the iOS home-screen app,
and the scripts would run third-party code on the auth pages. The ID-token
flow stays the fallback if the Apple secret's rotation becomes a burden.

**The email flows changed too.** With PKCE, `signUp`, `resend` and
`resetPasswordForEmail` also send a code challenge (leaving an unused
verifier). The typed codes are still checked with `verifyOtp`, which PKCE
doesn't affect (`tests/supabase-pkce.test.ts`), but smoke-test email
sign-up and password reset on the real project after deploying.

### `next`: no open redirect

- `next` is checked with `safeNextPath` (`lib/safe-next-path.ts`) both when
  the sign-in starts and again on the callback, because anyone can craft a
  callback URL. `/auth/*` is refused too (`oauthReturnPath`). Unsafe means
  dropped, so the person lands on `/events` (DEFAULT_AFTER_SIGN_IN).
- Supabase accepts a `redirect_to` on the **Site URL**'s host without a
  Redirect URLs entry (path and query aren't checked); anything else must
  match an entry, or Supabase **silently falls back to the Site URL**.
  **Exactly what it compares is unverified**: it may be the hostname only
  (not scheme or port), in which case `http://` or another port on our host
  would be accepted too. The guidance doesn't depend on it: production needs
  no Redirect URLs entries; add exact entries only for HTTPS hosts we own
  (e.g. `https://staging.sheltuh.com.au/auth/callback**`), and **never** a
  `*.vercel.app` wildcard (see "Accepted risks" below).
  **Owner check** on the test project (`DEPLOYMENT.md`, smoke tests): start
  a sign-in with `redirect_to` set to `http://<site host>/auth/callback` and
  to `https://<site host>:8443/auth/callback`, note whether Supabase sends
  the code there or falls back to the Site URL, and update this bullet. If
  they're accepted, the exposure is small: we control the host, nothing of
  ours listens on other ports, and the code is useless without the verifier
  in the starting tab's storage. HSTS covers the `http://` case for anyone
  who has visited before: the app sends
  `Strict-Transport-Security: max-age=63072000` (two years;
  `next.config.ts`). `includeSubDomains` and `preload` are a later option,
  once every `sheltuh.com.au` subdomain (the landing page included) is
  confirmed HTTPS-only; preload is slow to undo.
- PKCE also stops login CSRF and code injection: a code from a flow someone
  else started can't be exchanged in the victim's browser, which doesn't
  hold that flow's verifier.
- `/auth/:path*` sends `Referrer-Policy: no-referrer` and
  `X-Robots-Tag: noindex, nofollow` (`next.config.ts`), and the page sets
  the same in its metadata, so the code never leaves in a Referer header.

### Accounts and automatic linking (the trust model)

- **Linking is automatic, by verified email.** When a Google or Apple
  identity's verified email matches an existing account, Supabase adds the
  identity to that account: the password keeps working, nothing is emailed,
  and the provider's details are merged into `user_metadata`. If the
  existing account was never confirmed, Supabase links it but clears its
  password and removes its other identities, so someone who pre-registered
  a victim's address loses it. An unverified provider email is never linked,
  **as long as "Confirm email" stays on** (with auto-confirm on, Supabase
  treats every email as verified): another reason that setting is a
  security setting.
- **Manual linking stays off** (`linkIdentity` isn't used; it needs a
  security-sensitive Supabase setting). Someone who uses Apple's Hide My
  Email gets a separate account; there's no merge tool.
- **First sign-in creates no profile row.** Nothing triggers on
  `auth.users`; a Who's Going profile is still made only by
  `PUT /api/profiles/me` with the 18+ confirmation. The display name isn't
  prefilled from the provider: it's public on Who's Going.
- **`user_metadata` is never used for authorisation.** Google, Apple and the
  user themselves (`updateUser`) can all write it. Admin is
  `app_metadata.role` only (which survives linking), ownership comes from the
  user id, and `app_metadata.providers` is a display hint (the
  `providers` field in AuthContext). The app reads no `user_metadata` today;
  keep it that way.
- Organisers are unaffected: their contact email is typed into the
  application, and Stripe Connect uses `contact_email`. `promote-admin`
  matches the account email, which for an Apple user hiding their email is
  the relay address.

### In the app (native ID tokens)

The Expo app (`mobile/`) has "Continue with Apple" and "Continue with
Google" on the fan sign-in and create-account screens and on the sign-in
prompt sheet. The door's sign-in has none (a pointer line to "Forgot
password?" instead). Everything happens in the app: no `signInWithOAuth`,
no browser hand-off, no in-app browser.

1. **The provider's SDK signs the person in** (`mobile/src/auth/social-sign-in.ts`):
   - Apple: `expo-apple-authentication`, iPhones only (it has no Android
     side), the email scope only (no name). A random 32-byte nonce: Apple
     gets its SHA-256 (hex), Supabase the raw value, and Supabase checks
     one against the other.
   - Google: `@react-native-google-signin/google-signin` (free edition),
     loaded only by a dynamic `import()` because Expo Go doesn't have its
     native module. Android shows Google's own account picker. iOS shows
     Google's page in the system sign-in sheet: not Safari or an in-app
     browser, but a web page (Google's iOS SDK has no native picker). The
     app signs out of Google's SDK before the sheet (so the chooser always
     shows, like the web's `prompt=select_account`) and after it (the app
     keeps no Google session; it waits at most 3 seconds for that). No
     offline access is asked for.
2. **The ID token goes to Supabase**: `auth.signInWithIdToken({ provider,
   token, nonce })` in `AuthProvider.signInWithProvider`. The sheet runs
   outside the auth queue, so it never holds up a sign-out. The exchange
   runs in the queue, like a password sign-in. Supabase checks the token's
   signature and that its audience is one of the provider's Client IDs.
   It then signs in, creates the account, or links it by verified email,
   with the same rules as the website ("Accounts and automatic linking"
   above).
3. **Google needs "Skip nonce check" on in Supabase, Apple doesn't.** The
   free Google library can't send a nonce, and Google's iOS SDK puts its
   own nonce in the token, which Supabase would then refuse. The setting
   is read only by the ID-token sign-in, so the website's redirect flow
   is unchanged. Apple's stays off.
4. **An emailless session is never shown.** An Apple account can share no
   email, and Supabase's ID-token sign-in would still create a confirmed
   account with no email (read in GoTrue's source, 9 Dec 2026). That's a
   dead end: the API needs a confirmed email, and there's no code to send.
   So the app reads the token's `email` claim (not verified: Supabase does
   that) and, without one, never calls Supabase, so no account is made.
   A session that still lands without an email (an older emailless
   account, found by its Apple ID) is ended on the phone before it's
   shown. Any emailless session from a refresh or at launch shows as
   signed out too (`stateOf`). The person sees "Apple didn't share an
   email for this account. Use … instead."
5. **A recent sign-in for account deletion.** Supabase records an
   ID-token sign-in in the access token's `amr` as `oauth` (GoTrue's
   source), which account deletion's "signed in within 10 minutes" check
   counts as a sign-in (`SIGN_IN_AMR_METHODS`). The deletion's smoke test
   decodes each sign-in path's `amr` on the real project, the app's
   included.
6. **Off by default: `EXPO_PUBLIC_AUTH_PROVIDERS`** (an EAS environment
   variable), the app's copy of the web's `NEXT_PUBLIC_AUTH_PROVIDERS`,
   read with the same shared `parseAuthProviders`. A provider shows only
   when all of these hold: the flag lists it; its config is there (Google
   needs both client IDs, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` and
   `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`); the platform has it (Apple: iOS,
   and the device says yes); it isn't Expo Go; Supabase is configured; and
   the Supabase address is https (plain http only to a local address in a
   development build). `app.config.ts` refuses to build with an unknown
   name, Google without both client IDs, a malformed client ID, or a
   production build that offers Google without Apple (App Store
   guideline 4.8). Google's config plugin and its iOS URL scheme are added
   only when the iOS client ID is set. Apple's plugin (the Sign in with
   Apple entitlement) is always added.
7. **Development builds use a separate Google Cloud project.** A
   development build runs whatever project a link opens in it, so its
   Google tokens must be ones only the test Supabase project accepts. Its
   EAS environment has the test Google project's clients, and the
   production Google project never registers `au.com.sheltuh.app.dev`.
   With `GOOGLE_PRODUCTION_WEB_CLIENT_ID` set (production's web client ID,
   not `EXPO_PUBLIC_`), `app.config.ts` refuses a development build whose
   Google client IDs come from production's project (it compares the
   project numbers). Apple's audience is the bundle ID, and
   `au.com.sheltuh.app.dev` is only in the test Supabase project's Apple
   Client IDs.
8. **Public and secret.** Client IDs, bundle IDs and the Services ID are
   public. The Google web client's secret (`GOCSPX-…`), Apple's `.p8` key
   and any Apple client-secret JWT never go in the app:
   `mobile/scripts/secret-patterns.json` and `scan-bundle.mjs` (an Apple
   client-secret JWT by its `aud`) fail the build if one turns up. Nothing
   logs a token, nonce or email. Google's iOS return URL
   (`com.googleusercontent.apps.…`) never navigates while the app is
   running (`+native-intent.tsx`).

Account deletion with these accounts is a store blocker until two things
are live: Apple's token revocation on `DELETE /api/me` (Supabase doesn't
revoke; built with account deletion) and the app's delete screen with a
Google or Apple re-authentication (an account made with one has no
password; not built yet).

Setup: `supabase-setup.md`, "Sign in with Google and Apple in the app".
EAS values: `DEPLOYMENT.md`. Store answers: `app-store-setup.md`.

**Accepted risks in the app**

- **A Google ID token is a bearer credential for about an hour.** With
  "Skip nonce check" on, Supabase accepts a Google ID token for one of our
  client IDs without a nonce, so anyone who got hold of one could sign in
  as that person until it expires (about an hour). The audience is bound
  to our client IDs, the app never logs or stores the token, and the
  website's flow is unaffected. Accepted. The paid edition of the Google
  library can send a nonce, which would let the setting go back off.
- **Apple relay duplicates** (as on the website, above). In the app the
  second account has its own Saved and follows. On Android there's no
  Apple button: an Apple account sets a password with "Forgot password?"
  (the code reaches the relay address only if our senders are registered
  with Apple), or signs in on an iPhone or the website.
- **Shared door phones.** The door's sign-in is email and password only.
  An organiser who signs in with Google from Me on a shared phone may
  leave their Google account on it: Android can add it to the device, and
  the iOS sheet may keep Google's cookie in Safari (not checked). The session
  is shared, so that reaches the door too. `mobile/README.md` tells them
  to remove their Google account after the event.
- **Google on iOS is a web page** in the system sheet (above). Google's
  free Android library uses Google's legacy Sign-In API, which Google has
  deprecated; the migration is the paid edition or another Credential
  Manager wrapper.
- **The emailless refusal is the app's, not the server's.** Only a
  Supabase "before user created" hook would refuse an emailless account
  for every client (not built; optional).

### Accepted risks (Google and Apple sign-in)

- **Stale Google accounts on custom domains.** Whoever controls a Google
  account for an address gets into the Sheltüh account with that address.
  For Gmail and live Workspace addresses that's the owner. For a custom
  domain (an ex-employee's still-open Google account, a lapsed domain
  re-registered by someone else) it's a takeover path, and Supabase doesn't
  check Google's `hd` (hosted-domain) claim. Accepted. Admins use
  `@sheltuh.com.au` Workspace accounts with 2-Step Verification.
- **Apple relay duplicates.** With Hide My Email the account's email is
  `…@privaterelay.appleid.com`, which never matches an existing account, so
  the person gets a second account; Who's Going needs tickets booked with the
  relay address (the existing "booked with {email}" copy says so); our
  emails reach it only if our senders are registered as Apple email sources
  (`supabase-setup.md`); Stripe's own receipts probably won't (unverified).
  Apple's user IDs and relay addresses are **per developer team**: moving to
  a different Apple team later (e.g. the Pty Ltd's) breaks matching for
  hidden-email users (the owner's private notes).
- **Apple secret expiry.** Supabase's Apple provider needs a client secret
  JWT that Apple caps at 15,777,000 seconds (about 6 months). When it
  expires, Apple sign-in fails for everyone (Google and email keep working).
  Rotate it about every 5 months with `npm run apple-client-secret`
  (`supabase-setup.md`).
- **Off on previews.** Vercel previews share the production Supabase
  project, and their URLs can't be registered ahead of time, so the flag is
  Production only. **Never add a `*.vercel.app` wildcard (e.g.
  `https://*-<team>.vercel.app/**`) to Supabase's Redirect URLs**: anyone
  can create a Vercel project whose URL matches it, and a crafted link would
  then send a victim's code to their site (PKCE doesn't help: the attacker
  started that flow). Add exact entries only for hosts we own, e.g.
  `https://staging.sheltuh.com.au/auth/callback**`.
- **In-app browsers and the iOS home-screen app.** Google refuses sign-in in
  embedded webviews (Instagram, Facebook): OAuthButtons shows an "open in
  your browser, or use Apple or email" notice instead
  (`lib/auth/in-app-browser.ts`). Apple in webviews, and whether the iOS
  home-screen app keeps the verifier across the round trip, are unverified:
  real-device smoke tests are a launch gate (`DEPLOYMENT.md`).
- **The provider's access token** (Google's) sits in the localStorage
  session until its first refresh. Low value; accepted.
- **The consent screens show `<ref>.supabase.co`** until there's a Supabase
  custom domain or Google brand verification.
- Two tabs signing in at once: the second wins, the first gets "try again".
- **Signing back in from an expired-session message with Google or Apple**
  (`components/auth/InlineReauth.tsx`). Those accounts have no password, so
  the message links to `/login` in a new tab, and the session that tab
  creates reaches this one (Supabase shares one session per origin across
  tabs). Intended behaviour: the recovery only completes after the person
  has opened that link from this message (a sign-in in some other tab
  doesn't silently complete it), and only a new session for the expected
  account counts. It **never signs anyone out**: if the new tab signed into
  a different account, this tab says so and saves nothing, rather than
  signing that account out (with the shared session, that would sign the
  other tab out too). Accepted: someone who switches accounts in the new
  tab stays signed in as that account and has to sign back in as the
  expected one to save; and in the iOS home-screen app the new tab opens in
  Safari, whose storage is separate, so the link can't complete the
  recovery there (the password form still works for password accounts).
- **A draft stays on screen after its session ends by itself**
  (`lib/auth/useKeptWhileSignedOut.ts`). When a session expires, its
  refresh token is revoked (a sign-out on another device, a password
  reset), or a recovery refuses a wrong-account sign-in, the event editor,
  organiser application and public profile form stay on screen, signed out,
  with what was typed, so the person can sign in again in place and finish.
  Accepted: until they do (or leave the page), anyone at that device can
  read their own unsaved draft there. It's never sent as anyone else: every
  request those forms (and the message, request and report forms) make uses
  a token getter bound to the draft's owner, which reads the session when
  it's called and refuses anyone else's (`useAccountOwner`'s
  `getOwnerToken`, over AuthContext's `getAccessTokenFor`), and once another
  account's data has loaded (or failed to) the page shows that account its
  own, with a new form (keyed by account), so the draft is gone. The admin
  pages and the messages pages are keyed by account the same way, so a
  direct switch to another account remounts them. The person's **own Sign
  out** isn't an expiry: once Supabase Auth has ended every session of the
  account, and before this browser's own session goes, it records, for every
  tab here, that it was deliberate (`lib/auth/sign-out-signal.ts`: localStorage, read
  when Supabase's sign-out reaches a tab, and a BroadcastChannel for a tab
  that heard Supabase first; the `storage` event where there's no
  BroadcastChannel), AuthContext reports `signedOutBy: "user"`, and every
  tab drops the kept form for the ordinary signed-out page. Not covered: a
  Sign out on another device (this browser only sees its refresh token
  revoked, as for an expiry), and a tab where storage is blocked and there's
  no BroadcastChannel. Requests outside those forms (admin actions, Who's
  Going, the organiser logo) use the session's token when they're made; an
  admin action already in flight at the moment another admin signs in
  could go as them (the admin pages remount as soon as React hears of it).
- **Signing out everywhere can fail.** The person's own Sign out (and the
  sign-out that ends a password reset) first ends every session of the
  account on Supabase Auth (`/logout?scope=global`, with this session's
  token: `auth.admin.signOut`, which needs no service key), and only then
  this browser's (`scope: "local"`, not waited for: its answer doesn't
  matter). auth-js's own `signOut({ scope: "global" })` isn't used for it:
  when its request fails (offline, a 5xx) it still removes this browser's
  session, leaving the person signed out here but not on their other
  devices, with no session left to try again from; and it counts any 401,
  403 or 404 as done, which can report success with nothing revoked. Only
  Supabase Auth's "done" counts (no error, or `user_not_found`: the account
  is gone), keyed on the error's code (`lib/auth/AuthContext.tsx`,
  `endEverySession`):
  - `bad_jwt` (say, this device's clock is behind): the session is
    refreshed and the request tried once more;
  - `session_not_found`, a refresh token that's gone, or no session here:
    this browser's session is already dead (revoked, perhaps by another
    device's "sign out other sessions"), so nothing else can be signed out
    from it. It's ended here too and `signOut()` rejects with
    `SessionAlreadyEndedError`: "You were already signed out on this device,
    so we couldn’t sign out your other devices. Sign in again, then sign out
    to end them." (Whether they're still signed in isn't known: another
    device may have ended them.) Its button is gone by then (signed out), so the page's
    sign-out notice says it, with Sign in back to the page
    (`components/auth/SignOutNotice.tsx`, `lib/auth/sign-out-notice.ts`: in
    the flow at the top of the page's main content, never over it; focus
    moves to its words, and Escape or Dismiss gives focus back to the
    button pressed, or the page's heading);
  - anything else (a 5xx, a 429, offline, no answer in 15 seconds):
    `SignOutEverywhereError`. Nothing is recorded or forgotten and this
    browser stays signed in: "Couldn’t sign out everywhere. You’re still
    signed in on this device. Try again in a moment.", with the button to
    press again and "Sign out of this device only" (`signOutThisDevice`:
    the person's own sign-out, here only) (`lib/auth/useSignOutEverywhere.ts`).
    Only the latest attempt's failure shows (inline or in the page's
    notice), so pressing another Sign out button doesn't leave the same
    words in several places. After the 15 seconds nothing more is sent or
    refreshed (a late answer doesn't lead to a refresh or a retry); a
    request already sent may still have been done, which the words don't
    deny. One at a time: a second Sign out button pressed while one is
    under way (the rail, then the drawer) shares its outcome, rather than
    making its own attempt that would find the session the first just
    ended and report "already signed out".
  - It's **bound to one account**: the one the tab shows, and the session
    read first (whose token is sent). If another tab signs in as a
    different account meanwhile, that session is never signed out: a
    `bad_jwt` retry only goes ahead if the refreshed session is the same
    account's, and afterwards this browser's session is only ended (and
    the sign-out announced to other tabs) if it's still that account's
    (read from storage, not React state). Otherwise nothing more is sent
    and it rejects with `SessionAlreadyEndedError` (or resolves, if every
    session of the first account had already been ended). With no account
    shown in the tab (none seen), nothing is sent. The reset's sign-out is
    bound to the account whose password changed (forgotten once it's
    done), so Try signing out again after another account signs in sends
    nothing. "Sign out of this device only" is bound the same way, to the
    account whose sign-out failed (`signOutThisDevice(account)`, and
    `finishPasswordResetHere` after a reset): another account here by then
    is left alone and nothing is announced. A failure's words (inline, or
    the page's "still signed in" notice) go once another account is signed
    in here. Accepted: auth-js has no "sign out only if it's still this
    session". Its local sign-out reads the session again, sends its own
    `/logout`, and only then removes whatever is stored, so a sign-in that
    lands in storage from our check until that `/logout` answers (about
    one network round trip) is removed here too: that account is signed
    out of this browser, not elsewhere. The removal also clears auth-js's
    PKCE verifiers, so a Google or Apple sign-in under way in another tab
    fails its code exchange and has to be started again. Both fail safe
    (signed out, never signed in as someone else), and need two accounts
    in two tabs within that round trip.
  - The forced refresh after `bad_jwt` answering 429 is for a while
    (`SignOutEverywhereError`), not a dead session: auth-js keeps the
    stored session while its access token hasn't expired.
  An "already signed out" notice goes once the person signs in again, by
  any way in. A failed reset sign-out replaces the reset form (the code and new
  password leave the screen) with "Password changed." and what's left,
  focused, then Try signing out again (`finishPasswordReset`, which,
  unlike Sign out, keeps an accept link kept in the tab) and "Sign out of
  this device only". This matters for organisers: the website's sign-out is
  how they sign a lost door phone out (`mobile/README.md`). A local
  sign-out (a refused wrong-account sign-in, Switch account, "Not you?")
  never rejects and shows signed out at once; auth-js removes this
  browser's stored session even when its request fails, except when the
  access token has expired and can't be refreshed (offline): then it
  returns early, the stored session stays and a reload shows it signed in
  again (accepted: no public auth-js call removes it).

