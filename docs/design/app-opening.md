# App opening: pacing and sign-in first

The native app's cold start (`mobile/src/ui/Opening.tsx`, `mobile/src/app/(fan)/_layout.tsx`, `mobile/src/app/(fan)/welcome.tsx`).
This replaces the earlier 2 s run, which went wink → A1 → map. The owner found that too fast, and it let people browse without an account.

## What we looked at

- **Apple HIG, Launching.** The launch screen should be a static stand-in for the first screen, not a branding moment.
  - Get people into the app quickly.
  - Don't keep them on a splash or an intro.
  - Our static splash already matches the opening's first frame: the same Ü, at the same size, in the same place.
- **Android splash screen guidance.** Keep an animated splash icon under about 1,000 ms on phones; if start-up takes longer, loop rather than lengthen it.
  - Our wink is 800 ms, inside that.
  - The rest of the opening is a page transition, not a splash.
- **Material motion.** Large full-screen changes take roughly 400–600 ms, eased out, and enter later than the outgoing content leaves.
  - Hence the 300 ms mark fade overlapping the 600 ms page fade.
- **Sign-up-first apps: Hinge, Bumble, BeReal, Partiful, Luma.**
  - These notes are from how the apps behave, not from a published spec.
  - Each opens on a brand moment of about 1 s or less, then a welcome screen with a strong photo or graphic.
  - That screen offers two actions: create an account, or log in.
  - None of them shows the feed until you're in.
  - The welcome screen stays put: nothing auto-advances once it's on screen.
  - Returning, signed-in users skip the welcome and land straight on the main screen, with at most a short logo beat.
- **Airbnb is the counter-example.** It lets you browse first and asks for an account at booking.
  - The owner chose the other model, per App v8's note on A1: "No browsing without an account".

What we took from this:
- The wink is the one brand beat.
- Give it room: a still beat before it so the splash hand-over reads as one mark, and a beat after it.
- Then ease into a welcome screen that waits for the person.
- Returning users get a shorter beat and go straight in.

## Timings (ms)

**Signed out (2,800 in all).** The opening ends on A1 Welcome and stays there.

| From | To | What |
| --- | --- | --- |
| 0 | 400 | The Ü holds still: the static splash's mark, in the same place |
| 400 | 1,200 | The wink (the existing `WINK`, 800 ms: the right dot closes to a line and opens) |
| 1,200 | 1,600 | Hold |
| 1,600 | 1,900 | The Ü fades out |
| 1,600 | 2,200 | A1's page fades in (photo, wordmark, headline, line) |
| 1,600 | 2,500 | The photo settles from 106% to 100%, eased out |
| 2,500 | 2,800 | The opening fades onto the welcome screen underneath, which is the same page, so only Log in and Sign up appear |

**Signed in (1,700 in all).**

| From | To | What |
| --- | --- | --- |
| 0 | 300 | The Ü holds |
| 300 | 1,100 | The wink |
| 1,100 | 1,300 | Hold |
| 1,300 | 1,700 | Fade onto the map, already built underneath |

**Other cases:**
- **Not started yet.** The clock starts only once three things are true: the native splash has gone, the app underneath has rendered, and the sign-in has been read. A 6 s fallback starts it anyway. Until then the Ü is held.
- **A tap.** It finishes the run in 180 ms: to A1 when signed out, to the map when signed in.
- **Reduce Motion.** No wink and no movement. Signed out, the welcome screen shows at once. Signed in, the still Ü shows for 600 ms, then the map.

## Sign-in first

**The guard.** Until an account is in, the fan side shows only A1 Welcome and the account screens (log in, sign up, confirm email, reset password).
- It uses `Stack.Protected` in `(fan)/_layout.tsx`.
- "An account is in" means the status is `signed-in`, or `offline`. Offline still has a session; it just can't reach the network.
- Anything else redirects to Welcome: the map, Search, Saved, Me, events, hosts and tickets.
- Welcome has nothing under it to swipe back to.

**Signing in.**
- Logging in or signing up closes the account screens and lands on the map.
- If the session ends mid-use, the app goes back to Welcome.
- The door's own sign-in, `(host)`, is unchanged.

**Deep links.**
- A link that arrives while the screens are shut is kept, newest only (`src/fan/sign-in-first.ts`, recorded in `+native-intent.tsx` after the allowlist).
- "Shut" means signed out, or the sign-in not read yet at launch.
- The link opens over the map once an account is in, so Back goes to the map.

**What no longer happens.** Signed-out browsing is gone, so the Save and Follow "Sign in to …" prompts no longer appear in the app. Everything behind them now needs an account first.
