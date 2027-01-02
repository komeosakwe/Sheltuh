[Architecture index](README.md)

## Account invites

(For a link an admin forwards to an organiser without an email address or
details, see "Organiser links" below.)

Admins invite people who asked to join, as an organiser or as a member
(owner decisions, 25 Oct 2026; `supabase/migrations/20261108000000_account_invites.sql`,
`lib/server/handlers/invites.ts`, `lib/server/auth-admin.ts`,
`lib/server/invite-email.ts`, `lib/api/invites.ts` and the invite functions in
`lib/api/admin.ts`). The pages: `/admin/invites` (`components/admin/InvitesAdmin.tsx`:
`InviteForm.tsx` to invite someone, `InviteQueue.tsx` to list, resend and
revoke by status) and `/invite`, where the emailed link lands
(`components/invites/*`: `InviteFlow.tsx` reads the invite and picks the
step, `InviteCreateAccount.tsx` is "Create account" with a password,
`InviteJoin.tsx` the accept step, `invite-problems.ts` the error copy).

- **Creating** (`POST /admin/invites {kind, email, consent: true, organiser?}`,
  admin only). `consent` must be true: the admin confirms the person asked to
  be invited (Spam Act 2003). There are no automatic reminders of an invite:
  an invite email goes out only when an admin creates or resends an invite.
  (The automatic reminders to ticket holders, "Event reminders", are a
  different thing: service information about tickets someone bought.) An organiser invite
  carries the organiser, with the application's fields and rules (the same
  parser as `POST /organisers/apply`, so the bio is required; errors are
  `fieldErrors["organiser.<field>"]`); a member invite carries nothing else.
  One pending invite per address, ignoring case (409); an organiser invite for
  an address whose account already has an organiser is a 409 (only admins
  learn that). The invite is saved first, then emailed through our own SMTP
  (`deps.sendEmail`), in the request: a failed send is recorded
  (`lastSendFailedAt`) and answered `emailSent: false`, and the admin resends.
  Nothing about the address goes to Supabase at this point.
- **The link** is `/invite#token=…` (32 random bytes, base64url, in the
  fragment, so it isn't in server logs or Referers; only its SHA-256 is
  stored) and works for 14 days. A resend (`…/resend`, a pending or expired
  invite) emails a new link, so the old one is a 404, and restarts the 14
  days; revoking (`…/revoke`, a pending invite) stops it at once. One
  conditional update, so a revoke and an acceptance can't both succeed.
- **An invite lives only as long as its inviter is an admin.** Once the
  admin who sent it is demoted (`promote-admin --revoke`) or deleted, the
  invite counts as revoked (`private.account_invite_inviter_is_admin`):
  `view` answers 410 `revoked` and `GET /invites/me` shows nothing (both
  read-only), and the link step, acceptance and a resend (by any admin)
  mark it revoked (`revoked_by` null) and refuse it (410, or 409 for the
  resend). The admin list still shows it as pending until one of those
  touches it.
- **Opening it changes nothing.** `POST /invites/view {token}` is a read
  (kind, masked address, organiser name, expiry, `account`, whether password
  setup is available), so a mail scanner following the link is harmless.
  `account` is `existing` (a confirmed account: sign in), `unconfirmed`
  (only an account that was never confirmed, perhaps registered by someone
  else: "Create account" replaces it, or reuses an earlier press's, and
  without password setup, or if that fails, the page sends them to the
  password reset, never the ordinary sign-up) or `new`. 410 with `code` `expired`, `revoked` or `used`.
