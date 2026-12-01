# Sheltüh app (Expo)

The native app: for now the organiser door scanner's sign-in and event picker (increment A1 of the native app
plan). Expo SDK 58, Expo Router, TypeScript strict. Its own package and lockfile: run everything from this
folder, never from the repo root.

Every module is an Expo SDK module that Expo Go includes, so it runs in Expo Go on an iPhone until there's a
development build. Don't add a library with its own native code without changing that plan first.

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
   Stripe key (`app.config.ts` refuses them).
4. `npx expo start` (`npx expo login` first links it to your Expo account). With the phone on the same Wi-Fi,
   scan the QR code in the terminal with the iPhone's Camera app and open it in Expo Go. (If the phone can't
   reach the computer: `npx expo start --tunnel`.)

Sign in with an approved organiser's account (or an admin's, for Sheltüh-run events).

## Layout

- `src/app/`: the screens (Expo Router): sign in, reset password, acknowledgements, `door/` (the picker) and
  `door/[eventId]/` (the event's counters; the scanner is A2).
- `src/auth/`: Supabase auth, the encrypted session storage (AES-GCM, its key in the keychain) and the provider.
- `src/api/`: the app's own client for Sheltüh's API.
- `src/door/`: which events the picker offers, and how it groups them.
- `src/theme/tokens.ts`: the web's design tokens (`__tests__/tokens.test.ts` checks them against
  `../app/globals.css`).
- `src/shared/index.ts`: the only way into the web's code (`../lib`). `shared-modules.json` lists the files that may
  come through; ESLint stops any other file importing `@/…`, and the web's `tests/shared-with-mobile.test.ts` keeps
  those files free of React, Next, Node and server code.

## The door picker

The events an account can check in: its own live and sold-out events (`GET /api/organisers/me/events/summary
?filter=live`), and for an admin also Sheltüh-run ones (`GET /api/admin/events?status=published
&platformManaged=1&upcoming=1`). Sheltüh-ticketed only, from 12 hours before the start until the end, grouped
On now / Today / Later, with "today" in the event's own time zone. It reloads (at most every 30 seconds) when the
list or the app comes back into view, and when time passes the point where the pages it read could miss an event;
an account with more events than one load reads gets "Load more events". A 403 is "For approved organisers". A 401
re-checks the session with Supabase, which ends it only if it's really over: the app never signs out on a
session that might still be good (no connection, a refresh that couldn't reach Supabase). Opening the app without a
connection when the stored session needs a refresh gives "Couldn’t reach Sheltüh" with Try again, not sign-in.

## Accepted risks

- **A shared door login is the whole organiser account.** Everyone on the door signs in as the organiser, so a
  door phone can reach everything the account can on the website too, the Orders tab with buyers' names and
  emails included. Organisers should sign their door phones in themselves, and an admin account must never be
  used on a phone Sheltüh doesn't control. Per-event staff accounts are the real fix (docs/architecture.md,
  "Accepted limits (check-in)").
- **A sign-out or a new password on the website signs out every door phone.** Signing out in the app ends only
  that phone's session, but the website's sign-out and a password reset end every session of the account. That's
  also the remedy for a lost phone.
- **The session file is in the phone's backups.** It's in the app's documents folder, so an iCloud backup holds
  it, but only as AES-GCM ciphertext: its key is in the keychain with "this device only", so it never leaves the
  phone and a backup restored elsewhere can't read it (the app then just asks to sign in).
- **The project's CAPTCHA must stay off while the app exists.** The app has no human check, so with Supabase's
  CAPTCHA protection on, sign-in and password reset from the app fail (it says so, and points to sheltuh.com.au).
  Turning it on needs a human-check bridge in the app first.
- **A reset code's session can outlive a crash.** Checking a reset code signs in for a moment; the app ends that
  session when the new password is set, on "Send a new code" and when the screen closes, but not if the app is
  killed in between, when the next start finds it signed in.

## Checks (as CI's `mobile` job)

```
npx expo install --check
npm run typecheck      # the router's types, then tsc for the app and for the tests
npx eslint .
npx jest
npx expo export --platform ios --platform android
npm run scan-bundle
npx expo-doctor
```
