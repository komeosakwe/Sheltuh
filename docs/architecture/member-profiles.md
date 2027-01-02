[Architecture index](README.md)

## Member profiles

Clickable Who's Going names (owner request, 21 Oct 2026;
`lib/server/handlers/member-profiles.ts`, `profiles.ts`, `lib/server/avatar.ts`,
`supabase/migrations/20261024000100_member_profiles.sql`).

- **Opt-in.** A member profile is off by default (`profile_visible`). Turned
  on (`PATCH /profiles/me {profileVisible: true}`), other members who may see
  it get the display name, an optional bio (1–200 characters, cleaned like an
  organiser's bio: no control, invisible or text-direction characters, line
  breaks normalised; links allowed) and Instagram handle (the organiser
  handle rule; the server builds the URL), the photo, and the open events the
  member has opted in to (published, Who's Going on, not ended; at most 24).
  Never an email, user id or attendeeId. Members who haven't opted in stay
  plain text on Who's Going lists (no `profileId`).
- **The profile id** is `profiles.public_id`: random, stable for the
  profile's life, not the user id and not a per-event attendeeId. It links a
  visible member's opt-ins across events, which is what a profile is for;
  hidden members keep only per-event attendeeIds. Deleting and recreating the
  profile gives a new id (and starts hidden, without bio, handle or photo).
- **Who may see one** (`private.member_profile_visible`, the same gate as
  Who's Going names): a signed-in member with a verified email and a
  profile, not suspended; the profile's member not suspended; neither blocks
  the other; and the profile visible (or their own). Anything else is the
  same 404, unknown ids included, so existence never leaks. Rate-limited like
  the attendee list (30 views per 10 minutes, then 429). Responses are
  `private, no-store`.
- **Message, Block, Report.** `canMessage` mirrors the messaging rules (a
  shared open event both are opted in to, and never a conversation between
  them); `conversationId` when a visible one exists. `POST /conversations
  {profileId, body}`, `POST /blocks {profileId}` and `POST /reports
  {profileId, reason, details?}` work as their attendeeId forms. A profile
  report is only for a profile the reporter can see now, or a member they've
  blocked (anything else is the unknown-id 404, so a report can't probe for a
  hidden profile); one open report per reporter and member (another is a 200
  with the open one, using no allowance). It copies the display name, bio,
  handle and photo into the report (kept like message copies, 2 years after
  resolution; the photo once per distinct image, `private.report_photos`).
- **Photos.** `PUT /profiles/me/avatar` takes the raw bytes: JPEG, PNG or WebP
  sniffed from the bytes (the declared type is ignored; SVG, GIF, HEIC and
  anything else are a 400), at most 5 MB, read as a stream and cut off past
  it (413). A header-only read then confirms libvips itself chose its JPEG,
  PNG or WebP loader, so a polyglot (an image signature followed by SVG, say)
  can't reach another decoder. sharp decodes it once (first frame only, at most 24 megapixels,
  refused from the header, so a small file can't claim a huge canvas),
  applies the EXIF orientation, crops to a 512 px square of raw sRGB pixels,
  and writes from those a 512 px WebP and a 96 px thumbnail with **no
  metadata at all** (no EXIF, GPS, camera, ICC or XMP). The upload itself is
  never stored. 20 uploads a day (429). At most 2 photos are decoded at once
  per server instance, 8 more wait, and past that it's a 503
  (`AVATAR_ENCODE_CONCURRENCY`).
  sharp is the version Next ships (declared in package.json), on Next's
  server-external list, so Vercel's file tracing includes its native binary.
- **Serving photos.** `GET /profiles/{profileId}/avatar[?size=thumb]` needs
  the bearer token (never public, so the browser fetches it and shows a blob
  URL), the same gate as the profile (404 otherwise), and admins (any
  profile, for moderation). Members are rate-limited (600 fetches per 10
  minutes, 304s included, then 429; `AVATAR_VIEW_RATE_LIMIT`). `private,
  no-cache` with an ETag: the browser may keep it, but every use is
  re-checked (a 304 only after the gate passes; a matching `If-None-Match`
  for a profile hidden or blocked since is the 404), so a block or a hidden
  profile applies at once. `Cross-Origin-Resource-Policy:
  same-origin`. URLs carry a version (`?v=`), and no photo shows initials.
- **Moderation.** Admins see `targetType`, the copies and `reportedProfileId`
  on reports, read any profile (`GET /admin/profiles/{profileId}`, with its
  moderation log and username) and remove a photo, bio, handle or username
  with a reason (`POST /admin/profiles/{profileId}/remove-content`; a
  username is held 30 days and restarts the member's clock), logged in
  `private.profile_moderation_log` (fields, admin, reason; never the
  content). Every admin read of a member's profile or photo, or a report's
  photo copy, is logged (`console.info`: the admin's account id and the
  opaque profile or report id, never the member's name, content or account
  id). Suspension (resolving a report with `suspend`) hides the profile
  and photo from everyone; a suspended member can't change their profile or
  upload a photo, and can always delete them.
- **Retention.** The photo, bio and handle are deleted with the profile
  (`DELETE /profiles/me`, or the account) and the photo alone with
  `DELETE /profiles/me/avatar`. Report copies follow the reports' retention;
  the moderation log goes 2 years after each entry or with the account.

**Privacy Policy wording needed before go-live** (owner to approve):

- That a member can choose to make a profile (display name, optional short
  bio, Instagram username and photo, and the upcoming events they've said
  they're going to) visible to other signed-in members with a verified email
  and a profile; that it's off unless they turn it on, and they can turn it
  off, change it or delete it at any time.
- That uploaded photos are re-encoded and all embedded information (camera
  details, location/GPS, date) is removed before storage, and that photos are
  only shown to signed-in members who can see the profile, never publicly.
- That blocking hides profiles both ways; that reports keep a copy of the
  reported profile content for moderation (deleted 2 years after the report
  is resolved); and that Sheltüh staff may remove a photo, bio or handle and
  keep a record of the removal (not the content) for up to 2 years.

### Accepted risks (member profiles)

- **Bios can carry links.** As organiser bios do (owner decision: "like the
  organiser bio"). Members only see them on profiles they opened; reports and
  admin removal are the control. Revisit if spam appears.
- **A visible member can be followed across events.** That's the point of a
  profile, and it's opt-in; hidden members stay per-event.
- **Images are decoded on the server.** Bounded: 5 MB, 24 megapixels, first
  frame, three sniffed formats, one decode per upload, 2 at once per
  instance, 20 a day per member, verified members only. A libvips
  vulnerability would still be reachable; keep sharp updated. A photo over
  24 megapixels (some phones' full-resolution mode) has to be downsized
  first.
- **Event photos are decoded on the server too.** Organiser logos follow
  the member photo's bounds (2 MB, 20 a day per account; see "Organiser
  profiles"). Event photos: 2 MB, 24 megapixels, first frame, three sniffed
  formats, in the same 2 slots per instance; up to two full-resolution
  encodes per upload (its own format, then WebP if that's over 2 MB), each
  stopped after 10 seconds; 50 uploads a day per organiser account (bucket
  `event_image_uploads`), approved organisers only, while the event is a
  draft or rejected. An admin's uploads aren't limited. The same libvips
  exposure applies; 50 uploads can still keep one instance's slots busy for
  a while, so a burst from one account can make others' uploads wait or
  get a 503.
- **A hidden profile can't be reported.** A member who hides their profile
  after someone saw it can't be reported by profile any more (unless the
  reporter blocked them); reports by conversation or attendee still work.
- **A screenshot outlives a block.** Nothing can stop a member keeping a copy
  of a photo they once saw.