- **"Create account": a sign-up token minted just in time.** We never use
  Supabase's own invites (`inviteUserByEmail`, the dashboard's "Invite user"
  and its template): auth-js doesn't support PKCE for them, and their link
  goes to Supabase's verify endpoint, which nothing in this app picks up (the
  browser client is `flowType: "pkce"`, `detectSessionInUrl: false`). Instead
  `POST /invites/account-link {token}` asks Supabase Auth's admin
  `generate_link` (type `invite`, no `data`) for the invite's address at that
  moment, which sends no email, and returns only its `hashed_token`; the
  browser verifies it (`verifyOtp({token_hash, type: "invite"})`), sets a
  password (the sign-up rules) and signs out other sessions. No Supabase
  account exists until the person acts. Revoking the invite stops new
  tokens, but one already handed out can still be verified: it finishes an
  ordinary account, nothing more, since acceptance refuses a revoked invite.
  An address with a confirmed account is a 409 `code: "has_account"` (they
  sign in instead).
  **An unconfirmed account someone registered with the address is deleted
  first.** Supabase's `generate_link` reuses an unconfirmed account as it
  is, and verifying the token confirms it while keeping its password (it
  only generates one when there's none), so someone who registered the
  invitee's address first could sign in to the confirmed account and
  accept. So, before minting, each account with the address is re-read just
  before it's deleted through the admin API (`DELETE
  /auth/v1/admin/users/{id}`): a confirmed one is never deleted (409
  `has_account`), and an unconfirmed one that has signed in is left alone
  (503); one that was never confirmed and never signed in can't have been
  used. A **fresh invite account** is kept: never confirmed or signed in, no
  password, `invited_at` set (by `generate_link`), and no identity but
  `email` (no Google or Apple). That's what an earlier press made, perhaps
  one still in progress in another tab or device, and `generate_link`
  reuses it, so two presses never delete each other's account (or one the
  other has just verified). Then `generate_link` mints for that account or
  a new passwordless one, and the server checks the account is the
  address's only one and a fresh invite account; if the address was
  registered again in between (Supabase would reuse that account), the
  token is withheld (503). A failed deletion mints nothing (503). Each
  press mints a new token for the same account; if Supabase keeps only the
  newest (unverified, below), in two tabs the one pressed last finishes and
  the other's verify fails, and pressing again there works.
  At most 10 tokens per link and 20 requests an hour per client
  (`take_client_rate_limit`, bucket `invite_account_links`; fails open,
  logged, without a client IP or `STRIPE_WEBHOOK_SECRET`, like checkout's),
  429 beyond. Only a request whose token matches an invite takes the
  client's hit (one indexed lookup first), so made-up tokens from a shared
  address can't use up real invitees' allowance.
- **Accepting** (`GET /invites/me`, then `POST /invites/accept {inviteId}`):
  a signed-in caller whose **verified** email equals the invite's, ignoring
  case (anyone else: 404, revealing nothing). Because only the verified email
  counts, a password set from the invite, Google or Apple sign-in, an existing
  account, or the ordinary sign-up all accept the same way. An organiser
  invite creates the organiser, **approved** (reviewed by the inviting admin),
  owned by the caller, and logs `invite_accepted` on its log, in one step
  (`accept_account_invite`); being approved from the start, it queues no
  "organiser to review" email. One organiser per account: one that already
  has one (any status, or an application committed at the same moment) gets a
  409 and nothing is written. Idempotent for the same account.
- **The key.** `SUPABASE_ADMIN_INVITE_KEY` (server-only, Production only),
  read only by `lib/server/auth-admin.ts`, which sends it to Supabase Auth
  and nowhere else (redirects refused; in production only to an https
  project URL, or there's no client) and never puts it, the address or a
  token in an error or log. Without it, creating and resending are a 503 (nothing written),
  `account-link` is a 503 `code: "unavailable"` and `view` says
  `passwordSetup: false`, so the page sends the person to the ordinary
  sign-up (`/signup?next=/invite`), or to the password reset
  (`/forgot-password`) when `account` is `unconfirmed`, and acceptance still
  works. A Supabase failure is the same 503.
- **Allowances.** 20 invites (created or resent) per admin an hour and 100 a
  day platform-wide (the Workspace SMTP quota is shared), taken only when the
  invite is written; a resend no sooner than a minute after the last send.
  429 beyond.
- **Privacy and retention.** Admins see the address as typed; the invitee's
  page shows it masked. Neither the address nor the token is ever logged.
  Invites are deleted 90 days after they were accepted, revoked or expired.
  The Privacy Policy should say admins can set up an invite for someone who
  asks, what it holds and for how long.

### Accepted risks (account invites)

- **Whoever holds the link can set up the account.** Inherent to emailed
  links; bounded by the 14 days, the one address it's for, the per-link cap
  and revoking.
- **Apple's Hide My Email** addresses never match the invite: the person uses
  the invited address (password or Google), or the admin invites again.
- **Abandoned setups** leave unconfirmed Supabase accounts behind (cleaned up
  by hand in Authentication → Users, or reused by the next "Create account"
  for that address).
- **"Confirm email" must stay on** (`supabase-setup.md`). Acceptance trusts
  only a verified email; with confirmation off, anyone could sign up with an
  invited address, be "verified" at once, and accept.
- **The key is a full Supabase secret key** (Supabase can't scope them), used
  from a public, token-gated route. `DATABASE_URL` already gives
  database-owner access, `auth.users` included; this one is separately
  revocable.
- **An account someone pre-registered with the invitee's address** but never
  confirmed: "Create account" deletes it first (above), so the token is
  always for a new, passwordless account. What remains: the fallbacks.
  Without the key, or when the deletion fails, the page sends an
  `unconfirmed` address to the password reset, which confirms the email and
  replaces the password, but between verifying the reset code and saving
  the new password the pre-registered password still works, so its holder
  could sign in in that window (setting the password signs out other
  sessions). Google or Apple sign-in clears the password when Supabase
  links an unconfirmed account.
- **Admin typos** in an organiser's details: revoke before acceptance, or SQL
  after (organisers can't change their name, contact email or categories, and
  there's no admin edit tool).
- **Unverified Supabase behaviour** (not in `node_modules`; smoke-test on the
  test project, `supabase-setup.md`): the admin API accepting an `sb_secret_`
  key as Bearer; `generate_link` type `invite` answering 422 `email_exists`
  for a confirmed user, reusing an unconfirmed one and sending nothing, and
  returning the user's `id` at the top level; the admin `DELETE
  /admin/users/{id}` hard-deleting (404 when gone) and freeing the address;
  `verifyOtp` type `invite` confirming the email and returning a session; the
  `hashed_token` format (validated loosely); whether `auth.users` emails are
  lower-cased (compared with `lower()` on both sides); `generate_link`
  setting `invited_at` on the account it mints for (new or reused), giving a
  new one an `auth.identities` row with provider `email` and nothing else,
  and a newer token replacing an earlier one for the same account; and, for
  the password-reset fallback (no key, or setup failed, with an
  `unconfirmed` account), `/recover` sending a reset code to an unconfirmed
  user and verifying that code confirming the email. The "has an account"
  checks scan `auth.users`; fine at current scale.

### Organiser links

An admin sends an organiser a link that makes them an approved organiser,
with no email or details to fill in (owner request and decision, 27 Oct
2026: "forward a link to organisers without having to fill in details";
one link per organiser; `supabase/migrations/20261111000500_organiser_invite_links.sql`,
`lib/server/handlers/organiser-links.ts`, `components/admin/OrganiserLinksAdmin.tsx`,
`components/organisers/OrganiserJoinFlow.tsx`). Separate from the emailed
invites above: their table and every step are keyed on the invited address,
and a link has none.

- **Creating** (`/admin/invites`, "Organiser links": Create organiser link;
  `POST /admin/organiser-links`, admin only, no body). The link is
  `${NEXT_PUBLIC_SITE_URL}/organisers/join#token=…`: 32 random bytes
  (base64url, 43 characters) in the fragment, so it's never in a server log
  or a Referer; only its SHA-256 is stored, so the URL is shown once, in the
  create response, with Copy and (where the device has a share sheet:
  `navigator.share`) Share, for WhatsApp, Messages or email. Nothing is
  emailed. 20 links per admin an hour and 50 a day platform-wide (each one
  can make an approved organiser), taken only when a link is written.
- **One link, one organiser**: it works once, for 7 days, and an admin can
  cancel it until it's used (one conditional update, so a cancel and a join
  can't both succeed). The admin list shows every link, newest first: when
  it was made and by whom, until when it works, the organiser it made and
  when, or when it was cancelled. As with invites, **a link lives only as
  long as its creator is an admin**: once they're demoted or deleted, the
  link reads as unavailable and a join marks it cancelled.
- **Opening it changes nothing.** `/organisers/join` reads the token from the
  fragment, takes it out of the address bar, and asks
  `POST /organiser-links/view {token}` (read-only) whether it can be used. A
  link that can't (malformed, unknown, used, expired or cancelled) gets one
  answer, a 404 "This link has expired or was already used — ask Sheltüh for
  a new one.", so its holder learns nothing about its history.
- **Signing up or in is the ordinary flow**: Create account (`/signup`) or
  Sign in (`/login`), with any address, confirmed with the usual code (or
  Google / Apple), and `?next=/organisers/join` brings them back. `next`
  carries no token: the page keeps it in this tab's `sessionStorage` for the
  round trip (never a cookie, query string or `localStorage`) and forgets it
  once it's used or turns out unusable. So it needs **no
  `SUPABASE_ADMIN_INVITE_KEY`**: nothing here calls Supabase Auth's admin
  API. Opened in another browser after signing up there, the link just needs
  opening again.
- **Joining** (`POST /organiser-links/join`, a signed-in caller with a
  verified email: 403 otherwise). One transaction
  (`join_with_organiser_invite_link`): locks the link, then the caller's
  organiser row. No organiser: they type the **organiser name** (the
  application's rule: 1 to 120 characters) and tick **what they put on**
  (at least one category: `organisers.categories` can't be empty, it's shown
  on their public profile, and approved organisers can't change it, so it
  can't be defaulted); the organiser is created **approved**, reviewed by
  the link's creator, with their verified email as the contact email and an
  empty bio, which they add on their profile (`/dashboard/profile` asks for
  one on the first save) along with links and a logo. A **pending**
  application is approved as it was submitted (its waiting review email is
  dropped), **unless an admin ever took that organiser down**: a takedown
  sets the status to `rejected`, which the owner can resubmit to `pending`,
  so the join also refuses a pending organiser with a `suspended` entry on
  its append-only log (`organiser_profile_edits`); only an admin's review
  puts it back. **Approved**, **rejected or taken down**: refused (409
  `already_organiser` / `rejected`), and the link stays unused for an admin
  to decide. Each join logs `invite_accepted` (status null or pending →
  approved) on the organiser's log. The same account joining again (a
  retry, a second tab) gets the same 200; anyone else, the 404.
- **The name and categories** follow the application's rules (a name of 1
  to 120 characters, known categories), plus, as nobody reviews them: no
  control, invisible-format (zero-width, bidi), line or paragraph separator
  characters in the name (`\p{Cc}`, `\p{Cf}`, `\p{Zl}`, `\p{Zp}`: 400
  "Use letters, numbers, spaces and punctuation only."), at most 6
  categories as sent (one of each: all the picker offers; 400 "Choose up to
  6 categories."), repeats dropped. Only on this path: the application's
  own contract is unchanged.
- **The admins are told**: each join queues an `organiser_joined` email to
  every admin (as the review emails: `ADMIN_NOTIFY_EMAILS` or every admin
  account), "An organiser joined with a link", with the organiser's name
  (labelled as theirs) and a link to the approved organisers, sent straight
  after the response and retried by the cron. Not sent if the organiser
  isn't approved any more by then (taken down first). A repeat join by the
  same account queues nothing. No throttle of its own: it's bounded by the
  links admins make (50 a day platform-wide, each used once).
- **Then the usual rules**: the dashboard says welcome
  (`/dashboard?welcome=organiser`, taken out of the address bar), and they
  are an ordinary approved organiser: payouts before any paid event, their
  first paid event reviewed by a person, the per-organiser review switch and
  the publishing caps (see "Publishing events").
- **Allowances.** Join: 10 attempts an hour per account
  (`take_rate_limit` `organiser_link_joins`) and 30 per client
  (`take_client_rate_limit` `organiser_link_joins`); view: 60 an hour per
  client (`organiser_link_views`). Every attempt counts, whatever the
  outcome (guessing a 256-bit token isn't feasible anyway; this bounds
  load). The per-client limits fail open (logged) without a client IP or
  `STRIPE_WEBHOOK_SECRET`, like the invites'.
- **Privacy and retention.** The token is never logged and is in no response
  but the admin's create; responses are `private, no-store`; the page is
  `noindex` and `no-referrer` (`next.config.ts`). Links are deleted 90 days
  after they were used or cancelled, or expired; the organiser's log entry
  stays with the organiser.

### Accepted risks (organiser links)

- **Anyone holding an unused link can claim it**, and becomes an approved
  organiser with whatever account they use: a forwarded or leaked link (a
  group chat, a screenshot, a shared phone) works for whoever opens it
  first. There's no address to match, by design. Mitigations: one use, 7
  days, cancel from `/admin/invites` (at once), the link shown to the admin
  only once, and the usual approved-organiser controls afterwards (payouts
  before paid events, the first paid event reviewed, takedown). Admins
  should send each link only to the organiser, and cancel one sent to the
  wrong person.
- **A wrong account can use it**: someone signed in as another account
  (theirs at work, a partner's) who joins turns that account into the
  organiser. The page shows which account is signed in, with Sign out,
  before Join. Fixing it afterwards is an admin takedown (or SQL) and a new
  link.
- **Typo'd organiser names** can't be fixed by the organiser (approved
  organisers can't change their name, contact email or categories); the
  form says so, and an admin changes it by SQL, as for invites.
- **The contact email is the sign-in address** (verified), which
  organisers can't change either; Stripe onboarding uses it.
- **A plainly rejected applicant can be approved by a link.** An admin's
  rejection of an application (not a takedown) leaves no durable record:
  `rejection_reason` and the reviewer are cleared when the applicant
  resubmits (`PATCH /organisers/me`), and nothing else logs it. So an
  applicant who was rejected, resubmitted (back to pending) and then gets
  hold of a link is approved by it, exactly as if they'd joined with a
  fresh account (which a rejection never prevented). A takedown, which is
  logged (`suspended`), is refused, pending or not. Admins who don't want
  a rejected applicant on Sheltüh shouldn't send them a link; if one is
  approved this way, the `organiser_joined` email says so and a takedown
  removes them.
- **The joined email can be lost in one narrow race**: if a worker is
  sending a pending application's review email at the moment a link
  approves it, the join's `organiser_joined` job is skipped (one active job
  per organiser) and the review email's worker skips its own (no longer
  pending). The organiser still shows in the approved list with its
  `invite_accepted` log entry.

