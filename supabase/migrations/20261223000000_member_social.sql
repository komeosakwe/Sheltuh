-- Member privacy, member follows and "Been to" (docs/architecture.md, "Member
-- privacy", "Following members" and "Been to"; the app's Figma F1, F4, F6, G3,
-- U1 and U2).
--
--   * private.member_privacy: the account-wide switches of the app's Privacy
--     screen. No row means the defaults:
--       - show_as_going (default true): off, the member's name, photo and
--         plans are on no Who's Going list and not on their profile; they
--         stay in the counts. On, nothing changes for anyone: each event
--         still needs its own opt-in, which is off until chosen, so
--         the default shows nobody who hadn't chosen to be shown.
--       - show_been_to (default FALSE): on, members who can open the profile
--         see the past events the member went to. The Figma draws it on, but
--         the privacy policy members were given says nothing is shown once
--         an event has ended, so nobody's history is shown until they turn
--         it on. Needs show_as_going on too (Figma U2).
--       - open_follows (default true): off, each new follower is approved
--         first. Following shows the follower nothing extra.
--     Keyed on the account, not the profile, so deleting and recreating a
--     profile can't turn an opted-out member back on. Deleted with the account.
--   * private.member_hides_going(user): show_as_going is off. The API's reads
--     that name people (lib/server/member-social.ts HIDES_GOING) read the
--     same row.
--   * private.set_member_privacy(user, three nullable booleans): changes only
--     the ones given, in one statement; returns all three.
--   * private.member_follows: a member following a member. One row per
--     (follower, followed), 'requested', 'accepted' or 'declined'. Separate
--     from public.organiser_follows (hosts: email choice, no approval).
--     Keyed on the accounts and deleted with either.
--       - Declining is silent: the row stays, and its follower goes on seeing
--         "requested". Taking the request back and asking again within 30
--         days of the decline (`withdrawn`) doesn't ask the member again.
--         Nor does blocking and unblocking, or deleting and recreating either
--         profile: both end every follow and request between them but keep a
--         recent decline, withdrawn (triggers user_blocks_end_follows and
--         profiles_end_follows). private.purge_social_data (redefined from
--         20261221000000_event_interest.sql, same signature, so its schedule
--         is unaffected) deletes withdrawn declines after the 30 days.
--   * private.follow_member, private.unfollow_member,
--     private.answer_follow_request and private.decline_follow_requests (every
--     waiting one): the only writers of new follows and answers. Both members need a visible profile: whoever is followed can
--     then see, block and report who follows them.
--     At most p_max_requests wait for one member at a time.
--   * Trigger user_blocks_end_follows: a block ends the two members' follows
--     and requests, both ways, whichever function made it. It and
--     follow_member take the same per-pair advisory lock, so a follow
--     can't slip in beside a block. Unblocking doesn't bring them back.
--   * private.member_been_to(user): the published events that have ended where
--     a ticket the member holds (private.member_held_tickets, by their
--     confirmed email or a transfer they accepted) was scanned at the door.
--     `linked` says a scanned ticket is tied to the account itself: a
--     transfer it accepted, or an order it made signed in. Only linked events
--     are ever shown to others: anyone can buy a ticket with someone else's
--     email, and so could put an event on their profile.
--   * private.order_accounts: which account made an order, for that. Written
--     by the API at a signed-in checkout for the account's own confirmed
--     email (lib/server/order-account.ts); guests' orders, and every order
--     from before this file, have none. Deleted with the order or account.
--   * Redefined, same signatures: private.request_conversation and
--     private.create_block (from 20261004000000_messaging_hardening.sql) and
--     private.request_conversation_by_profile (from
--     20261024000100_member_profiles.sql). A member whose show_as_going is
--     off is, to the others, not on the list: an attendeeId kept from before
--     neither messages nor blocks them, and they can't start a request
--     themselves ('sender_hidden', new), which would say they're going.
--     request_conversation also checks blocks and suspensions before saying
--     anything else about the two members. Existing conversations go on, and
--     reports are unchanged.
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon,
-- authenticated or PUBLIC; every function pins its search_path, isn't security
-- definer and has execute revoked from PUBLIC, anon and authenticated.
-- private.member_been_to reads auth.users, and private.follow_member and
-- private.decline_follow_requests key-share-lock its rows (which needs UPDATE on it, as
-- 20261201000100_member_usernames.sql does).
--
-- Indexes: member_follows' primary key (follower_id, followed_id) serves a
-- member's following, the cap, "do I follow them" and the follower's cascade;
-- member_follows_followed_idx (followed_id, status, status_at desc) their
-- followers and requests, newest first, the counts and the other cascade.
-- member_privacy and order_accounts are read by their primary keys;
-- order_accounts_user_idx serves the account's cascade.
--
-- Run it off-peak: its foreign keys and triggers block writes to auth.users,
-- profiles, user_blocks and orders until it commits.
--
-- Apply it before deploying the app. Until it's applied the new app works as
-- the previous one did and its new routes answer 503 (lib/server/member-social.ts);
-- the previous app keeps working once it is. After members have used it, don't
-- roll the app back past this feature: the previous app doesn't read
-- member_privacy and would show members who turned "Show me as going" off.
--
-- Additive, not destructive to apply. Reversible, with data loss (every
-- follow and privacy choice): with an app that no longer calls them deployed,
-- drop the triggers and the functions added here, restore the four redefined
-- ones from the files named above, then drop the three tables.

