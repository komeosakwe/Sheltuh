[Architecture index](README.md)

## Human check

Cloudflare Turnstile guards the email forms against bots: password sign-in
(`LoginForm`, and `InlineReauth`, the "sign in again" box on an expired
session), sign-up (`SignupForm`), "Send reset code" (`ForgotPasswordForm`)
and "Resend code" (`VerifyForm`). Those are the four Supabase Auth calls
its CAPTCHA protection guards that this app makes (`signInWithPassword`,
`signUp`, `resetPasswordForEmail`, `resend`); confirming an emailed code
(`verifyOtp`), setting a password (`updateUser`), token refresh, sign-out
and Google/Apple sign-in aren't guarded, and get no token. **Browser-only,
like Google and Apple sign-in**: no route, handler, migration or secret in
this app. The widget's token goes to Supabase as `captchaToken`
(`AuthContext`), and Supabase verifies it with Cloudflare using the secret
key set in its dashboard.

**Off by default.** Only with `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
(`lib/auth/turnstile.ts` `turnstileSiteKey`; baked in at build time). Off,
or in demo mode (the forms aren't shown), nothing is loaded or rendered and
the Supabase calls are exactly as before (no `options`). Setup order and the
lock-out warning: `supabase-setup.md`, "Human check on email sign-in".

- **Loading.** Cloudflare's `api.js?render=explicit`, added once
  (`loadTurnstile`) when a guarded form is on the page, never from our
  origin. Its iframe is Cloudflare's. On `/verify` it's added only once
  "Resend code" is pressed (confirming the code isn't guarded), and the
  page takes the `?email=` it was sent with out of the address bar once it's
  in the field. Pages served on their own have no script policy, just
  `frame-ancestors 'none'`, which doesn't restrict the script or the
  iframe (`e2e/checkout-csp.spec.ts`). `/checkout/pay` has one (`proxy.ts`,
  `lib/csp.ts`), and a policy stays with its document: after a client-side
  navigation from there to `/login` (or to a page with an expired-session
  sign-in box) the payment page's policy still applies. So it allows
  `https://challenges.cloudflare.com` (`TURNSTILE_ORIGIN`) in `script-src`
  and `frame-src`, and any future site-wide policy must too.
- **The widget** (`useHumanCheck`, `HumanCheckField`, under the submit
  button): managed mode, `appearance: "interaction-only"` (invisible unless
  Cloudflare wants a tap), the site's Light or Dark theme (rendered again on
  a change), `flexible` width, or `compact` below Turnstile's 300px minimum
  (a 320px phone). Each form passes an `action` (`sign-in`, `sign-up`,
  `reset-password`, `resend-code`, `reauth`) for Cloudflare's analytics.
  Its container is a labelled group, and a `role="status"` line says
  "Checking you're human…", asks for the tap, or names a problem. A line
  says "Protected by Cloudflare Turnstile" and links Cloudflare's privacy
  notice (new tab).
- **Tokens are single use.** A submit takes the current token, or waits for
  one (`HUMAN_CHECK_WAIT_MS`, 15s; no deadline while the widget is asking
  for a tap). After every attempt that got past the form's own checks,
  success or failure, the widget is reset for a fresh token. Expired tokens
  refresh by themselves.
- **Never blocks on its own.** If no token can be had (the script is
  blocked, Cloudflare errors, the browser is unsupported, the wait runs
  out), the request goes without one and Supabase decides. That keeps email
  sign-in working between deploying the key and turning on Supabase's
  setting, and leaves enforcement to the server. Supabase's refusal
  (`captcha_failed`) becomes `HumanCheckError`, "Couldn't confirm you're
  human. Try again.", which marks no field (`fieldsForAuthError`); the next
  submit retries the check (and reloads a script that failed).
- **Privacy.** Cloudflare collects browser and device signals on those
  pages. The Privacy Policy must list Cloudflare as a service provider
  (owner's legal to-do, `DEPLOYMENT.md`).

### Accepted limits (human check)

- **Not covered end to end with a key.** The e2e dev server runs without a
  site key (as production does until the owner adds one), so e2e checks the
  off state. The widget, its token in each Supabase request body and its
  failure handling are covered in jsdom with a stand-in `window.turnstile`
  and the real supabase-js client (`tests/HumanCheck.test.tsx`,
  `tests/AuthContextCaptcha.test.tsx`). Cloudflare's real widget is first
  exercised on the deployed site (`supabase-setup.md`, step 2).
- **A third-party script on the password pages.** With the key set,
  Cloudflare's `api.js` runs in our origin on the pages where people type
  their password, as Stripe.js does on the payment page: a compromised
  Cloudflare script could read what's typed. Accepted for the bot
  protection, from a provider already trusted with the site's DNS. It's
  never self-hosted or proxied (Cloudflare requires the live URL), and it
  loads only on the guarded forms (and on `/verify` only after "Resend
  code"), never site-wide.

