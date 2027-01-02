[Architecture index](README.md)

## Photo focus

An organiser (or an admin) can say where the subject of an event's photo is,
so cropped renderings (map pins, cards, rails, the event page's strip) keep
it in view instead of cropping to the middle, and whether the home page's
featured banner crops the photo or shows it whole.

- **Data.** `event_images.focus_x` / `focus_y` (smallint, percent from the
  left / top, 0..100; both null or both set). On the image row, not on
  `events`: the photo is written by its own routes, not the draft write
  functions (none of which changes), and replacing the photo without a focus
  resets it while deleting it drops it. Every change bumps the event's
  `updated_at` (`event_images_touch_event`); a focus-only change leaves the
  photo's own version (`?v=`) alone, so its bytes stay cached.
- **Writes.** `PUT /events/{id}/image?fx=&fy=` (and the admin's) sets the
  photo and its focus together (no params: no focus, the crop centres; one
  without the other, or a value that isn't an integer 0..100, is a 400 with
  `fieldErrors.imageFocus`). `PATCH /events/{id}/image` with
  `{"focus": {"x", "y"} | null}` changes only the focus of the saved photo
  (the organiser: own draft or rejected event, as the photo; 409 while it's
  pending or published, or when there is no photo; the admin's
  `PATCH /admin/events/{id}/image`: any status, 404 unknown event, 409 no
  photo, logged `edited`, nothing logged when unchanged). The organiser's
  writes lock the event row before the image row, as every photo writer does.
- **Banner fit.** `event_images.banner_fit` (`20261129000000_event_banner_fit.sql`):
  `crop` (the default) is the banner's default behaviour (EventArt `fit="poster"`):
  an ordinary photo fills the 5:2 banner, cropped around the focus, but a
  portrait poster (at least 1.2 times as tall as it is wide) in a banner that
  isn't portrait is still shown whole on the blurred backdrop; `whole` shows
  every photo whole on the blurred backdrop: at the top of the slide below
  640px (a phone's tall 4:5 slide, so the photo sits clear of the words below
  it; the editor's phone preview does the same), centred from 640px. It's a
  choice about the banner, not about one photo's content, so replacing the
  photo keeps it (neither upload names the column) while deleting the photo
  drops it (a new photo starts at `crop`). The same `PATCH …/image` sets it:
  the body is `{"focus"?: {"x", "y"} | null, "bannerFit"?: "crop" | "whole"}`
  (`parseImageDisplayBody`), at least one key; an absent key keeps the stored
  value, and both change in one statement. Neither key, or a bad focus, is
  400 `fieldErrors.imageFocus` (as the focus-only body always was); a bad fit,
  `fieldErrors.bannerFit`. The same status rule as the focus (owner
  decision): the organiser only on a draft or rejected event (409 once
  pending or published), an admin on any status
  (`private.admin_set_event_image_display`, logged `edited` with
  `changes.bannerFit` `{old, new}`, nothing when unchanged). Like a focus
  change, it bumps the event's `updated_at` and leaves the photo's `?v=` alone.
  Client: `setEventImageDisplay` / `adminSetEventImageDisplay` (`lib/api`).
- **Reads.** `imageFocus: {x, y}` is on the event (absent without one), and
  `bannerFit: "whole"` only when whole (absent means `crop`, and always
  without a photo), including the public shape (list, slug, trending): neither
  says anything private. **Apply the migration before deploying the app**:
  every event read selects `banner_fit`.
- **Rendering.** `components/EventArt.tsx` takes `imageFocus` and sets
  `object-position: x% y%` on the cover image (and on the blurred backdrop
  of a contained image, whose foreground stays whole); every caller that
  shows an event's photo passes the event's. The editor's Photo card
  (`components/dashboard/EventFocusControl.tsx`) places the marker by
  pointer or keyboard (arrow keys move 5%, Home centres) with live pin and
  card previews; the focus is saved with the photo.
  **Inside a Leaflet marker** the focus only works because
  `components/map/MapStyles.tsx` makes the photo fill its box again:
  `leaflet.css` gives every `img` in the marker pane `width: auto`, which has
  more specificity than a utility class such as `w-full`, so a 3:2 photo in a
  pin or cluster kept its own proportions, overflowed to the right and was cut
  off at the left edge (the style attribute still said `object-position: 15%
  70%`, but there was no spare room in the box to move). Any new marker content
  with a photo goes in `.scene-marker`. `e2e/map-image-focus.spec.ts` checks
  the box the photo actually fills, as well as its `object-position`.

