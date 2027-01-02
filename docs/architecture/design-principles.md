[Architecture index](README.md)

## Design principles

- **The browser never talks to the database.** Supabase's Data API is shut
  out: RLS is on for every table, with no policies, and the anon and
  authenticated roles have no grants. All access goes through
  `lib/server/`, which enforces authorisation in one place and is covered
  by tests. If a future feature needs direct client access (e.g. realtime
  "Who's Going"), add narrow RLS policies for just that. New functions in
  `private` also revoke `execute` explicitly (Postgres grants it to PUBLIC
  by default); `tests/server/schema-grants.test.ts` checks all of this.
  The browser does reach Supabase directly in two places, neither of them
  the database: Supabase Auth (sign-up, sign-in, sessions; the diagram
  above), including signing in with Google or Apple, where the browser is
  only ever *redirected* (Supabase Auth → Google or Apple → Supabase Auth →
  our `/auth/callback`): no Google or Apple script runs on our pages and the
  website never calls their sign-in APIs (the native app does, through
  their SDKs, then hands Supabase Auth the ID token: "In the app (native
  ID tokens)" under "Sign in with Google and Apple");
  and, for event clips, a PUT of the file straight
  to Supabase Storage through a signed upload URL (one new object, no
  overwrite, 2 hours) the API issues for one path it chose (`uploads/{event}/{account}/{upload}.mp4`
  in the private `event-clips` bucket, which has no `storage.objects`
  policies). The API then checks the object and writes the copy that's
  served itself (see "Event clips").
- **Third-party APIs that need a secret key are called from the server.**
  The browser calls our own route and the server calls the provider with a
  server-only key: Stripe, and Google Places API (New) for the organiser's
  venue search, through `POST /api/places/autocomplete` and
  `/api/places/details` (a server-side proxy: `lib/server/places.ts`,
  `GOOGLE_MAPS_API_KEY` sent in a header, never in a URL; approved
  organisers and admins only, rate-limited; see "Venue location"). The
  browser itself loads only keyless or public-key resources: Stripe.js on
  the payment page (above), map tiles (Mapbox Streets with a public token,
  else Esri: `docs/maps.md`), a featured video's player
  once it's clicked, and, when `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is set,
  Cloudflare Turnstile's script and frame on the email sign-in, sign-up,
  password reset and "Resend code" forms (public site key; the secret is
  only in Supabase; see "Human check"). No Google Maps script loads on our pages, and no
  Google Places content is shown on our maps, which stay Leaflet.
- **The database enforces the rules that matter most.** Whatever the
  application code does:
  - Overselling is impossible: a `quantity_sold <= quantity_available` check
    on `ticket_types` (and `quantity_sold >= 0`).
  - Slugs are unique.
  - There's one organiser application per account.
  - A ticket type that has sold tickets can't be deleted.
- **Multi-step changes are single database functions**, each atomic. They
  live in the `private` schema (see "Database functions" below).
- **Ownership comes from the verified token, never the request.** An
  organiser's id is looked up from the caller's user id. Someone else's
  event is a 404, not a 403, so its existence isn't leaked.
- **Admin is `app_metadata.role = "admin"` on the Supabase user.** Only a
  secret key can set it (`scripts/promote-admin.ts`). The API re-reads it
  from Supabase Auth on every request.

