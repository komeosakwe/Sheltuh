[Architecture index](README.md)

## Event clips

One optional silent H.264 MP4 per event (at most 15 s, 10 MB and 1080p, no
audio track), in the private Supabase Storage bucket `event-clips`. The
bucket has no `storage.objects` policies, so only the API reaches it, using
`SUPABASE_CLIP_STORAGE_KEY`, read only by `lib/server/clip-storage.ts`.
That key is a **full Supabase secret key** (Supabase can't scope them):
service-role powers over the whole project (the Data API without RLS,
Supabase Auth admin including setting the admin role, every bucket). It's
separate only so it can be revoked alone; set it in Vercel's Production
environment only, unless Preview uses a separate Supabase project. Check
`select policyname from pg_policies where schemaname = 'storage'` returns
0 rows and the bucket is private (`docs/supabase-setup.md`).
Design: `docs/design/event-clips.md`.

- Upload: `POST /events/{id}/clip/uploads` returns a signed upload URL for
  `uploads/{event}/{account}/{upload}.mp4` (20 a day per account) and
  records the upload id with its event and account in
  `private.event_clip_uploads`. The browser PUTs the file there (the
  second exception in "Design principles"). `PUT /events/{id}/clip
  {uploadId, description, rightsConfirmed: true}` claims the upload id
  (one `update … where consumed_at is null … returning`: an upload is
  attached at most once, a second claim is a 410; ids over a day old are
  410 too; 20 claims a day per account, `take_rate_limit`
  `event_clip_attaches`), checks the size, downloads with a cap, checks
  and neutralises metadata with `lib/server/mp4.ts` (location, device and
  XMP boxes, capture times, handler names), writes
  `clips/{event}/{upload}.mp4` itself, and records it with
  `private.put_event_clip` under the event row lock. A Storage failure
  (503) gives the claim back so the same upload can be retried. A replay
  of the attached clip's upload id is a description-only change.
  `rightsConfirmed: true` is required only with an `uploadId`;
  `rights_confirmed_at` records the attach and isn't changed by
  description-only edits or replays (`PUT … {description}` without an
  `uploadId` ignores `rightsConfirmed`).
- Uploads are off unless `NEXT_PUBLIC_EVENT_CLIPS=1`, and the server
  enforces it (`clipUploadsEnabled`): upload URLs and attaching an upload
  are a 503 (`fieldErrors.clip`). Description changes, removal, preview and
  playback keep working.
- Organisers can do this on their own draft or rejected events; admins on
  any event (`/admin/events/{id}/clip…`), logged `edited` with `clip` /
  `clipDescription`. The staged object and any replaced clip are deleted
  after the response. A final object is never deleted on a refusal or an
  error (only the staged one is). The trending cron's after-response sweep
  deletes staged uploads, unreferenced final clips and issued upload ids
  older than a day.
- Playback: `GET /events/{id}/clip?v=` returns a 302 to a 1-hour signed URL,
  for published events only, cached 5 minutes, at the clip's current
  version only. Any other `v` (or none) is a 307 to `?v={current}`
  (`no-store`), as for seat maps, so made-up versions can't each mint a
  signed URL past the CDN. `GET …/clip/preview` gives the owner or an
  admin a 10-minute URL. Payloads carry
  `clip?: {url, durationMs, width, height, description}`, absent without a
  clip.
- Accepted limits: after a takedown, new plays stop within 5 minutes and
  URLs already handed out work for up to an hour; Storage isn't
  transactional with the database (deferred deletes and the sweep cover
  the gap); no `expectedUpdatedAt` on clip writes, as for photos.
- UI: a Play button on the image of any card or event page whose event has
  a clip (`components/events/ClipPlayButton.tsx`), opening the page's one
  viewer (`components/events/ClipViewer.tsx`, mounted in `app/layout.tsx`;
  SeatDialog with a muted inline `<video>` mounted only while open, no
  autoplay under reduced motion; the home's featured carousel holds still
  while it's open). Uploads are behind `NEXT_PUBLIC_EVENT_CLIPS=1`: the editor's
  `EventClipField` (browser pre-checks in `lib/clip-precheck.ts`, upload
  after the event save, `useEventClip`) and the admin queue's clip row.
  Playback needs no flag.
- Not built: captions/WebVTT, transcoding (HEVC is refused), faststart,
  WebM.