-- The site is live: any lock this file needs is waited for at most 5 seconds.
-- Past that it fails with 55P03 and, run as one query, changes nothing: run it
-- again. Reset at the end of the file.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Privacy
-- ---------------------------------------------------------------------------

create table private.member_privacy (
  user_id uuid primary key references auth.users (id) on delete cascade,
  show_as_going boolean not null default true,
  show_been_to boolean not null default false,
  open_follows boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table private.member_privacy enable row level security;
revoke all on table private.member_privacy from public, anon, authenticated;

create function private.member_hides_going(p_user_id uuid) returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from private.member_privacy mp where mp.user_id = p_user_id and not mp.show_as_going);
$$;

-- Null leaves a switch as it is (the default, for a member's first change).
create function private.set_member_privacy(
  p_user_id uuid, p_show_as_going boolean, p_show_been_to boolean, p_open_follows boolean,
  out show_as_going boolean, out show_been_to boolean, out open_follows boolean)
language sql
set search_path = ''
as $$
  insert into private.member_privacy as mp (user_id, show_as_going, show_been_to, open_follows)
  values (p_user_id, coalesce(p_show_as_going, true), coalesce(p_show_been_to, false), coalesce(p_open_follows, true))
  on conflict (user_id) do update
     set show_as_going = coalesce(p_show_as_going, mp.show_as_going),
         show_been_to = coalesce(p_show_been_to, mp.show_been_to),
         open_follows = coalesce(p_open_follows, mp.open_follows),
         updated_at = now()
  returning mp.show_as_going, mp.show_been_to, mp.open_follows;
$$;

-- ---------------------------------------------------------------------------
-- Follows
-- ---------------------------------------------------------------------------

create table private.member_follows (
  follower_id uuid not null references auth.users (id) on delete cascade,
  followed_id uuid not null references auth.users (id) on delete cascade,
  status text not null constraint member_follows_status_check check (status in ('requested', 'accepted', 'declined')),
  -- When it became `status`: following since, asked, or declined.
  status_at timestamptz not null default now(),
  -- The follower took a declined request back: to them there's nothing here.
  withdrawn boolean not null default false,
  primary key (follower_id, followed_id),
  constraint member_follows_not_self check (follower_id <> followed_id),
  constraint member_follows_withdrawn_check check (not withdrawn or status = 'declined')
);

create index member_follows_followed_idx on private.member_follows (followed_id, status, status_at desc);

alter table private.member_follows enable row level security;
revoke all on table private.member_follows from public, anon, authenticated;

-- One pair of members, either way round: follow_member and a new block take turns on it.
create function private.lock_member_pair(p_a uuid, p_b uuid) returns void
language sql
set search_path = ''
as $$
  select pg_advisory_xact_lock(
    hashtextextended('member_follow_pair:' || least(p_a, p_b)::text || ':' || greatest(p_a, p_b)::text, 0));
$$;

-- p_follower_id follows the member behind p_profile_id. Returns (result, created):
--   'following'      following now, or already (created: by this call)
--   'requested'      waiting for their approval, now or already; also what
--                    the follower goes on being told after a silent decline
--   'suspended'      the follower is suspended
--   'no_profile'     the follower has no profile
--   'profile_hidden' the follower's own profile isn't visible
--   'not_found'      not a profile they can see (private.member_profile_visible)
--   'self'           their own
--   'limit'          p_max_follows follows and requests already
--   'requests_full'  p_max_requests requests already wait for the target
--   'rate_limited'   over p_limit new follows per p_window
-- What it says about the follower comes before anything about the target.
-- Locks: the follower's follows (advisory: the cap), then the pair (advisory:
-- blocks), then both accounts and both profiles (key share, so neither can be
-- deleted meanwhile; accounts first, as private.delete_account), then the
-- row, then the target's requests (advisory: their cap). The target is
-- checked after the pair and the profiles, so a block or a deletion that was
-- being made is seen.
create function private.follow_member(
  p_follower_id uuid, p_profile_id uuid, p_max_follows integer, p_max_requests integer,
  p_limit integer, p_window interval,
  out result text, out created boolean)
