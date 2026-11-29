# Sheltüh app (Expo)

The native app: for now the organiser door scanner (increments A1 and A2 of the native app plan): sign-in, the
event picker, the camera scanner with its results, undo, and the Offline door. Expo SDK 58, Expo Router,
TypeScript strict. Its own package and lockfile: run everything from this folder, never from the repo root.

Every module is an Expo SDK module that Expo Go includes (camera, secure-store, crypto, sqlite, haptics,
keep-awake, NetInfo, at the versions in `node_modules/expo/bundledNativeModules.json`), so it runs in Expo Go on
an iPhone until there's a development build. Don't add a library with its own native code without changing that
plan first.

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

## Try the door with real tickets

1. On the web, as that organiser, publish a free test event (Sheltüh tickets, starting within 12 hours) and claim
   a free ticket for it with an email you can read. The ticket email has the QR code.
2. In the app, open the event under "Door check-in" and allow the camera.
3. Scan the QR (on another screen, or printed): **Let in**, a buzz, and the count goes up. Scan it again after 3
   seconds: **Don't let in, Already checked in**, "Checked in on this device … sec ago", with Undo check-in.
4. Undo it (a reason of 3 or more characters), then scan again: Let in.
5. Offline door: turn on "Offline door", then Airplane Mode. Scan a ticket: amber **Offline, Can't verify**.
   "Let in, check later" queues it ("1 let in offline, waiting to sync"); scanning it again is refused ("Scanned
   on this device"). Turn Airplane Mode off: it syncs within a few seconds (or straight away on coming back to
   the app). A ticket that was already checked in shows under "Needs review".
6. Sign out from the picker with a let-in still waiting: the warning says how many would be deleted.

## Layout

- `src/app/`: the screens (Expo Router): sign in, reset password, acknowledgements, `door/` (the picker) and
  `door/[eventId]/` (the event's counters; the scanner is A2).
- `src/auth/`: Supabase auth, the encrypted session storage (AES-GCM, its key in the keychain) and the provider.
- `src/api/`: the app's own client for Sheltüh's API.
- `src/door/`: the door. `picker.ts` (which events the picker offers); `scan-machine.ts` (the web's scan rules,
  ported: no React, no native module); `door-words.ts` (the web's words, plus the Offline door's);
  `CameraScanner`, `ResultPanel`, `ManualEntry`, `RecentScans`, `UndoSheet`, `Counters`, `DoorSettings`,
  `NeedsReview`.
- `src/door/offline/`: the Offline door (staff override). `store.ts` (SQLite rows, each AES-GCM encrypted, the key
  in the keychain; pruning, the 2,000 cap, the wipe), `guard.ts` (the codes this phone already admitted, let in
  or refused, per event and account), `queue.ts` (one event's let-ins and Needs review), `sync.ts` (the replay),
  `offline-door.ts` and `OfflineDoorProvider.tsx` (the account's, bound to the phone), `device.ts` (expo-sqlite,
  SecureStore, expo-crypto).
- `src/theme/tokens.ts`: the web's design tokens (`__tests__/tokens.test.ts` checks them against
  `../app/globals.css`).
- `src/shared/index.ts`: the only way into the web's code (`../lib`). `shared-modules.json` lists the files that may
  come through; ESLint stops any other file importing `@/…`, and the web's `tests/shared-with-mobile.test.ts` keeps
  those files free of React, Next, Node and server code.

## Checks (as CI's `mobile` job)

The Offline door's tests run real SQLite through Node's own `node:sqlite` (Node 22.13 or later; it prints an
"experimental" warning) and real AES-GCM through Node's crypto.

```
npx expo install --check
npx tsc --noEmit
npx eslint .
npx jest
npx expo export --platform ios --platform android
npm run scan-bundle
npx expo-doctor
```
