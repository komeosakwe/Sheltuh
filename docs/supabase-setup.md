# Going live: Supabase, Stripe and Vercel

**Status:** none of this has been set up yet. The code has been tested against
a local Postgres 16 and an in-process Postgres (PGlite). It has never run
against a real Supabase project, Stripe account or Vercel deployment. Work
through this list once, in order. Test mode first, then live.

You'll end up with three dashboards: Supabase (database and accounts),
Stripe (payments) and Vercel (hosting).

## 1. Supabase project

1. Create a project at supabase.com. Choose the **Sydney
   (ap-southeast-2)** region, which keeps data in Australia and close to
   Melbourne users. Save the database password somewhere safe.
2. **Create the schema.** Open SQL Editor → New query, and run each file in
   `supabase/migrations/` in filename order, one query per file:
   `20260925000000_init.sql`, `20260926000000_refunds_and_emails.sql`,
   `20260927000000_review_fixes.sql`, `20260929000000_event_images.sql`,
   `20260930000000_event_images_lockdown.sql`,
   `20261001000000_whos_going.sql`,
   `20261002000000_whos_going_hardening.sql`,
   `20261003000000_messages.sql`, then
   `20261004000000_messaging_hardening.sql`.
   (Or use the CLI, which also records what it applied:
   [`runbooks.md`](runbooks.md#database-changes).) Every later migration file goes in the same way,
   in filename order, up to the newest: see the "Go-live checklist" in
   [`DEPLOYMENT.md`](DEPLOYMENT.md), which also lists `CRON_SECRET`, the cron
   schedules, the `charge.refunded` webhook, the email footer banner, the
   Privacy Policy wording and the Bootzy font files.
3. **Collect the keys** (Project Settings → API Keys):
   - Publishable key (`sb_publishable_…`) → `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - Secret key (`sb_secret_…`) → `SUPABASE_SECRET_KEY`. Keep this on
     your own machine only. The app never needs it.
   - Project URL → `NEXT_PUBLIC_SUPABASE_URL`
4. **Database URL** (Connect button → "Transaction pooler", port 6543) →
   `DATABASE_URL`, with `?sslmode=require` on the end. Use the pooler, not
   the direct connection. Serverless hosting opens many short-lived
   connections, and the pooler exists to absorb them. The app requires TLS
   for any database that isn't on the same machine, whatever `sslmode`
   says (`lib/server/db.ts`), but keep it in the URL so every other tool
   that reads it does the same. Then turn on **Enforce SSL** (Project
   Settings → Database → SSL Configuration), so the database refuses a
   plain-text connection from anything. Optionally, for full certificate
   verification, download the CA certificate from the same page and set
   it as `DATABASE_CA_CERT` (`docs/DEPLOYMENT.md`, Supabase step 7).

### Auth settings (Authentication in the dashboard)

The sign-up and password-reset screens ask people to type a code from their
email, rather than click a link. Supabase sends links by default, so:

- **Sign In / Providers → Email:** keep "Confirm email" **on**. With it
  off, Supabase confirms every address itself, so a confirmed email proves
  nothing:
  - **anyone can sign up with a buyer's address and see and send that
    buyer's tickets** (My tickets and sending a ticket go by the
    account's confirmed email);
  - account invites: accepting one needs only a verified email, so anyone
    could sign up with an invited address and accept the invite;
  - Who's Going and messaging trust it the same way.

  **Smoke test before go-live:** sign up a fresh address and don't enter
  the code. Supabase must not give it a session (signing in says the email
  isn't confirmed); if it does, `GET /api/me` with that session's access
  token must answer **403** (a 200 means "Confirm email" is off). Or check
  `GET {SUPABASE_URL}/auth/v1/settings` (the publishable key as the
  `apikey` header): `"mailer_autoconfirm"` must be `false`.
- **Emails → Templates:** the app uses two of Supabase's emails, both a code
  (`{{ .Token }}`), never a link, and one of its Security notifications,
  "Password changed". Their branded versions, on the same email kit as every
  other Sheltüh email, are committed in `supabase/templates/`.
  For each, paste the subject into "Subject" and the whole file into
  "Message body" (the Source view), then save:

  | Template | Subject | File |
  | --- | --- | --- |
  | Confirm signup | `{{ .Token }} is your Sheltüh code` | `supabase/templates/confirm-signup.html` |
  | Reset password | `{{ .Token }} is your Sheltüh reset code` | `supabase/templates/reset-password.html` |
  | Security → Password changed | `Your Sheltüh password was changed` | `supabase/templates/password-changed.html` |

  Leave Magic link, Change email address and Reauthentication alone: the app
  never sends them. Things to know:
  - **Security notifications:** "Password changed" goes out after every
    password update while it's switched on: after a reset, and also when
    someone accepting an invite sets their first password (its copy covers
    both). Supabase gives it no time, so it says "was just changed" and the
    email's own time shows when. Its "If this wasn't you" link and button go
    to `https://sheltuh.com.au/forgot-password`. "Email address changed" can
    stay on or off: it can't fire, because the app has no way to change an
    account's email (nothing calls `updateUser` with an email), so there's no
    branded version of it. If an email change is ever added, it needs one
    (and the "Change email address" template).
  - Copy `{{ .Token }}` and `{{ .Email }}` exactly. Supabase fills in the
    subject and the body (Go's `html/template`), so the code can sit in the
    subject.
  - Gmail's "Copy code" chip and Apple's code autofill are the mail apps'
    own choice. We can only make the code easy to find: it's in the subject
    after the word "code", in the line "Your Sheltüh code is …", and in the
    box as one run of digits that one tap selects. The code fields on the
    sign-up and reset pages accept iOS's suggestion (`one-time-code`).
  - Supabase sends these as HTML only; there's no plain-text version.
  - The wordmark and fonts load from `https://sheltuh.com.au`, so they show
    once the app is live there (before that, the alt text "Sheltüh" and
    Arial). Outlook for Windows shows the column full width: Supabase
    removes the HTML comments Outlook's fixed width relies on.
  - The emails say "This code expires soon" rather than a time, because
    the expiry isn't set here. If you want a time in them, check "Email OTP
    Expiration" (Sign In / Providers → Email) and change the copy in
    `lib/server/auth-email-templates.ts`.
  - The code is as long as "Email OTP Length" says (8 today); the box fits
    6 to 10 digits.
  - To change them, edit `lib/server/auth-email-templates.ts`, run
    `node --import tsx scripts/render-auth-email-templates.ts`, commit, and
    paste again. `scripts/preview-auth-email-templates.ts` screenshots them.
- **Don't use Users → "Invite user"** (or change the "Invite user"
  template). Its link goes to Supabase's own verify page, which this app
  doesn't pick up (sign-in uses PKCE), so the person would land nowhere.
  Invite people from `/admin/invites` instead ("Account invites" below): that
  email is ours, sent through the SMTP settings, and needs no template change.
- **Policies / Passwords:** minimum length 8, and require lowercase,
  uppercase and digits. This matches what the sign-up form already tells
  people.
- **Multi-Factor:** every factor (TOTP / app authenticator, phone,
  WebAuthn) **disabled**, for enrolling and for verifying. The app has no
  MFA screens, and account deletion's "signed in within 10 minutes" check
  (docs/architecture.md, "Account deletion") counts only sign-in methods in
  the access token's `amr`: verifying a newly enrolled factor adds a fresh
  `totp` / `mfa/*` entry without the password. The check ignores those
  entries anyway; keeping MFA off means there's nothing to enrol in the
  first place. Turning MFA on later needs the deletion's check reviewed
  first (and MFA screens).
- **Sign In / Providers → Email → "Secure password change": on.**
  Changing the password then needs a session that signed in within the
  last 24 hours, or a code sent to the email. Someone holding an old,
  stolen session can't change the password and sign in afresh, which would
  pass the deletion's 10-minute check: against a stolen session, the
  deletion is only as safe as this rule (a session less than 24 hours old
  still can). The app only ever sets a password on a fresh session (the
  reset code and the invite link sign in first), so this costs nothing.
- **URL Configuration:** set the Site URL to your real domain: the exact
  origin people use: `https://sheltuh.com.au` (Google and Apple
  sign-in rely on it; see the next section).
- **SMTP:** Supabase's built-in email is heavily rate-limited and meant for
  testing only. Before real organisers sign up, set a custom SMTP sender
  (Emails → SMTP Settings). Your Google Workspace works
  (`smtp.gmail.com`, port 587, an app password for e.g. `support@`). A
  transactional provider such as Resend also works; if you use one, **add
  its include to your existing SPF record** rather than creating a second
  `v=spf1` record.

### Human check on email sign-in (optional, Cloudflare Turnstile)

Cloudflare Turnstile, a CAPTCHA that is usually invisible, on the email
forms: sign in (`/login` and the "signed out, sign in again" box), sign up,
"Send reset code" and "Resend code" (design in `docs/architecture.md`,
"Human check"). The site gets a token from Cloudflare and passes it to
Supabase, and **Supabase** checks it with Cloudflare. The secret key goes
only into Supabase, never into Vercel or `.env*`. Google and Apple sign-in
aren't affected. Turnstile's free plan covers this.

**The order matters.** Once Supabase's CAPTCHA protection is on, it refuses
every guarded request without a valid token. Turn it on before the site
sends tokens and **nobody can sign in, sign up, reset a password or get a
new code by email** until it's turned off again.

1. **Cloudflare dashboard → Turnstile → Add widget.** Name it "Sheltüh
   sign-in". Hostnames: `sheltuh.com.au`, plus any other hostname people
   sign in on (e.g. `www.sheltuh.com.au`, or a Vercel preview's fixed
   branch hostname if previews should keep email sign-in, below). Widget
   mode **Managed**. Leave pre-clearance off. Create it, then copy the
   **site key** (public) and the **secret key** (keep it in your password
   manager).
2. **Vercel → Project → Settings → Environment Variables:**
   `NEXT_PUBLIC_TURNSTILE_SITE_KEY` = the site key, for **Production**, then
   **redeploy** (it's baked in at build time). Check that `/login`,
   `/signup` and `/forgot-password` now say "Protected by Cloudflare
   Turnstile", and that signing in still works: until step 3 Supabase
   ignores the token.
3. **Only then: Supabase → Authentication → Attack Protection → Enable
   CAPTCHA protection** (older dashboards: Authentication → Settings → Bot
   and Abuse Protection). Provider **Turnstile by Cloudflare**, paste the
   **secret key**, save. Ideally do steps 1 to 3 first on a **test**
   Supabase project with Cloudflare's test keys (below), then for real.
   Straight after turning it on, on the live site, check each of these
   once:
   - sign up, then enter the emailed code;
   - "Resend code" on the verify page;
   - sign in with email and password;
   - forgot password: ask for a code, then enter it with a new password;
   - accept an account invite (`/invite` link from `/admin/invites`);
   - sign in with Google and/or Apple, if they're on;
   - leave a signed-in tab open for over an hour, then use it (the session
     refreshes; refresh isn't guarded, so it should just work).

   If any of these fails, turn Supabase's CAPTCHA protection off again
   first, then investigate.

**Keys and hostnames, never mixed up.**
- **Never put Cloudflare's always-pass test secret
  (`1x0000000000000000000000000000000AA`) in the production Supabase
  project:** it accepts any token, which turns the protection off while
  looking on.
- In the widget's hostname list, use **exact hostnames** only
  (`sheltuh.com.au`, `www.sheltuh.com.au`, a specific preview hostname).
  **Never a shared parent domain such as `vercel.app`**: that lets anyone's
  site on it use the widget.

**Previews and local development.** Previews share the production Supabase
project (`.env.example`), so after step 3, a preview built without the site
key can't do email sign-in. Either also set the key for Preview and add the
preview's hostname to the widget, or accept that. Against a test Supabase
project, use Cloudflare's test keys: site key `1x00000000000000000000AA`
(always passes) in `.env.local`, and test secret
`1x0000000000000000000000000000000AA` in that project's CAPTCHA setting.
The real secret refuses test-key tokens, so local development against the
production project fails once step 3 is done.

**To turn it off:** reverse the order. Turn off Supabase's CAPTCHA
protection first, then remove the variable and redeploy.

### Sign in with Google and Apple (optional)

"Continue with Google" and "Continue with Apple" on `/login` and `/signup`
(design in `docs/architecture.md`, "Sign in with Google and Apple"). They
stay hidden until both providers are set up here **and**
`NEXT_PUBLIC_AUTH_PROVIDERS` lists them, so do this first and set the flag
last. You can do just Google; Apple costs US$99 a year. Decide first which
entity enrols with Apple: Apple's user IDs and relay addresses belong to the
developer team, so moving to another team later (e.g. a Pty Ltd's) breaks
sign-in matching for people who hid their email (the owner's private notes).

Throughout, `<ref>` is your Supabase project ref, and the **callback URL**
is `https://<ref>.supabase.co/auth/v1/callback` (copy it from Supabase →
Authentication → Sign In / Providers → Google or Apple). Google's console
labels below come from Supabase's Google guide; Google's own docs weren't
checked.

**Google** (console.cloud.google.com → Google Auth Platform)

1. Create or pick the project "Sheltuh".
2. **Branding** (the consent screen): app name "Sheltüh"; support email
   `support@sheltuh.com.au`; home page `https://sheltuh.com.au`; privacy
   policy `https://sheltuh.com.au/privacy`; terms
   `https://sheltuh.com.au/terms`; authorised domain `sheltuh.com.au`
   (add `supabase.co` too if the console insists on the callback's domain);
   developer contact `info@sheltuh.com.au`.
3. **Data Access:** add `openid`; keep `…/auth/userinfo.email` and
   `…/auth/userinfo.profile`; nothing else.
4. **Audience:** External, then **Publish app**. In "Testing" only the test
   users you list can sign in.
5. **Clients → Create client → Web application:**
   - Authorised JavaScript origins: `https://sheltuh.com.au`.
   - Authorised redirect URIs: the callback URL.
   - Copy the client ID and secret (the secret is shown once; keep it in
     your password manager).
6. Optional: branding verification (free, a few days). Until it's done (or
   there's a Supabase custom domain), Google's screen shows
   `<ref>.supabase.co`.

**Apple** (developer.apple.com/account; needs the Apple Developer Program)

1. Enrol. Note the **Team ID** (Membership details).
2. **Certificates, Identifiers & Profiles → Identifiers → + → App IDs →
   App:** description "Sheltuh", explicit bundle ID `au.com.sheltuh.app`,
   tick **Sign in with Apple** (as a primary App ID). Leave the
   server-to-server notification endpoint empty: Supabase doesn't use it.
3. **Identifiers → + → Services IDs:** description "Sheltüh" (people see
   it on Apple's screen), identifier `au.com.sheltuh.web`. Open it, tick
   Sign in with Apple → **Configure**: primary App ID the one above; domain
   `<ref>.supabase.co`; return URL the callback URL. Save. Don't register
   `sheltuh.com.au`: in this flow Apple only ever returns to Supabase.
   If the portal asks you to verify the domain, follow its prompt
   (Supabase's guide lists no such step).
4. **Keys → +:** name it, tick Sign in with Apple → Configure → the primary
   App ID. Register and **download `AuthKey_<KeyID>.p8`: Apple lets you
   download it once.** Keep it in your password manager, never in the repo
   (`*.p8` is git-ignored as a backstop), Vercel or email. Note the **Key ID**.
5. **Make the client secret** (a JWT Apple accepts for at most 6 months),
   on your own machine:

   ```bash
   npm run apple-client-secret -- --key ~/secure/AuthKey_ABCDE12345.p8 \
     --team-id <TEAM ID> --key-id <KEY ID> --services-id au.com.sheltuh.web
   ```

   It prints the JWT (stdout; e.g. add `| pbcopy` on a Mac to copy it
   without it showing) and its expiry date (stderr), never the key. Default
   180 days; `--days` up to 182, and it refuses more (Apple's limit is
   15,777,000 seconds). The JWT is a secret too: paste it straight into
   Supabase, don't save it in a file or a note. Supabase's Apple guide also
   has an in-browser generator (not in Safari).
6. **Services → Sign in with Apple for Email Communication → Configure:**
   register every address that emails people as an **email source**:
   `EMAIL_FROM` and the Supabase SMTP sender (or the whole domain
   `sheltuh.com.au`). Those messages must pass SPF or DKIM (Workspace DKIM
   is already on). Without this, Apple's relay rejects mail to
   `…@privaterelay.appleid.com` addresses: no tickets, no codes.
7. **Set a reminder to rotate the secret about every 5 months** (step 5
   again, then paste the new JWT into Supabase). If it lapses, Apple sign-in
   fails for everyone; Google and email keep working. The key itself
   doesn't expire; revoke and replace it only if it leaks (then make a new
   secret straight away).

**Supabase** (Authentication)

1. **URL Configuration:** Site URL `https://sheltuh.com.au`, exactly
   the origin people use. **Redirect URLs: none for production**: Supabase
   accepts any return path on the Site URL's host (whether it also checks
   the scheme and port is unverified: `architecture.md`, "`next`: no open
   redirect"). Only for an HTTPS host you own
   and control add an exact entry, e.g.
   `https://staging.sheltuh.com.au/auth/callback**`. **Never add a
   `*.vercel.app` wildcard** (such as `https://*-<team>.vercel.app/**`):
   anyone can create a Vercel project with a matching URL and collect
   sign-in codes through it. So Google and Apple stay off on previews.
2. **Sign In / Providers → Google:** enable; Client IDs = the web client ID;
   Client Secret; leave "Skip nonce check" **off** for the website alone
   (the app's Google sign-in needs it on: next section); "Allow users
   without an email" **off** (if shown).
3. **Sign In / Providers → Apple:** enable; Client IDs = `au.com.sheltuh.web`
   (always first; the app adds its bundle ID after it: next section);
   Secret Key (for OAuth) = the JWT from step 5; "Allow users without an
   email" **off** (if shown).
4. Keep **"Confirm email" on** (Email provider). Supabase links a Google or
   Apple sign-in to an existing account with the same email automatically,
   and trusts only verified emails for that while confirmation is on. Keep
   sign-ups on, and **manual linking off** ("Allow manual linking" under
   Sign In / Providers): the app doesn't use it.
5. **Vercel:** `NEXT_PUBLIC_AUTH_PROVIDERS=google,apple` (or just `google`)
   for **Production only**, then redeploy. List only providers enabled in
   steps 2 and 3, or the button leads to Supabase's raw error page. Then the
   smoke tests in `DEPLOYMENT.md`.

### Sign in with Google and Apple in the app (optional)

"Continue with Apple" and "Continue with Google" in the native app (design
in `docs/architecture.md`, "In the app (native ID tokens)"). They stay
hidden until the app's EAS flag lists them (`DEPLOYMENT.md`), so do this
first. Do the website's setup above first too: the app adds client IDs to
the same providers. Work on the **test** Supabase project with a
development build, then production.

**Owner decisions, still pending.** Settle these before turning it on:

- Google on iPhones shows Google's page in the system sign-in sheet (there's
  no native Google picker on iOS). Accept that, or offer no Google on iOS.
- The two sign-in libraries, the free edition of Google's (no nonce), and
  so "Skip nonce check" on for Google (step 9). The paid edition would let
  it stay off.
- "Name" (and perhaps the profile photo URL) in the store privacy answers
  (`app-store-setup.md` §4).
- The Apple revocation secret for account deletion: a pre-minted JWT in
  Vercel (recommended) or the `.p8` key there.

**Apple** (developer.apple.com)

1. App ID `au.com.sheltuh.app`: Sign in with Apple is already on (step 2
   above). Confirm it.
2. App ID `au.com.sheltuh.app.dev` (the development build): turn on Sign in
   with Apple, grouped with the primary App ID. EAS may do it on the first
   build; check the portal after.
3. Email sources: as step 6 above, so codes reach Hide My Email addresses.

**Google** (console.cloud.google.com). Two projects: "Sheltuh" is
**production only**, and a separate test project serves the development
build and the test Supabase project. A development build must never get
Google tokens that production's Supabase accepts.

4. Production project: add an **iOS** client for bundle
   `au.com.sheltuh.app`. Never register `au.com.sheltuh.app.dev` here.
5. Production project: add **Android** clients for package
   `au.com.sheltuh.app`: one with the Play App Signing key's SHA-1 (Play
   Console → App integrity), one with the EAS keystore's SHA-1
   (`eas credentials`; preview APKs use it).
6. Test project (new, e.g. "Sheltuh Test"): its own consent screen
   (Testing is fine, with the testers' Google accounts listed), its own
   **web** client (its secret goes only into the test Supabase project), an
   **iOS** client for `au.com.sheltuh.app.dev`, and an **Android** client
   for `au.com.sheltuh.app.dev` with the development keystore's SHA-1.
7. Both consent screens: scopes `openid`, `email` and `profile` only.

**Supabase** (Authentication → Sign In / Providers), on each project

8. **Google → Client IDs**, web client first:
   - production: `<production web client ID>,<production iOS client ID>`,
     with the production web client's secret. Never a `.dev` client or
     anything from the test Google project.
   - test: `<test web client ID>,<test iOS client ID>`, with the test web
     client's secret. Nothing from the production Google project.

   Android needs no entry: its tokens are made for the web client.
9. **Google → "Skip nonce check": on.** Google only. The free library
   can't send a nonce and Google's iOS SDK puts its own in the token, so
   without this Supabase refuses the app's Google tokens. Only the ID-token
   sign-in reads it, so the website's flow doesn't change (the risk:
   `architecture.md`, "Accepted risks in the app").
10. **Apple → Client IDs:** production `au.com.sheltuh.web,au.com.sheltuh.app`
    (the Services ID first); test `au.com.sheltuh.app.dev`. "Skip nonce
    check" stays **off**: the app sends a nonce and Supabase checks it.
11. Both providers: "Allow users without an email" **off**. Keep **"Confirm
    email" on** and **manual linking off** (step 4 above): automatic linking
    is safe only while confirmation is on. Keep CAPTCHA off: the app's email
    forms can't pass it (`mobile/README.md`).

Then set the EAS environment variables (`DEPLOYMENT.md`, "Continue with
Apple and Google in the app"), build, and run these on real phones, on the
test project with a development build first, then a preview or TestFlight
build on production:

- [ ] iPhone: Continue with Apple, and Continue with Google. Android:
      Continue with Google (no Apple button). Each lands signed in, and Me
      shows the email.
- [ ] Cancel on each sheet: back where you were, nothing said, signed out.
- [ ] An existing email-and-password account, then Google with the same
      email: the same account, and the password still works.
- [ ] Apple with Hide My Email: a separate account with the relay address.
- [ ] Save an event while signed out, then Apple or Google in the sign-in
      sheet: signed in, and the event is saved once.
- [ ] Sign out, then Continue with Google: Google asks which account.
- [ ] Android, an Apple account: "Forgot password?" sends a code to its
      email (a relay address too), and the new password signs in.
- [ ] The door's sign-in shows no buttons, only the "Forgot password?"
      pointer line.
- [ ] Once account deletion is in the app: delete an Apple account on an
      iPhone, and Sheltüh leaves Settings → Apple ID → Sign in with Apple.
      Delete a Google-only account on each platform.

### Make yourself an admin

1. Sign up through the app itself and verify your email.
2. From your machine, with `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY`
   in `.env.local`:

   ```bash
   npm run promote-admin -- you@sheltuh.com.au
   ```

3. Sign out and back in. The Admin link appears in the nav.

`--revoke` removes admin access. This script is the only way anyone becomes
an admin: no API route or form can grant it. When offboarding an admin, also
remove their address from `ADMIN_NOTIFY_EMAILS` if it's there (it gets the
"waiting for your review" emails whatever the account's role). Any invites
they sent that are still pending stop working (the page says the invite was
withdrawn) and can't be resent by another admin; send new ones if those
people should still join. Deleting the account has the same effect.

### Two-step sign-in for admins (optional)

Admins can add a second step to their sign-in: a 6-digit code from an
authenticator app (TOTP), entered on the website. It's built on Supabase
Auth's multi-factor authentication, and is off until the switch below is set.
Design: `docs/architecture.md`, "Two-step sign-in for admins".

Do these in order. The switch comes last, so nobody is asked for a code
before they can produce one.

1. **Supabase**: in the dashboard, open Authentication → Multi-Factor (in
   some versions of the dashboard it sits under Authentication → Sign In /
   Providers) and check that **TOTP (authenticator app)** is enabled, for
   both enrolling and verifying. It is on by default for new projects. Do
   this for the production project and for any dev project you test on. The
   dashboard's wording changes from time to time; the setting to look for is
   the app authenticator / TOTP factor.
2. **Every admin** signs in on the website, opens Admin → Two-step sign-in
   (`/admin/two-step`), chooses **Set up**, scans the QR code with an
   authenticator app (or types the key in) and enters the code the app
   shows. The page then says "On". Keep the app: it's needed on every new
   sign-in from then on.
3. **Vercel**: set `ADMIN_REQUIRE_MFA=1` on the Production environment
   (server-only, never `NEXT_PUBLIC_`), then redeploy so it takes effect.
4. Check: sign out and back in as an admin and open `/admin`. It asks for a
   code, and the admin pages follow once it's entered. A member's sign-in is
   unchanged.

With the switch on:

- An admin enters a code once per sign-in on each browser. The session keeps
  it until they sign out.
- An admin who hasn't set up an app yet is walked through it the first time
  they open the admin pages.
- The phone app has no code entry yet. An admin signed in there still sees
  and checks in their own organiser's events, but not Sheltüh-run events:
  use the website's door check-in for those (Admin → Door check-in).
- Cron jobs, organisers and members are not affected.

**To turn it off**, remove `ADMIN_REQUIRE_MFA` (or set it to anything but
`1`) and redeploy. Admins' apps stay set up.

**An admin who has lost their phone** can't produce a code, and can't remove
the app themselves. Remove their factor in the Supabase dashboard
(Authentication → Users → the user → remove their MFA factors), or with the
secret key from your machine (`supabase.auth.admin.mfa.deleteFactor`); they
then set up a new app the next time they open the admin pages. At least two
admins should have working apps before the switch goes on, so one can always
get to the dashboard for the other.

### Optional: sample data for a dev project

```bash
npm run seed-dev-data   # needs DATABASE_URL in .env.local
```

This loads the fictional sample events as published events, under
platform-managed organisers (no owner account). Those can't sell paid Sheltüh
tickets (`20261022000100_admin_event_authoring.sql`), so the sample events
with a paid ticket type are skipped; the free and external ones are loaded.
Only run it against a dev project, never production.

Paid ticket types seeded before that migration stay as they are, but checkout
refuses them (409) and they can't be saved again with a price.

### Who's Going moderation

There's no admin screen for this yet. Run these in the Supabase SQL editor.

Suspend a member from Who's Going. They disappear from every count and list
straight away, and can't opt in, see names, or change their profile. The
suspension is kept on their account, not their profile, so deleting and
recreating the profile doesn't lift it (only deleting the whole account
removes it). Find them by the email on their account:

```sql
insert into private.social_suspensions (user_id, reason)
select id, 'short note for your own records' from auth.users where email = 'person@example.com'
on conflict (user_id) do nothing;
```

Lift the suspension. Their earlier opt-ins reappear:

```sql
delete from private.social_suspensions
where user_id = (select id from auth.users where email = 'person@example.com');
```

List current suspensions:

```sql
select u.email, s.suspended_at, s.reason
from private.social_suspensions s join auth.users u on u.id = s.user_id
order by s.suspended_at desc;
```

(`profiles.social_suspended_at` is no longer used: setting it does nothing.)

Switch Who's Going off for one event. The count becomes 0, the list empties
and nobody can opt in. Opt-ins are kept, so switching it back on restores
them. Set both columns: `whos_going_locked` stops the organiser turning it
back on from their dashboard (since
`20261219000200_event_whos_going_setting.sql`; the database refuses it
locked and on at once):

```sql
update events set whos_going_enabled = false, whos_going_locked = true where slug = 'the-event-slug';
```

To lift it, unlock it (the organiser can then turn it on themselves), or turn
it back on as well:

```sql
update events set whos_going_locked = false where slug = 'the-event-slug';
update events set whos_going_locked = false, whos_going_enabled = true where slug = 'the-event-slug';
```

A suspension also stops them sending messages, and hides their conversations
from everyone else. Lifting it brings those conversations back.

To remove one person's opt-in from one event outright:

```sql
delete from event_attendees
where event_id = (select id from events where slug = 'the-event-slug')
  and user_id = (select id from auth.users where email = 'person@example.com');
```

### Release a username

Admins remove a member's username from the report screen (it goes through
their member profile: `POST /api/admin/profiles/{profileId}/remove-content`
with `username`). A member without a Who's Going profile has no profile to
open, so for them (a brand or a person's name squatted, say, reported to
support) run this in the SQL editor, as one query. It does what the admin
route does: the name is held for 30 days, the member waits 30 days before
choosing another, and the removal is logged without the name. Find the
account by the name, typed between the quotes as it was reported: it's
normalised as the app does it (compatibility forms folded, spaces trimmed, a
leading `@` dropped, lower case), and any spelling or lookalike of it finds
the same row:

```sql
with target as (
  select u.user_id as id from private.member_usernames u
   where u.username_key = private.member_username_key(lower(regexp_replace(btrim(normalize(' @The_Username ', NFKC)), '^@', ''))) and u.user_id is not null
), released as (
  update private.member_usernames u set user_id = null
    from target where u.user_id = target.id
  returning target.id
), clock as (
  insert into private.member_username_changes as c (user_id, first_claimed_at, last_claimed_at)
  select id, now() - interval '24 hours', now() from released
  on conflict (user_id) do update
     set first_claimed_at = least(coalesce(c.first_claimed_at, now()), now() - interval '24 hours'),
         last_claimed_at = now()
)
insert into private.profile_moderation_log (user_id, admin_id, removed, reason)
select id, null, array['username'], 'short note for your own records' from released;
```

`INSERT 0 1` means it was released; `INSERT 0 0` means no live username
matched. If it reports a deadlock (the member saving at that very moment),
run it again. If it says `permission denied for table users`, the role
lacks the privilege the username functions need too (`docs/DEPLOYMENT.md`,
migration 59).

To let someone else have a held name straight away (the rightful owner of a
squatted brand, say), delete the hold. Only a hold is deleted, never a live
name:

```sql
delete from private.member_usernames
 where username_key = private.member_username_key(lower(regexp_replace(btrim(normalize(' @The_Username ', NFKC)), '^@', ''))) and user_id is null;
```

### Message reports and moderation

Members can report a conversation, a message, a name on a Who's Going list, a
profile, or an event (`target_type` `event`; never shown to its host).
Reports are stored in `private.user_reports` with copies of the messages, so
they survive the messages being deleted. Work the queue through the admin
API (`GET /api/admin/reports`, `POST /api/admin/reports/{id}/resolve` with
`{"action": "dismiss"}`, `{"action": "suspend"}` or, for an event report you've
dealt with, `{"action": "action"}`), or in the SQL editor:

Open reports, oldest first:

```sql
select r.id, r.created_at, r.target_type, r.reason, r.details, r.reported_event_title, r.event_id,
       r.reported_display_name, r.message_body, r.context,
       u.email as reported_email
from private.user_reports r left join auth.users u on u.id = r.reported_user_id
where r.status = 'open'
order by r.created_at;
```

What the same people reported again while theirs was open:

```sql
select a.report_id, a.created_at, a.reason, a.details
from private.user_report_additions a join private.user_reports r on r.id = a.report_id
where r.status = 'open'
order by a.report_id, a.id;
```

Suspend the reported member and close the report in one step (the same
function the admin API uses; replace both ids):

```sql
select private.resolve_report('<report id>', '<your auth user id>', 'suspend', 'short note');
```

Or dismiss it: the same with `'dismiss'`. An event report has nobody to
suspend: close it with `'action'` once it's dealt with. Each returns `not_open` if
someone already resolved it.

Everything one member has reported, or been reported for:

```sql
select r.created_at, r.reason, r.status, r.message_body
from private.user_reports r
where r.reported_user_id = (select id from auth.users where email = 'person@example.com')
order by r.created_at desc;
```

Remove a block (members can do this themselves; this is for support):

```sql
delete from user_blocks
where blocker_id = (select id from auth.users where email = 'blocker@example.com')
  and blocked_id = (select id from auth.users where email = 'blocked@example.com');
```

Messages are private between the two members. Only read them in response to
a report, through the copies in the report.

### Organiser takedown and profile edit log

Approved organisers can change their bio, website and social handles without
a new review. Every change is logged with its old and new values in
`private.organiser_profile_edits`, which the admin organiser queue shows
(newest 20 per organiser). If an organiser's profile or events turn out to be
abusive, take them down from the queue (Suspend), through the admin API
(`POST /api/admin/organisers/{id}/suspend` with `{"reason": "…"}`), or in the
SQL editor with the same function the API uses:

```sql
-- Find the organiser.
select id, display_name, status, website_url from public.organisers where display_name ilike '%name%';

-- Take them down (replace both ids; the reason, 1–500 characters, is shown to the organiser).
select * from private.suspend_organiser('<organiser id>', '<your auth user id>', 'short reason');
```

It returns `suspended` with how many events it unpublished
(`events_unpublished`) and how many waiting submissions it rejected
(`submissions_rejected`), or `not_approved` / `not_found` and changes nothing.
In one transaction it sets the organiser `rejected`, unpublishes their
published events (back to draft), rejects events waiting for review, and logs
everything (the event moderation log and the organiser's log). Nothing is
deleted, and paid tickets stay valid: refunding them is a separate decision,
made in the Stripe dashboard. Don't take an organiser down by updating
`organisers.status` by hand: that leaves their events published and bookable.

To reinstate them, they reapply from their dashboard (their application goes
back to pending) and an admin approves it. Their unpublished events stay drafts
until they resubmit them and an admin approves each one.

Recent profile changes across all organisers, newest first:

```sql
select o.display_name, e.kind, e.edited_at, e.changed_fields, e.reason
from private.organiser_profile_edits e join public.organisers o on o.id = e.organiser_id
order by e.id desc
limit 50;
```

One organiser's full history:

```sql
select e.kind, e.edited_at, e.changed_fields, e.reason, u.email as actor_email
from private.organiser_profile_edits e left join auth.users u on u.id = e.actor_id
where e.organiser_id = '<organiser id>'
order by e.id;
```

The log is append-only: the database refuses updates to it.

### Who's Going and messages retention (daily job)

Opt-ins are deleted 30 days after their event ends, conversations (with
their messages) 12 months after their last message, and resolved reports 2
years after they were resolved, by `private.purge_social_data()`, which also
clears stale rate-limit counters. Open reports are never deleted. Nothing
runs it until it's scheduled:

1. Integrations → **Cron** → enable it (this installs the `pg_cron`
   extension).
2. Run `supabase/migrations/20261231000100_retention_jobs.sql` in the SQL
   editor. It schedules this job and the two below (analytics, operational
   data) under the names and schedules shown here, and is safe to run again;
   `select private.retention_jobs_scheduled();` then answers `true`. If Cron
   was enabled after the migrations were applied, run the file again. See
   `docs/schedules.md`, "Supabase Cron", for the hourly check that reports a
   job that is missing or hasn't run.

What that file runs for this job (the same command as scheduling it by hand
before the file existed; a job made that way is taken over in place):

```sql
select cron.schedule('purge-social-data', '17 3 * * *', $$select private.purge_social_data()$$);
```

Check it's running under Integrations → Cron → the job's history (or
`select * from cron.job_run_details order by start_time desc limit 5;`). It's
safe to run by hand at any time; it returns how many rows it deleted
(`event_attendees_deleted`, `rate_limits_deleted`, `conversations_deleted`,
`user_reports_deleted`). If you scheduled it before
`20261003000000_messages.sql`, the existing job keeps working unchanged: the
function keeps its name and still takes no arguments.

### Analytics retention (daily job)

Organiser page-view counters are deleted 25 months after the day they
counted, per-event view rate-limit counters once idle for a day, and the
door check-in log and tickets' check-in times 25 months after their event
ends, by `private.purge_analytics()`. Nothing about visitors is stored in the first
place (no cookie, IP address or user id), so this only bounds how long the
aggregate numbers are kept. `20261231000100_retention_jobs.sql` schedules it
alongside the job above, as:

```sql
select cron.schedule('purge-analytics', '27 3 * * *', $$select private.purge_analytics()$$);
```

It's safe to run by hand at any time and returns how many rows it deleted
(`event_view_counts_deleted`, `event_rate_limits_deleted`; check-in rows
aren't counted in the result, which keeps an existing job working unchanged).
Orders, tickets, and the tracking code recorded on orders, are financial
records and aren't purged.

View counting starts the day `20261006000000_event_analytics.sql` is applied
(`private.analytics_settings.views_tracked_since`); reports show earlier days
as "not counted". Don't change that date by hand: it's what keeps a report
from showing 0 views for days nobody counted.

### Ticket check-in

`20261021000000_ticket_check_in.sql` adds `tickets.checked_in_at`, the
`ticket_check_ins` log and the check-in functions. It's additive (no existing
row changes) and also redefines `private.purge_analytics()` with the same
result columns, so the analytics job above needs no change. Check-in is done
by the event's organiser, signed in on the door device. Events of
platform-managed organisers (no owner account) are checked in by an admin,
signed in as themselves on the same door page (`/dashboard/{event id}/check-in`);
admins can't check in for organisers' own events
(`20261023000100_review_hardening.sql`; docs/architecture.md, "Check-in").
An event's check-ins (no buyer data), with who scanned:

```sql
select c.id, c.result, coalesce(c.scanned_last4, right(c.ticket_code, 4)) as code_last4, c.reason, c.created_at, u.email as scanned_by
from ticket_check_ins c left join auth.users u on u.id = c.actor_user_id
where c.event_id = '<event id>' order by c.id desc limit 50;
```

Mistaken admissions are undone from the app (with a reason, logged), not in
SQL: an `update tickets set checked_in_at = null` would leave no record.

### Organiser orders: export audit and withdrawing someone's details

`20261122000000_order_buyer_details.sql` adds `orders.buyer_name` and
`details_notice_at`, the audit tables `private.order_detail_exports` and
`private.order_detail_views` and the functions behind the organiser's Orders view (docs/architecture.md,
"Organiser orders"). It's additive (no existing row changes, nothing is
backfilled: orders made before it are never shared) and replaces the order
functions with versions that take a trailing, optional `p_buyer_name`.
Deploy the migration before the app that sends names.

Who exported an event's orders, and when (no buyer data is in this table):

```sql
select x.id, x.created_at, x.row_count, u.email as exported_by, o.display_name as organiser
from private.order_detail_exports x
left join auth.users u on u.id = x.actor_id
left join public.organisers o on o.id = x.organiser_id
where x.event_id = '<event id>' order by x.id desc limit 50;
```

How much buyer detail an account has been served for an event, by day (page
reads and exports together; the daily budget is 25,000 rows per account per
event per UTC day, `EVENT_ORDERS_LIMITS.dailyRows`). No buyer data:

```sql
select v.day, v.rows_served, v.requests, u.email as read_by, o.display_name as organiser
from private.order_detail_views v
left join auth.users u on u.id = v.actor_id
left join public.organisers o on o.id = v.organiser_id
where v.event_id = '<event id>' order by v.day desc, v.rows_served desc limit 50;
```

**Withdrawing someone's details (one procedure for an address).** Someone
who asks (by email to support) for their name and email to stop being shown
to organisers: verify the request comes from that address, then run the one
call below with their address. The same person can be a buyer on some
orders and, on others, the holder of a ticket someone sent them ("Ticket
transfers" below), so `private.withdraw_buyer_details` does both, in one
transaction (`20270101000000_account_deletion.sql`): it clears the name and
the notice stamp on every order bought with the address that has them (the
Orders view then shows "—", as for an order made before the feature), then
stamps every ticket they accepted with it (the order keeps the entry as "1
ticket sent to someone else (details not shared)"; set once, the guard
trigger refuses any other change). It answers how many of each it changed;
either being 0 is fine. The rows stay. Both hide the person from the Orders
view, its search and its CSV (`tests/server/event-orders.test.ts` runs this
exact call). The address is matched exactly, ignoring case and spaces
around it (a blank one is refused): never a Gmail dot or `+tag` variant,
which is someone else's. Deleting an account runs the
same function for the account's confirmed email (docs/architecture.md,
"Account deletion"), so a deleted member needs no separate request. This
does **not** recall a CSV the organiser already exported (the privacy
policy says so); tell them.

```sql
select * from private.withdraw_buyer_details('<address>');
```

The two order columns are set and cleared together
(`orders_details_notice_pair`), and once set they can't be changed or set
later, only cleared (the `orders_details_immutable` trigger). A paid guest's
`buyer_email` is the address Stripe's form collected; a name given for an
order whose email differs is cleared only by the order's own address.

### Buyer email changes

`20261130000000_order_email_changes.sql` (docs/architecture.md, "Buyer
email checks") logs every change of a paid order's email, both addresses
masked. Support changes an order's email from `/admin/emails` (find it by the
order's reference, then "Change email", with a reason), never in SQL: an
`update orders set buyer_email = …` would leave no record and wouldn't send
the tickets again.

Before changing it, check that the person asking paid for the order. The
holder of the mistyped address has our ticket email (the reference, the
amount and the date), and, if Stripe's customer receipts are on, Stripe's
receipt too (the card's brand and last 4). So ask for something neither
email contains as well: the card's expiry month and year. They give you the
reference, the payment's date, amount and card's last 4, and the expiry;
you match all of them against the order's payment in the Stripe dashboard
(Payments, filtered to that date and amount; the payment's metadata
`orderId` must start with `ord_` and the reference in lower case; the
expiry is in the payment's card details). Don't read any of them out to
them first, and don't change the address on a reference alone. The
reference is only the first 8 hex characters after `ord_` in the order id
(`ord_7c1f2e0a…` is `#7C1F2E0A`), and `/admin/emails` never shows the full
id (it's the order page's credential). Before treating a match as the
order, page through every result (press Load more until it's gone): if the
search finds more than one ticket email for the reference, on any page,
don't pick one. Stop and
escalate to the owner, who looks the order up by the payment's full
metadata `orderId` in the SQL editor (its event title, and its ticket
email's queued time and status in `private.email_outbox`) and says which of
the listed emails is that order's; change only that one. This
assumes Stripe's "Successful payments" customer emails are off (Settings →
Customer emails; the owner to confirm before launch). Keep email addresses
out of the reason (the API refuses one with an address in it): say what
you checked, e.g. "Matched date, amount, last 4 and expiry by phone". After a support change the buyer can't change the address
themselves any more, and their confirmation page no longer shows it; any
further change is support's.

The admin search finds an order through its ticket email, and sent emails
are purged after 90 days (see "Free-ticket and email outbox retention"):
an order whose ticket email was sent more than 90 days ago can't be found
or changed from `/admin/emails` (docs/architecture.md, "Not built yet").

An order's changes (no full addresses in this table), by the full order id
from the verified Stripe payment's metadata `orderId` (`ord_` and 32
characters; never the reference, which may match more than one order):

```sql
select c.created_at, c.changed_by, c.old_email_masked, c.new_email_masked, c.reason, u.email as admin
from private.order_email_changes c left join auth.users u on u.id = c.admin_id
where c.order_id = '<the payment metadata orderId>' order by c.created_at, c.id;
```

### Ticket transfers (sending a ticket to someone)

`20261203000000_ticket_transfers.sql` (docs/architecture.md, "Ticket
transfers"; docs/DEPLOYMENT.md, migration 62) adds the offers
(`private.ticket_transfers`), their link tokens (hashed only) and the
functions behind them, the door's `transferred` result and `scanned_last4`.
Apply it in the SQL editor before deploying the app that reads it; sending
stays off until `NEXT_PUBLIC_TICKET_TRANSFERS=1`. Never edit an accepted
offer's row or delete it: its `issued_code` is the recipient's ticket, and
the buyer's original code stays dead while it exists (the guard trigger
refuses edits anyway). Support's page is **Admin → Ticket transfers**
(`/admin/ticket-transfers`, also linked from Emails once "Find an order" has
found one, and from the hub; the API is `GET /api/admin/ticket-transfers`):

- **Finding a transfer.** Type the order's reference (`#7C1F2E0A`, from the
  buyer's email or the organiser's Orders view) or the transfer's own (`#` and
  8 characters, from the recipient's ticket) and Find. Each offer shows its
  status, who sent it, who it went to and who accepted (addresses masked),
  and when.
- **Cancelling an offer.** Only one still waiting ("Waiting"): Cancel offer,
  with a reason kept with it (3 to 500 characters, no email addresses). The
  link stops working and the ticket stays with whoever sent it. 30 cancels an
  hour per admin.
- **An accepted transfer can't be undone in v1**: the recipient's code is the
  ticket now and the buyer's is dead. If one must be reversed, there is no
  supported way yet (a refund voids it, with the rest of the order).

The event's organiser sees each order's tickets sent on, with the holder's
name and email under the buyers' rules (12 months after the event, with the
notice the holder was shown at accept); withdrawing someone (above, under
"Organiser orders") hides them there and from the organiser's search and CSV.

A ticket's offers, by the full order id (from the verified Stripe payment's
metadata `orderId`, as for email changes); addresses masked:

```sql
select x.id, x.status, x.created_at, x.expires_at, x.decided_at, x.sender_kind, x.sender_name,
       x.recipient_name, private.mask_email(x.recipient_email) as sent_to,
       x.holder_name, private.mask_email(x.accepted_email) as accepted_by, x.cancelled_by, x.cancel_reason
from private.ticket_transfers x
where x.order_id = '<the payment metadata orderId>' order by x.created_at;
```

Before refunding an order, check this: a refund voids every ticket of it,
including ones its buyer sent on (the recipient isn't told in v1).

**Withdrawing a holder's details.** A recipient who asks for their name and
email to stop being shown to the organiser: use **"Withdrawing someone's
details (one procedure for an address)"** under "Organiser orders" above, with
the address they accepted with. It does both, so the same address is also
cleared on any order they bought themselves. The ticket keeps working.

**Blanking typed details.** A sender or recipient who asks for the names
and address typed into an offer to be removed (the sender's name, the
recipient's name and address as the sender typed them): verify the request,
then replace them with the fixed placeholders on the offers that are no longer
pending (a pending one: cancel it first from the admin list). Once per offer;
the `ticket_transfers_redacted` check accepts only these values, and the guard
trigger refuses any other change. An accepted offer keeps working (the holder's
own confirmed name and address are withdrawn separately, above):

```sql
update private.ticket_transfers
   set sender_name = 'Redacted', recipient_name = 'Redacted', recipient_email = 'redacted@redacted.invalid',
       details_redacted_at = now()
 where id = '<transfer id>' and status <> 'pending' and details_redacted_at is null;
```

Retention: the daily `purge_operational_data` deletes link tokens 30 days
after their offer was decided, and declined, cancelled and expired offers
(the typed name and address of someone who never accepted) 30 days after
their event ended. Accepted offers are kept, as orders are.

### Platform-managed organisers

When you create one (`/admin/events/new` → new organiser, or
`POST /api/admin/organisers`), give it a Sheltüh alias as its contact email
(one of the Google Workspace aliases, such as `bookings@sheltuh.com.au`, or a
new alias), never a person's own address: the record is kept for as long as
the organiser exists, admins see it, and whoever looks after the alias can
change hands without the record changing.

### A ticket link refused after a rule change

The ticket link's rules (`private.external_ticket_url_ok`, mirrored in
`lib/ticketing.ts`) are only checked when a link is written, so tightening
them (for example adding a shortener) never blocks an unpublish or a
takedown of an event that already holds such a link. A migration that
tightens them should list the events whose stored link no longer passes, as
`20261023000100_review_hardening.sql` does (it stops, naming them):

```sql
select id, title, status, external_ticket_url from public.events
where external_ticket_url is not null and not private.external_ticket_url_ok(external_ticket_url);
```

For each one: replace the link with `PATCH /api/admin/events/{id}/ticketing`
(`{"ticketingMode": "external", "externalTicketUrl": "https://…", "reason": "…"}`,
logged), or, if there's no good link to give it, unpublish it
(`POST /api/admin/events/{id}/unpublish`) and then fix it. Then run the
migration again.

### Reserved seating

Seat maps, holds and sales are described in `docs/architecture.md`
("Reserved seating"). Run these in the Supabase SQL editor. Each takes the
event's seat lock first, as the app does, so it can't interleave with a
checkout, a payment or a refund. Replace the `<…>` values; event ids are
uuids, seat ids are the map's (e.g. `A12`), order ids `ord_…`.

**Release a stuck hold.** Holds end on their own 35 minutes after Checkout,
and the app releases them straight away when Stripe's session expires or the
buyer cancels. To free a hold early, first **expire the order's Checkout
Session in the Stripe dashboard** (Payments → Checkout sessions), or check
it has expired: releasing a hold whose session can still be paid would let
the buyer pay for seats someone else may then take (they'd be refunded
automatically, but it's avoidable). Then:

```sql
select private.release_seat_holds('<order id>');
-- 'released': the order is now failed and its seats are free.
-- Anything else ('paid', 'failed', …) is the order's status: nothing changed.
```

**Block a seat after approval** (a broken seat, a camera position). The
organiser's map is frozen once approved, and an admin can only replace it
while the event has no orders (`PUT /api/admin/events/{id}/seat-map`). With
orders, block an unsold seat in SQL. The seat's tier loses one place of
capacity. The stored layout isn't changed: buyers see the seat as
unavailable (the availability bitmap), and the editor still shows it as
before.

```sql
do $$
declare
  v_event uuid := '<event id>';
  v_seat text := '<seat id>';
begin
  perform private.lock_event_seats(v_event);
  update public.event_seats
     set blocked = true, hold_order_id = null, hold_expires_at = null
   where event_id = v_event and id = v_seat and not blocked and sold_order_id is null
     and (hold_order_id is null or hold_expires_at <= now());
  if not found then
    raise exception 'Seat % is unknown, already blocked, sold or held right now: nothing changed.', v_seat;
  end if;
  -- Recompute the tiers' capacity (the ticket_types_seated_capacity trigger).
  update public.ticket_types set quantity_available = quantity_available where event_id = v_event and seated;
  insert into public.event_moderation_log (event_id, action, actor_id, reason)
  values (v_event, 'edited', '<your admin user id>', 'Seat ' || v_seat || ' blocked: <why>');
end
$$;
```

Unblocking is the same with `blocked = false` (and no hold or sale to check).
A seat that's sold must be moved first (below), or its order refunded.

**Move a buyer's seat** (same ticket type only: a different price is a
refund and a new booking). The new seat must be free (not sold, blocked or
held right now). The ticket keeps its code; the buyer's confirmation page
shows the new seat at once.

```sql
do $$
declare
  v_event uuid := '<event id>';
  v_order text := '<order id>';
  v_from text := '<current seat id>';
  v_to text := '<new seat id>';
  v_tier text;
  v_code text;
begin
  perform private.lock_event_seats(v_event);
  select ticket_type_id into v_tier from public.event_seats
   where event_id = v_event and id = v_from and sold_order_id = v_order for update;
  if not found then
    raise exception 'Seat % isn''t sold to that order.', v_from;
  end if;
  perform 1 from public.event_seats
   where event_id = v_event and id = v_to and ticket_type_id = v_tier and not blocked and sold_order_id is null
     and (hold_order_id is null or hold_expires_at <= now())
     for update;
  if not found then
    raise exception 'Seat % isn''t free in the same ticket type.', v_to;
  end if;
  select code into v_code from public.tickets where event_id = v_event and order_id = v_order and seat_id = v_from;
  -- The ticket lets go of the seat first (its foreign key needs the seat sold to its order).
  update public.tickets set seat_id = null where code = v_code;
  update public.event_seats set sold_order_id = null where event_id = v_event and id = v_from;
  update public.event_seats set sold_order_id = v_order, hold_order_id = null, hold_expires_at = null
   where event_id = v_event and id = v_to;
  update public.tickets set seat_id = v_to where code = v_code;
  update public.orders set seat_ids = array_replace(seat_ids, v_from, v_to) where id = v_order;
end
$$;
```

Then resend the ticket email from `/admin/emails` (it's rebuilt from the
order, so it shows the new seat), and tell the buyer.

### Group tickets (incident runbook)

Design: docs/architecture.md, "Group tickets"; the migration is
`20261120000000_group_tickets.sql`.

**The flag only gates authoring.** `NEXT_PUBLIC_GROUP_TICKETS` unset stops new
group tickets being made (the editor hides them and the API answers 400 to
`admits` above 1 on a tier that isn't already a group). It does **not** stop a
group ticket that is already on a published event from selling. To stop one
selling right now:

1. **Unpublish the event** (the fastest way, and it stops every ticket on it):
   Admin → Events → Unpublish (with a reason), or
   `POST /api/admin/events/{event id}/unpublish`. Checkout then answers 404
   and the event page goes. Paid orders and issued tickets are untouched
   (refund them from Stripe as usual, as a whole order); an order still
   being paid when you unpublish is settled by the webhook and refunded.
2. **Or sell out just that tier** from the admin editor
   (`/admin/events/{event id}/edit`, or
   `PATCH /api/admin/events/{event id}` with the event's `expectedUpdatedAt`):
   set the group ticket's "Groups available" to the groups already sold (its
   `quantityAvailable` becomes the people sold, so nothing is left). A tier
   with no sales can be removed instead. A quantity under what's sold, and
   removing a sold tier, are refused (409). Its size (`admits`) can't be
   changed once the tier has sales or an order that can still be paid.

**Once any group order exists, roll forward, never back.** Don't roll the app
back to a build from before group tickets (one that doesn't read
`ticket_types.admits`), and don't drop the migration. An older build's checkout
doesn't know a group ticket admits several people: it takes one person of
capacity per group and issues one ticket, and when the payment arrives the
database's fulfilment (which does read `admits`) finds the order doesn't match,
so those orders are **refunded automatically** (the SH409 oversold path). A
group order placed by a newer build but paid while an older build handles the
webhook is worse: the older build issues one ticket per group, the database
refuses a group order without one ticket per person, and the webhook
**answers 500 and Stripe keeps retrying** until a build that reads `admits`
is deployed again. If a deploy is
bad, fix forward, or promote the previous *group-aware* deployment in Vercel.
Rolling back is only safe while no group order exists (the migration's header
lists the steps).

### Redacting personal information from the event moderation log

`edited` and `ticketing_changed` entries in `public.event_moderation_log`
keep the old and new value of each changed field (`details`), and every entry
can carry a free-text `reason`. If personal information ends up there (a
phone number or someone's name in an old event description, say) and has to
go, because the person asks for it to be corrected or removed (APP 13) or it
shouldn't be kept (APP 11), redact it in place: keep the entry, so the record
still shows that the field changed, when and by whom.

1. First fix the event itself (the admin editor). That save logs another
   `edited` entry whose `old` value is the text being removed, so redact
   after it.
2. Find every entry holding the text:

   ```sql
   select l.id, l.action, l.created_at, l.reason, l.details
   from public.event_moderation_log l
   where l.event_id = '<event id>' and (l.details::text ilike '%<text>%' or l.reason ilike '%<text>%')
   order by l.id;
   ```

3. Replace each affected value (here a description's `old` value; use the
   field and side that hold it, and `reason` the same way), in one
   transaction, noting who redacted it and when:

   ```sql
   begin;
   update public.event_moderation_log
      set details = jsonb_set(details, '{description,old}', to_jsonb('[redacted <date> by <initials>: personal information]'::text))
    where id = <entry id> and event_id = '<event id>';
   -- check the row, then:
   commit;
   ```

   A ticket type list (`ticketTypes`) is a whole array: replace the
   affected name or description inside it with the same `jsonb_set` path
   (`'{ticketTypes,old,0,description}'`).
4. Record the request and what you redacted outside the database (the
   privacy request log), not in the event log.

The organiser profile edit log (`private.organiser_profile_edits`) refuses
updates by design (trigger `organiser_profile_edits_append_only`); redacting
there means disabling that trigger inside the same transaction, updating the
one row, and enabling it again before `commit`. Do it only for a request you
have recorded.

### Event photos stored before re-encoding (one-off metadata backfill)

Since November 2026 every event photo is re-encoded on upload, which strips
the GPS location, camera make, model and serial number, and other metadata
(`docs/architecture.md`, `event_images`). Photos uploaded before that may
still carry it. `scripts/backfill-event-image-metadata.ts` re-encodes those
photos the same way an upload is re-encoded today. Run it once, from your own
computer, after the re-encoding release is deployed.

It changes only the stored photo file. The focus point and banner fit stay
as they are, and the photo looks the same, but re-encoding isn't lossless: a
JPEG or WebP is compressed again, and a phone photo stored sideways is turned
the right way up, as an upload is today. The format usually stays the same,
but a PNG or JPEG that comes out over 2 MB in its own format is stored as
WebP instead (as an upload is). The dry run shows each photo's current
format, and adds `as WebP` to the line of any photo whose format would
change. Nobody else's edit is
overwritten, because a photo replaced while the script runs is skipped. An
animated photo (an animated WebP or PNG) is never re-encoded, because the
copy would keep only its first frame: it's reported as failed (see step 4).
Each cleaned photo gets a new version. Event records read fresh from the
database link to the clean file straight away, but a cached record can still
give the old `imageUrl` for a while: an event's page for about a minute, and
the event feed for about three minutes (their CDN windows,
`lib/server/handlers/public-events.ts`). So a page still showing the old link
just after `--apply` hasn't failed. Separately, an old copy of the photo file
itself, already cached by the CDN or a browser under its old URL, expires
within about an hour. The event's own version also moves on, so if an admin has that event
open in the editor, saving asks them to reload. Nothing is added to the
event's moderation log. You don't need a backup for this metadata-only
change, but read the dry run's output before you use `--apply`.

1. **Get the connection string.** In Supabase, open Project Settings →
   Database (or the **Connect** button at the top), copy the **Session
   pooler** URI (the Transaction pooler works too), and put the database
   password in place of `[YOUR-PASSWORD]`. Use the live project's string,
   not the one in `.env.local` (which may point at a dev database). The
   string must name its host and database, only one host, and carry no
   parameters after the `?` other than `sslmode` or `application_name`
   (Supabase's URIs have none). Anything else, such as `database=`,
   `user=` or `options=`, would be sent to the server in place of what
   the string names, so the script refuses it.
2. **Download the CA certificate.** On the same page (Project Settings →
   Database → SSL Configuration), click **Download certificate**, and note
   where the `.crt` file was saved. The script needs it for any database
   that isn't on your own computer: it uses the certificate to check that the
   server really is your Supabase database (its certificate chains to that CA
   and names the host) before it sends the password. Without
   `DATABASE_CA_CERT` it refuses to run (exit code 2), and the same goes for
   a value that isn't a whole certificate (it's parsed before connecting).
   It's a public certificate, not a secret, but the script never prints it.
3. **In a checkout of `main` that includes the script** (`npm ci` first, if
   `node_modules` is missing), set both for this terminal only. Paste the
   connection string at the prompt, so it doesn't end up in your shell
   history, and put the path of the downloaded file in place of
   `path/to/the-downloaded.crt`:

   Git Bash / macOS / Linux:

   ```sh
   read -rs DATABASE_URL && export DATABASE_URL
   export DATABASE_CA_CERT="$(cat path/to/the-downloaded.crt)"
   ```

   PowerShell:

   ```powershell
   $env:DATABASE_URL = Read-Host "Connection string"
   $env:DATABASE_CA_CERT = Get-Content -Raw "path\to\the-downloaded.crt"
   ```

   If a run stops with a certificate error (for example `self-signed
   certificate in certificate chain`, or a host name that doesn't match),
   nothing was read or changed. Check that the certificate came from the
   same project as the connection string. Don't work around it by leaving
   `DATABASE_CA_CERT` out, because the script won't connect without it.

4. **Dry run** (the default: it reads every photo and changes nothing):

   ```sh
   npx tsx scripts/backfill-event-image-metadata.ts
   ```

   It prints one line for each photo that isn't already clean: the first 8
   characters of the event's id, the event's status, the format, the size,
   and what was found (`GPS`, `camera` for make, model, serial or lens, and
   `other` for the rest, such as the time taken, colour profile, editing
   history, text or comments). Then it prints a summary: photos checked, how
   many have metadata (by kind), how many are already clean, how many would
   be re-encoded, and how many **FAILED**. A failed photo couldn't be read,
   or its pixels didn't decode, or it wouldn't re-encode within the upload
   limits (24 megapixels, 2 MB), or it's animated (its line says so: a
   re-encoded copy would keep only the first frame). Its line also lists
   any metadata found (`metadata: GPS, camera; FAILED, …`), so replace
   those with GPS first. It is never changed. Replace it through
   the admin event editor, which works at any status; for a published (or
   pending review) event that's the only way, because the organiser can't
   replace the photo then. Asking the organiser to replace it is an option
   only while the event is a draft or rejected. (Any replacement, an
   animated one included, is stored as a still photo: uploads keep only the
   first frame.) The script exits with code 1 when any photo failed, 2 when
   a setting is missing or wrong (nothing is read then), and 0 otherwise.
5. **Apply**, once the dry run looks right:

   ```sh
   npx tsx scripts/backfill-event-image-metadata.ts --apply
   ```

   The photos are re-encoded one at a time, and each is saved in its own
   transaction, so stopping it partway leaves every photo either cleaned or
   untouched. If any are reported as `skipped`, someone replaced them while
   the script was running. Run `--apply` again to check the new ones.
6. **Check it's done.** Run the dry run again. It should report
   `With metadata: 0` (failed photos aside). Running `--apply` again is
   harmless and does nothing.
7. Clear the variables (`unset DATABASE_URL DATABASE_CA_CERT`, or in
   PowerShell `Remove-Item Env:DATABASE_URL, Env:DATABASE_CA_CERT`), or
   close the terminal.

The script never prints the connection string, a full event id, a URL or
any image data, and refuses arguments it doesn't know. Give the connection
string only as `DATABASE_URL`: if it's passed as an argument, the script
refuses it without printing it, and you should reset the database password,
because the string may now be in your shell history.

### Event photo sizes (migration, deploy, backfill)

Every event photo is now also stored as WebP copies 320, 640, 1280 and
1920 px wide, and cards, the feed, the event page and the app download the
copy their box needs instead of the photo as stored (`docs/architecture.md`,
"Event photo sizes"). Uploads make the copies themselves. Photos uploaded
before then need the one-off backfill below; until a photo has its copies,
the photo as stored is served in their place, so nothing breaks in the
meantime and the order of the backfill and the deploy doesn't matter.

1. **Apply the migrations before deploying the app**:
   `supabase/migrations/20261221000300_event_image_sizes.sql` (SQL editor,
   run as one query, or `npx supabase db push`). It only adds the table
   `private.event_image_sizes` (RLS on, no grants); nothing existing
   changes. Check it, which should return `1`:

   ```sql
   select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'private' and c.relname = 'event_image_sizes' and c.relrowsecurity;
   ```

   Then apply `supabase/migrations/20261221000400_admin_event_image_version.sql`
   (it recreates `private.admin_put_event_image` so that an admin replacing
   a photo always moves its version on by at least a second; nothing else
   changes). Check it, which should return `1`:

   ```sql
   select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname = 'admin_put_event_image'
      and p.prosrc like '%i.updated_at + interval ''1 second''%';
   ```

   (`scripts/check-applied-migrations.sql` has a row for each too.) The app
   before this never reads the table and calls the function the same way, so
   applying both early is safe; the new app needs the table (every photo
   read joins it).
2. **Deploy the app.**
3. **Backfill the copies.** Same connection setup as the metadata backfill
   above (steps 1 to 3 of "Event photos stored before re-encoding": the
   Session pooler URI as `DATABASE_URL` and the downloaded CA certificate
   as `DATABASE_CA_CERT`, in a checkout of `main` that includes
   `scripts/backfill-event-image-sizes.ts`). If you still have to run the
   metadata backfill, run that first: it replaces photos, and copies made
   before it would be redone anyway.

   Dry run (the default: reads each photo without copies, makes its copies
   in memory, changes nothing):

   ```sh
   npx tsx scripts/backfill-event-image-sizes.ts
   ```

   One line per photo without all its copies (the first 8 characters of
   the event's id, its status, the stored size, and each copy's size), then
   a summary. **FAILED** photos didn't decode (or a copy came out over
   2 MB); animated photos are left without copies on purpose (a copy would
   keep only the first frame). Both keep being served as stored; replacing
   one through the admin event editor makes its copies. Then:

   ```sh
   npx tsx scripts/backfill-event-image-sizes.ts --apply
   ```

   Each photo's copies are saved in their own transaction, only if the
   photo is still the one read (a photo replaced meanwhile is `skipped`:
   run `--apply` again). The photos themselves, their versions and the
   events' versions are never changed, so no URL changes and no admin's
   open editor goes stale. Copies take over from the photo within about an
   hour of being added (the stand-in's CDN and browser window). Run the
   dry run again to check: `Would add copies: 0` (failed and animated
   photos aside). Running it again any time is harmless. Exit codes: 0 done,
   1 a photo failed (or the run stopped), 2 a setting is missing or wrong.
4. Clear the variables, as for the metadata backfill.

Storage: the copies add roughly 300 to 450 KB per photo (about as much
again as the photo). Supabase's Database size page shows it under the
`private.event_image_sizes` table.

### Free-ticket and email outbox retention (daily job)

Guest free orders that were never confirmed are deleted a week after their
link expired, along with idle platform counters, free-booking refusal counts
older than 13 months, email jobs (sent ones after 90 days, failed ones
after a year), idle per-client counters, account invites 90 days after they
were accepted, withdrawn or expired, refunds Stripe reported before their
payment was recorded and refund status marks (after 35 days), checkout
attempts (after 2 days) and resolved payment exceptions (2 years after
resolution; open ones are never deleted), by
`private.purge_operational_data()`, scheduled by
`20261231000100_retention_jobs.sql` as:

```sql
select cron.schedule('purge-operational-data', '37 3 * * *', $$select private.purge_operational_data()$$);
```

Card checkouts nobody paid are kept, but their name and email are cleared
after 30 days, by the app's checkout sweep (nothing to schedule; needs
`20261226000100_unpaid_order_details.sql`). An order still pending because
Stripe couldn't find its live checkout keeps them until a person has looked:

```sql
select o.id, o.created_at, o.stripe_checkout_session_id
from private.checkout_expiry_checks c join public.orders o on o.id = c.order_id
where c.last_outcome = 'missing' and c.next_check_at is null and o.status = 'pending'
  and o.buyer_email is not null and not starts_with(o.stripe_checkout_session_id, 'cs_test_')
order by o.created_at;
```

Search each `cs_…` or `pi_…` in Stripe, in the account the site uses now and
any it used before. Only if none of them has a payment for it, clear that one
order's details, by its id:

```sql
update public.orders set buyer_email = null, buyer_email_key = null, buyer_name = null, details_notice_at = null
where id = '<order id>' and status = 'pending' and stripe_payment_intent_id is null;
```

> **Draft wording for the privacy page, not published.** Once the migration
> is applied, "How long we keep it" could say: "If you start buying a ticket
> and don't pay, we remove your name and email from that order after about
> 30 days." The period is the owner's to confirm (`UNPAID_DETAILS`).

It's safe to run by hand and returns how many rows it deleted.
`scripts/check-applied-migrations.sql` reports it in `missing_cron_job`
until an active job calls it. Paid orders
are financial records and are never purged. To see how often free bookings
are refused (no personal data is kept):

```sql
select day, reason, refusals from private.free_order_refusals order by day desc, reason;
```

Any `platform_hourly_limit` or `platform_daily_limit` rows mean guest free
bookings were refused for everyone for a while (the platform-wide caps on
confirmation emails). A few are fine; a steady stream suggests someone is
flooding the free path (docs/architecture.md, "Accepted risks (free
tickets)"). Each count stops at 10,000 a day.

**Malformed addresses from before stricter checking.** Buyer and organiser
emails are now checked as one plain address (no names, comments, quotes or
lists). Once, after applying `20261017000000_free_order_caps.sql`, check for
rows stored earlier that wouldn't pass (mail now always goes to them as a
single address, but they're worth a look):

```sql
select id, status, created_at from public.orders where buyer_email ~ '[,;<>()":\[\]\\[:space:]]';
select id, status, created_at from public.organisers where contact_email ~ '[,;<>()":\[\]\\[:space:]]';
```

**Organiser websites (pre-deploy check).** Before deploying the organiser
profile release, and again after applying
`20261016000000_organiser_public_profile.sql` (whose check constraint would
fail on these rows), this should return no rows:

```sql
select id from public.organisers where website_url !~* '^https?://' or char_length(website_url) > 2048;
```

The API now only takes new `https://` addresses without a username or
password. Older `http://` ones keep working until the organiser changes them.
To review them (optional):

```sql
select id, display_name, website_url from public.organisers
where website_url ~* '^http://' or website_url ~ '^[A-Za-z]+://[^/?#]*@';
```

### Account deletion

Members delete their own accounts (docs/architecture.md, "Account
deletion") once `ACCOUNT_DELETION=1` is set in Vercel (off by default;
`docs/DEPLOYMENT.md` says when). Until then they email support. `private.delete_account` deletes the `auth.users` row in SQL,
after withdrawing the account's confirmed email from organisers
(`withdraw_buyer_details`, above) and logging the account id in
`private.account_deletions`. Only that exact confirmed address is withdrawn:
a deleted member's orders bought with another address keep their name until
they ask (the deletion page says so), and an unconfirmed account withdraws
nothing by address. Hosts (an organiser with a Stripe account or any
event) and admins can't. A host asks from the delete page or the app (a
request in the queue below, and an email to the admins); an admin emails
support. Closing a host is a support task with no function yet (their
events, orders and payouts stay; it's decided case by case), after which
`complete_account_deletion` deletes the account if the request is still
open ("Host deletion requests" below).

**Sign in with Apple revocation (the iOS app).** Apple requires an app
that offers Sign in with Apple to revoke its authorisation when the account
is deleted, and Supabase doesn't. The app's delete screen sends a fresh
Apple authorisation code with `DELETE /api/me`; after the deletion the
server exchanges it with Apple and revokes the token, best effort (a
failure never stops the deletion; it's logged as a short code, never the
code or a token). The code must be Apple's for the same Apple ID as the
account's Apple sign-in, or nothing is revoked. It needs two server-only
Vercel variables (`.env.example`): `APPLE_SIGN_IN_APP_CLIENT_ID` =
`au.com.sheltuh.app` and `APPLE_SIGN_IN_APP_CLIENT_SECRET` = a client
secret made as in "Sign in with Google and Apple" step 5, but with
`--services-id au.com.sheltuh.app` (the bundle ID: a native code's client).
Rotate it with Supabase's (same reminder). Without them, deletions work and
nothing is revoked. Accounts deleted on the website or Android aren't
revoked (no native code): the person can remove Sheltüh under Apple ID →
Sign in with Apple.

**The deletion log (daily job).** Rows are kept 35 days (the account id and
time only), then deleted by `private.purge_account_deletions()`:

```sql
select cron.schedule('purge-account-deletions', '47 3 * * *', $$select private.purge_account_deletions()$$);
```

It's safe to run by hand and returns how many rows it deleted.
`scripts/check-applied-migrations.sql` reports it in `missing_cron_job`
until an active job calls it.

**PostHog (weekly, by hand).** PostHog's person for an account is the
Supabase user id (`distinct_id`). Once a week, list the accounts deleted in
the last 8 days and delete each person in PostHog, People, Delete (with
"delete events"):

```sql
select user_id, deleted_at from private.account_deletions
where deleted_at > now() - interval '8 days' order by deleted_at;
```

**After restoring a backup.** A restore brings back the accounts deleted
since the backup was taken, and rolls the log back with them. So first save
the ids from the live database (the log covers the last 35 days, so restore
from a backup no older than that):

```sql
select user_id from private.account_deletions order by deleted_at;
```

Then, on the restored database, before the app serves traffic again, delete
each of them again (paste the saved ids into the array):

```sql
select d.user_id, r.result
from unnest(array['<id>', '<id>']::uuid[]) as d(user_id),
     lateral private.delete_account(d.user_id) r;
```

`gone` means it's already deleted. `host` or `admin` means the account was
one at the backup's time and needs a person (support's host closure, or
removing the admin role), then the call again.

**Supabase's auth audit log.** Supabase Auth keeps its own log of sign-ins
and account changes (`auth.audit_log_entries`), which contains the email and
isn't touched by a deletion. Check the project's Auth settings for the
option not to store it in the database (unverified at the time of writing)
and its retention; the privacy policy's wording should match.

#### Host deletion requests

A host's "Request deletion" (`POST /api/me/account-deletion`) adds an open
request to `private.account_deletion_requests` and emails the admins
("Host asked to delete their account", to `ADMIN_NOTIFY_EMAILS`, else every
admin account): the request number, the organiser's name and dates only.
The email is skipped (the request is still queued) when the account
cancelled a request in the last 24 hours, or once 20 have been emailed
platform-wide in 24 hours, so the queue, not the inbox, is the list to
work. The host was told we'd reply within 30 days (`HOST_REPLY_DAYS`,
`lib/account-deletion.ts`), that some records of sales must be kept by
law, and that their account and host page work as normal until then. They can cancel from the same
page until it's done. Work the queue at least weekly, oldest first
(read-only):

```sql
select r.id, r.user_id, r.requested_at, r.requested_at + interval '30 days' as reply_by, u.email,
       u.email_change_sent_at,
       o.id as organiser_id, o.display_name, o.stripe_account_id is not null as has_stripe,
       (select count(*) from public.events e where e.organiser_id = o.id) as events,
       (select count(*) from public.orders x where x.organiser_id = o.id) as orders
  from private.account_deletion_requests r
  join auth.users u on u.id = r.user_id
  left join public.organisers o on o.owner_user_id = r.user_id
 where r.status = 'open'
 order by r.requested_at;
```

For each:

1. **Check the address before trusting a reply.** `email_change_sent_at`
   is when Supabase Auth last sent an email-change confirmation for the
   account. If it's recent (in the 30 days before the request, or after
   it), or Supabase's auth logs (Authentication, Logs) show the email
   changed around then, the address may not be the host's own: someone
   with the session could have changed it and then asked. Confirm through
   another channel as well (the organiser's contact details, or the
   previous address from the logs) before going on, and ask the owner if
   in doubt.
2. Email the account's address (from the support inbox) to confirm they
   want it, and agree what happens to any upcoming event with tickets sold
   (refunds, or running it first). The request itself needed no fresh
   sign-in, so this is the check that it's really them.
3. If they change their mind, they cancel on the page, or you withdraw it:
   `select private.withdraw_account_deletion('<user_id>');` (`withdrawn`;
   `none` if it was already closed). Then stop: nothing else is done.
4. **Immediately before any closing work** (Stripe, events, anything you
   can't undo), check the request is still open. It must return one row;
   if it returns none, they cancelled: stop, and don't close anything.

   ```sql
   select id, requested_at from private.account_deletion_requests
    where user_id = '<user_id>' and status = 'open';
   ```

5. Close the host page. There's no function for it yet. `delete_account`
   refuses (`host`, nothing changed) while the organiser has a Stripe
   account or any event, or another table keeps a row of theirs (the
   database's log names the constraint when the deletion itself ran into
   it). An organiser with **orders** can't get there:
   orders and their events are kept as financial records. Stop and ask the
   owner (how a host with sales is closed isn't decided yet). An organiser
   with no orders: deal with its Stripe Express account case by case
   (after step 4), then do the database part and the deletion as **one
   script** in the SQL editor (it runs as one transaction). Its first
   statement locks the account and its open request, and fails the whole
   script if the request isn't open any more, so a cancel made while you
   worked stops it and nothing is changed:

   ```sql
   do $$
   begin
     perform 1 from auth.users where id = '<user_id>' for update;
     perform 1 from private.account_deletion_requests
      where user_id = '<user_id>' and status = 'open' for update;
     if not found then
       raise exception 'The deletion request is not open any more: stop.';
     end if;
   end $$;
   -- The database part of closing the host page goes here (its events, the organiser's Stripe account id).
   do $$
   declare
     v_result text;
   begin
     select c.result into v_result from private.complete_account_deletion('<user_id>') c;
     if v_result is distinct from 'deleted' then
       raise exception 'Not deleted (%): nothing in this script was changed.', coalesce(v_result, 'no result');
     end if;
   end $$;
   ```

   `complete_account_deletion` locks the account, then checks the request
   is still open, and only then runs `delete_account`. The script succeeds
   only when the account was `deleted`: that closes the request
   (`completed`: the deletion nulls its `user_id`, and a trigger completes
   it) and removes everything the member deletion does. Anything else is an
   error that undoes the whole script, the closing statements before it
   included (what you did in Stripe stays done), and names what it got:
   `not_requested`, there's no open request (they cancelled); `host`,
   something is still behind the organiser; `admin`, an admin's account;
   `gone`, the account is already deleted. A host
   cancelling while the script runs waits for it, then is told to try
   again (5 seconds) and finds nothing to cancel if it was deleted.
   Never run `delete_account` directly for a request: it doesn't check
   that the request is still open.
6. Email them that it's done (the address from step 2: the account no
   longer has it).

A request never blocks a deletion: however an account is deleted (the
member's own deletion once it's no longer a host, included), its open
request becomes `completed`. Closed requests are kept with no account id
once the account is gone; a withdrawn one keeps its account id while the
account exists.

### Event clips (optional)

Short silent clips on events live in the private Storage bucket
`event-clips`, created by migration `20261106000000_event_clips.sql`
(check Storage → Buckets shows it as **private**, 10 MB limit), with
`20261106000100_event_clip_dimensions.sql` and
`20261106000200_event_clip_hardening.sql` after it. Check that no Storage
policy lets a client at any bucket; this must return **0 rows**:

```sql
select policyname from pg_policies where schemaname = 'storage';
```

Then create a dedicated secret key (Project Settings → API Keys → Create
new secret key, named `event-clips`) and set it in Vercel as
`SUPABASE_CLIP_STORAGE_KEY` (server-only, never `NEXT_PUBLIC_`), for
**Production only** unless Preview deployments use a separate Supabase
project (then that project's own key). Be clear about what it is: Supabase
secret keys can't be scoped, so this is a **full secret key with
service-role powers** over the whole project: the Data API without RLS
(every table), Supabase Auth admin (including setting
`app_metadata.role = "admin"` on any account) and every Storage bucket. The
app only uses it for `event-clips`, through `lib/server/clip-storage.ts`;
being a separate key means it can be revoked alone, nothing more. Revoke it
at once if it may have leaked. Without it, clip uploads and playback answer
503 and everything else works. Clips are served for ~1 hour per signed URL,
so plan on Supabase Pro bandwidth before turning clips on.
Uploads stay off until `NEXT_PUBLIC_EVENT_CLIPS=1` is set in Vercel (and
redeployed): it shows the editor's clip field and the admin queue's clip
row, and the server refuses new uploads (503) without it, whatever a
browser sends. Existing clips still play, and can be re-described or
removed, either way.

### Event chat (optional)

A group chat per event for its ticket holders and host (docs/architecture.md,
"Event chat"). Run `20270107000000_event_chat.sql`, then
`20270107000100_retention_jobs_event_media.sql` (it schedules the daily
`purge-event-media` job; without Cron, enable it and run that file again),
after `20270101000300_account_deletion_requests.sql`. Check with
`scripts/check-applied-migrations.sql`: both rows read true. Then deploy the
app. Until the first file is applied every chat route answers 503
`event_chat_unavailable`; nothing else changes.

Chat stays off until `NEXT_PUBLIC_EVENT_CHAT=1` is set in Vercel (and
redeployed). Even then each event's chat is off until its host switches it on.

Locking an event's chat (off, and its host can't turn it back on) is the
admin route `PUT /api/admin/events/{eventId}/chat/lock {"locked": true,
"reason": "…"}`; `{"locked": false}` unlocks it (it stays off until the host
switches it on). Every admin read of a chat is logged in
`private.event_chat_moderation_log` (`admin_read`). To see an event's
moderation history (ids only, never message text):

```sql
select created_at, action, host_user_id, admin_id, message_id, member_public_id, reason
  from private.event_chat_moderation_log
 where event_id = '<event id>'
 order by id desc
 limit 100;
```

Chats are deleted 90 days after their event ends (`purge_event_media`);
reports about chat messages keep their copies for the usual 2 years after
they're resolved.

### Event album (optional)

Photos in an event's chat (docs/architecture.md, "Event album"), stored in
one private Cloudflare R2 bucket. Do these in order; nothing here touches
the live app until the last step.

1. **Bucket.** Cloudflare dashboard → R2 → Create bucket, named e.g.
   `sheltuh-event-album`, location hint **Oceania (OC)**, default storage
   class Standard. Leave public access **off** (no r2.dev URL, no custom
   domain: the app only uses signed links, which need R2's S3 host).
2. **Key.** R2 → Manage API tokens → Create API token: permission
   **Object Read & Write**, **Apply to specific buckets only** → this one
   bucket, no expiry (or a long one, with a reminder). Copy the Access Key ID
   and Secret Access Key (shown once) and the account id.
3. **CORS** (bucket → Settings → CORS policy), so browsers can upload and
   show photos; list the site's origins exactly:

   ```json
   [
     {
       "AllowedOrigins": ["https://sheltuh.com.au", "https://www.sheltuh.com.au"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["content-type"],
       "ExposeHeaders": [],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

   The native app doesn't need CORS. Add a preview origin only if previews
   get their own bucket and token.
4. **Lifecycle rules** (bucket → Settings → Object lifecycle rules).
   **Required before the album goes on**: the `staged/` rule is what keeps
   the promise that uploaded originals (which can carry EXIF and GPS) are
   gone within a day. Check it's listed, enabled and on the right prefix
   before step 7.
   - prefix `staged/`: delete objects **1 day** after upload (required:
     uploads the app never added, or whose deletion failed, with whatever
     metadata the phone put in them);
   - prefix `p/`: delete objects **400 days** after upload (a backstop: the
     app deletes photos 90 days after their event through its queue).
   - Also "Abort incomplete multipart uploads" after 1 day (the app doesn't
     use multipart; it's tidy).
5. **Vercel env** (Production only): `R2_ACCOUNT_ID`, `R2_BUCKET`,
   `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` (server-only; see
   `.env.example`).
6. **Migration.** Run `20270108000000_event_album.sql` (after the event
   chat's two files). Check with `scripts/check-applied-migrations.sql`: its
   row reads true. The daily `purge-event-media` job needs no change.
7. **Deploy** the app, then set `NEXT_PUBLIC_EVENT_ALBUM_VIEWING=1` and
   redeploy, then `NEXT_PUBLIC_EVENT_ALBUM=1` and redeploy. To stop serving
   photos at once, unset `NEXT_PUBLIC_EVENT_ALBUM_VIEWING` and redeploy
   (links already handed out keep working for up to 2 hours).

If the key may have leaked: R2 → Manage API tokens → roll or delete it, put
the new one in Vercel and redeploy. Files waiting to be deleted stay queued
(`private.event_media_deletions`) until the key works again. To see the
queue:

```sql
select count(*) as waiting, max(attempts) as most_attempts, min(queued_at) as oldest
  from private.event_media_deletions;
```

A photo report's copy is at `GET /api/admin/reports/{reportId}/photo`
(admins); a photo reported as involving a child has none. Handle those per
the child-safety process: remove the photo (`POST
/api/events/{eventId}/album/{photoId}/remove`) once it's been seen in the
admin's album view, and escalate as that process says.

### Account invites (optional)

Admins invite people who asked to join, as an organiser or a member, from
`/admin/invites` (`docs/architecture.md`, "Account invites"; migration
`20261108000000_account_invites.sql`). The invite email is ours, sent through
the SMTP settings (§3), so there's **no Supabase template, Site URL or
Redirect URL change**. Don't use the dashboard's **Invite user** button: its
link wouldn't land in this app.

When the invitee presses "Create account", the server asks Supabase Auth for
a sign-up token for the invited address there and then. That needs a
dedicated secret key: Project Settings → API Keys → **Create new secret key**,
named `account-invites`, set in Vercel as `SUPABASE_ADMIN_INVITE_KEY`
(server-only, never `NEXT_PUBLIC_`) for **Production only**, then redeploy.
Be clear about what it is: Supabase secret keys can't be scoped, so this is a
**full secret key with service-role powers** over the whole project: the Data
API without RLS (every table), Supabase Auth admin (including setting
`app_metadata.role = "admin"` on any account) and every Storage bucket. The
app only uses it for that one call, through `lib/server/auth-admin.ts`; being
a separate key means it can be revoked alone, nothing more. Revoke it at once
if it may have leaked. Without it, creating and resending invites answer 503,
and anyone holding an invite already sent signs up the ordinary way (with a
code), or resets the password if their address already has an unconfirmed
account, and accepts it from the same page.

Before minting the sign-up token, the server **deletes any unconfirmed
account** someone registered with the invited address (one that was never
confirmed and has never signed in), so the invitee always gets an account
without a password someone else may know. The passwordless account an
earlier "Create account" made (in another tab, say) is kept and reused, not
deleted. A confirmed account is never deleted.

Smoke-test on the **test** project before relying on it (these Supabase
behaviours aren't covered by the automated tests):

1. Invite a fresh address you can read on a phone, as an organiser. Open the
   email, Create account with a password: you land on the dashboard as an
   approved organiser, and the admin's organiser queue shows it with "Joined
   by invite".
2. Invite an address that already has an account: the page says to sign in;
   after signing in, accept.
3. From the invite page, continue with Google instead: you come back signed
   in and can accept.
4. An expired invite (or set `expires_at` in the past in SQL) and a revoked
   one: the page says so.
5. Sign up through the ordinary form with a fresh address and don't
   confirm it; invite that address and press Create account: the
   unconfirmed account is replaced (a new user id in Authentication →
   Users), and the old password doesn't sign in afterwards.
6. Without the key (a Preview deployment, which doesn't have
   `SUPABASE_ADMIN_INVITE_KEY`, or a local run without it): sign up through
   the ordinary form with a fresh address and don't confirm it; invite that
   address. The invite page sends you to reset the password: reset it with
   the code Supabase emails, sign in with the new password, and accept. The
   account should show as confirmed in Authentication → Users, and the first
   password shouldn't sign in. If no code arrives, or the account stays
   unconfirmed, the fallback doesn't work (`docs/architecture.md`,
   "Unverified Supabase behaviour").
7. Invite a fresh address and open the link in two tabs; press Create
   account in both. Authentication → Users shows one account for the
   address (the same user id both times, none deleted); finish in the tab
   pressed last. If the other tab's code is refused, pressing Create account
   there again works.
8. Note whether Supabase answers "already exists" for a confirmed address,
   reuses an unconfirmed one, and whether the account shows as confirmed
   after the token is verified (`docs/architecture.md`, "Accepted risks
   (account invites)"). Delete any unconfirmed accounts an abandoned test
   left in Authentication → Users.

### Account deletion

Members delete their own accounts at `/account/delete` once
`ACCOUNT_DELETION=1` (docs/architecture.md, "Account deletion";
docs/DEPLOYMENT.md, "Account deletion" for turning it on). Two migrations:
`20270101000000_account_deletion.sql`, then, as a separate query,
`20270101000100_account_deletion_email.sql`. This section is what's left to
do by hand.

**The log.** Every deletion leaves one row: the account's id and when.
Nothing else about the person, and no email. Rows are deleted after 35 days
(`purge-account-deletions`, docs/schedules.md), so do the two jobs below
within that time.

```sql
select user_id, deleted_at from private.account_deletions order by deleted_at desc limit 100;
```

**Erasing deleted accounts from PostHog (weekly, while PostHog is on).**
PostHog knows a signed-in person by their Supabase user id (its
`distinct_id`). Once a week, list the week's deletions and delete each
person in PostHog: People, search for the id, open the person, **Delete
person**, and tick "delete all events" too. An id PostHog doesn't know
needs nothing (they never used the site signed in while PostHog was on, or
they had opted out). Visits that were never signed in carry no account
link, so they can't be found from an account.

```sql
select user_id from private.account_deletions where deleted_at > now() - interval '8 days' order by deleted_at;
```

**After restoring a database backup.** A restore brings back every account
deleted since the backup was taken. Before the site goes back up, copy the
log out of the database you are about to replace (the query above, without
the 8-day filter), restore, then delete those accounts again. Each call is
one deletion, exactly as the member's own; `gone` means the backup was
newer than that deletion, and anything else but `deleted` means look at
that account by hand:

```sql
select d.user_id, r.result
from (values ('<user id>'::uuid), ('<user id>'::uuid)) as d(user_id),
     lateral private.delete_account(d.user_id) r;
```

Each of these queues the "Your Sheltüh account is deleted" note again. To
not send it twice, delete the queued notes straight after, before the next
outbox run (every 5 minutes):

```sql
delete from private.email_outbox where kind = 'account_deleted' and status = 'pending';
```

If the log itself was lost with the database (the backup is all there is),
deletions made after the backup can't be listed: say so to the owner, who
decides whether the people affected have to be told.

**The note.** A deletion emails "Your Sheltüh account is deleted" to the
account's confirmed address. Until it's sent, the outbox job holds that
address (the only place a deleted account's email is kept); it's cleared
when the note is sent, and the job is deleted after 7 days either way.
Notes still waiting, without showing an address:

```sql
select id, status, attempts, next_attempt_at, last_error, created_at
from private.email_outbox where kind = 'account_deleted' and status <> 'sent' order by id;
```

**Accounts we close ourselves.** The page sends some people to support
instead: hosts (they're told why), and accounts that get one neutral line,
"We need to close this account for you." Never tell the person which of
these applied. To see why for yourself (verify the request comes from the
account's address first):

```sql
select u.id,
       u.raw_app_meta_data ->> 'role' = 'admin' as is_admin,
       private.account_needs_support(u.id) as is_host,
       exists (select 1 from private.social_suspensions s where s.user_id = u.id) as suspended,
       exists (select 1 from public.user_blocks b where b.blocked_id = u.id) as blocked_by_someone,
       exists (select 1 from private.user_reports r where r.reported_user_id = u.id and r.status = 'open') as open_report,
       exists (select 1 from public.conversations c where c.initiator_id = u.id and c.status = 'declined') as request_declined,
       private.account_closed_by_support(u.id) as closed_by_support
from auth.users u where lower(u.email) = lower('<address>');
```

`closed_by_support` true with the four before it false means the account
appears as the team member who acted somewhere (a review, a moderation
entry, an email change and so on): a past or present member of the team.

What to do is the owner's call each time; the usual answers:

- **A host:** settle upcoming events, refunds and payouts with them first,
  then close the host page and the account (reply within 30 days).
- **An open report:** resolve it first (Admin, Reports). If nothing else
  holds the account, the person can then delete it themselves.
- **Suspended, blocked or declined:** deleting the account would let the
  person start again with those gone. Either keep the account and stop
  showing their details instead (the statement below withdraws their name
  from organisers' order lists; ban the user in Supabase, Authentication,
  Users, so it can't be signed in to), or, if the owner decides the records
  can go, remove them and delete.
- **A team member's account:** keep it, with admin access removed and the
  user banned, so the records keep saying who acted. Delete only if the
  owner decides those names can go.

Withdrawing someone's details without deleting the account (the same as
"Withdrawing someone's details" above, as one call):

```sql
select * from private.withdraw_buyer_details('<address>');
```

Deleting an account for someone who can't sign in, or once nothing holds it
(the member's own deletion, exactly; it answers `host` or `support` and
changes nothing if something still does):

```sql
select * from private.delete_account('<user id>');
```

Never delete a user from Supabase's Authentication page instead: that
skips the order and ticket steps and the log.

## 2. Stripe (Connect)

1. In the Stripe dashboard, stay in **test mode** and enable **Connect**. Use
   the platform profile "marketplace", with **Express** accounts, based in
   Australia.
2. Developers → API keys:
   - Secret key (`sk_test_…`) → `STRIPE_SECRET_KEY`.
   - Publishable key (`pk_test_…`) → `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`.
     The payment page (`/checkout/pay`) mounts Stripe's embedded checkout
     form with it. It must come from the **same account and mode** as the
     secret key (`pk_test_` with `sk_test_`, `pk_live_` with `sk_live_`):
     if it's missing or the modes differ, every paid checkout is refused
     with a 503 ("Card payments aren't available right now.") and the
     server log says which variable is wrong (never the key). Free tickets
     still work. It's public by design (it ends up in the browser), but it's
     baked in at build time, so redeploy after changing it.
3. Developers → Webhooks → Add endpoint:
   - URL: `https://<your-domain>/api/stripe/webhook`
   - Events: `checkout.session.completed`,
     `checkout.session.async_payment_succeeded`,
     `checkout.session.async_payment_failed`, `checkout.session.expired`,
     `payment_intent.succeeded`, `payment_intent.canceled`,
     `payment_intent.payment_failed`, `refund.updated`, `refund.failed`, `charge.refunded`,
     `charge.refund.updated`, `charge.dispute.created`,
     `charge.dispute.closed`
   - The two `charge.dispute.*` events email `OPS_ALERT_EMAIL` when a buyer's
     bank disputes a payment, with the date to answer by. Set that variable
     first: without it a dispute is only logged.
   - The three `payment_intent.*` events are for the native app's
     checkouts (Stripe's card field and Apple Pay / Google Pay in the app's
     own screen; `architecture.md`, "App checkout"):
     `succeeded` and `canceled` are how they're fulfilled or released
     (without them an app payment is taken but no tickets are issued: the
     checkout sweeper logs `stale_complete`), and `payment_failed` (a
     declined card) is their card-testing protection's decline count: the
     5th decline on an order within an hour, or the 10th on an account
     within a day, closes the checkout. Add all three in test **and** live
     mode, after the server that handles them is deployed and before
     `APP_PAYMENT_SHEET=1` is set (paying in the app is off until then;
     `DEPLOYMENT.md`) and any app build that sends `paymentUi` is
     released. Web checkouts' own payment intents also send these events;
     the webhook ignores them.
   - The app build may carry the same publishable key as
     `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY` (optional, an EAS environment
     variable; `mobile/README.md`), so its card field shows before the
     first Pay. It must be the same mode as the server's secret key; the
     server's own key, sent with each order, is the one payments use.
   - Only when Pro goes on sale (`DEPLOYMENT.md`, "Selling Pro"):
     `customer.subscription.created`, `customer.subscription.updated` and
     `customer.subscription.deleted` too.
   - Its signing secret (`whsec_…`) → `STRIPE_WEBHOOK_SECRET`
   - A second endpoint for hosts' accounts: the same URL, listening to
     **Connected accounts** (not "Your account"), event `account.updated`
     only. Its own signing secret → `STRIPE_CONNECT_WEBHOOK_SECRET`. It
     keeps a host's payout status right when Stripe verifies or pauses
     their account; without it the status is refreshed only when the host
     opens Payouts. Set the variable and redeploy before adding the
     endpoint, or its first deliveries are 400s (Stripe sends them again).
     Listen to connected accounts only here: an event of your own account
     arriving at this one is refused with a 500 and an email.

   For local testing: `stripe listen --forward-to localhost:3000/api/stripe/webhook`
   prints a temporary signing secret to use instead.
4. **Branding** (Settings → Branding; no code): the embedded form follows
   it. Background `#ffffff`, brand and accent colour `#000000` (a black
   button with a white label), shapes "Rounded" (not Pill), the plainest
   font on offer (Instrument Sans isn't one), and the Sheltüh U mark on
   white as the icon (`docs/design/checkout-pay.md` §2). Test and live mode
   may each need it set; check both.
5. **Payment methods, wallets and Link** (no code: the Checkout Sessions
   never send `payment_method_types`, so these Dashboard settings apply;
   the native app's payment intents are pinned to cards, Apple Pay and
   Google Pay included, whatever is switched on here).
   - Settings → Payment methods (the platform's default configuration):
     **on**: Cards, Apple Pay, Google Pay, Link. **Off**: Afterpay/Clearpay,
     Klarna, Zip, PayPal and other buy-now-pay-later or redirect methods
     (not without repricing). Redirect-based ones
     would send the buyer away and back to `/checkout/success`.
     Also **off**: BECS Direct Debit and PayTo, and any other method that
     takes hours or days to clear. A checkout has 15 minutes to be paid, and
     its tickets are held only a few minutes longer: a payment that clears
     after that is refunded if they've gone.
   - Settings → Adaptive Pricing: **off**. The code pins it off on every
     session anyway (`adaptive_pricing: { enabled: false }`), so buyers pay
     exactly the A$ total the site shows; keep the Dashboard matching.
   - **Payment method domains** (Settings → Payment methods → Payment method
     domains): register every domain that serves `/checkout/pay`:
     `sheltuh.com.au` (live, and test if you test there) and a stable
     preview domain such as `preview.sheltuh.com.au` (test). Stripe shows Apple Pay, Google
     Pay and Link in the embedded form only where the domain is registered
     and that method is `active`. Per-deployment `*.vercel.app` URLs can't
     be registered ahead of time, so they show cards only.
   - Or use the script. It reads `STRIPE_DOMAINS_KEY`, else
     `STRIPE_SECRET_KEY` (e.g. from `.env.local`), and never prints the key.
     Best is a **restricted key** (Developers → API keys → Create restricted
     key) with write access to payment method domains only (the
     permission's exact name in the Dashboard is unverified), made for this
     run and deleted afterwards. Keep it out of shell history, e.g.
     `read -rs STRIPE_DOMAINS_KEY && export STRIPE_DOMAINS_KEY`, and never
     add it to Vercel.

     ```sh
     npm run payment-domains -- sheltuh.com.au preview.sheltuh.com.au             # check (default; changes nothing)
     npm run payment-domains -- --register sheltuh.com.au preview.sheltuh.com.au  # create, re-enable, validate
     ```

     Hostnames only (no `https://`, path or port). `--register` creates a
     missing domain enabled, re-enables a disabled one, and asks Stripe to
     validate it when Apple Pay, Google Pay or Link isn't active. Each run
     prints the key's mode, every domain's `livemode`, whether it's enabled,
     and each method's status with Stripe's error message, and exits
     non-zero unless every domain is enabled with all three `active`. If one
     stays inactive, follow the error message, then run `--register` again.
   - **Unverified** (none of this has been tried against Stripe): whether one
     registration covers both modes (run the script with a test key and
     again with a live key); whether Apple Pay still asks for the
     `/.well-known/apple-developer-merchantid-domain-association` file (if
     its error message does, it goes in `public/.well-known/`); that Connect
     destination charges use the platform's settings here. Check in test
     mode on real devices over HTTPS: `docs/architecture.md`, "Owner sandbox
     checklist", items 11–13.
6. Repeat steps 2–5 in live mode when you're ready to take real money.
   Live mode uses different keys and a different webhook secret, and the
   publishable key changes with the secret key. Then delete the test-mode
   webhook endpoint, or point it only at a site with its own database:
   previews usually share the live one.

**`charge.refunded` is required in both test and live mode.** Test-mode and
live-mode endpoints are configured separately, so check the event list on
each. An endpoint created before this event was handled must have it added
(Developers → Webhooks → the endpoint → Update details → Select events).
Without it, a refund made in the Stripe dashboard leaves the order `paid`
and its tickets valid.

**Payment exceptions.** Anything about a payment that needs a person is
recorded in `private.payment_exceptions` and listed by
`GET /api/admin/payment-exceptions` (admin; `?status=resolved` for closed
ones): a refund Stripe reports `failed`, `canceled` or `requires_action`
(`urgent` when its order was already voided: the buyer has neither tickets
nor their money), a partial refund, an automatic refund the app couldn't
request, a card dispute (`payment_dispute`: always `urgent`; it resolves
itself if it's won), or a payment whose amount or currency wasn't the order's
(`amount_mismatch`, below: always `urgent`; its payment is refunded
automatically as it opens). Details include the order's total and its
Support Sheltüh amount (`supportCents`), for splitting a refund. Each new one emails an ops alert to `OPS_ALERT_EMAIL` (at most 20 a
day; unset: logged only). Nothing is restored or refunded again because of
an exception: refund again in the Stripe dashboard if needed, then close it
with `POST /api/admin/payment-exceptions/{exceptionId}/resolve {"note": "…"}`.
Resolving a `manual_refund_required` one ends automatic refunds of that
payment: any refund after that is yours to make in Stripe. A refund that later succeeds closes its exception by itself.

**Refunding a paid order.** (Orders paid for delayed payouts are different: no transfer exists until the event has been over for 2 days, so "reverse transfer" and "refund application fee" are not available before that; see "Delayed payouts" below.) Refund it from the Stripe dashboard (Payments →
the payment → Refund). **Only a full refund voids an order's tickets in the
app**: Stripe's "refunded" (the whole charge), or at least `total_cents`
refunded. Any smaller refund, whatever it was for (the tickets only, Support
Sheltüh only, or anything else), leaves the order `paid` and its tickets
valid, and opens a `partial_refund` exception for you
(`20261111000300_refund_no_inference.sql`; the app never guesses a refund's
purpose from its amount). The same holds when the refund reaches the app
before the payment does. There's no admin action to void tickets without a
full refund (below). **A group ticket order is refunded as a whole, like
any other**: there is no refunding "one person of the group" in the app. A
full refund gives back every person of the order (`quantity x admits` of the
tier's `quantity_sold`) and voids all of its tickets; a smaller refund, for
one person's share say, leaves every ticket valid and opens a `partial_refund`
exception for you to settle by hand (the same rule as above). Support Sheltüh is paused by default
(`NEXT_PUBLIC_SUPPORT_SHELTUH`, docs/DEPLOYMENT.md), so new orders have
`support_cents = 0` and a refund of the tickets is simply a full refund. Every Sheltüh payment is a destination charge with an
application fee of `application_fee_cents + support_cents` (the booking fee
plus any Support Sheltüh, which is Sheltüh's alone). Stripe transfers the
**whole** charge (`total_cents`) to the organiser's account (the transfer
object shows `total_cents`), then collects the application fee back from it
(an application fee object of `application_fee_cents + support_cents`). The
organiser's **net** is therefore `total_cents − application_fee_cents −
support_cents` (`organiser_net_cents` below): what they keep, and the most
that's ever theirs to give back. The refund form's two options decide who
pays the buyer back; the app doesn't. Look the order up first (its payment
intent is on the payment's page in Stripe):

```sql
select id, status, total_cents, application_fee_cents, support_cents,
       total_cents - application_fee_cents - support_cents as organiser_net_cents,
       total_cents - support_cents as tickets_refund_cents,
       amount_refunded_cents, stripe_payment_intent_id, created_at
from orders where stripe_payment_intent_id = 'pi_…';
```

- **Full refund** (the whole order, support included): refund the full
  amount and tick **both** "reverse transfer" and "refund application
  fee". The transfer (`total_cents`) is reversed and the application fee
  refunded to the organiser's account, so the organiser gives back their
  net and Sheltüh its booking fee and the support. This is what the app's
  own automatic refunds do. The order becomes `refunded` (tickets void,
  stock back on sale).
- **Support only** (the buyer wants their Support Sheltüh back, tickets
  kept): refund exactly `support_cents` with **neither** box ticked.
  Sheltüh's balance pays it (it collected the support in the application
  fee); the organiser's net is untouched. The order stays `paid` (its
  tickets valid, whatever the amounts) and a `partial_refund` exception
  opens: resolve it with a note.
- **Tickets only** (keep the support): the buyer gets
  `tickets_refund_cents` (`total_cents − support_cents`). Stripe reverses
  the transfer and refunds the application fee *in proportion* to the
  amount refunded when the boxes are ticked, which would give part of the
  support back to the organiser's account too, so split it by hand: refund
  `tickets_refund_cents` with **neither** box ticked (Sheltüh's balance pays
  it), then reverse the transfer by exactly `organiser_net_cents` (Connect →
  Transfers → the transfer → Reverse, partial amount; the transfer shows
  `total_cents`, of which the organiser kept only their net). Net: the
  organiser gives back everything they kept, Sheltüh gives back the booking
  fee (`application_fee_cents`) and keeps the support. Don't also refund the
  application fee: that would send the support to the organiser. Check the
  amounts in test mode first. **The app doesn't void the tickets**: this is
  a partial refund, so the order stays `paid`, its tickets stay valid (they
  still show on the buyer's page and still check in), its stock stays sold,
  `amount_refunded_cents` records `tickets_refund_cents`, and a
  `partial_refund` exception opens (with an ops alert) showing
  `supportCents`. Voiding the tickets is a manual step, and **the app has no
  admin "void tickets" action**. So, by preference:
  1. **Refund the order in full instead** (support included, the full
     refund above), or refund the support too afterwards: Stripe then
     reports the charge refunded, the app voids the order (tickets void,
     stock back on sale, a seated order's seats freed) and closes the
     exception itself. While Support Sheltüh is paused, every new order is
     like this (no support).
  2. If Sheltüh keeps the support, the tickets stay valid in the app:
     resolve the exception with a note saying so (`POST
     /api/admin/payment-exceptions/{exceptionId}/resolve`, e.g. "Tickets
     refunded in Stripe, support kept; tickets still valid in the app"),
     and tell the organiser, who can turn the buyer away at the door.
     Don't change the order in SQL by hand: voiding also has to give the
     stock back and free the seats, which only the refund path does
     consistently. A supported void action is on the backlog
     (docs/architecture.md, "Not built yet").
- **Lost dispute (chargeback)**: Stripe takes the disputed amount (and its
  dispute fee) from Sheltüh's balance, and nothing is automatic (the order
  stays `paid`). To recover the organiser's share, reverse their transfer by
  at most `organiser_net_cents` (`total_cents − application_fee_cents −
  support_cents`): never the whole transfer, since the booking fee and the
  support were collected back as the application fee and were never theirs.

A **full** refund (Stripe's "refunded", or at least `total_cents`) marks the
order `refunded`: its tickets are void (the confirmation page no longer
shows them, and they no longer check in) and they go back on sale. Any
**partial** refund (less than `total_cents`, whatever it was for: the
tickets-only and support-only recipes above included) is only recorded: the
order stays `paid` and its tickets stay valid, the server logs `Order #…
was partly refunded in Stripe … Review it manually.` and a `partial_refund`
payment exception is opened (its details and ops alert include
`supportCents`). Refunding the rest voids the whole order (and closes the
exception). A refund made before the order's payment webhook was processed
(only if that webhook failed and is waiting for Stripe's retry) is held
until the payment arrives and judged by the same rule: in full, the order
becomes `refunded` with no tickets ever issued; in part, the tickets are
issued and the exception opened, exactly as if it had come after. Disputes are emailed to you, never
handled automatically (docs/architecture.md, "Payment checks and alerts"). Partly refunded orders:

```sql
select id, total_cents, application_fee_cents, support_cents, amount_refunded_cents, created_at
from orders where status = 'paid' and amount_refunded_cents > 0;
```

Orders voided by the earlier tickets-only rule (only while
`20261110000200_support_ticket_refund.sql` was the latest definition, before
`20261111000300_refund_no_inference.sql`; nothing is voided this way now):

```sql
select id, total_cents, support_cents, amount_refunded_cents,
       total_cents - amount_refunded_cents as support_kept_cents, created_at
from orders where status = 'refunded' and amount_refunded_cents > 0 and amount_refunded_cents < total_cents;
```

**Payment amount mismatch** (`amount_mismatch` exception, "URGENT: …
Payment amount mismatch" ops alert): Stripe reported a paid session whose
amount or currency isn't the order's total in AUD. The app issues no
tickets, marks the order `failed` (a seated order's held seats are freed;
a general admission order never held stock), records the payment intent on
it, and refunds the payment in full automatically, exactly as for a payment
to a failed order: no amount (the whole charge), "reverse transfer" and
"refund application fee", metadata `reason: amount_mismatch`, idempotency
key `failed-order-refund-<order id>`, so Stripe's redeliveries refund at
most once. A refund call that errors answers 500 and Stripe's redelivery
asks again with the same parameters. The refund's own `charge.refunded`
finds the failed order and changes nothing (it's never held as a refund
"before its payment was recorded"). What's left for a person: check in
Stripe that the refund succeeded (a refund that fails opens its own
`refund_not_completed` exception), work out why the amounts differed (the
session is built from the stored order, so it shouldn't happen: a changed
Stripe setting such as Adaptive Pricing, or a bug), then resolve the
exception with a note. Mismatched orders:

```sql
select o.id, o.status, o.total_cents, o.support_cents, o.stripe_payment_intent_id, o.stripe_refund_id,
       e.status as exception_status, e.details
from private.payment_exceptions e join orders o on o.id = e.order_id
where e.kind = 'amount_mismatch' order by e.created_at desc;
```

An order with no payment intent on the session can't be refunded
automatically: a `manual_refund_required` exception opens beside the
`amount_mismatch` one; refund it in the dashboard (both boxes ticked).

**Testing refunds in test mode.** Buy a ticket with `4242 4242 4242 4242`
and wait for the confirmation page to show the ticket codes. Then:

- Partial: refund part of it in the dashboard (anything less than
  `total_cents`). The order stays `paid`
  (`select status, amount_refunded_cents from orders where id = '<order id>'`)
  and the page still shows the tickets.
- Full: refund the rest (or a fresh order in full). The order becomes
  `refunded`, the page shows no ticket codes, and the ticket type's
  `quantity_sold` goes down by the order's quantity (for a group ticket, quantity x `admits`).
- Tickets only (only with Support Sheltüh switched on in the test
  deployment, `NEXT_PUBLIC_SUPPORT_SHELTUH=1`): buy with Support Sheltüh
  (e.g. A$5), then follow the tickets-only recipe above. Check in Stripe
  that the transfer object shows the order's `total_cents`, the application
  fee object `application_fee_cents + support_cents`, and after the partial
  reversal the organiser's account is back to zero for this payment while
  Sheltüh's balance is up by `support_cents`. In the app the order stays
  `paid` with `amount_refunded_cents = total_cents − support_cents`, the
  page still shows the ticket codes, and a `partial_refund` exception is
  open. Refund the support too: the order becomes `refunded`, the page shows
  no ticket codes, and the exception is resolved automatically.
- With the Stripe CLI forwarding to a local server, `stripe trigger
  charge.refunded` sends a refund for a payment the app doesn't know: it's
  acknowledged (200) and logged as having no order, and nothing changes.
- Stripe → Developers → Webhooks → the endpoint shows each delivery and our
  response; "Resend" redelivers one, which changes nothing the second time.

**Orders that can't be fulfilled are refunded automatically.** This covers
two buyers paying for the last ticket within seconds of each other (the
database guarantees only one gets it), or an admin unpublishing an event
while a buyer is still on the payment page. The buyer is refunded in
full: their payment, Sheltüh's fee and the organiser's share. The order is
marked `refunded` once Stripe confirms the refund succeeded; a pending
refund is settled by the `refund.updated` webhook. If the refund call itself
fails, Stripe's webhook retries try again. A refund Stripe reports as failed
leaves the order `oversold_refund_required` for you to handle from the
Stripe dashboard. To check for any that are stuck, run this in the Supabase
SQL editor:

```sql
select id, buyer_email, total_cents, stripe_payment_intent_id, created_at
from orders where status = 'oversold_refund_required';
```

Once you've refunded one of these by hand in the Stripe dashboard, mark it
refunded yourself: a dashboard refund can't be matched to the automatic one
(`charge.refunded` only changes `paid` orders), and these orders never took
any tickets, so nothing else needs undoing:

```sql
update orders set status = 'refunded'
where id = '<order id>' and status = 'oversold_refund_required';
```

### Delayed payouts (organisers paid 2 days after the event)

Optional, switched by `DELAYED_PAYOUTS=1` in Vercel (server-only; docs/DEPLOYMENT.md, Stripe step 7; design in docs/architecture.md, "Delayed payouts"). With it, a new paid checkout is a plain charge on the platform's Stripe account, and the job `GET /api/cron/payouts` (daily, 21:30 UTC) sends each organiser their share as a Stripe **transfer** once their event ended 48 hours ago. Orders made before the switch, or while it is off, are paid out with the payment, as before.

**1. Set the platform's Stripe payouts to manual, before turning the switch on.** The platform's money is Stripe balance until it is transferred. With Stripe's default automatic payouts, Stripe pays the platform's whole available balance, the organisers' unsent shares included, to Sheltüh's bank account every day, and a transfer would then fail with `balance_insufficient` (or worse, succeed from a balance the owner has since spent). So, in **test mode first, then live** (they are separate): Stripe dashboard → Settings → Business → Payouts → **Payout schedule → Manual** (the Dashboard path may be worded differently: it is the platform's own payout schedule, not a connected account's). Then pay out Sheltüh's own money by hand: Balances → Pay out, taking only what Sheltüh has earned.

- **What is the organisers' money?** `GET /api/admin/transfers` → `owedToOrganisersCents`: the shares of paid delayed orders not sent yet. Keep at least that much in the platform's Stripe balance, and pay out only the rest. (Charges on a new account can take a few days to become available; a transfer made with `source_transaction` can be sent before then, which is why the job uses it.)
- Check it took effect: Settings → Business → Payouts shows "Manual".
- Don't turn it on for live until the test-mode run in docs/DEPLOYMENT.md has passed.

**2. Watch the queue.** `GET /api/admin/transfers` (counts per status, `owedToOrganisersCents`, the last run) and the ops alert emails: `transfer_failed` (a payout couldn't be sent: top up the balance if it says `balance_insufficient`, or look at the organiser's Stripe account, then retry from the queue) and `transfer_reversal_required` (below). `select * from private.cron_runs where name = 'payouts';` shows when the job last finished. If a run was missed (`CRON_SECRET` unset, the deployment down), the next one catches up: due transfers stay due.

**3. Paying one organiser by hand.** Always in this order, so the organiser is never paid twice:

1. **`cancel` the transfer in the queue first**, so the job can never send it as well. Before it cancels, the app asks Stripe whether a transfer already exists for the order (a request that timed out, or a worker that died, may have been accepted by Stripe): if one does for the organiser's share, it is recorded as **sent** instead and nothing is cancelled (the organiser has been paid: stop here). If Stripe has a transfer that is not the share, or can't be asked, the cancel is refused (409 `transfer_exists_in_stripe`, 503 `transfer_stripe_unavailable`) and you look in Stripe yourself.
2. **Confirm in Stripe that there is no transfer for the order**: Connect → Transfers, search the transfer group (the order's id, `GET /api/admin/transfers` gives its short reference) and the organiser's account. A transfer that was reversed in full doesn't count.
3. **Only then pay them by hand** in the Stripe dashboard (Connect → Transfers → New transfer, the amount in `GET /api/admin/transfers`, with the order's id as the transfer group).

Never pay by hand first and cancel afterwards: a transfer the job had already started could still land. If one does reach Stripe after a cancel, the row stays `cancelled` but records the transfer, and a `transfer_reversal_required` exception (details `reason: transfer_after_cancel`, urgent, with an ops alert) asks you to reverse it, or the hand payment, so the organiser keeps one payment.

**3b. A full refund while a payout's outcome was unknown.** If an order is refunded in full while its transfer may already exist in Stripe (the app asked Stripe to make it and lost the answer, or its worker died), the app does **not** cancel the payout: the organiser may hold the money. The row is `held` (`last_error` "Refunded; may already be sent (check Stripe)") and an urgent `transfer_reversal_required` exception (details `reason: refunded_outcome_unknown`) and an ops alert ask you to check Stripe. To close it: **`cancel` the held transfer in the queue** (`/admin/payouts`). The app asks Stripe for a transfer for the order first. If Stripe has it, the transfer is recorded as **sent** and the same exception now says `refunded_after_transfer`: reverse the transfer as in step 4 below, then resolve it. If Stripe has none, the transfer is cancelled and the exception resolves itself (nothing was sent, so nothing is owed either way). If Stripe can't be asked (503) or has a transfer that isn't the share (409), look in Stripe yourself (Connect, Transfers, the order's transfer group) before doing anything else. Don't `release` or `retry` such a row: the order is refunded, so the app refuses.

**4. Reversing a transfer after a late refund.** An order refunded **after** its transfer was sent leaves the organiser holding money the buyer was refunded (the platform's balance paid the refund). Stripe does not take it back by itself: the app opens a `transfer_reversal_required` payment exception (urgent) and emails the ops address. To close it:

1. `GET /api/admin/payment-exceptions` → the exception (order reference, `transferAmountCents`). Find the order's payment in the Stripe dashboard (Payments, by the refund) and its **transfer** (Connect → Transfers; the payment's page lists the related transfer, or search the transfer group = the order id).
2. Open the transfer → **Reverse transfer**. The amount is the exception's `transferAmountCents` for a full refund. For a **partial** refund, reverse only what you and the organiser agree is theirs to return (no amount is inferred: the exception only says the refund happened). If the organiser's Stripe balance can't cover the reversal, Stripe says so: sort it out with them directly and note it.
3. Resolve the exception: `POST /api/admin/payment-exceptions/{exceptionId}/resolve {"note": "Reversed tr_… on <date>"}`.

The same applies to a **dispute** lost after the transfer: the platform bears the loss (these accounts' losses are the platform's), so reverse the transfer if you want the organiser to bear it, by the same steps. The transfer's row stays `sent` in the app either way. From the API, a reversal is `stripe.transfers.createReversal(transferId, {amount})`, but there is no button in the app for it: it is a deliberate owner action.

**5. Before the transfer.** A refund of a delayed order that has not been transferred yet (whether made in the dashboard or by the app) simply comes out of the platform's balance; Don't tick "reverse transfer" or "refund application fee": there is nothing to reverse. What happens to the organiser's share:

- **Full refund:** no transfer is made (one already waiting in the queue is cancelled; if its outcome is unknown, see 3b).
- **Partial refund: the app never pays the organiser for that order**, however small the refund, so you pay what's still theirs by hand. `release` and `retry` don't work once anything has been refunded (409 `transfer_not_payable`), and no amount is suggested: work it out with the organiser. The `partial_refund` exception is your reminder, so leave it open until this is done:
  1. Wait until the payout would have been due (2 days after the event ends), then look for the order in the queue (`/admin/payouts`).
     - **It's there, held** (refunded after the job first picked it up): `cancel` it. The app asks Stripe first. If it finds the transfer was made after all, the row becomes **sent**: the organiser has been paid, so don't pay again, and go to step 4 instead.
     - **It isn't there** (refunded before the job picked it up): there's nothing to cancel, and the job won't add it.
  2. Pay the organiser's part as in "Paying one organiser by hand" above, steps 2 and 3, using the amount you worked out.
  3. Resolve the exception with a note of the amount and the transfer.

  The app doesn't record a payment made by hand. For an order that was never in the queue, the organiser's Payouts page keeps showing its whole share as waiting, and `owedToOrganisersCents` keeps counting it. After a `cancel`, neither shows it.

**6. What the organiser's bank sees.** Stripe pays an organiser's bank on their own payout schedule after a transfer lands, usually 1 to 3 business days; the dashboard copy says so.

## 3. Ticket emails

After every paid or free order, the buyer gets an email with their ticket
codes and a link back to the order. It's sent over SMTP from your existing
Google Workspace, so there's no new vendor:

1. Sign in to the mailbox you want to send from (e.g. `support@`). Turn on
   2-Step Verification if it isn't already, then create an app password at
   myaccount.google.com → Security → App passwords.
2. Set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER` (the mailbox
   address), `SMTP_PASS` (the app password) and `EMAIL_FROM`, as in
   `.env.example`. Google already sends for your domain under the existing
   SPF record, so no DNS change is needed.

Workspace allows about 2,000 messages a day, which is plenty for launch (it's
shared with free-ticket confirmation emails, which are capped at 60 an hour
and 400 a day so most of it stays for ticket emails). If SMTP isn't set, paid
orders still work and tickets still show on the confirmation page; each
ticket email is retried on the schedule below and then shows as failed. But
guests can't book free tickets without SMTP: the confirmation link can't be
sent, so every guest free booking is refused with a 503 ("We couldn't send
the confirmation email just now"). Members booking with their own verified
email still get theirs.

**Retries.** Every ticket email goes through an outbox: it's tried straight
after the order is paid, and if that fails, again by whatever calls
`GET /api/cron/email-outbox` (1 min, 5 min, 30 min, 2 h and 6 h after each
failure, ±20%; after the 6th it's marked failed and waits for an admin
resend). Those delays are the *earliest* a retry can run. It actually runs on
the next call of the cron route, so how often something calls it decides how
soon a buyer gets their tickets after a failed send:

| Runner | 2nd attempt | 3rd attempt | 6th (last) attempt |
| --- | --- | --- | --- |
| every 5 minutes (Supabase Cron on Hobby, or Vercel Cron on Pro) | within about 6 min | within about 17 min | 7 to 11 hours after the first failure |
| daily Vercel Cron only (Hobby, nothing else set up) | up to about 24 hours | at the next day's run | 4 to 5 days later |

Set it up once:

1. Generate a secret (`openssl rand -hex 32`) and add it to Vercel as
   `CRON_SECRET` (Production), then redeploy. Without it the cron route
   refuses every request and nothing is retried.
2. `vercel.json` schedules `GET /api/cron/email-outbox` once a day
   (21:00 UTC, 8 am in Melbourne in summer and 7 am in winter, so the
   day-before event reminders arrive in the morning), because the project is on the
   Hobby plan, which refuses deployments with more frequent crons. Vercel
   sends the secret as a bearer token. Keep it: it's the backstop.
3. **On Hobby, add the 5-minute runner in Supabase** (below). **On Pro**,
   use Vercel instead (see "Switching to Vercel Pro").
4. Check it: as an admin, `GET /api/admin/emails/health` (counts only, see
   below), and Vercel → Project → Settings → Cron Jobs for the daily run.

#### The 5-minute runner on Hobby (Supabase Cron + pg_net)

Supabase Cron (`pg_cron`) calls the route every 5 minutes through `pg_net`,
with the secret kept in Supabase Vault. Nothing in the migrations schedules
this: it only exists once you run the steps below, and you can pause or
remove it at any time.

> **Check in the Supabase docs at setup:** the exact signatures of
> `vault.create_secret`, `vault.update_secret`, `vault.decrypted_secrets`,
> `net.http_get` (its `timeout_milliseconds` parameter) and
> `net._http_response`, and `cron.alter_job`. They're written here as
> Supabase documents them at the time of writing, but nothing in this repo
> (or its dependencies) can confirm them.

1. **Enable the extensions:** Database → Extensions → `pg_net` on (Cron
   should already be on for the retention jobs; if not, Integrations →
   **Cron**).
2. **Check `pg_net` is closed to clients** before anything is queued
   through it (its request queue briefly holds the bearer token):

   ```sql
   -- Neither client role may read pg_net's request queue or its responses (expect every can_read false):
   select r.rolname, t.tbl, has_table_privilege(r.rolname, t.tbl, 'select') as can_read
     from (values ('anon'), ('authenticated')) r(rolname),
          (values ('net.http_request_queue'), ('net._http_response')) t(tbl);
   -- Nor use the schema at all (expect both false):
   select r.rolname, has_schema_privilege(r.rolname, 'net', 'usage') as can_use
     from (values ('anon'), ('authenticated')) r(rolname);
   ```

   Then Project Settings → **Data API** → *Exposed schemas*: only `public`
   (and Supabase's `graphql_public`), never `net`, `vault` or `cron`. If any
   check fails, stop and close it before step 3 (check the Supabase docs for
   pg_net's grants at setup; for example `revoke usage on schema net from
   anon, authenticated;` and `revoke all on all tables in schema net from
   anon, authenticated;`), then run the checks again. Run them again after
   any Supabase upgrade of `pg_net`.
3. **Store the secret and the URL in Vault.** Prefer the dashboard
   (Integrations → **Vault** → Add new secret), so the value never appears
   in an SQL statement: name `sheltuh_cron_secret`, value the same string as
   Vercel's `CRON_SECRET`; and `sheltuh_email_outbox_url`, value
   `https://YOUR-PRODUCTION-DOMAIN/api/cron/email-outbox` (the production
   domain, never a preview URL: previews are behind Vercel's login). The SQL
   equivalent, if you must (the value then sits in the SQL editor's
   history, so clear that snippet afterwards):

   ```sql
   -- Check in the Supabase docs at setup: vault.create_secret(secret, name, description).
   select vault.create_secret('PASTE-CRON-SECRET', 'sheltuh_cron_secret', 'Bearer for /api/cron/email-outbox');
   select vault.create_secret('https://YOUR-PRODUCTION-DOMAIN/api/cron/email-outbox', 'sheltuh_email_outbox_url',
                              'Email outbox cron route');
   ```

4. **Schedule the job** (SQL editor). The command reads both values from
   Vault each time it runs, so the job's stored text holds no secret:

   ```sql
   -- Check in the Supabase docs at setup: net.http_get(url, params, headers, timeout_milliseconds).
   select cron.schedule(
     'email-outbox-retry',
     '*/5 * * * *',
     $$
     select net.http_get(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'sheltuh_email_outbox_url'),
       headers := jsonb_build_object(
         'Authorization',
         'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'sheltuh_cron_secret')
       ),
       timeout_milliseconds := 60000
     );
     $$
   );
   ```

   It's a `GET`, like Vercel's own call: the route has no `POST`. The
   60-second timeout matches the route's `maxDuration`; a run stops taking
   new emails after 30 seconds.

5. **Check it's working**, after 5 to 10 minutes:

   ```sql
   -- The job ran (this only shows the request was queued, not its answer):
   select j.jobname, d.status, d.start_time from cron.job_run_details d join cron.job j using (jobid)
    where j.jobname = 'email-outbox-retry' order by d.start_time desc limit 5;
   -- The route's answer (pg_net keeps these for a few hours; check the table name at setup):
   select status_code, timed_out, error_msg, created from net._http_response order by created desc limit 5;
   ```

   `200` with `{"claimed":…}` is right. `401` means the Vault secret doesn't
   match Vercel's `CRON_SECRET`. Then `GET /api/admin/emails/health` as an
   admin: `lastCronRun.finishedAt` should never be more than about 10 minutes
   old, and `totals.overdue` should be 0.

6. **Pause, resume or remove:**

   ```sql
   -- Pause / resume (check cron.alter_job's parameters at setup):
   select cron.alter_job((select jobid from cron.job where jobname = 'email-outbox-retry'), active := false);
   select cron.alter_job((select jobid from cron.job where jobname = 'email-outbox-retry'), active := true);
   -- Remove for good (and then, if nothing else uses them, delete the two Vault secrets in the dashboard):
   select cron.unschedule('email-outbox-retry');
   ```

**Security.**

- The secret lives in Vault (encrypted at rest) and in Vercel's environment,
  nowhere else: not in the job's text, not in a migration, not in the repo.
  Creating it through the dashboard keeps it out of SQL history. While a
  request is queued, `pg_net` holds its headers (the bearer token included)
  in its own request queue table (`net.http_request_queue`) for a moment;
  like Vault, that's readable only by the database's privileged roles, never
  by the Data API, as long as step 2's checks pass.
- The route only sends emails that are already due and returns counts. A
  leaked secret lets someone call it more often, which at worst sends due
  emails sooner; it can't read data or send anything new. Rotate it anyway
  if you suspect a leak.
- **Rotation:** generate a new value; set it as `CRON_SECRET` in Vercel and
  redeploy; then update Vault straight away (dashboard, or
  `select vault.update_secret((select id from vault.secrets where name = 'sheltuh_cron_secret'), 'NEW-VALUE');`,
  checking the signature at setup). Calls between the two steps get a `401`
  and simply retry 5 minutes later; nothing is lost.
- **Two runs at once** (the 5-minute job and the daily Vercel run, or a run
  that overlaps the next) are safe: each email is leased to one run at a
  time (`for update skip locked`, a 2-minute lease), so it's never sent
  twice by two runs. Delivery is still at-least-once: a run killed between
  the mail server accepting an email and recording it sends that one again
  once its lease expires.

#### Switching to Vercel Pro

**Upgrading the Vercel plan does not change the schedule by itself.** Cron
schedules come from `vercel.json`, which stays Hobby-compatible (daily) until
you edit it and redeploy:

1. Edit `vercel.json` (the email run refreshes Trending every time it runs; the payouts job can run hourly so a retry doesn't wait a day):

   ```json
   {
     "$schema": "https://openapi.vercel.sh/vercel.json",
     "regions": ["syd1"],
     "crons": [
       { "path": "/api/cron/email-outbox", "schedule": "*/5 * * * *" },
       { "path": "/api/cron/payouts", "schedule": "30 * * * *" },
       { "path": "/api/cron/checkout-expiry", "schedule": "*/2 * * * *" }
     ]
   }
   ```

   (`vercel.json` already schedules `/api/cron/checkout-expiry` every 2
   minutes, which is what needs Pro: keep it, and `regions`, when you edit.)

2. Commit, deploy, and check Vercel → Project → Settings → Cron Jobs shows
   every 5 minutes.
3. Then remove the Supabase job (`select cron.unschedule('email-outbox-retry');`)
   and its two Vault secrets, and the `refresh-trending` job if you made one.
   Running both for a while is harmless (see "Two runs at once").

#### Is it working? (`GET /api/admin/emails/health`)

Admins only; counts and times, never an address or an order. Per kind
(`ticket_email`, `waitlist_available`, `organiser_new_events`, `ops_alert`)
and in total: `due`, `overdue` (due for more than 15 minutes, or leased by a
run that died that long ago: no run has picked it up), `oldestOverdueSeconds`,
`waiting` (a retry scheduled for later), `sending`, `expiredLeases`, `failed`
(the dead letters, to resend from `/admin/emails`) and `failedLast7Days`;
plus `lastCronRun` (when the cron route last finished a run, from any
scheduler, and its counts) and `cronSecretConfigured`. With only the daily
Vercel run, every pending retry shows as overdue until that day's run: that's
the gap the 5-minute runner closes. From SQL:

```sql
select * from private.email_outbox_health('15 minutes');
select * from private.cron_runs;
```

**Trending.** The email outbox's run (`GET /api/cron/email-outbox`, daily at
21:00 UTC on Hobby: 8:00 am AEDT, 7:00 am AEST) also rebuilds the home page's Trending list after it has
sent its emails (`private.refresh_trending()`, docs/architecture.md,
"Trending"), with the same `CRON_SECRET`. (It used to be its own Vercel cron,
`GET /api/cron/trending`; the payouts job took that slot because Hobby allows
two crons. The route still works when called, with the secret.) Daily is a
Hobby-plan limit, not a design choice: on Pro the 5-minute email run
refreshes it every 5 minutes, or add `/api/cron/trending` as a third cron at
`*/15 * * * *`. A 5-minute Supabase runner for the email route (above) also
refreshes it every 5 minutes. You can also refresh
more often from Supabase Cron instead (the function needs no secret: it only
reads and rewrites the snapshot):

```sql
select cron.schedule('refresh-trending', '*/15 * * * *', $$select private.refresh_trending()$$);
```

It's safe to run by hand at any time and returns `eligible` and `ranked`
counts. Until it has run once, Trending is empty and the home page hides the
section. To curate (boost or exclude an event), use
`PUT /api/admin/events/{id}/curation` rather than SQL, so the change is logged.

Failed emails are listed at `/admin/emails`, by order reference and masked
address, with a **Resend now** button. Delivery is at-least-once, so a buyer
can occasionally get the same email twice. From SQL:

```sql
select j.id, j.status, j.attempts, j.last_error, j.next_attempt_at, o.event_title
from private.email_outbox j join orders o on o.id = j.order_id
where j.status in ('failed', 'pending') order by j.created_at desc;
```

## 4. Vercel

1. Import the GitHub repo into Vercel. It detects Next.js with no extra
   config.
2. Settings → Environment Variables: add everything in `.env.example`
   **except** `SUPABASE_SECRET_KEY` and `STRIPE_DOMAINS_KEY` (local scripts
   only). Set `NEXT_PUBLIC_SITE_URL` to the
   production domain. `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` goes in each
   environment with the matching secret key: Production the live pair
   (`pk_live_…` with `sk_live_…`), Preview the test pair (`pk_test_…` with
   `sk_test_…`).
3. Settings → Functions → Region: **Sydney (syd1)**, next to the database.
   `vercel.json` pins it (`"regions": ["syd1"]`); check the dashboard shows
   the same after the first deploy. Also check **Fluid compute** is on
   (Settings → Functions): an instance then serves many requests at once
   and shares its 5 database connections between them.
4. Point the domain at it. The site is `https://sheltuh.com.au`; it's
   also the value for `NEXT_PUBLIC_SITE_URL` and Supabase's Site URL (§1).

`SUPABASE_CLIP_STORAGE_KEY` and `SUPABASE_ADMIN_INVITE_KEY` are full
Supabase secret keys: **Production only** (§1, "Event clips" and "Account
invites").

`NEXT_PUBLIC_*` values are baked in at build time, so redeploy after
changing them. `NEXT_PUBLIC_AUTH_PROVIDERS` (Google and Apple sign-in) goes in
**Production only**, once the providers are set up (§1, "Sign in with Google
and Apple").

## 5. Smoke test (test mode)

1. Sign up, then verify with the emailed code.
2. Apply as an organiser. As admin, approve the application at
   `/admin/organisers`.
3. As the organiser, set up payouts at `/dashboard/payouts`. Stripe's test
   onboarding accepts dummy details.
4. Create an event with a free ticket and a paid ticket, and submit it.
   Approve it at `/admin/events`.
5. Signed out, open the event:
   - Get the free ticket (it asks for an email). Signed out, a "confirm your
     free tickets" email arrives; open its link, press Confirm, and the
     tickets are issued and the ticket email arrives. Signed in with the
     same email, the tickets are issued straight away.
   - Buy the paid ticket with card `4242 4242 4242 4242` in the payment
     form on `/checkout/pay`. The confirmation page shows ticket codes once
     Stripe's webhook arrives, usually within seconds. The fuller test-mode
     run (declines, 3D Secure, duplicate webhooks, sold out, seat expiry) is
     the "Owner sandbox checklist (embedded checkout)" in
     `docs/architecture.md`.
6. In Stripe, check that the payment shows the application fee, with the
   rest transferred to the organiser's connected account.

## Costs

At pre-launch volume, check current pricing, but roughly:

- **Supabase Free** is fine for building and testing. It pauses a project
  after about a week without traffic, so move to Pro (~US$25/mo) once real
  organisers depend on it.
- **Vercel Hobby** is free but not for commercial use. Selling tickets means
  Pro (~US$20/mo).
- **Stripe** charges per transaction and per Connect payout. There's no
  monthly fee at this scale.
