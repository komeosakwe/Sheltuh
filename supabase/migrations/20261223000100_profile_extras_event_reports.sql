-- Profile covers, interests and links, and reports about events
-- (docs/architecture.md, "Member profiles", "Covers, links and interests",
-- and "Event reports"; the app's Figma F1, F2, U1, H9 and H10).
--
--   * private.profile_covers: a member's cover photo, as the server
--     re-encoded it (lib/server/member-cover.ts): 1560 x 768 and 780 x 384
--     WebP, no metadata. Stored and served like private.profile_avatars.
--   * private.profile_extras: up to 5 interests from a fixed list, a Spotify
--     path (organisers.spotify_path's rule) and up to 3 other https links
--     (private.external_ticket_url_ok's rule: a public DNS name, no
--     credentials, port, IP address or link shortener; at most 300
--     characters). No row means none.
--     Both reference profiles, on delete cascade, so they go with the
--     profile and the account. Both are seen by whoever may see the profile
--     (private.member_profile_visible, checked by the API). Everyone starts
--     with none, so nothing existing is shown.
--   * private.profile_interests_ok, private.profile_links_ok: the checks.
--   * private.user_reports: target_type 'event' with its own reasons
--     (did_not_happen, not_as_described, safety, scam, offensive, other) and
--     a copy of the title when reported (reported_event_title). An event
--     report names nobody (reported_user_id is null, by constraint). Profile
--     reports also copy the cover (reported_cover_sha256, into
--     private.report_photos) and links (reported_links).
--   * private.file_event_report: files one. A published event, or one the
--     reporter has a ticket or a refunded order for; one open report per
--     reporter and event (user_reports_open_event_key).
--   * private.user_report_additions, private.add_to_open_report: what the
--     same person reports again while their event or profile report is open is
--     kept beside it (reason, details, when) and counts towards the same daily
--     limit; saying the same thing again adds nothing.
--   * Redefined, same signatures: private.file_profile_report and
--     private.admin_remove_profile_content (from
--     20261201000100_member_usernames.sql; the removed-fields check allows
--     'cover' and 'links'), private.resolve_report (from
--     20261003000000_messages.sql: action 'action' closes an event report as
--     actioned and suspends nobody; 'suspend' isn't for events nor 'action'
--     for members, 'not_applicable'; now a wrapper over the new
--     private.resolve_report_seen, which also refuses to close a report
--     something was added to since the admin saw it), private.purge_social_data (from
--     20261223000000_member_social.sql: keeps a photo copy a report's cover
--     uses; its schedule is unaffected).
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon,
-- authenticated or PUBLIC; every function pins its search_path, isn't security
-- definer and has execute revoked from PUBLIC, anon and authenticated.
--
-- Indexes: covers and extras are read by primary key.
-- user_reports_open_event_key serves the one-open-report rule and its lookup;
-- user_reports_cover_sha256_idx the purge's "still referenced?" and the
-- foreign key's checks when a photo copy is deleted.
-- user_report_additions_report_idx a report's additions, and their cascade.
--
-- Needs the UPDATE privilege on auth.users (reports key-share-lock the
-- accounts), as 20261223000000_member_social.sql does. Its foreign keys to
-- profiles block writes to that table until it commits: run it off-peak.
--
-- Apply it after 20261223000000_member_social.sql and before deploying the
-- app. Until it's applied the new app works as the previous one did, and what
-- needs this file answers 503 (lib/server/profile-extras.ts). The previous
-- app keeps working once it is (it can dismiss an event report, not suspend
-- for one).
--
-- Additive, not destructive to apply. Reversible, with data loss (covers,
-- interests, links, event reports): with an app that no longer uses them
-- deployed, delete the event reports, restore the four functions from the
-- files named above and the three checks from 20261003000000_messages.sql,
-- 20261024000100_member_profiles.sql and 20261201000100_member_usernames.sql
-- (after editing log rows that name 'cover' or 'links'), drop the three new
-- user_reports columns, the new functions and the three tables.

-- The site is live: any lock this file needs is waited for at most 5 seconds.
-- Past that it fails with 55P03 and, run as one query, changes nothing: run it
-- again. Reset at the end of the file.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Covers
-- ---------------------------------------------------------------------------

create table private.profile_covers (
  user_id uuid primary key references public.profiles (user_id) on delete cascade,
  -- Always WebP, made by the server. `image` has report_photos' bound: a report copies it there.
  image bytea not null check (octet_length(image) between 1 and 524288),
  small bytea not null check (octet_length(small) between 1 and 196608),
  updated_at timestamptz not null default now()
);

alter table private.profile_covers enable row level security;
revoke all on table private.profile_covers from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Interests and links
-- ---------------------------------------------------------------------------

-- The ids are lib/member-profile-extras.ts MEMBER_INTERESTS.
create function private.profile_interests_ok(p_interests text[]) returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_interests is not null
     and cardinality(p_interests) <= 5
     and p_interests <@ array['live-music', 'art', 'pop-ups', 'fashion', 'film', 'food-and-drink', 'markets', 'clubs',
                              'theatre', 'workshops']::text[]
     and (select count(distinct i) from unnest(p_interests) i) = cardinality(p_interests);
$$;

create function private.profile_links_ok(p_links text[]) returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_links is not null
     and cardinality(p_links) <= 3
     and not exists (select 1 from unnest(p_links) l
                      where l is null or char_length(l) > 300 or not private.external_ticket_url_ok(l))
     and (select count(distinct l) from unnest(p_links) l) = cardinality(p_links);
$$;

create table private.profile_extras (
  user_id uuid primary key references public.profiles (user_id) on delete cascade,
  interests text[] not null default '{}' constraint profile_extras_interests_check check (private.profile_interests_ok(interests)),
  -- https://open.spotify.com/<spotify_path>: organisers_spotify_path_check's pattern.
  spotify_path text constraint profile_extras_spotify_path_check
    check (spotify_path ~ '^((artist|show)/[A-Za-z0-9]{22}|user/[A-Za-z0-9][A-Za-z0-9._-]{0,63})$'),
  links text[] not null default '{}' constraint profile_extras_links_check check (private.profile_links_ok(links)),
  updated_at timestamptz not null default now()
);

alter table private.profile_extras enable row level security;
revoke all on table private.profile_extras from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------

alter table private.user_reports
  add column reported_event_title text check (char_length(reported_event_title) >= 1),
  add column reported_cover_sha256 bytea references private.report_photos (sha256),
  add column reported_links text[] check (cardinality(reported_links) between 1 and 4),
  drop constraint user_reports_target_type_check,
  add constraint user_reports_target_type_check check (target_type in ('conversation', 'attendee', 'profile', 'event')),
  drop constraint user_reports_reason_check,
  add constraint user_reports_reason_check check (
    case when target_type = 'event'
      then reason in ('did_not_happen', 'not_as_described', 'safety', 'scam', 'offensive', 'other')
      else reason in ('harassment', 'spam', 'inappropriate', 'impersonation', 'other')
    end),
  -- An event report is about the event: it names no member, and always says which event it was.
  add constraint user_reports_event_check check (
    (target_type = 'event') = (reported_event_title is not null)
    and (target_type <> 'event' or (reported_user_id is null and conversation_id is null and message_id is null)));

create index user_reports_cover_sha256_idx on private.user_reports (reported_cover_sha256)
  where reported_cover_sha256 is not null;

create unique index user_reports_open_event_key on private.user_reports (reporter_id, event_id)
  where status = 'open' and target_type = 'event';

-- What the same person reported again while their report was still open: kept
-- beside it, so nothing they said is lost. Goes with the report.
create table private.user_report_additions (
  id bigint generated always as identity primary key,
  report_id uuid not null references private.user_reports (id) on delete cascade,
  reason text not null check (reason in ('harassment', 'spam', 'inappropriate', 'impersonation', 'did_not_happen',
                                         'not_as_described', 'safety', 'scam', 'offensive', 'other')),
  details text check (char_length(details) between 1 and 1000),
  created_at timestamptz not null default now()
);

create index user_report_additions_report_idx on private.user_report_additions (report_id, id);

alter table private.user_report_additions enable row level security;
revoke all on table private.user_report_additions from public, anon, authenticated;

-- Adds to p_reporter_id's open report, which the caller has locked. Returns
-- 'already_open' (added, or there was nothing in it they hadn't said: a
-- double tap or a retry, which uses no allowance) or 'rate_limited' (over
-- p_limit reports and additions per p_window: not added).
create function private.add_to_open_report(
  p_report_id uuid, p_reporter_id uuid, p_reason text, p_details text, p_limit integer, p_window interval)
returns text
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1 from (
      select r.reason, r.details from private.user_reports r where r.id = p_report_id
      union all
      select a.reason, a.details from private.user_report_additions a where a.report_id = p_report_id) said
     where said.reason = p_reason and (p_details is null or said.details = p_details)) then
    return 'already_open';
  end if;
  if not private.take_rate_limit(p_reporter_id, 'user_reports', p_limit, p_window) then
    return 'rate_limited';
  end if;
  insert into private.user_report_additions (report_id, reason, details) values (p_report_id, p_reason, p_details);
  return 'already_open';
end;
$$;

-- Files p_reporter_id's report about an event, with a copy of its title.
-- p_email: the reporter's confirmed address, or null. Returns (result,
-- new_report_id, filed_at):
--   'filed'         a new report
--   'already_open'  they have an open one about it: that one, with this added
--                   to it (private.add_to_open_report)
--   'not_found'     no such event, or one that isn't published and that they
--                   hold no ticket or refunded order for
--   'self'          their own event
--   'rate_limited'  over p_limit reports (of any kind) per p_window
create function private.file_event_report(
  p_reporter_id uuid, p_email text, p_event_id uuid, p_reason text, p_details text, p_limit integer, p_window interval,
  out result text, out new_report_id uuid, out filed_at timestamptz)