language plpgsql
set search_path = ''
as $$
declare
  v_visible boolean;
  v_target uuid;
  v_open boolean;
  v_row private.member_follows;
begin
  created := false;
  if exists (select 1 from private.social_suspensions s where s.user_id = p_follower_id) then
    result := 'suspended';
    return;
  end if;
  select p.profile_visible into v_visible from public.profiles p where p.user_id = p_follower_id;
  if not found then
    result := 'no_profile';
    return;
  end if;

  select p.user_id into v_target from public.profiles p where p.public_id = p_profile_id;
  if v_target = p_follower_id then
    result := 'self';
    return;
  end if;
  if not v_visible then
    result := 'profile_hidden';
    return;
  end if;
  if v_target is null then
    result := 'not_found';
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('member_follows:' || p_follower_id::text, 0));
  perform private.lock_member_pair(p_follower_id, v_target);
  perform 1 from auth.users u where u.id in (p_follower_id, v_target) order by u.id for key share;
  perform 1 from public.profiles p where p.user_id in (p_follower_id, v_target) order by p.user_id for key share;
  if private.member_profile_visible(p_follower_id, p_profile_id) is null then
    result := 'not_found';
    return;
  end if;

  v_open := coalesce((select mp.open_follows from private.member_privacy mp where mp.user_id = v_target), true);
  select * into v_row from private.member_follows f
   where f.follower_id = p_follower_id and f.followed_id = v_target
     for update;
  if found and v_row.status = 'accepted' then
    result := 'following';
    return;
  end if;
  -- Asked already, and nothing has changed: a declined request looks the same.
  if found and not v_open and not v_row.withdrawn
     and (v_row.status = 'requested' or v_row.status_at > now() - interval '30 days') then
    result := 'requested';
    return;
  end if;
  created := v_row.follower_id is null or v_row.withdrawn;

  if created and (select count(*) from private.member_follows f
                   where f.follower_id = p_follower_id and not f.withdrawn) >= p_max_follows then
    result := 'limit';
    created := false;
    return;
  end if;
  if not private.take_rate_limit(p_follower_id, 'member_follows', p_limit, p_window) then
    result := 'rate_limited';
    created := false;
    return;
  end if;

  -- Before anything that depends on a decline: a full queue answers someone
  -- who was declined as it does anyone else, so it can't tell them. One still
  -- being told "requested" (an old decline) goes on being told so.
  if not v_open then
    perform pg_advisory_xact_lock(hashtextextended('member_follow_requests:' || v_target::text, 0));
    -- The ones the target sees.
    if (select count(*) from private.member_follows f
          join public.profiles p on p.user_id = f.follower_id and p.profile_visible
         where f.followed_id = v_target and f.status = 'requested'
           and not exists (select 1 from private.social_suspensions s where s.user_id = f.follower_id)) >= p_max_requests then
      result := case when created then 'requests_full' else 'requested' end;
      created := false;
      return;
    end if;
  end if;

  result := case when v_open then 'following' else 'requested' end;
  if not v_open and v_row.status = 'declined' and v_row.status_at > now() - interval '30 days' then
    -- Declined lately: the follower sees "requested" again, and the member isn't asked again.
    update private.member_follows f set withdrawn = false
     where f.follower_id = p_follower_id and f.followed_id = v_target;
    return;
  end if;

  insert into private.member_follows (follower_id, followed_id, status)
  values (p_follower_id, v_target, case when v_open then 'accepted' else 'requested' end)
  on conflict (follower_id, followed_id) do update
     set status = excluded.status, status_at = now(), withdrawn = false;
