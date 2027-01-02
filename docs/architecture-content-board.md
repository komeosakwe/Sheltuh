# Content board

> Becomes `docs/architecture/content-board.md` once the split of
> `docs/architecture.md` into `docs/architecture/` (branch
> `claude/architecture-split`) merges.

Owner request (Jan 2027): content ideas, scripts, campaigns, social posts and
the publishing schedule in one place, and which posts sold tickets.

`/admin/content` (`components/admin/content/`, `lib/content-board.ts`): a
Board (a column for each stage), a Calendar (month and week) and a List (with
filters), over one load, with a sheet to add or edit an item and one for
campaigns. It looks and behaves like the sales tracker
(`docs/design/sales-crm.md`): the same admin frame, type, buttons, fields and
sheets, with no new colours or tokens.

- **Switched off by default.** `NEXT_PUBLIC_CONTENT_BOARD` (`.env.example`,
  `lib/content-board-flag.ts`): `1` shows "Content" in the admin menu after
  Sales and opens the page and its API. Anything else hides the link, the page
  is a 404 (`notFound()`) and every `/api/admin/content` route answers 404 to
  everyone, admins included. Deploy order: migration, app, then the flag.
  Baked in at build time.
- **Who.** Admins and the sales role (`app_metadata.role = "sales"`, as in the
  sales tracker). Anyone else signed in gets 404 (the board isn't said to
  exist), signed out 401. The guard is `requireContentAccess` in
  `lib/server/handlers/content-board.ts`, the one other place on the server that
  reads `Caller.isSales` (`tests/server/sales-role.test.ts` holds the list). In
  the browser `AdminShell` frames `/admin/content` for the sales role while the
  flag is on (`isSalesRolePath`, `components/admin/sales-access.ts`), with Sales
  and Content its two places. Everyone on the team sees and can change
  everything on the board, except tracking-link figures (below); who made and
  last changed each item and campaign is recorded.
- **What the sales role sees of an event's figures.** The same rule as the
  sales tracker, where only an admin links a person to an organiser account
  (and so to its ticket sales): for a caller without the admin role, an item's
  `results` are null, an event's tracking links are a 404, and picking one is a
  400 (`trackingLinkId`), unless the event's organiser is linked to someone in
  the sales tracker (`private.sales_people.organiser_id`, `salesSees`). It still
  sees that an item has a tracking link (its id), and can edit the item's other
  fields without losing it. Admins see every event's.
- **Items** (`private.content_items`): a title, type (post, reel or video,
  story, email, blog), channel (Instagram, TikTok, Facebook, email, website,
  other), stage (idea → script → ready → scheduled → posted), optional event,
  campaign, campaign link and tracking link, the script or caption, when it goes
  out (stored UTC; shown and typed in Melbourne time, daylight saving included,
  `melbourneToIso`), the posted link (https), an owner (an admin or sales
  account, checked with `isSalesTeam` when it's set or changed), notes, `created_by`/`updated_by` and
  timestamps. Scheduled needs a time (a check constraint, and 400). The script
  keeps the formatted-text markers (`lib/formatted-text.ts`, the B/I/U toolbar);
  "Copy caption" copies it as plain text (`plainText`).
- **Times.** The date field follows the browser's language for its order, so the
  sheet spells the chosen day out under it ("Friday 22 January 2027, 10:00 am,
  Melbourne time.").
- **Moving.** Each card has buttons to move it a stage back or on; on a card's
  title the arrow keys go between cards and Shift with ← or → moves it. A move
  is `PATCH {version, stage}`, shown at once and put back if it fails. Moving
  something with no time to Scheduled opens its sheet instead. No drag.
- **Saving over someone.** Items and campaigns carry a `version`, bumped on
  every change. A save sends the version its screen showed; if someone else
  saved since, nothing is saved: 409 with `code: "item_changed"` (or
  `campaign_changed`) and the item as it is now, which the sheet then shows with
  a note.
- **Campaigns** (`private.content_campaigns`, `private.content_campaign_events`):
  a name, goal, optional start and end date and up to 20 events. An item is in
  one campaign at most. A campaign and its events are saved together by
  `private.save_content_campaign` (one transaction, the version check inside
  it). Deleting a campaign leaves its items in none.
- **Results: no new tracking.** The admin Campaign links page stores nothing
  and its links are counted only in PostHog ("Marketing analytics"), so the
  board can't show their clicks. An item can hold such a link (checked to be the
  site's own address, the home page or `/events/{slug}`, with `utm_source`,
  `utm_medium`, `utm_campaign` and optional `utm_content` in analytics' shape
  and nothing else, no backslash, and stored as parsed: `campaignUrl`; "Make one from
  this item" fills it in from the item's channel, type, campaign and event), and
  the sheet says which `utm_campaign` to look up in PostHog. What the board does
  count is an item's **tracking link**: one of its event's organiser tracking
  links (`public.event_tracking_links`, "Organiser analytics"), picked in the
  sheet. The board shows that link's all-time views and tickets sold (paid
  orders), with the same query as the organiser's own tracking links; the sales
  role only as above.
- **Events** linked to an item or a campaign must be published when they're
  added or changed (400); one unpublished later stays linked, and its item or
  campaign saves as before. A published event's tracking links only are listed.
  Deleting an event leaves its items, without their event and tracking link (no
  database check ties the two: the API does).
- **Posted links** are https, any site, no backslash, stored as parsed.
- **No posting, no email.** Nothing is sent to a social network or by email.
- **Without the migration** (`20270107000000_content_board.sql`) the page and
  its API answer 503.

**API** (`private, no-store`; all 404 with the flag off or for anyone but an
admin or the sales role, 401 signed out):

| Route | What |
| --- | --- |
| `GET /api/admin/content` | The board: `me`, `team`, `items` (with `results`), `campaigns`, the linked `events` |
| `GET /api/admin/content/events?q=` | Published events to link (to come, or ended in the last 60 days), by title or slug, 20 at most |
| `GET /api/admin/content/events/{eventId}/links` | A published event's tracking links to pick from (`id`, `label`); for the sales role 404 unless `salesSees` |
| `POST /api/admin/content/items` | A new item (201) |
| `PATCH /api/admin/content/items/{itemId}` | `{version, ...fields}`: only the fields given; a new event drops the old tracking link; the event, link and owner are checked again only when they change |
| `DELETE /api/admin/content/items/{itemId}` | 204 |
| `POST /api/admin/content/campaigns` | A new campaign (201) |
| `PATCH /api/admin/content/campaigns/{campaignId}` | `{version, name, goal, startsOn, endsOn, eventIds}` |
| `DELETE /api/admin/content/campaigns/{campaignId}` | 204; its items stay, in no campaign |

**Accepted limits.** The board loads every item at once (fine for hundreds;
revisit past a few thousand). There's no history of an item's moves beyond who
changed it last. The List's filters aren't kept in the address.
