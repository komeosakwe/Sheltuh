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

## Checks (as CI's `mobile` job)

```
npx expo install --check
npx tsc --noEmit
npx eslint .
npx jest
npx expo export --platform ios --platform android
npm run scan-bundle
npx expo-doctor
```