end;
$$;

-- Unfollows, or takes a request back. Always works, whatever the other
-- member's profile is now, and says nothing. A recent decline is kept, out of
-- the follower's sight, so asking again doesn't get round it. The delete is
-- first: if the member is declining at this moment it waits, leaves the
-- declined row, and the update takes it.
create function private.unfollow_member(p_follower_id uuid, p_profile_id uuid) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_target uuid;
begin
  select p.user_id into v_target from public.profiles p where p.public_id = p_profile_id;
  delete from private.member_follows f
   where f.follower_id = p_follower_id and f.followed_id = v_target
     and not (f.status = 'declined' and f.status_at > now() - interval '30 days');
  update private.member_follows f set withdrawn = true
   where f.follower_id = p_follower_id and f.followed_id = v_target and f.status = 'declined' and not f.withdrawn;
end;
$$;

-- p_user_id approves (p_accept) or declines the request of the member behind
-- p_profile_id. Approving needs a requester they can see now (as the list of
-- requests); declining doesn't. True if answered, or already following when
-- approving; false when there's no such request.
create function private.answer_follow_request(p_user_id uuid, p_profile_id uuid, p_accept boolean) returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_requester uuid;
begin
  if p_accept then
    v_requester := private.member_profile_visible(p_user_id, p_profile_id);
  else
    select p.user_id into v_requester from public.profiles p where p.public_id = p_profile_id;
  end if;
  update private.member_follows f
     set status = case when p_accept then 'accepted' else 'declined' end, status_at = now()
   where f.follower_id = v_requester and f.followed_id = p_user_id and f.status = 'requested';
  if found then
    return true;
  end if;
  return p_accept and exists (
    select 1 from private.member_follows f
     where f.follower_id = v_requester and f.followed_id = p_user_id and f.status = 'accepted');
end;
$$;

-- p_user_id declines every request waiting for them, as answer_follow_request
-- declines one (silent, and quiet for 30 days): also the ones they can't see
-- now (a hidden or suspended requester), which would otherwise come back to
-- the list. Locks the account and profile first, as follow_member, so a
-- deletion waits; then the rows, in order.
create function private.decline_follow_requests(p_user_id uuid) returns void
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from auth.users u where u.id = p_user_id for key share;
  perform 1 from public.profiles p where p.user_id = p_user_id for key share;
  with waiting as (
    select f.follower_id from private.member_follows f
     where f.followed_id = p_user_id and f.status = 'requested'
     order by f.follower_id
       for update)
  update private.member_follows f set status = 'declined', status_at = now()
    from waiting w
   where f.follower_id = w.follower_id and f.followed_id = p_user_id and f.status = 'requested';
end;
$$;

-- Both triggers end follows and requests as unfollow_member does: a recent
-- decline is kept, withdrawn, and the delete is first.
create function private.user_blocks_end_follows() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform private.lock_member_pair(new.blocker_id, new.blocked_id);
  delete from private.member_follows f
   where ((f.follower_id = new.blocker_id and f.followed_id = new.blocked_id)
       or (f.follower_id = new.blocked_id and f.followed_id = new.blocker_id))
     and not (f.status = 'declined' and f.status_at > now() - interval '30 days');
  update private.member_follows f set withdrawn = true
   where ((f.follower_id = new.blocker_id and f.followed_id = new.blocked_id)
       or (f.follower_id = new.blocked_id and f.followed_id = new.blocker_id))
     and f.status = 'declined' and not f.withdrawn;
  return null;
end;
$$;

create function private.profiles_end_follows() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  delete from private.member_follows f
   where (f.follower_id = old.user_id or f.followed_id = old.user_id)
     and not (f.status = 'declined' and f.status_at > now() - interval '30 days');
  update private.member_follows f set withdrawn = true
   where (f.follower_id = old.user_id or f.followed_id = old.user_id)
     and f.status = 'declined' and not f.withdrawn;
  return null;
end;
$$;

create trigger profiles_end_follows after delete on public.profiles
  for each row execute function private.profiles_end_follows();

create trigger user_blocks_end_follows after insert on public.user_blocks
  for each row execute function private.user_blocks_end_follows();

-- ---------------------------------------------------------------------------
-- Been to
-- ---------------------------------------------------------------------------