language plpgsql
set search_path = ''
as $$
declare
  v_title text;
  v_status public.event_status;
  v_owner uuid;
begin
  -- The account first, as private.delete_account, so its deletion waits.
  perform 1 from auth.users u where u.id = p_reporter_id for key share;
  select e.title, e.status, o.owner_user_id into v_title, v_status, v_owner
    from public.events e join public.organisers o on o.id = e.organiser_id
   where e.id = p_event_id
     for key share of e;
  if not found then
    result := 'not_found';
    return;
  end if;
  if v_owner = p_reporter_id then
    result := 'self';
    return;
  end if;
  if v_status <> 'published'
     and not exists (select 1 from private.member_held_tickets(p_reporter_id, p_email) h where h.event_id = p_event_id)
     and not exists (select 1 from public.orders o
                      where lower(o.buyer_email) = lower(p_email) and o.event_id = p_event_id
                        and o.status in ('refunded', 'oversold_refund_required')) then
    result := 'not_found';
    return;
  end if;

  -- Again only when the same report was filed at the same moment, so there's one to add to.
  for attempt in 1..3 loop
    select r.id, r.created_at into new_report_id, filed_at
      from private.user_reports r
     where r.reporter_id = p_reporter_id and r.event_id = p_event_id and r.status = 'open' and r.target_type = 'event'
       for no key update;
    if found then
      result := private.add_to_open_report(new_report_id, p_reporter_id, p_reason, p_details, p_limit, p_window);
      if result = 'rate_limited' then
        new_report_id := null;
        filed_at := null;
      end if;
      return;
    end if;

    begin
      if not private.take_rate_limit(p_reporter_id, 'user_reports', p_limit, p_window) then
        raise exception 'rate limited' using errcode = 'P0001';
      end if;
      insert into private.user_reports (reporter_id, target_type, event_id, reason, details, reported_event_title)
      values (p_reporter_id, 'event', p_event_id, p_reason, p_details, v_title)
      returning id, created_at into new_report_id, filed_at;
      result := 'filed';
      return;
    exception
      when raise_exception then
        result := 'rate_limited';
        new_report_id := null;
        filed_at := null;
        return;
      when unique_violation then
        null;
      when foreign_key_violation then
        -- The reporter's account was deleted mid-call.
        result := 'not_found';
        new_report_id := null;
        filed_at := null;
        return;
    end;
  end loop;
  raise exception 'file_event_report: gave up' using errcode = '40001';
