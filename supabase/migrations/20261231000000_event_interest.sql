-- ---------------------------------------------------------------------------
-- "I'm going" without a ticket on Sheltüh-ticketed events (Dec 2026;
-- docs/architecture.md, "Interested (going without a ticket)")
-- ---------------------------------------------------------------------------
-- The app's "Are you going too?" sheet has "I'm going" for external events
-- (external-going) and Who's Going for ticket holders (going), but nothing for
-- a fan without a ticket on a Sheltüh-ticketed event. This adds a COUNT-ONLY
-- signal for them, the external-going design applied to Sheltüh events: a
-- signed-in member with a verified email taps "I'm going" (and taps again to
-- undo); GET /events/{id}/going carries the total as `interestedCount` from
-- three. No names, faces, messages, profiles or ticket check; never on the
-- Who's Going list.
--
--   * private.event_interest (event_id, user_id): one row per tap, primary key
--     (event_id, user_id). Deleted with the event or the member's account (on
--     delete cascade). RLS on, no policies, no grants to anon, authenticated
--     or PUBLIC: the API reaches it only through the functions below and the
--     handler's count.
--   * private.set_event_interest(event, user): share-locks the event row, then
--     re-checks the event is published, Sheltüh-ticketed and not ended in the
--     same step as the insert, so an unpublish or a switch to external
--     ticketing can't interleave. Idempotent. Returns 'interested',
--     'event_unavailable' (not published, or not there), 'external' (use
--     external-going), 'ended' or 'user_unavailable' (the account was deleted
--     mid-call). A ticket holder may tap too: the count is every live tap,
--     kept apart from Who's Going's count so the two never move together
--     (lib/server/handlers/going.ts).
--   * private.unset_event_interest(event, user): deletes the row; works
--     whatever state the event is in (withdrawing is never blocked).
--     Idempotent.
--   * private.event_interest_state(event, user): none for an event that isn't
--     published; otherwise `open` (Sheltüh-ticketed and not ended) and
--     whether `user` tapped. The count, and the threshold below which it is
--     withheld, are in lib/server/handlers/going.ts (GET /events/{id}/going).
--   * private.purge_social_data: redefined from
--     20261201000100_member_usernames.sql, same signature, plus one delete:
--     taps are removed 30 days after the event ended, like Who's Going opt-ins
--     and external taps.
--
-- Index: the primary key serves the count, the per-member lookups and the
-- events cascade; the (user_id) index serves the auth.users cascade.
--
-- Access model as everywhere else: RLS on, no policies, no client grants; every
-- new function pins its search_path, isn't security definer and has execute
-- revoked from PUBLIC, anon and authenticated.
--
-- Additive; the previous app keeps working against it (it never calls these
-- functions, and purge_social_data keeps its signature, so Supabase Cron's call
-- is unchanged). Any later file that redefines purge_social_data must carry
-- this delete forward. Not destructive to apply.
-- Reversible, with data loss: restore purge_social_data from
-- 20261201000100_member_usernames.sql, drop the three functions and then the
-- table (every tap is lost). Deploy an app that doesn't call them first.
-- ---------------------------------------------------------------------------

-- The site is live: every lock this file needs is waited for at most 5
-- seconds, so it never queues other writes behind it. Past that it fails with
-- 55P03 and, run as one query (one transaction), changes nothing: run it
-- again. Reset at the end of the file.
set lock_timeout = '5s';

create table private.event_interest (
  event_id uuid not null references public.events (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);

create index event_interest_user_idx on private.event_interest (user_id);

alter table private.event_interest enable row level security;
revoke all on table private.event_interest from public, anon, authenticated;

create function private.set_event_interest(p_event_id uuid, p_user_id uuid) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_mode text;
  v_ends timestamptz;
begin
  select ticketing_mode, ends_at into v_mode, v_ends
    from public.events
   where id = p_event_id and status = 'published'
     for share;
  if not found then
    return 'event_unavailable';
  end if;
  if v_mode <> 'sheltuh' then
    return 'external';
  end if;
  if v_ends <= now() then
    return 'ended';
  end if;

  insert into private.event_interest (event_id, user_id) values (p_event_id, p_user_id)
  on conflict (event_id, user_id) do nothing;
  return 'interested';
exception
  -- The event row is share-locked, so only the account can have gone.
  when foreign_key_violation then
    return 'user_unavailable';
end;
$$;

create function private.unset_event_interest(p_event_id uuid, p_user_id uuid) returns void
language sql
set search_path = ''
as $$
  delete from private.event_interest where event_id = p_event_id and user_id = p_user_id;
$$;

create function private.event_interest_state(p_event_id uuid, p_user_id uuid)
returns table (open boolean, is_interested boolean)
language sql
stable
set search_path = ''
as $$
  select e.ticketing_mode = 'sheltuh' and e.ends_at > now(),
         p_user_id is not null and exists (
           select 1 from private.event_interest i where i.event_id = e.id and i.user_id = p_user_id)
    from public.events e
   where e.id = p_event_id and e.status = 'published';
$$;

revoke all on function private.set_event_interest(uuid, uuid) from public, anon, authenticated;
revoke all on function private.unset_event_interest(uuid, uuid) from public, anon, authenticated;
revoke all on function private.event_interest_state(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Retention: as in 20261201000100_member_usernames.sql, plus the taps of
-- events that ended over 30 days ago (their count isn't shown once an event
-- ends). Same signature, hence create or replace.
-- ---------------------------------------------------------------------------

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
     and not exists (select 1 from private.user_reports r where r.reported_avatar_sha256 = ph.sha256);
  get diagnostics report_photos_deleted = row_count;

  delete from private.member_username_changes c
   where c.first_claimed_at is null
     and not exists (select 1 from private.member_usernames u where u.user_id = c.user_id);
  delete from private.member_usernames u where u.user_id is null and u.held_until <= now();
end;
$$;

revoke all on function private.purge_social_data() from public, anon, authenticated;

reset lock_timeout;