create table private.order_accounts (
  order_id text primary key references public.orders (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index order_accounts_user_idx on private.order_accounts (user_id);

alter table private.order_accounts enable row level security;
revoke all on table private.order_accounts from public, anon, authenticated;

-- The ended, published events where a ticket p_user_id holds was scanned at
-- the door, with the first scan's time. Their email counts only once Supabase
-- Auth has confirmed it. A ticket sent to someone who accepted it is theirs,
-- and a refunded order's is nobody's (private.member_held_tickets). `linked`:
-- one of the scanned tickets is the account's own doing (a transfer it
-- accepted, an order it made), not only sent to its email address. Who may
-- see the list, and which of these events, is the API's
-- (lib/server/handlers/been-to.ts).
create function private.member_been_to(p_user_id uuid)
returns table (event_id uuid, checked_in_at timestamptz, linked boolean)
language sql
stable
set search_path = ''
as $$
  select h.event_id, min(t.checked_in_at),
         bool_or(h.transfer_id is not null
                 or exists (select 1 from private.order_accounts oa where oa.order_id = h.order_id and oa.user_id = u.id))
    from auth.users u
    cross join lateral private.member_held_tickets(
      u.id, case when u.email_confirmed_at is not null then nullif(u.email, '') end) h
    join public.tickets t on t.code = h.ticket_code
    join public.events e on e.id = h.event_id
   where u.id = p_user_id and t.checked_in_at is not null
     and e.status = 'published' and e.ends_at <= now()
   group by h.event_id;
$$;

-- ---------------------------------------------------------------------------
-- Messages and blocks from a Who's Going list
-- ---------------------------------------------------------------------------

-- As in 20261004000000_messaging_hardening.sql, plus: an attendee whose "Show
-- me as going" is off is 'unavailable', and a sender whose own is off is
-- 'sender_hidden'; and a block or the recipient's suspension comes before
-- 'not_going' and 'sender_hidden', so a blocked sender only ever learns
-- 'unavailable'.
create or replace function private.request_conversation(
  p_sender_id uuid, p_attendee_id uuid, p_body text,
  p_request_limit integer, p_request_window interval,
  p_message_limit integer, p_message_window interval,
  p_incoming_limit integer, p_incoming_window interval,
  out result text, out new_conversation_id uuid)
language plpgsql
set search_path = ''
as $$
declare
  v_event_id uuid;
  v_target uuid;
  v_low uuid;
  v_high uuid;
  v_message_id bigint;
  v_refusal text;
begin
  if exists (select 1 from private.social_suspensions s where s.user_id = p_sender_id) then
    result := 'sender_suspended';
    return;
  end if;

  perform 1 from public.profiles p where p.user_id = p_sender_id for no key update;
  if not found then
    result := 'not_going';
    return;
  end if;

  select a.event_id, a.user_id into v_event_id, v_target
    from public.event_attendees a
    join public.events e on e.id = a.event_id
   where a.id = p_attendee_id and e.status = 'published' and e.whos_going_enabled and e.ends_at > now()
     -- Not shown on the list any more ("Show me as going" is off): as if they'd left it.
     and (a.user_id = p_sender_id or not private.member_hides_going(a.user_id));
  if not found then
    result := 'unavailable';
    return;
  end if;

  if v_target = p_sender_id then
    result := 'self';
    return;
  end if;

  v_low := least(p_sender_id, v_target);
  v_high := greatest(p_sender_id, v_target);

  if exists (select 1 from private.social_suspensions s where s.user_id = v_target)
     or exists (select 1 from public.user_blocks b
                 where (b.blocker_id = v_low and b.blocked_id = v_high)
                    or (b.blocker_id = v_high and b.blocked_id = v_low)) then
    result := 'unavailable';
    return;
  end if;

  if not exists (select 1 from public.event_attendees a where a.event_id = v_event_id and a.user_id = p_sender_id) then
    result := 'not_going';
    return;
  end if;

  -- The request would tell the recipient that the sender is going.
  if private.member_hides_going(p_sender_id) then
    result := 'sender_hidden';
    return;
  end if;

  if exists (select 1 from public.conversations c where c.user_low = v_low and c.user_high = v_high) then
    result := 'exists';
    return;
  end if;

  -- They've had a conversation that's gone (a profile was deleted): no second one.
  if exists (select 1 from private.conversation_pairs cp where cp.user_low = v_low and cp.user_high = v_high) then
    result := 'unavailable';
    return;
  end if;

  begin
    v_refusal := 'rate_limited';
    if not private.take_rate_limit(p_sender_id, 'conversation_requests', p_request_limit, p_request_window) then
      raise exception 'rate limited' using errcode = 'P0001';
    end if;
    if not private.take_rate_limit(p_sender_id, 'messages', p_message_limit, p_message_window) then
      raise exception 'rate limited' using errcode = 'P0001';
    end if;
    v_refusal := 'unavailable';
    if not private.take_rate_limit(v_target, 'incoming_requests', p_incoming_limit, p_incoming_window) then
      raise exception 'recipient over incoming limit' using errcode = 'P0001';
    end if;

    insert into private.conversation_pairs (user_low, user_high) values (v_low, v_high);

    insert into public.conversations (user_low, user_high, initiator_id, event_id)
    values (v_low, v_high, p_sender_id, v_event_id)
    returning id into new_conversation_id;

    insert into public.messages (conversation_id, sender_id, body)
    values (new_conversation_id, p_sender_id, p_body)
    returning id into v_message_id;

    -- The sender has read their own message.
    update public.conversations c
       set low_last_read_id = case when p_sender_id = v_low then v_message_id else 0 end,
           high_last_read_id = case when p_sender_id = v_high then v_message_id else 0 end
     where c.id = new_conversation_id;
  exception
    when unique_violation then
      result := 'exists';
      new_conversation_id := null;
      return;
    when raise_exception then
      result := v_refusal;
      new_conversation_id := null;
      return;
    when foreign_key_violation then
      -- The recipient's profile or account was deleted mid-call.
      result := 'unavailable';
      new_conversation_id := null;
      return;
  end;

  result := 'sent';
end;
$$;

-- As in 20261024000100_member_profiles.sql, plus: 'sender_hidden' when the
-- sender's "Show me as going" is off, and 'not_going' when the member's is
-- (they share no event the sender may know of).
create or replace function private.request_conversation_by_profile(
  p_sender_id uuid, p_profile_id uuid, p_body text,
  p_request_limit integer, p_request_window interval,
  p_message_limit integer, p_message_window interval,
  p_incoming_limit integer, p_incoming_window interval,
  out result text, out new_conversation_id uuid)
language plpgsql
set search_path = ''
as $$
declare
  v_target uuid;
  v_attendee uuid;
begin
  if exists (select 1 from private.social_suspensions s where s.user_id = p_sender_id) then
    result := 'sender_suspended';
    return;
  end if;
  v_target := private.member_profile_visible(p_sender_id, p_profile_id);
  if v_target is null then
    result := 'unavailable';
    return;
  end if;
  if v_target = p_sender_id then
    result := 'self';
    return;
  end if;

  -- Before looking for a shared event, so neither answer says there is one.
  if private.member_hides_going(p_sender_id) then
    result := 'sender_hidden';
    return;
  end if;
  if private.member_hides_going(v_target) then
    result := 'not_going';
    return;
  end if;

  select a.id into v_attendee
    from public.event_attendees a
    join public.event_attendees mine on mine.event_id = a.event_id and mine.user_id = p_sender_id
    join public.events e on e.id = a.event_id
   where a.user_id = v_target
     and e.status = 'published' and e.whos_going_enabled and e.ends_at > now() and e.ticketing_mode = 'sheltuh'
   order by e.starts_at, e.id
   limit 1;
  if not found then
    result := 'not_going';
    return;
  end if;

  select r.result, r.new_conversation_id into result, new_conversation_id
    from private.request_conversation(p_sender_id, v_attendee, p_body, p_request_limit, p_request_window,
                                      p_message_limit, p_message_window, p_incoming_limit, p_incoming_window) r;
end;
$$;

-- As in 20261004000000_messaging_hardening.sql, plus: an attendeeId of a
-- member whose "Show me as going" is off is 'not_found'.
create or replace function private.create_block(
  p_blocker_id uuid, p_conversation_id uuid, p_attendee_id uuid, p_limit integer, p_window interval,
  out result text, out block_id uuid, out block_name text, out block_created_at timestamptz)
language plpgsql
set search_path = ''
as $$
declare
  v_target uuid;
  v_name text;
begin
  if (p_conversation_id is null) = (p_attendee_id is null) then
    result := 'not_found';
    return;
  end if;

  if p_conversation_id is not null then
    select case when c.user_low = p_blocker_id then c.user_high else c.user_low end into v_target
      from public.conversations c
     where c.id = p_conversation_id
       and (c.user_low = p_blocker_id or c.user_high = p_blocker_id)
       and ((c.status = 'declined' and c.initiator_id <> p_blocker_id)
            or (not exists (select 1 from public.user_blocks b
                             where (b.blocker_id = c.user_low and b.blocked_id = c.user_high)
                                or (b.blocker_id = c.user_high and b.blocked_id = c.user_low))
                and not exists (select 1 from private.social_suspensions s
                                 where s.user_id = case when c.user_low = p_blocker_id then c.user_high else c.user_low end)));
  else
    select a.user_id into v_target
      from public.event_attendees a
      join public.events e on e.id = a.event_id
     where a.id = p_attendee_id
       and e.status = 'published' and e.whos_going_enabled and e.ends_at > now()
       and exists (select 1 from public.profiles p where p.user_id = p_blocker_id)
       -- On the list they see now: not a member whose "Show me as going" is off.
       and (a.user_id = p_blocker_id or not private.member_hides_going(a.user_id))
       and not exists (select 1 from private.social_suspensions s where s.user_id in (p_blocker_id, a.user_id))
       and not exists (select 1 from public.user_blocks b
                        where (b.blocker_id = p_blocker_id and b.blocked_id = a.user_id)
                           or (b.blocker_id = a.user_id and b.blocked_id = p_blocker_id));
  end if;
  if v_target is null then
    result := 'not_found';
    return;
  end if;
  if v_target = p_blocker_id then
    result := 'self';
    return;
  end if;

  select p.display_name into v_name from public.profiles p where p.user_id = v_target;

  begin
    if not private.take_rate_limit(p_blocker_id, 'blocks', p_limit, p_window) then
      raise exception 'rate limited' using errcode = 'P0001';
    end if;
    -- On conflict, a no-op update so the existing block comes back unchanged
    -- (its original name and time), even if it was made concurrently.
    insert into public.user_blocks as b (blocker_id, blocked_id, blocked_display_name)
    values (p_blocker_id, v_target, v_name)
    on conflict (blocker_id, blocked_id) do update set blocked_display_name = b.blocked_display_name
    returning b.id, b.blocked_display_name, b.created_at into block_id, block_name, block_created_at;
  exception
    when raise_exception then
      result := 'rate_limited';
      return;
    when foreign_key_violation then
      result := 'not_found';
      return;
  end;

  result := 'blocked';
end;
$$;

-- ---------------------------------------------------------------------------
-- Retention
-- ---------------------------------------------------------------------------

-- As in 20261221000000_event_interest.sql, plus withdrawn declines of follow
-- requests, 30 days after the decline.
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

  -- Past their quiet period, and nothing to the follower any more. A decline
  -- not taken back stays: its follower goes on seeing their request.
  delete from private.member_follows f
   where f.withdrawn and f.status_at <= now() - interval '30 days';
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function private.member_hides_going(uuid) from public, anon, authenticated;
revoke all on function private.set_member_privacy(uuid, boolean, boolean, boolean) from public, anon, authenticated;
revoke all on function private.lock_member_pair(uuid, uuid) from public, anon, authenticated;
revoke all on function private.follow_member(uuid, uuid, integer, integer, integer, interval) from public, anon, authenticated;
revoke all on function private.unfollow_member(uuid, uuid) from public, anon, authenticated;
revoke all on function private.answer_follow_request(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function private.decline_follow_requests(uuid) from public, anon, authenticated;
revoke all on function private.user_blocks_end_follows() from public, anon, authenticated;
revoke all on function private.profiles_end_follows() from public, anon, authenticated;
revoke all on function private.purge_social_data() from public, anon, authenticated;
revoke all on function private.member_been_to(uuid) from public, anon, authenticated;
revoke all on function private.request_conversation(uuid, uuid, text, integer, interval, integer, interval, integer, interval)
  from public, anon, authenticated;
revoke all on function private.request_conversation_by_profile(uuid, uuid, text, integer, interval, integer, interval, integer, interval)
  from public, anon, authenticated;
revoke all on function private.create_block(uuid, uuid, uuid, integer, interval) from public, anon, authenticated;

reset lock_timeout;
