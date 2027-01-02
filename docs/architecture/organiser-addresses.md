[Architecture index](README.md)

## Organiser addresses

An organiser's public page is at a short readable address,
`/organisers/mkay-presents`, rather than their id (owner request, Dec
2026; `supabase/migrations/20270104000000_organiser_slugs.sql`,
`lib/server/organiser-slug.ts`, `app/organisers/[organiserId]/page.tsx`).

- **Set once, by the database.** `organisers.slug` is given by a trigger
  (`organisers_assign_slug`) the first time the organiser becomes approved,
  however that happens (an admin's approval, an organiser link, an
  admin-created organiser), from their display name at that moment, and
  never changes after (`organisers_slug_stable` refuses it): a renamed,
  suspended or reinstated organiser keeps theirs, so a shared or indexed
  address never moves. A pending or rejected applicant has none (their name
  can still change, and their page isn't public). No API writes it.
- **From the name** (`private.organiser_slug_base`): lower case; accents and
  umlauts dropped (Sheltüh → sheltuh, Café → cafe), and ß ss, æ ae, œ oe, ø o,
  þ th, đ/ð d, ł l; apostrophes and dots join ("M.Kay" → mkay, "Mia's" →
  mias); `&` is "and"; any other run of characters a hyphen; cut to 60 at a
  word. Nothing left (emoji only, a non-Latin script): `host`. Taken, reserved
  (`apply`, `join`, `submit`, `me`, `new`, `edit`, `settings`, `dashboard`,
  `admin`, `api`) or shaped like a uuid: `-2`, `-3`, ... The format is a check
  constraint; `isOrganiserSlug` (`lib/organiser-profile.ts`) is its copy.
  Two approvals at once take an advisory lock in turn, so the second sees the
  first's address as taken; the unique constraint backs it.
- **Backfill.** The migration gives every organiser approved then an address,
  oldest application first: of two organisers with the same name (say
  "M.Kay Presents"), the earlier keeps `mkay-presents` and the other is
  `mkay-presents-2`.
  `updated_at` is left as it was.
- **Old links keep working.** `/organisers/{id}` finds the organiser as
  before and answers a permanent redirect (308) to `/organisers/{slug}`;
  unknown, pending, rejected or taken down is a 404 at either address
  (`not-found.tsx`: "This organiser isn't available", noindex). The public
  profile route (`GET /api/organisers/{id or slug}/profile`) and the link
  preview card take either; the logo, cover and follow routes stay by id. If
  the page's read fails (a database error) it renders the browser-loaded
  shell as before, with no redirect.
- **Links.** Every link to a host page uses the address when it's known
  (`organiserProfilePath(id, slug)`, `organiserPageLink(siteUrl, id, slug)`),
  falling back to the id: the event page's host card, "More from", JSON-LD's
  `organizer.url`, the organiser page's `Organization` `url`, the profile's canonical URL, share button and report
  email, the sitemap, the following list, the dashboard's "View public
  profile", the admin's campaign links, and the ticket, follower and holder
  message emails. Payloads carry it as `slug` on the organiser's own record,
  the admin queue, the public profile and the following list, and as
  `organiserSlug` on every event shape (only while the organiser is
  approved, like `organiserLogoThumbUrl`).
- **The app keeps the id.** Its shared host links and the links it opens
  (`mobile/app.config.ts`: Android's `pathPattern` takes `/organisers/` plus
  a uuid only, so that `/organisers/apply` and the like stay on the web)
  are by id; those redirect on the web. Taking slug links into the app
  needs a new app build with wider link filters.
- **Before the migration.** The code runs on a database without it: the
  column is read as `to_jsonb(o) ->> 'slug'` (`organiserSlugOf`, null then),
  a lookup by slug finds nothing (an undefined-column error confirmed against
  the catalogue, warned once per process), and every link is the id one.
  Once every database has it, `organiserSlugOf` can become plain `o.slug`.
- **Changing an address** (a rebrand, a mistake) is SQL only and breaks the
  old one (no redirect table): it needs `organisers_slug_stable` disabled for
  that statement. The id's address always works.