end;
$$;

-- As in 20261003000000_messages.sql, plus event reports: 'action' closes one
-- as actioned (what was done is the note's and the event's own controls'),
-- and suspends nobody. 'not_applicable': 'suspend' for an event report, or
-- 'action' for any other.
--
-- p_additions_seen: how many of the report's additions the admin was looking
-- at, or null (a caller that doesn't say). More than that now is 'changed',
-- and nothing is closed. The row lock makes the two one step: whoever adds to
-- a report locks it first (file_event_report, file_profile_report), so an
-- addition is either counted here or waits, finds the report closed, and is
-- filed as a new one.
create function private.resolve_report_seen(
  p_report_id uuid, p_admin_id uuid, p_action text, p_note text, p_additions_seen integer)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_reported uuid;
  v_target text;
  v_status text;
begin
  if p_action is null or p_action not in ('dismiss', 'suspend', 'action') then
    raise exception 'resolve_report_seen: unknown action %', p_action using errcode = '22023';
  end if;

  select r.target_type, r.status into v_target, v_status
    from private.user_reports r where r.id = p_report_id
     for no key update;
  if not found then
    return 'not_found';
  end if;
  if (v_target = 'event' and p_action = 'suspend') or (v_target <> 'event' and p_action = 'action') then
    return 'not_applicable';
  end if;
  if v_status <> 'open' then
    return 'not_open';
  end if;
  -- A statement of its own, after the lock, so it sees every addition made before it.
  if p_additions_seen is not null
     and (select count(*) from private.user_report_additions a where a.report_id = p_report_id) > p_additions_seen then
    return 'changed';
  end if;

  update private.user_reports r
     set status = case when p_action = 'dismiss' then 'dismissed' else 'actioned' end,
         resolved_by = p_admin_id,
         resolved_at = now(),
         resolution_note = p_note
   where r.id = p_report_id
  returning r.reported_user_id into v_reported;

  -- A reported member who has since deleted their account has nothing left to suspend.
  if p_action = 'suspend' and v_reported is not null then
    insert into private.social_suspensions (user_id, reason)
    values (v_reported, 'Report ' || p_report_id::text || coalesce(': ' || p_note, ''))
    on conflict (user_id) do nothing;
  end if;

  return 'resolved';
end;
$$;

-- The four-argument call the app before this file makes (and
-- docs/supabase-setup.md): the same, without the count. A different name
-- rather than an overload, so no call is ever ambiguous.
create or replace function private.resolve_report(p_report_id uuid, p_admin_id uuid, p_action text, p_note text)
returns text
language sql
set search_path = ''
as $$
  select private.resolve_report_seen(p_report_id, p_admin_id, p_action, p_note, null);
$$;

-- As in 20261201000100_member_usernames.sql, plus copies of the cover and
-- the links (Spotify's first, as a URL). While the reporter has an open one
-- about this member, a new reason or details are added to it.
create or replace function private.file_profile_report(
  p_reporter_id uuid, p_profile_id uuid, p_reason text, p_details text, p_limit integer, p_window interval,
  out result text, out new_report_id uuid, out filed_at timestamptz)
language plpgsql
set search_path = ''
as $$
declare
  v_reported uuid;
  v_name text;
  v_bio text;
  v_instagram text;
  v_avatar bytea;
  v_hash bytea;
  v_username text;
  v_cover bytea;
  v_cover_hash bytea;
  v_links text[];
begin
  -- Both accounts first, in order, as private.delete_account, so a deletion of either waits.
  perform 1 from auth.users u
   where u.id = p_reporter_id or u.id = (select p.user_id from public.profiles p where p.public_id = p_profile_id)
   order by u.id
     for key share;
  select p.user_id, p.display_name, p.bio, p.instagram_handle into v_reported, v_name, v_bio, v_instagram
    from public.profiles p where p.public_id = p_profile_id
     for key share;
  if not found then
    result := 'not_found';
    return;
  end if;
  if v_reported = p_reporter_id then
    result := 'self';
    return;
  end if;
  if private.member_profile_visible(p_reporter_id, p_profile_id) is null
     and not exists (select 1 from public.user_blocks b
                      where b.blocker_id = p_reporter_id and b.blocked_id = v_reported) then
    result := 'not_found';
    return;
  end if;

  -- Again only when the same report was filed at the same moment, so there's one to add to.
  for attempt in 1..3 loop
    select r.id, r.created_at into new_report_id, filed_at
      from private.user_reports r
     where r.reporter_id = p_reporter_id and r.reported_user_id = v_reported
       and r.status = 'open' and r.target_type = 'profile'
       for no key update;
    if found then
      result := private.add_to_open_report(new_report_id, p_reporter_id, p_reason, p_details, p_limit, p_window);
      if result = 'rate_limited' then
        new_report_id := null;
        filed_at := null;
      end if;
      return;
    end if;

    select a.image into v_avatar from private.profile_avatars a where a.user_id = v_reported;
    select u.username into v_username from private.member_usernames u where u.user_id = v_reported;
    select c.image into v_cover from private.profile_covers c where c.user_id = v_reported;
    select nullif(array_remove('https://open.spotify.com/' || x.spotify_path || x.links, null), '{}') into v_links
      from private.profile_extras x where x.user_id = v_reported;

    begin
      if not private.take_rate_limit(p_reporter_id, 'user_reports', p_limit, p_window) then
        raise exception 'rate limited' using errcode = 'P0001';
      end if;
      v_hash := sha256(v_avatar);
      v_cover_hash := sha256(v_cover);
      -- The update (not "do nothing") locks the row, so a purge running now
      -- skips it. In hash order, so two reports never wait for each other.
      insert into private.report_photos (sha256, image)
      select distinct on (i.hash) i.hash, i.image
        from (values (v_hash, v_avatar), (v_cover_hash, v_cover)) i (hash, image)
       where i.hash is not null
       order by i.hash
      on conflict (sha256) do update set last_used_at = now();
      insert into private.user_reports (reporter_id, reported_user_id, target_type, reason, details,
                                        reported_display_name, reported_bio, reported_instagram, reported_avatar_sha256,
                                        reported_username, reported_cover_sha256, reported_links)
      values (p_reporter_id, v_reported, 'profile', p_reason, p_details, v_name, v_bio, v_instagram, v_hash, v_username,
              v_cover_hash, v_links)
      returning id, created_at into new_report_id, filed_at;
      result := 'filed';
      return;
    exception
      when raise_exception then
        result := 'rate_limited';
        new_report_id := null;
        filed_at := null;
        return;
      when unique_violation then
        null;
      when foreign_key_violation or deadlock_detected then
        result := 'not_found';
        new_report_id := null;
        filed_at := null;
        return;
    end;
  end loop;
  raise exception 'file_profile_report: gave up' using errcode = '40001';
end;
$$;

-- ---------------------------------------------------------------------------
-- Moderation
-- ---------------------------------------------------------------------------

alter table private.profile_moderation_log
  drop constraint profile_moderation_log_removed_check,
  add constraint profile_moderation_log_removed_check
    check (cardinality(removed) between 1 and 6
           and removed <@ array['avatar', 'bio', 'instagram', 'username', 'cover', 'links']::text[]);

-- As in 20261201000100_member_usernames.sql, plus 'cover' and 'links' (every
-- link, Spotify included).
create or replace function private.admin_remove_profile_content(
  p_admin_id uuid, p_profile_id uuid, p_fields text[], p_reason text, out result text, out removed text[])
language plpgsql
set search_path = ''
as $$
declare
  v_user uuid;
  v_locked uuid;
  v_bio text;
  v_instagram text;
begin
  removed := array[]::text[];
  select p.user_id into v_user from public.profiles p where p.public_id = p_profile_id;
  if not found then
    result := 'not_found';
    return;
  end if;
  perform 1 from auth.users u where u.id = v_user for key share;
  select p.user_id, p.bio, p.instagram_handle into v_locked, v_bio, v_instagram
    from public.profiles p where p.public_id = p_profile_id
     for no key update;
  if not found or v_locked <> v_user then
    result := 'not_found';
    return;
  end if;

  if 'avatar' = any(p_fields) then
    delete from private.profile_avatars a where a.user_id = v_user;
    if found then
      removed := removed || 'avatar'::text;
    end if;
  end if;
  if 'cover' = any(p_fields) then
    delete from private.profile_covers c where c.user_id = v_user;
    if found then
      removed := removed || 'cover'::text;
    end if;
  end if;
  if 'links' = any(p_fields) then
    update private.profile_extras x set spotify_path = null, links = '{}', updated_at = now()
     where x.user_id = v_user and (x.spotify_path is not null or x.links <> '{}');
    if found then
      removed := removed || 'links'::text;
    end if;
  end if;
  if 'bio' = any(p_fields) and v_bio is not null then
    removed := removed || 'bio'::text;
  end if;
  if 'instagram' = any(p_fields) and v_instagram is not null then
    removed := removed || 'instagram'::text;
  end if;
  if 'username' = any(p_fields) then
    insert into private.member_username_changes as c (user_id) values (v_user)
    on conflict (user_id) do update set first_claimed_at = c.first_claimed_at;
    update private.member_usernames u set user_id = null where u.user_id = v_user;
    if found then
      removed := removed || 'username'::text;
      update private.member_username_changes c
         set first_claimed_at = least(coalesce(c.first_claimed_at, now()), now() - interval '24 hours'),
             last_claimed_at = now()
       where c.user_id = v_user;
    end if;
  end if;

  if cardinality(removed) = 0 then
    result := 'unchanged';
    return;
  end if;

  update public.profiles p
     set bio = case when 'bio' = any(removed) then null else p.bio end,
         instagram_handle = case when 'instagram' = any(removed) then null else p.instagram_handle end
   where p.user_id = v_user;

  insert into private.profile_moderation_log (user_id, admin_id, removed, reason)
  values (v_user, p_admin_id, removed, p_reason);
  result := 'removed';
end;
$$;

-- ---------------------------------------------------------------------------
-- Retention
-- ---------------------------------------------------------------------------

-- As in 20261223000000_member_social.sql, except that a photo copy is also
-- kept while a report's cover uses it.
create or replace function private.purge_social_data(
  out event_attendees_deleted integer, out rate_limits_deleted integer,
  out conversations_deleted integer, out user_reports_deleted integer,
  out conversation_pairs_deleted integer, out waitlist_entries_deleted integer,
  out waitlist_tokens_deleted integer, out profile_moderation_deleted integer,
  out follow_tokens_deleted integer, out report_photos_deleted integer)
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.event_attendees a
   using public.events e
   where e.id = a.event_id and e.ends_at < now() - interval '30 days';
  get diagnostics event_attendees_deleted = row_count;

  delete from private.external_event_going g
   using public.events e
   where e.id = g.event_id and e.ends_at < now() - interval '30 days';

  delete from private.event_interest i
   using public.events e
   where e.id = i.event_id and e.ends_at < now() - interval '30 days';

  delete from private.rate_limits where window_started_at < now() - interval '1 day';
  get diagnostics rate_limits_deleted = row_count;

  -- Messages go with their conversation (cascade); reports keep their copies.
  delete from public.conversations where last_message_at < now() - interval '12 months';
  get diagnostics conversations_deleted = row_count;

  delete from private.user_reports where status <> 'open' and resolved_at < now() - interval '2 years';
  get diagnostics user_reports_deleted = row_count;

  delete from private.conversation_pairs cp
   where cp.created_at < now() - interval '12 months'
     and not exists (select 1 from public.conversations c where c.user_low = cp.user_low and c.user_high = cp.user_high);
  get diagnostics conversation_pairs_deleted = row_count;

  delete from private.event_waitlist w
   using public.events e
   where e.id = w.event_id and e.ends_at < now() - interval '30 days';
  get diagnostics waitlist_entries_deleted = row_count;
  delete from private.event_waitlist w
   where (w.confirmed_at is null and w.created_at < now() - interval '8 days'
          and not exists (select 1 from private.event_waitlist_tokens t
                           where t.entry_id = w.id and t.purpose = 'confirm'
                             and t.created_at > now() - interval '8 days'))
      or w.unsubscribed_at < now() - interval '30 days';
  get diagnostics v_count = row_count;
  waitlist_entries_deleted := waitlist_entries_deleted + v_count;

  delete from private.event_waitlist_tokens t where t.expires_at < now() - interval '7 days';
  get diagnostics waitlist_tokens_deleted = row_count;

  delete from private.profile_moderation_log l where l.created_at < now() - interval '2 years';
  get diagnostics profile_moderation_deleted = row_count;

  delete from private.organiser_follow_tokens t where t.created_at < now() - interval '90 days';
  get diagnostics follow_tokens_deleted = row_count;

  -- After the reports above, so a photo whose last report just went goes too.
  delete from private.report_photos ph
   where ph.last_used_at < now() - interval '1 day'
     and not exists (select 1 from private.user_reports r where r.reported_avatar_sha256 = ph.sha256)
     and not exists (select 1 from private.user_reports r where r.reported_cover_sha256 = ph.sha256);
  get diagnostics report_photos_deleted = row_count;

  delete from private.member_username_changes c
   where c.first_claimed_at is null
     and not exists (select 1 from private.member_usernames u where u.user_id = c.user_id);
  delete from private.member_usernames u where u.user_id is null and u.held_until <= now();

  -- Past their quiet period, and nothing to the follower any more. A decline
  -- not taken back stays: its follower goes on seeing their request.
  delete from private.member_follows f
   where f.withdrawn and f.status_at <= now() - interval '30 days';
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function private.profile_interests_ok(text[]) from public, anon, authenticated;
revoke all on function private.profile_links_ok(text[]) from public, anon, authenticated;
revoke all on function private.add_to_open_report(uuid, uuid, text, text, integer, interval) from public, anon, authenticated;
revoke all on function private.file_event_report(uuid, text, uuid, text, text, integer, interval) from public, anon, authenticated;
revoke all on function private.resolve_report_seen(uuid, uuid, text, text, integer) from public, anon, authenticated;
revoke all on function private.resolve_report(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function private.file_profile_report(uuid, uuid, text, text, integer, interval) from public, anon, authenticated;
revoke all on function private.admin_remove_profile_content(uuid, uuid, text[], text) from public, anon, authenticated;
revoke all on function private.purge_social_data() from public, anon, authenticated;

reset lock_timeout;
