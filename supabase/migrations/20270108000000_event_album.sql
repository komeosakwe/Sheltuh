-- Event album, slice 2 of event chat: photos (docs/architecture.md, "Event album").
--
-- Each event chat gets an album its members (and host) can add photos to and
-- view, read and written only through the API
-- (lib/server/handlers/event-album.ts). The files are in Cloudflare R2
-- (lib/server/object-storage.ts), never in the database: only their
-- details are here. The rules the API passes in (timing, the switch's
-- default, limits) are lib/event-album-rules.ts; what's kept, the caps and
-- for how long are fixed here.
--
--   * private.event_chats: album_enabled (the host's "Photos on"; null follows
--     the API's default, lib/event-album-rules.ts EVENT_ALBUM_ON_BY_DEFAULT)
--     and photo_last_seq (the album's photo counter).
--   * private.event_photo_uploads: the upload ids the API hands out, each for
--     one file the member's phone or browser PUTs to R2 at
--     staged/{event}/{account}/{upload}. Claimed once (claimed_at: a second
--     claim is refused); goes with the membership (its profile or account)
--     and with the chat; older than a day, deleted by the purge.
--   * private.event_photos: id is the public photoId, and is its upload's id;
--     the files are p/{event}/{photo}/full.jpg and thumb.webp. seq numbers an
--     event's photos 1, 2, 3, … under the event_chats row's lock, as messages
--     are. sha256 (of full.jpg) is unique per uploader and event: the same
--     image again is the one already there. A photo goes with its uploader's
--     membership (their profile or account) and with the chat. Caps, in the
--     database: 30 per member per event, 1,000 per event (trigger
--     event_photos_cap; lib/event-album-rules.ts has the same numbers).
--   * private.event_photo_removals: photos hidden or deleted recently, which
--     album reads hand back (`removedSince`). Kept 2 days.
--   * private.event_media_deletions: the files still to delete from R2,
--     filled by trigger event_photos_removed whenever a photo row goes (its
--     author, an admin, the profile, the account, the purge, the event), and
--     emptied by the 5-minute cron (lib/server/event-media-deletions.ts),
--     which retries what fails. No foreign keys: it outlives everything.
--   * private.album_report_copies: a photo report's copy of the photo (a WebP
--     of at most 512 KB, as report_photos'), goes with the report. Never made
--     for a photo reported as involving a child; deleted when a reporter who
--     counts reports it so (file_event_photo_report).
--   * private.event_chat_moderation_log: photo_id, and the actions 'remove',
--     'album_on', 'album_off' and 'album_admin_read' (hide, unhide and
--     auto_hide are shared with messages: one of message_id and photo_id).
--   * private.user_reports: target_type 'event_photo', album_photo_id (set
--     null once the photo is gone), the photo reasons (includes_me, child,
--     nudity, harassment, spam, other; user_report_additions' check widened
--     to match), one open report per reporter and photo.
--   * Functions (plpgsql, none security definer, search_path ''):
--     create_event_photo_upload, claim_event_photo_upload, add_event_photo,
--     set_event_photo_hidden, remove_event_photo, set_event_album_settings,
--     file_event_photo_report, save_album_report_copy, purge_event_media (replaced: photos with their
--     chat, plus photo removals and old upload ids), and the two triggers'.
--
-- Locks, in the chat's order: the account (key share), the event (key share),
-- the member row, then the event_chats row (adding a photo: its number and the
-- caps), then rate-limit rows. Hiding and removing lock only the photo's row.
--
-- Indexes:
--   * event_photos_event_seq_key (event_id, seq): every album page, and the
--     per-event cap's count.
--   * event_photos_uploader_sha256_key (event_id, uploader_id, sha256): the
--     duplicate check, the per-member cap's count, and (its prefix) the
--     composite foreign key's cascade from a member row.
--   * event_photo_uploads_member_idx (event_id, user_id): that foreign key's
--     cascade; event_photo_uploads_created_idx: the purge.
--   * event_photo_removals_event_idx (event_id, removed_at): the album's
--     "removed since", and the 2-day purge.
--   * event_media_deletions_due_idx (next_attempt_at): the cron's due rows.
--   * user_reports_album_photo_idx (partial): the set-null foreign key and the
--     auto-hide count; user_reports_open_album_photo_key: one open report.
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon,
-- authenticated or PUBLIC; every function pins its search_path, isn't
-- security definer and has execute revoked from PUBLIC, anon and
-- authenticated.
--
-- Apply it after 20270107000100_retention_jobs_event_media.sql, and before
-- deploying the app that uses it. Until it's applied every album route
-- answers 503 `event_album_unavailable` (lib/server/event-album.ts), and so do
-- reports by albumPhotoId; nothing else changes. The previous app keeps
-- working once it is (it never reads the new tables or columns; its admin
-- queue shows a photo report without its kind's label). The job that runs
-- private.purge_event_media() needs no change: it calls it by name.
--
-- Additive, not destructive to apply. Reversible, with data loss (every photo's
-- details, upload id, queued deletion, report copy and the photo reports):
-- with an app that no longer uses them deployed and the queue drained, delete
-- the 'event_photo' reports and the moderation log's rows with a photo_id or
-- the new actions, restore the user_reports checks (reasons and additions from
-- 20261231000500_profile_extras_event_reports.sql, target type from
-- 20270107000000_event_chat.sql) and the log's action check, drop the new
-- columns, indexes, triggers and functions, re-create purge_event_media from
-- 20270107000000_event_chat.sql, and drop the five tables. R2 keeps any file
-- not yet deleted until its lifecycle rule (docs/supabase-setup.md).

-- The site is live: any lock this file needs is waited for at most 5 seconds.
-- Past that it fails with 55P03 and, run as one query, changes nothing: run it
-- again. Reset at the end of the file.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

alter table private.event_chats
  -- The host's (or an admin's) "Photos on". Null: never set, so the API's default applies.
  add column album_enabled boolean,
  -- The last photo number given out; the next is photo_last_seq + 1.
  add column photo_last_seq bigint not null default 0 constraint event_chats_photo_last_seq_check check (photo_last_seq >= 0);

create table private.event_photo_uploads (
  -- The uploadId, and the photo's id once it's added.
  id uuid primary key,
  event_id uuid not null,
  user_id uuid not null,
  -- What the upload address was signed for (the file itself is checked by its bytes).
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer not null check (size_bytes between 1 and 8388608),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  -- Goes with the membership (the member's profile or account) and the chat.
  constraint event_photo_uploads_member_fkey foreign key (event_id, user_id)
    references private.event_chat_members (event_id, user_id) on delete cascade
);

create index event_photo_uploads_member_idx on private.event_photo_uploads (event_id, user_id);
create index event_photo_uploads_created_idx on private.event_photo_uploads (created_at);

create table private.event_photos (
  -- The public photoId: its upload's id.
  id uuid primary key,
  event_id uuid not null,
  seq bigint not null check (seq >= 1),
  uploader_id uuid not null,
  -- full.jpg's SHA-256.
  sha256 bytea not null check (octet_length(sha256) = 32),
  -- full.jpg's size in pixels, and both files' sizes in bytes.
  width integer not null check (width between 1 and 2048),
  height integer not null check (height between 1 and 2048),
  full_bytes integer not null check (full_bytes between 1 and 4194304),
  thumb_bytes integer not null check (thumb_bytes between 1 and 65536),
  -- Plain text, one line. The API cleans and checks it; this is the backstop.
  caption text check (char_length(caption) between 1 and 200),
  created_at timestamptz not null default now(),
  hidden_at timestamptz,
  hidden_by text check (hidden_by in ('host', 'admin', 'reports')),
  constraint event_photos_event_seq_key unique (event_id, seq),
  constraint event_photos_uploader_sha256_key unique (event_id, uploader_id, sha256),
  constraint event_photos_hidden_check check ((hidden_at is null) = (hidden_by is null)),
  -- A photo goes with its uploader's membership (their profile or account), and with the chat.
  constraint event_photos_member_fkey foreign key (event_id, uploader_id)
    references private.event_chat_members (event_id, user_id) on delete cascade
);

create table private.event_photo_removals (
  event_id uuid not null references private.event_chats (event_id) on delete cascade,
  -- No foreign key: the photo may be gone.
  photo_id uuid not null,
  removed_at timestamptz not null default now(),
  primary key (event_id, photo_id)
);

create index event_photo_removals_event_idx on private.event_photo_removals (event_id, removed_at);

create table private.event_media_deletions (
  id bigint generated always as identity primary key,
  -- Only ever a photo's file (no foreign key: the row outlives the photo, the event and everything).
  object_key text not null
    constraint event_media_deletions_key_check
      check (object_key ~ '^p/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(full\.jpg|thumb\.webp)$')
    constraint event_media_deletions_key_key unique,
  queued_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now()
);

create index event_media_deletions_due_idx on private.event_media_deletions (next_attempt_at);

alter table private.event_chat_moderation_log
  add column photo_id uuid,
  drop constraint event_chat_moderation_log_action_check,
  add constraint event_chat_moderation_log_action_check
    check (action in ('hide', 'unhide', 'auto_hide', 'mute', 'unmute', 'chat_on', 'chat_off', 'lock', 'unlock', 'admin_read',
                      'remove', 'album_on', 'album_off', 'album_admin_read')),
  add constraint event_chat_moderation_log_one_item check (num_nonnulls(message_id, photo_id) <= 1);

alter table private.event_photo_uploads enable row level security;
alter table private.event_photos enable row level security;
alter table private.event_photo_removals enable row level security;
alter table private.event_media_deletions enable row level security;

revoke all on private.event_photo_uploads, private.event_photos, private.event_photo_removals,
  private.event_media_deletions from public, anon, authenticated;
revoke all on sequence private.event_media_deletions_id_seq from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------

alter table private.user_reports
  add column album_photo_id uuid references private.event_photos (id) on delete set null,
  drop constraint user_reports_target_type_check,
  add constraint user_reports_target_type_check
    check (target_type in ('conversation', 'attendee', 'profile', 'event', 'event_message', 'event_photo')),
  drop constraint user_reports_reason_check,
  add constraint user_reports_reason_check check (
    case when target_type = 'event'
      then reason in ('did_not_happen', 'not_as_described', 'safety', 'scam', 'offensive', 'other')
    when target_type = 'event_photo'
      then reason in ('includes_me', 'child', 'nudity', 'harassment', 'spam', 'other')
      else reason in ('harassment', 'spam', 'inappropriate', 'impersonation', 'other')
    end),
  -- Only a photo report names an album photo, and it names nothing else.
  add constraint user_reports_event_photo_check check (
    (album_photo_id is null or target_type = 'event_photo')
    and (target_type <> 'event_photo' or (conversation_id is null and message_id is null and chat_message_id is null)));

create index user_reports_album_photo_idx on private.user_reports (album_photo_id) where album_photo_id is not null;

create unique index user_reports_open_album_photo_key on private.user_reports (reporter_id, album_photo_id)
  where status = 'open' and target_type = 'event_photo';

alter table private.user_report_additions
  drop constraint user_report_additions_reason_check,
  add constraint user_report_additions_reason_check
    check (reason in ('harassment', 'spam', 'inappropriate', 'impersonation', 'did_not_happen', 'not_as_described',
                      'safety', 'scam', 'offensive', 'other', 'includes_me', 'child', 'nudity'));

-- A photo report's copy of the photo. Goes with the report.
create table private.album_report_copies (
  report_id uuid primary key references private.user_reports (id) on delete cascade,
  image bytea not null check (octet_length(image) between 1 and 524288),
  created_at timestamptz not null default now()
);

alter table private.album_report_copies enable row level security;
revoke all on private.album_report_copies from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- The caps, whoever inserts: 1,000 photos per event and 30 per member
-- (lib/event-album-rules.ts EVENT_ALBUM_EVENT_PHOTO_CAP and
-- EVENT_ALBUM_MEMBER_PHOTO_CAP). Under the event_chats row's lock, so two
-- inserts at once can't both take the last place.
create function private.event_photos_cap() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from private.event_chats c where c.event_id = new.event_id for no key update;
  if (select count(*) from private.event_photos p where p.event_id = new.event_id) >= 1000 then
    raise exception 'event_photos_cap: the album is full' using errcode = '23514', constraint = 'event_photos_cap';
  end if;
  if (select count(*) from private.event_photos p where p.event_id = new.event_id and p.uploader_id = new.uploader_id) >= 30 then
    raise exception 'event_photos_cap: the member has added the most photos' using errcode = '23514', constraint = 'event_photos_cap';
  end if;
  return new;
end;
$$;

create trigger event_photos_cap before insert on private.event_photos
  for each row execute function private.event_photos_cap();

-- Every way a photo goes (its author, an admin, the profile, the account, the
-- purge, the event) queues its two files for deletion from R2, and is a
-- removal open albums are told about (not while the whole chat is going: its
-- row is gone by then, and there's no one left to tell).
create function private.event_photos_removed() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into private.event_media_deletions (object_key)
  values ('p/' || old.event_id || '/' || old.id || '/full.jpg'), ('p/' || old.event_id || '/' || old.id || '/thumb.webp')
  on conflict (object_key) do nothing;
  insert into private.event_photo_removals (event_id, photo_id)
  select old.event_id, old.id
   where exists (select 1 from private.event_chats c where c.event_id = old.event_id)
  on conflict (event_id, photo_id) do update set removed_at = now();
  return null;
end;
$$;

create trigger event_photos_removed after delete on private.event_photos
  for each row execute function private.event_photos_removed();

-- ---------------------------------------------------------------------------
-- Adding photos
-- ---------------------------------------------------------------------------

-- p_user_id asks to upload a photo to p_event_id's album: records an upload
-- id (the API then signs a PUT for staged/{event}/{account}/{upload}).
-- p_email: their confirmed address, or null. Members need a ticket
-- (p_needs_ticket; the host never does), the album on (p_default_on for a
-- null switch) and not locked, and the time between p_opens_before the start
-- and p_closes_after the end. Caps checked here too (cheap refusals first);
-- then p_limit per p_window per member ('event_album_uploads') and
-- p_platform_limit per p_platform_window across the platform.
-- Returns (result, upload_id):
--   'created'          upload_id is the new id
--   'not_found'        not in this chat, or the event isn't published
--   'suspended'        the account is suspended
--   'no_ticket'        a member who no longer holds a ticket
--   'album_off'        switched off or locked
--   'uploads_closed'   before it opens, or after it closes
--   'album_full'       the event's cap
--   'member_full'      the member's cap
--   'rate_limited'     the member's allowance
--   'platform_limited' the platform's
create function private.create_event_photo_upload(
  p_event_id uuid, p_user_id uuid, p_email text, p_content_type text, p_size_bytes integer,
  p_needs_ticket boolean, p_default_on boolean, p_opens_before interval, p_closes_after interval,
  p_member_cap integer, p_event_cap integer, p_limit integer, p_window interval,
  p_platform_limit integer, p_platform_window interval,
  out result text, out upload_id uuid)
language plpgsql
set search_path = ''
as $$
declare
  v_event record;
  v_host boolean;
  v_album record;
  v_error text;
begin
  perform 1 from auth.users u where u.id = p_user_id for key share;
  if not found then
    result := 'not_found';
    return;
  end if;
  if exists (select 1 from private.social_suspensions s where s.user_id = p_user_id) then
    result := 'suspended';
    return;
  end if;
  select e.status, e.ticketing_mode, e.starts_at, e.ends_at, o.owner_user_id, o.status::text as organiser_status
    into v_event
    from public.events e join public.organisers o on o.id = e.organiser_id
   where e.id = p_event_id
     for key share of e;
  if not found or v_event.status <> 'published' or v_event.ticketing_mode <> 'sheltuh' then
    result := 'not_found';
    return;
  end if;
  v_host := coalesce(v_event.owner_user_id = p_user_id and v_event.organiser_status = 'approved', false);
  perform 1 from private.event_chat_members x
   where x.event_id = p_event_id and x.user_id = p_user_id and x.left_at is null
     for key share;
  if not found then
    result := 'not_found';
    return;
  end if;
  if not v_host and p_needs_ticket
     and not exists (select 1 from private.member_held_tickets(p_user_id, p_email) h where h.event_id = p_event_id) then
    result := 'no_ticket';
    return;
  end if;
  select coalesce(c.album_enabled, p_default_on) and c.locked_at is null as enabled,
         (select count(*) from private.event_photos p where p.event_id = p_event_id) as photos,
         (select count(*) from private.event_photos p where p.event_id = p_event_id and p.uploader_id = p_user_id) as mine
    into v_album
    from private.event_chats c where c.event_id = p_event_id;
  if not coalesce(v_album.enabled, false) then
    result := 'album_off';
    return;
  end if;
  if now() < v_event.starts_at - p_opens_before or now() >= v_event.ends_at + p_closes_after then
    result := 'uploads_closed';
    return;
  end if;
  if v_album.photos >= p_event_cap then
    result := 'album_full';
    return;
  end if;
  if v_album.mine >= p_member_cap then
    result := 'member_full';
    return;
  end if;

  begin
    if not private.take_rate_limit(p_user_id, 'event_album_uploads', p_limit, p_window) then
      raise exception 'rate_limited' using errcode = 'P0001';
    end if;
    if not private.take_platform_rate_limit('event_album_uploads', p_platform_limit, p_platform_window) then
      raise exception 'platform_limited' using errcode = 'P0001';
    end if;
    insert into private.event_photo_uploads (id, event_id, user_id, content_type, size_bytes)
    values (gen_random_uuid(), p_event_id, p_user_id, p_content_type, p_size_bytes)
    returning id into upload_id;
  exception
    when raise_exception then
      get stacked diagnostics v_error = message_text;
      result := v_error;
      upload_id := null;
      return;
  end;
  result := 'created';
end;
$$;

-- p_user_id claims their upload p_upload_id to add it to p_event_id's album,
-- once: the API then fetches, checks and re-encodes the file, and calls
-- add_event_photo. The same gates as create_event_photo_upload, except time:
-- an upload asked for while uploads were open can still be added (within
-- p_claim_within of asking). p_limit per p_window per member
-- ('event_album_claims'), only for a claim that's made. A retry of an upload
-- already added passes the same gates (account, suspension, membership,
-- ticket, the switch and the lock) before it's 'added', so a retry never
-- hands links to someone who can no longer take part.
-- Returns (result, size_bytes):
--   'claimed'         size_bytes is what the upload address was signed for
--   'added'           already added (a retry): the photo is p_upload_id (the
--                     API shows it only if its uploader can still see it)
--   'gone'            no such upload of theirs here, too old, or claimed already
--   and 'not_found', 'suspended', 'no_ticket', 'album_off', 'uploads_closed',
--   'album_full', 'member_full', 'rate_limited' as create_event_photo_upload
create function private.claim_event_photo_upload(
  p_upload_id uuid, p_event_id uuid, p_user_id uuid, p_email text,
  p_needs_ticket boolean, p_default_on boolean, p_opens_before interval, p_closes_after interval, p_claim_within interval,
  p_member_cap integer, p_event_cap integer, p_limit integer, p_window interval,
  out result text, out size_bytes integer)
language plpgsql
set search_path = ''
as $$
declare
  v_event record;
  v_host boolean;
  v_album record;
  v_upload record;
begin
  perform 1 from auth.users u where u.id = p_user_id for key share;
  if not found then
    result := 'not_found';
    return;
  end if;
  if exists (select 1 from private.social_suspensions s where s.user_id = p_user_id) then
    result := 'suspended';
    return;
  end if;
  select e.status, e.ticketing_mode, e.starts_at, e.ends_at, o.owner_user_id, o.status::text as organiser_status
    into v_event
    from public.events e join public.organisers o on o.id = e.organiser_id
   where e.id = p_event_id
     for key share of e;
  if not found or v_event.status <> 'published' or v_event.ticketing_mode <> 'sheltuh' then
    result := 'not_found';
    return;
  end if;
  v_host := coalesce(v_event.owner_user_id = p_user_id and v_event.organiser_status = 'approved', false);
  perform 1 from private.event_chat_members x
   where x.event_id = p_event_id and x.user_id = p_user_id and x.left_at is null
     for key share;
  if not found then
    result := 'not_found';
    return;
  end if;
  if not v_host and p_needs_ticket
     and not exists (select 1 from private.member_held_tickets(p_user_id, p_email) h where h.event_id = p_event_id) then
    result := 'no_ticket';
    return;
  end if;
  select coalesce(c.album_enabled, p_default_on) and c.locked_at is null as enabled,
         (select count(*) from private.event_photos p where p.event_id = p_event_id) as photos,
         (select count(*) from private.event_photos p where p.event_id = p_event_id and p.uploader_id = p_user_id) as mine
    into v_album
    from private.event_chats c where c.event_id = p_event_id;
  if not coalesce(v_album.enabled, false) then
    result := 'album_off';
    return;
  end if;
  -- A retry of an upload already added: only now, past every gate above.
  if exists (select 1 from private.event_photos p
              where p.id = p_upload_id and p.event_id = p_event_id and p.uploader_id = p_user_id) then
    result := 'added';
    return;
  end if;
  select u.size_bytes, u.created_at, u.claimed_at into v_upload
    from private.event_photo_uploads u
   where u.id = p_upload_id and u.event_id = p_event_id and u.user_id = p_user_id
     for no key update;
  if not found or v_upload.claimed_at is not null or v_upload.created_at <= now() - p_claim_within then
    result := 'gone';
    return;
  end if;
  if v_upload.created_at < v_event.starts_at - p_opens_before or v_upload.created_at >= v_event.ends_at + p_closes_after then
    result := 'uploads_closed';
    return;
  end if;
  if v_album.photos >= p_event_cap then
    result := 'album_full';
    return;
  end if;
  if v_album.mine >= p_member_cap then
    result := 'member_full';
    return;
  end if;
  if not private.take_rate_limit(p_user_id, 'event_album_claims', p_limit, p_window) then
    result := 'rate_limited';
    return;
  end if;
  update private.event_photo_uploads u set claimed_at = now() where u.id = p_upload_id;
  size_bytes := v_upload.size_bytes;
  result := 'claimed';
end;
$$;

-- Adds p_user_id's claimed upload p_upload_id to p_event_id's album as a
-- photo (its id is the upload's), once its files are written: full.jpg's
-- SHA-256, its size in pixels, both files' sizes, an optional caption
-- (cleaned by the API). Re-checks who they are with the chat row locked, as
-- sending a message does; the caps as the trigger does.
-- Returns (result, photo_id):
--   'added'       photo_id is the new photo (p_upload_id)
--   'duplicate'   already added, or the same image of theirs is in the album:
--                 photo_id is that one (nothing was added). Only past every
--                 other gate, as claim_event_photo_upload's 'added'.
--   'gone'        the upload isn't theirs, or wasn't claimed
--   and 'not_found', 'suspended', 'no_ticket', 'album_off', 'album_full',
--   'member_full' as create_event_photo_upload
create function private.add_event_photo(
  p_upload_id uuid, p_event_id uuid, p_user_id uuid, p_email text, p_needs_ticket boolean, p_default_on boolean,
  p_sha256 bytea, p_width integer, p_height integer, p_full_bytes integer, p_thumb_bytes integer, p_caption text,
  p_member_cap integer, p_event_cap integer,
  out result text, out photo_id uuid)
language plpgsql
set search_path = ''
as $$
declare
  v_event record;
  v_host boolean;
  v_chat record;
  v_seq bigint;
begin
  perform 1 from auth.users u where u.id = p_user_id for key share;
  if not found then
    result := 'not_found';
    return;
  end if;
  if exists (select 1 from private.social_suspensions s where s.user_id = p_user_id) then
    result := 'suspended';
    return;
  end if;
  select e.status, e.ticketing_mode, o.owner_user_id, o.status::text as organiser_status
    into v_event
    from public.events e join public.organisers o on o.id = e.organiser_id
   where e.id = p_event_id
     for key share of e;
  if not found or v_event.status <> 'published' or v_event.ticketing_mode <> 'sheltuh' then
    result := 'not_found';
    return;
  end if;
  v_host := coalesce(v_event.owner_user_id = p_user_id and v_event.organiser_status = 'approved', false);
  perform 1 from private.event_chat_members x
   where x.event_id = p_event_id and x.user_id = p_user_id and x.left_at is null
     for key share;
  if not found then
    result := 'not_found';
    return;
  end if;
  if not v_host and p_needs_ticket
     and not exists (select 1 from private.member_held_tickets(p_user_id, p_email) h where h.event_id = p_event_id) then
    result := 'no_ticket';
    return;
  end if;
  if not exists (select 1 from private.event_photo_uploads u
                  where u.id = p_upload_id and u.event_id = p_event_id and u.user_id = p_user_id
                    and u.claimed_at is not null) then
    result := 'gone';
    return;
  end if;

  -- The chat row: held until commit, so numbers are given out (and the caps counted) one at a time.
  select coalesce(c.album_enabled, p_default_on) and c.locked_at is null as enabled into v_chat
    from private.event_chats c where c.event_id = p_event_id
     for no key update;
  if not found or not v_chat.enabled then
    result := 'album_off';
    return;
  end if;
  -- Already added (this upload), or the same image of theirs: only now, past every gate above.
  select p.id into photo_id from private.event_photos p
   where p.event_id = p_event_id and p.uploader_id = p_user_id and (p.id = p_upload_id or p.sha256 = p_sha256)
   order by p.id = p_upload_id desc
   limit 1;
  if found then
    result := 'duplicate';
    return;
  end if;
  if (select count(*) from private.event_photos p where p.event_id = p_event_id) >= p_event_cap then
    result := 'album_full';
    return;
  end if;
  if (select count(*) from private.event_photos p where p.event_id = p_event_id and p.uploader_id = p_user_id) >= p_member_cap then
    result := 'member_full';
    return;
  end if;

  update private.event_chats c set photo_last_seq = c.photo_last_seq + 1, updated_at = now()
   where c.event_id = p_event_id
  returning c.photo_last_seq into v_seq;
  insert into private.event_photos (id, event_id, seq, uploader_id, sha256, width, height, full_bytes, thumb_bytes, caption)
  values (p_upload_id, p_event_id, v_seq, p_user_id, p_sha256, p_width, p_height, p_full_bytes, p_thumb_bytes, p_caption)
  returning id into photo_id;
  result := 'added';
end;
$$;

-- ---------------------------------------------------------------------------
-- Moderation
-- ---------------------------------------------------------------------------

-- Hides (p_hidden) or shows again a photo of p_event_id's album, as
-- set_event_chat_message_hidden does a message: the host or an admin
-- (p_is_admin); only the photo's row is locked; the host's allowance is the
-- chat's ('event_chat_moderation', shared with messages and timeouts).
-- Returns (result, hidden_by): 'hidden', 'shown', 'unchanged', 'not_found',
-- 'hidden_by_sheltuh', 'rate_limited'.
create function private.set_event_photo_hidden(
  p_event_id uuid, p_photo_id uuid, p_actor_id uuid, p_is_admin boolean, p_hidden boolean, p_reason text,
  p_limit integer, p_window interval,
  out result text, out hidden_by text)
language plpgsql
set search_path = ''
as $$
declare
  v_hidden_at timestamptz;
begin
  if not p_is_admin and not private.is_event_chat_host(p_event_id, p_actor_id) then
    result := 'not_found';
    return;
  end if;
  select p.hidden_at, p.hidden_by into v_hidden_at, hidden_by
    from private.event_photos p
   where p.id = p_photo_id and p.event_id = p_event_id
     for no key update;
  if not found then
    result := 'not_found';
    return;
  end if;

  if p_hidden then
    if v_hidden_at is not null then
      result := 'unchanged';
      return;
    end if;
    if not p_is_admin and not private.take_rate_limit(p_actor_id, 'event_chat_moderation', p_limit, p_window) then
      result := 'rate_limited';
      hidden_by := null;
      return;
    end if;
    hidden_by := case when p_is_admin then 'admin' else 'host' end;
    update private.event_photos p set hidden_at = now(), hidden_by = set_event_photo_hidden.hidden_by
     where p.id = p_photo_id;
    insert into private.event_photo_removals (event_id, photo_id) values (p_event_id, p_photo_id)
    on conflict (event_id, photo_id) do update set removed_at = now();
    result := 'hidden';
  else
    if v_hidden_at is null then
      result := 'unchanged';
      return;
    end if;
    if not p_is_admin and hidden_by <> 'host' then
      result := 'hidden_by_sheltuh';
      return;
    end if;
    if not p_is_admin and not private.take_rate_limit(p_actor_id, 'event_chat_moderation', p_limit, p_window) then
      result := 'rate_limited';
      return;
    end if;
    update private.event_photos p set hidden_at = null, hidden_by = null where p.id = p_photo_id;
    delete from private.event_photo_removals r where r.event_id = p_event_id and r.photo_id = p_photo_id;
    hidden_by := null;
    result := 'shown';
  end if;

  insert into private.event_chat_moderation_log (event_id, host_user_id, admin_id, action, photo_id, reason)
  values (p_event_id, case when p_is_admin then null else p_actor_id end, case when p_is_admin then p_actor_id end,
          case when p_hidden then 'hide' else 'unhide' end, p_photo_id, p_reason);
end;
$$;

-- An admin removes a photo for good: its row goes (trigger
-- event_photos_removed queues both files for deletion and tells open
-- albums), reports keep their copies. Logged. Returns 'removed' or
-- 'not_found'.
create function private.remove_event_photo(p_event_id uuid, p_photo_id uuid, p_admin_id uuid, p_reason text)
returns text
language plpgsql
set search_path = ''
as $$
begin
  delete from private.event_photos p where p.id = p_photo_id and p.event_id = p_event_id;
  if not found then
    return 'not_found';
  end if;
  insert into private.event_chat_moderation_log (event_id, admin_id, action, photo_id, reason)
  values (p_event_id, p_admin_id, 'remove', p_photo_id, p_reason);
  return 'removed';
end;
$$;

-- The host (or an admin, p_is_admin) switches p_event_id's album on or off,
-- as set_event_chat_settings does the chat (the same locks, results and
-- allowance rules; its own bucket, 'event_album_settings'). Turning it on
-- while an admin has locked the chat is 'locked'.
-- Returns (result, enabled, locked).
create function private.set_event_album_settings(
  p_event_id uuid, p_actor_id uuid, p_is_admin boolean, p_enabled boolean, p_default_on boolean,
  p_limit integer, p_window interval,
  out result text, out enabled boolean, out locked boolean)
language plpgsql
set search_path = ''
as $$
declare
  v_org record;
  v_mode text;
  v_current boolean;
  v_locked timestamptz;
begin
  if p_enabled is null then
    raise exception 'set_event_album_settings: p_enabled is missing' using errcode = '22023';
  end if;
  perform 1 from auth.users u where u.id = p_actor_id for key share;
  if not found then
    result := 'not_found';
    return;
  end if;
  select o.id, o.status::text as status, o.owner_user_id into v_org
    from public.events e join public.organisers o on o.id = e.organiser_id
   where e.id = p_event_id
     for share of o;
  if not found or (not p_is_admin and v_org.owner_user_id is distinct from p_actor_id) then
    result := 'not_found';
    return;
  end if;
  if not p_is_admin and v_org.status <> 'approved' then
    result := 'not_approved';
    return;
  end if;
  select e.ticketing_mode::text into v_mode from public.events e where e.id = p_event_id for key share;
  if v_mode <> 'sheltuh' then
    result := 'external';
    return;
  end if;

  insert into private.event_chats (event_id) values (p_event_id) on conflict (event_id) do nothing;
  select c.album_enabled, c.locked_at into v_current, v_locked
    from private.event_chats c where c.event_id = p_event_id
     for update;
  enabled := coalesce(v_current, p_default_on) and v_locked is null;
  locked := v_locked is not null;
  if enabled = p_enabled then
    result := 'unchanged';
    return;
  end if;
  if p_enabled and v_locked is not null then
    result := 'locked';
    return;
  end if;
  if not p_is_admin and not private.take_rate_limit(p_actor_id, 'event_album_settings', p_limit, p_window) then
    result := 'rate_limited';
    return;
  end if;

  update private.event_chats c set album_enabled = p_enabled, updated_at = now() where c.event_id = p_event_id;
  insert into private.event_chat_moderation_log (event_id, host_user_id, admin_id, action)
  values (p_event_id, case when p_is_admin then null else p_actor_id end, case when p_is_admin then p_actor_id end,
          case when p_enabled then 'album_on' else 'album_off' end);
  enabled := p_enabled;
  result := 'updated';
end;
$$;

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------

-- p_reporter_id reports a photo in an album whose chat they're (or were) in,
-- keeping copies of its caption and its uploader's display name (the API
-- adds a copy of the image after, with private.save_album_report_copy,
-- unless copy_wanted is false). One open report per reporter and photo:
-- another adds to it. Hidden until an admin looks:
--   * at once, for a reason in p_instant_reasons (includes_me, child), new or
--     added, from a reporter who counts now: in the chat (not left), not
--     suspended, holding a ticket (p_needs_ticket; the host needs none). Any
--     photo, the host's too: a child's safety and someone's own image come
--     first;
--   * once p_auto_hide different members who count, and were in the chat
--     before the photo was added, have reported it (not dismissed). Never
--     the host's own photos this way.
-- A 'child' report (or addition) locks the photo's row for update. Copies:
--   * none is made of a photo anyone has reported as involving a child (any
--     reporter: refusing to make one is always safe), and save_album_report_copy
--     refuses one being saved at that moment;
--   * copies other reports already kept are deleted only by a 'child' report
--     from a reporter who counts (the one that also hides the photo at once).
--     From anyone else (a former member, a suspended one, one without a
--     ticket) it is filed for admins and blocks new copies, but the copies
--     already kept stay as evidence: it can't be used to wipe them.
-- copy_wanted: a new report, whose reason isn't 'child', about a photo no
-- one has reported as involving a child.
-- Returns (result, new_report_id, filed_at, copy_wanted): 'filed',
-- 'already_open', 'not_found', 'self', 'rate_limited'.
create function private.file_event_photo_report(
  p_reporter_id uuid, p_photo_id uuid, p_reason text, p_details text, p_limit integer, p_window interval,
  p_auto_hide integer, p_instant_reasons text[], p_needs_ticket boolean,
  out result text, out new_report_id uuid, out filed_at timestamptz, out copy_wanted boolean)
language plpgsql
set search_path = ''
as $$
declare
  v_photo record;
  v_name text;
  v_counts boolean;
  v_hide boolean;
  v_done boolean := false;
begin
  copy_wanted := false;
  -- Both accounts first, in order, as private.delete_account, so a deletion of either waits.
  perform 1 from auth.users u
   where u.id = p_reporter_id or u.id = (select p.uploader_id from private.event_photos p where p.id = p_photo_id)
   order by u.id
     for key share;
  if p_reason = 'child' then
    select p.event_id, p.uploader_id, p.caption, p.created_at into v_photo
      from private.event_photos p where p.id = p_photo_id
       for update;
  else
    select p.event_id, p.uploader_id, p.caption, p.created_at into v_photo
      from private.event_photos p where p.id = p_photo_id
       for key share;
  end if;
  if not found
     or not exists (select 1 from private.event_chat_members x where x.event_id = v_photo.event_id and x.user_id = p_reporter_id) then
    result := 'not_found';
    return;
  end if;
  if v_photo.uploader_id = p_reporter_id then
    result := 'self';
    return;
  end if;

  for attempt in 1..3 loop
    select r.id, r.created_at into new_report_id, filed_at
      from private.user_reports r
     where r.reporter_id = p_reporter_id and r.album_photo_id = p_photo_id
       and r.status = 'open' and r.target_type = 'event_photo'
       for no key update;
    if found then
      result := private.add_to_open_report(new_report_id, p_reporter_id, p_reason, p_details, p_limit, p_window);
      if result = 'rate_limited' then
        new_report_id := null;
        filed_at := null;
        return;
      end if;
      v_done := true;
      exit;
    end if;

    v_name := private.event_chat_display_name(v_photo.event_id, v_photo.uploader_id);
    begin
      if not private.take_rate_limit(p_reporter_id, 'user_reports', p_limit, p_window) then
        raise exception 'rate limited' using errcode = 'P0001';
      end if;
      insert into private.user_reports (reporter_id, reported_user_id, target_type, event_id, album_photo_id,
                                        reason, details, reported_display_name, message_body)
      values (p_reporter_id, v_photo.uploader_id, 'event_photo', v_photo.event_id, p_photo_id,
              p_reason, p_details, v_name, v_photo.caption)
      returning id, created_at into new_report_id, filed_at;
    exception
      when raise_exception then
        result := 'rate_limited';
        new_report_id := null;
        filed_at := null;
        return;
      when unique_violation then
        continue;
      when foreign_key_violation then
        result := 'not_found';
        new_report_id := null;
        filed_at := null;
        return;
    end;
    result := 'filed';
    v_done := true;
    exit;
  end loop;
  if not v_done then
    raise exception 'file_event_photo_report: gave up' using errcode = '40001';
  end if;

  -- Whether this reporter counts now (see above).
  v_counts := exists (
    select 1 from private.event_chat_members x
      join auth.users u on u.id = x.user_id
     where x.event_id = v_photo.event_id and x.user_id = p_reporter_id and x.left_at is null
       and not exists (select 1 from private.social_suspensions s where s.user_id = p_reporter_id)
       and (not p_needs_ticket
            or private.is_event_chat_host(v_photo.event_id, p_reporter_id)
            or exists (select 1
                         from private.member_held_tickets(p_reporter_id,
                                case when u.email_confirmed_at is not null then u.email end) h
                        where h.event_id = v_photo.event_id)));
  v_hide := (v_counts and p_reason = any(p_instant_reasons))
    or (not private.is_event_chat_host(v_photo.event_id, v_photo.uploader_id)
        and (select count(distinct r.reporter_id)
               from private.user_reports r
               join private.event_chat_members x on x.event_id = v_photo.event_id and x.user_id = r.reporter_id
               join auth.users u on u.id = r.reporter_id
              where r.album_photo_id = p_photo_id and r.status <> 'dismissed'
                and x.left_at is null and x.joined_at <= v_photo.created_at
                and not exists (select 1 from private.social_suspensions s where s.user_id = r.reporter_id)
                and (not p_needs_ticket
                     or private.is_event_chat_host(v_photo.event_id, r.reporter_id)
                     or exists (select 1
                                  from private.member_held_tickets(r.reporter_id,
                                         case when u.email_confirmed_at is not null then u.email end) h
                                 where h.event_id = v_photo.event_id))) >= p_auto_hide);
  if v_hide then
    update private.event_photos p set hidden_at = now(), hidden_by = 'reports'
     where p.id = p_photo_id and p.hidden_at is null;
    if found then
      insert into private.event_photo_removals (event_id, photo_id) values (v_photo.event_id, p_photo_id)
      on conflict (event_id, photo_id) do update set removed_at = now();
      insert into private.event_chat_moderation_log (event_id, action, photo_id)
      values (v_photo.event_id, 'auto_hide', p_photo_id);
    end if;
  end if;

  if p_reason = 'child' and v_counts then
    delete from private.album_report_copies c
     using private.user_reports r
     where r.id = c.report_id and r.album_photo_id = p_photo_id;
  end if;
  copy_wanted := result = 'filed' and p_reason <> 'child'
    and not exists (select 1 from private.user_reports r where r.album_photo_id = p_photo_id and r.reason = 'child')
    and not exists (select 1 from private.user_report_additions a join private.user_reports r on r.id = a.report_id
                     where r.album_photo_id = p_photo_id and a.reason = 'child');
end;
$$;

-- Saves p_report_id's copy of its photo (a WebP the API made from the
-- photo's full.jpg after the report was filed). Under the photo's row lock
-- (for update, as a 'child' report takes it), then checked afresh: nothing is
-- saved for a photo anyone has reported as involving a child, or one that's
-- gone. Returns 'saved', 'exists', 'child' or 'gone'.
create function private.save_album_report_copy(p_report_id uuid, p_image bytea)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_photo uuid;
begin
  select r.album_photo_id into v_photo from private.user_reports r
   where r.id = p_report_id and r.target_type = 'event_photo';
  if v_photo is null then
    return 'gone';
  end if;
  perform 1 from private.event_photos p where p.id = v_photo for update;
  if not found then
    return 'gone';
  end if;
  if exists (select 1 from private.user_reports r where r.album_photo_id = v_photo and r.reason = 'child')
     or exists (select 1 from private.user_report_additions a join private.user_reports r on r.id = a.report_id
                 where r.album_photo_id = v_photo and a.reason = 'child') then
    return 'child';
  end if;
  insert into private.album_report_copies (report_id, image) values (p_report_id, p_image)
  on conflict (report_id) do nothing;
  return case when found then 'saved' else 'exists' end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Retention
-- ---------------------------------------------------------------------------

-- Replaces 20270107000000_event_chat.sql's (its result gains columns, so it's
-- dropped first; the daily job calls it by name). Daily
-- (private.retention_jobs): every chat whose event ended more than 90 days
-- ago, its album first (each photo's files queued for deletion by trigger
-- event_photos_removed), then the chat with its members, messages and
-- removals (lib/event-chat-rules.ts EVENT_MEDIA_KEEP_DAYS: the two must
-- agree); message and photo removals older than 2 days; upload ids older than
-- a day (they can't be added after an hour); log entries older than 2 years.
-- Reports keep their copies (chat_message_id and album_photo_id are set
-- null). Idempotent.
drop function private.purge_event_media();

create function private.purge_event_media(
  out chats_deleted integer, out removals_deleted integer, out log_entries_deleted integer,
  out photos_deleted integer, out photo_removals_deleted integer, out uploads_deleted integer)
language plpgsql
set search_path = ''
as $$
begin
  delete from private.event_photos p
   using public.events e
   where e.id = p.event_id and e.ends_at < now() - interval '90 days';
  get diagnostics photos_deleted = row_count;

  delete from private.event_chats c
   using public.events e
   where e.id = c.event_id and e.ends_at < now() - interval '90 days';
  get diagnostics chats_deleted = row_count;

  delete from private.event_chat_removals r where r.removed_at < now() - interval '2 days';
  get diagnostics removals_deleted = row_count;

  delete from private.event_photo_removals r where r.removed_at < now() - interval '2 days';
  get diagnostics photo_removals_deleted = row_count;

  delete from private.event_photo_uploads u where u.created_at < now() - interval '1 day';
  get diagnostics uploads_deleted = row_count;

  delete from private.event_chat_moderation_log l where l.created_at < now() - interval '2 years';
  get diagnostics log_entries_deleted = row_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function private.event_photos_cap() from public, anon, authenticated;
revoke all on function private.event_photos_removed() from public, anon, authenticated;
revoke all on function private.create_event_photo_upload(uuid, uuid, text, text, integer, boolean, boolean, interval, interval,
  integer, integer, integer, interval, integer, interval) from public, anon, authenticated;
revoke all on function private.claim_event_photo_upload(uuid, uuid, uuid, text, boolean, boolean, interval, interval, interval,
  integer, integer, integer, interval) from public, anon, authenticated;
revoke all on function private.add_event_photo(uuid, uuid, uuid, text, boolean, boolean, bytea, integer, integer, integer,
  integer, text, integer, integer) from public, anon, authenticated;
revoke all on function private.set_event_photo_hidden(uuid, uuid, uuid, boolean, boolean, text, integer, interval)
  from public, anon, authenticated;
revoke all on function private.remove_event_photo(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function private.set_event_album_settings(uuid, uuid, boolean, boolean, boolean, integer, interval)
  from public, anon, authenticated;
revoke all on function private.file_event_photo_report(uuid, uuid, text, text, integer, interval, integer, text[], boolean)
  from public, anon, authenticated;
revoke all on function private.save_album_report_copy(uuid, bytea) from public, anon, authenticated;
revoke all on function private.purge_event_media() from public, anon, authenticated;

reset lock_timeout;
