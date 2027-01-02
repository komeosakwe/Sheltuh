[Architecture index](README.md)

## Member photos

Up to 6 photos on a member profile, beside the profile photo (owner
decisions, 12 Nov 2026; `lib/server/handlers/profile-photos.ts`,
`lib/server/avatar.ts` `encodeMemberPhoto`, `lib/member-photo-rules.ts`,
`lib/member-photos-flag.ts`,
`supabase/migrations/20261125000000_profile_photos.sql`). Members are
attendees with a Who's Going profile (18+, verified email), not organisers.

- **Off until the owner turns it on.** `NEXT_PUBLIC_MEMBER_PHOTOS=1`
  (`.env.example`) lets members upload; anything else (the default) and
  `POST /profiles/me/photos` is a 503, enforced by the server (after
  sign-in, before anything is read or used). Describing, deleting and seeing
  photos don't depend on it, so switching it off strands nothing. To go on
  only after the Terms and Privacy wording below is approved, and the open
  questions (a rule on photos of children; Online Safety Act advice) are
  settled.
- **Who sees them: exactly the profile photo's audience.** Every fetch
  re-runs `private.member_profile_visible` (verified-email viewer with a
  profile, neither suspended, no block either way, profile visible or their
  own), so a block, suspension or hidden profile applies at once; admins see
  any (moderation), each read logged by the admin's id and the opaque photo
  and profile ids. `GET /profiles/{profileId}` lists `photos` only past that
  check (the same statement); `GET /profiles/me` and
  `GET /admin/profiles/{profileId}` always list them. No public or signed
  URLs: like the profile photo, the browser fetches the bytes with the
  bearer token (`fetchAvatar` accepts these URLs) and shows a blob URL.
  Fetches share the profile photo's limit (`avatar_views`, 600 per 10
  minutes, 304s included). `private, no-cache`; the ETag is the photo id (a
  photo's bytes never change: a new photo is a new id); a 304 only once the
  gate has passed. Anything the caller may not see is the same 404, another
  member's photo id under this profile included.
- **Storage.** Postgres `bytea` in `private.profile_photos`, like profile
  photos (no Supabase Storage). Each photo is re-encoded on the server and
  the upload itself is never stored: the same decoder rules as profile
  photos (JPEG, PNG or WebP sniffed from the bytes, libvips' own loader
  confirmed from the header, first frame, at most 24 megapixels, EXIF
  orientation applied), any transparency flattened onto white, fitted inside
  1080 px (never enlarged) as raw sRGB pixels, then a WebP of at most 512 KB
  (the bound of a report's photo copy, `report_photos`) and a 320 px square
  thumbnail of at most 64 KB, each stepping its quality down (82 → 25; a
  noise-like image past that is scaled down a fifth at a time) until it
  fits. No metadata at all (no EXIF, GPS, camera, ICC or XMP). Uploads are
  read as a stream and cut off past 4 MB (under Vercel's 4.5 MB request
  limit); the browser is expected to downsize first (`prepareEventImage`,
  lib/image.ts: at most 1600 px, under 2 MB). Decoding shares the profile
  photos' and logos' slots (`AVATAR_ENCODE_CONCURRENCY`: 2 at once per
  instance, 8 waiting, then 503).
- **Adding one** (`POST /profiles/me/photos`, raw bytes), in this order so
  cheap refusals use nothing: verified email; the flag; one read of the
  caller's profile, suspension and photo count (403 suspended, 404 no
  profile, 409 `photos_full` at 6, before the allowance, the body or the
  decoder); the day's allowance (20 uploads per 24 hours, bucket
  `profile_photo_uploads`, 429); the capped body read (413) and sniff (400);
  the encode; then `private.add_profile_photo`, which re-checks the profile,
  suspension and count under the profile's lock. The same image again (a
  retried upload; the encoder is deterministic and the database keys each
  photo by its SHA-256) is a 200 with the photo already there, and nothing
  added. The cap is also a database rule (trigger `profile_photos_cap`).
- **Descriptions.** Optional, 1–100 characters, plain text on one line (runs
  of whitespace, line breaks included, become one space), no links, no
  control, invisible or text-direction characters (the bio's cleaning):
  `PATCH /profiles/me/photos/{photoId} {description}`; null or "" removes
  it. Used as the photo's alt text and caption.
- **Deleting.** `DELETE /profiles/me/photos/{photoId}`: signed in is enough
  (a suspended or unverified member can always remove their own), 204
  idempotent. Photos are deleted with the profile (`DELETE /profiles/me`)
  and with the account (cascade).
- **Not built yet** (later PRs): report copies of member photos and admin
  removal of one photo (PR 2: the flag must stay off until it has merged);
  the account and profile UI. No automated scanning (owner decision):
  reports and admin removal are the control.
- **Known follow-ups** (not built): a kill switch for serving (the flag only
  stops uploads); a platform-wide daily upload cap (today only per member);
  a separate, lower limit for full-size fetches (they share `avatar_views`
  with thumbnails and profile photos); `GET /profiles/me/photos/{photoId}`
  so a suspended member can still see their own photos (APP 12 access); and
  PR 4's moderation view must show the full image, not the thumbnail (thumbs
  are centre crops and can hide what was reported).

**Terms and Privacy Policy wording needed before the flag goes on** (owner
to approve): that a member may add up to 6 photos to their profile, seen
only by the members who can see the profile (never publicly), re-encoded
with all embedded information (camera details, location/GPS, date) removed;
that descriptions are shown with them; that they're deleted with the photo,
the profile or the account; what photos aren't allowed (and the rule on
photos of children, still open).

### Accepted risks (member photos)

- **No automated scanning** (owner decision). Harmful images are found by
  reports and removed by admins; until PR 2 ships report copies and admin
  removal of a single photo, the flag stays off.
- **A suspended member can't see their own photos.** The serving route runs
  the profile gate, which hides a suspended member's profile from everyone,
  themselves included (unlike the profile photo, which has `GET
  /profiles/me/avatar`). They can still list (`GET /profiles/me`) and
  delete them.
- **A retry at the 6th photo is a 409.** The count is checked before the
  upload is decoded (so a full set uses no allowance), so a retried upload
  of the photo that made 6 is `photos_full`, not the 200 a retry gets below
  6. The photo is there: `GET /profiles/me` shows it.
- **Images are decoded on the server.** As for profile photos: bounded (4
  MB, 24 megapixels, first frame, three sniffed formats, one decode per
  upload, shared slots, 20 a day, verified members only), and a libvips
  vulnerability would still be reachable; keep sharp updated.
- **A screenshot outlives a block.** As for profile photos.

