-- Event chat, slice 1: text only (docs/architecture.md, "Event chat").
--
-- One group chat per event, for the people going to it and its host, read
-- and written only through the API (lib/server/handlers/event-chat.ts). The
-- rules the API passes in (when it opens and closes, who needs a ticket,
-- links, limits) are lib/event-chat-rules.ts; what's kept and for how long is
-- fixed here.
--
--   * private.event_chats: one row per event that has a chat setting or a
--     message: the host's switch (chat_enabled; null follows the API's
--     default), the admin's lock (locked_at, locked_reason: always off while
--     locked, check event_chats_locked_off) and the event's message counter
--     (last_seq).
--   * private.event_chat_members: who joined (primary key event, account).
--     public_id is the opaque chatMemberId other members see (per event, so
--     it can't be joined across events). Leaving keeps the row (left_at), so
--     a timeout (muted_until) and the id survive leaving and coming back.
--     The account is the host's or a member's: hosts have no profile of
--     their own to hang it on. A member's rows (and their messages) go with
--     their profile (trigger profiles_end_event_chats, below) and with the
--     account (cascade); a host's with the account.
--   * private.event_chat_messages: id is the public messageId; seq numbers an
--     event's messages 1, 2, 3, ... in the order they were saved, assigned
--     while the sender holds the event_chats row lock, so a poll's
--     `after = seq` never skips one committed later with a smaller number.
--     client_id is the sender's own id for the send (unique per sender and
--     event): a retried send finds the first one. hidden_at / hidden_by: a
--     soft hide by the host, an admin, or enough reports. Its author can't
--     delete one an admin or reports hid (the API's DELETE leaves it), so
--     what Sheltüh is looking at stays until an admin shows it again or the
--     purge; their account's or profile's deletion still takes it.
--   * private.event_chat_removals: messages hidden or deleted recently, which
--     polls hand back (`removedSince`) so open screens drop them. Filled by
--     the hide functions and, for every delete path (the author, the
--     profile, the account), by trigger event_chat_messages_removed. Kept 2
--     days.
--   * private.event_chat_moderation_log: who did what to which message or
--     member, and why; never the content. host_user_id and admin_id are
--     separate, so account deletion can tell a member's own doing from our
--     team's (admin_id holds an account for support: account_closed_by_support,
--     redefined below with that one line added). Kept 2 years.
--   * private.user_reports: target_type 'event_message', chat_message_id
--     (set null once the message is gone: the copies stay), with the member
--     reasons; one open report per reporter and message
--     (user_reports_open_chat_message_key). The reason check is unchanged:
--     its "anything but an event" branch already lists the member reasons.
--   * Functions (all plpgsql or sql, none security definer, search_path ''):
--     join_event_chat, leave_event_chat, send_event_chat_message,
--     set_event_chat_message_hidden, mute_event_chat_member,
--     set_event_chat_settings, set_event_chat_lock, file_event_chat_report,
--     create_block_by_chat_member, purge_event_media (a retention job of its
--     own, scheduled by the next file,
--     20270107000100_retention_jobs_event_media.sql: everything of a chat 90
--     days after its event ends; removals after 2 days; the log after 2
--     years), and the two trigger functions.
--
-- Locks, always in this order: the account (auth.users, key share, so an
-- account deletion waits rather than deadlocks), then the organiser (share)
-- or the member row, then the event_chats row, then rate-limit rows. Hiding
-- and deleting lock only the message row (and its removal, and the host's
-- rate-limit row): never the chat row, so they don't wait on senders.
-- Settings share-lock the event only (key share), not for update as Who's
-- Going's does: nothing is written to the event, and its row is busy during a
-- sale.
--
-- The host: the event's organiser's account while it's approved, never null
-- (coalesce: an event Sheltüh runs for an organiser without an account has
-- owner_user_id null, so no host, and everyone in it needs a profile and a
-- ticket). In their event's chat they see every member, blocks or not (the
-- API's chatMessageVisible), can't be blocked by chatMemberId, skip the
-- event's busy limit, and their messages are never hidden by reports.
--
-- Indexes:
--   * event_chat_messages_event_seq_key (event_id, seq): every page and poll.
--   * event_chat_messages_client_key (event_id, sender_id, client_id): the
--     retried send's lookup, and (its prefix) the composite foreign key's
--     cascade from a member row.
--   * event_chat_members_user_idx (user_id): the auth.users cascade and the
--     profile trigger. public_id's unique index: blocks and timeouts by
--     chatMemberId.
--   * event_chat_removals_event_idx (event_id, removed_at): the poll's
--     "removed since", and the 2-day purge.
--   * event_chat_moderation_log: (event_id, id) the admin's view of an
--     event's log; (created_at) the 2-year purge; admin_id and host_user_id
--     (partial, not null) their set-null foreign keys and
--     account_closed_by_support.
--   * user_reports_chat_message_idx (partial): the set-null foreign key and
--     the auto-hide count.
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon,
-- authenticated or PUBLIC; every function pins its search_path, isn't
-- security definer and has execute revoked from PUBLIC, anon and
-- authenticated.
--
-- Needs the UPDATE privilege on auth.users (functions key-share-lock the
-- accounts), as 20261231000500_profile_extras_event_reports.sql does. The
-- user_reports changes take a brief exclusive lock on that table.
--
-- Apply it after 20270101000300_account_deletion_requests.sql and before
-- deploying the app that uses it. Until it's applied, every chat route
-- answers 503 `event_chat_unavailable` (lib/server/event-chat.ts
-- eventChatReady), and so do reports and blocks by chatMessageId /
-- chatMemberId; nothing else changes. The previous app keeps working once
-- it is (it never reads the new tables; its admin queue shows a chat report
-- without its kind's label).
--
-- Additive, not destructive to apply. Reversible, with data loss (every
-- chat, message, membership and log entry, and the chat reports): with an
-- app that no longer uses them deployed, reverse the next file first, re-run
-- 20270101000000_account_deletion.sql's account_closed_by_support(), delete
-- the 'event_message' reports, restore
-- user_reports_target_type_check from
-- 20261231000500_profile_extras_event_reports.sql, drop the new
-- user_reports column, constraint and indexes, the trigger on
-- public.profiles, the functions and the five tables.

-- The site is live: any lock this file needs is waited for at most 5 seconds.
-- Past that it fails with 55P03 and, run as one query, changes nothing: run it
-- again. Reset at the end of the file.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table private.event_chats (
  event_id uuid primary key references public.events (id) on delete cascade,
  -- The host's (or an admin's) switch. Null: never set, so the API's default
  -- (lib/event-chat-rules.ts EVENT_CHAT_ON_BY_DEFAULT) applies.
  chat_enabled boolean,
  -- An admin's lock: off, and the host can't turn it on.
  locked_at timestamptz,
  locked_reason text check (char_length(locked_reason) between 1 and 500),
  -- The last message number given out; the next is last_seq + 1.
  last_seq bigint not null default 0 check (last_seq >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_chats_locked_off check (locked_at is null or chat_enabled is false),
  constraint event_chats_reason_when_locked check (locked_reason is null or locked_at is not null)
);

create table private.event_chat_members (
  event_id uuid not null references private.event_chats (event_id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- The opaque chatMemberId. Random, per event.
  public_id uuid not null default gen_random_uuid() constraint event_chat_members_public_id_key unique,
  -- When they accepted the community rules (joining is accepting them).
  rules_accepted_at timestamptz not null,
  joined_at timestamptz not null default now(),
  -- Left the chat (null: in it). Joining again clears it.
  left_at timestamptz,
  -- The highest seq they've read.
  last_read_seq bigint not null default 0 check (last_read_seq >= 0),
  -- A host's or an admin's timeout: no posting before this.
  muted_until timestamptz,
  primary key (event_id, user_id)
);

create index event_chat_members_user_idx on private.event_chat_members (user_id);

create table private.event_chat_messages (
  -- The public messageId.
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references private.event_chats (event_id) on delete cascade,
  seq bigint not null check (seq >= 1),
  sender_id uuid not null,
  -- The sender's own id for this send (a retry sends the same one).
  client_id uuid not null,
  -- Plain text. The API cleans and checks it; this is the backstop.
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now(),
  hidden_at timestamptz,
  hidden_by text check (hidden_by in ('host', 'admin', 'reports')),
  constraint event_chat_messages_event_seq_key unique (event_id, seq),
  constraint event_chat_messages_client_key unique (event_id, sender_id, client_id),
  constraint event_chat_messages_hidden_check check ((hidden_at is null) = (hidden_by is null)),
  -- A message goes with its sender's membership (their profile or account).
  constraint event_chat_messages_member_fkey foreign key (event_id, sender_id)
    references private.event_chat_members (event_id, user_id) on delete cascade
);

create table private.event_chat_removals (
  event_id uuid not null references private.event_chats (event_id) on delete cascade,
  -- No foreign key: the message may be gone.
  message_id uuid not null,
  removed_at timestamptz not null default now(),
  primary key (event_id, message_id)
);

create index event_chat_removals_event_idx on private.event_chat_removals (event_id, removed_at);

create table private.event_chat_moderation_log (
  id bigint generated always as identity primary key,
  event_id uuid not null references public.events (id) on delete cascade,
  -- Who acted: the event's host, or one of our team. Neither for an
  -- automatic hide (enough reports).
  host_user_id uuid references auth.users (id) on delete set null,
  admin_id uuid references auth.users (id) on delete set null,
  action text not null check (action in ('hide', 'unhide', 'auto_hide', 'mute', 'unmute', 'chat_on', 'chat_off',
                                         'lock', 'unlock', 'admin_read')),
  -- What it was done to, by opaque id only (no foreign keys: the log outlives them).
  message_id uuid,
  member_public_id uuid,
  -- Why, in the actor's words (optional). Never the message.
  reason text check (char_length(reason) between 1 and 500),
  created_at timestamptz not null default now(),
  constraint event_chat_moderation_log_one_actor check (num_nonnulls(host_user_id, admin_id) <= 1)
);

create index event_chat_moderation_log_event_idx on private.event_chat_moderation_log (event_id, id);
create index event_chat_moderation_log_created_idx on private.event_chat_moderation_log (created_at);
create index event_chat_moderation_log_admin_idx on private.event_chat_moderation_log (admin_id) where admin_id is not null;
create index event_chat_moderation_log_host_idx on private.event_chat_moderation_log (host_user_id) where host_user_id is not null;

alter table private.event_chats enable row level security;
alter table private.event_chat_members enable row level security;
alter table private.event_chat_messages enable row level security;
alter table private.event_chat_removals enable row level security;
alter table private.event_chat_moderation_log enable row level security;

revoke all on private.event_chats, private.event_chat_members, private.event_chat_messages,
  private.event_chat_removals, private.event_chat_moderation_log from public, anon, authenticated;
revoke all on sequence private.event_chat_moderation_log_id_seq from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------

alter table private.user_reports
  add column chat_message_id uuid references private.event_chat_messages (id) on delete set null,
  drop constraint user_reports_target_type_check,
  add constraint user_reports_target_type_check
    check (target_type in ('conversation', 'attendee', 'profile', 'event', 'event_message')),
  -- A chat message report always keeps its copy of the message; only it names a chat message.
  add constraint user_reports_event_message_check check (
    (chat_message_id is null or target_type = 'event_message')
    and (target_type <> 'event_message' or (message_body is not null and conversation_id is null and message_id is null)));

create index user_reports_chat_message_idx on private.user_reports (chat_message_id) where chat_message_id is not null;

create unique index user_reports_open_chat_message_key on private.user_reports (reporter_id, chat_message_id)
  where status = 'open' and target_type = 'event_message';

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- Every way a message goes (its author, their profile or account, an admin)
-- is a removal open screens are told about. Not while the whole chat is going
-- (the purge, the event's deletion): its row is gone by then, and there's no
-- one left to tell.
create function private.event_chat_messages_removed() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into private.event_chat_removals (event_id, message_id)
  select old.event_id, old.id
   where exists (select 1 from private.event_chats c where c.event_id = old.event_id)
  on conflict (event_id, message_id) do update set removed_at = now();
  return null;
end;
$$;

create trigger event_chat_messages_removed after delete on private.event_chat_messages
  for each row execute function private.event_chat_messages_removed();

-- A member's chat goes with their profile, as their conversations do (their
-- membership, and with it their messages). Not where they're the host: that
-- is the account's, not the profile's.
create function private.profiles_end_event_chats() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  delete from private.event_chat_members x
   where x.user_id = old.user_id
     and not exists (select 1 from public.events e join public.organisers o on o.id = e.organiser_id
                      where e.id = x.event_id and o.owner_user_id = old.user_id);
  return null;
end;
$$;

create trigger profiles_end_event_chats after delete on public.profiles
  for each row execute function private.profiles_end_event_chats();

-- ---------------------------------------------------------------------------
-- Joining and leaving
-- ---------------------------------------------------------------------------

-- p_user_id joins p_event_id's chat, accepting the community rules.
-- p_email: their confirmed address (tickets are matched by it), or null.
-- p_default_on: whether a chat nobody switched is on. p_opens_before: how long
-- before the start it opens; p_keep_for: how long after the end it's kept (and
-- can be joined, to read). p_needs_ticket: members need a ticket (hosts never).
-- Returns (result, member_public_id):
--   'joined'       in it (also when they already were: no allowance used)
--   'not_found'    no such event, or not published, or tickets sold elsewhere
--   'suspended'    the account is suspended from social features
--   'chat_off'     the chat is off (or locked)
--   'not_open'     too early
--   'ended'        past the time it's kept
--   'no_profile'   a member without a profile
--   'no_ticket'    a member who holds no ticket for it
--   'rate_limited' over p_limit joins per p_window
create function private.join_event_chat(
  p_event_id uuid, p_user_id uuid, p_email text, p_default_on boolean, p_opens_before interval, p_keep_for interval,
  p_needs_ticket boolean, p_limit integer, p_window interval,
  out result text, out member_public_id uuid)
language plpgsql
set search_path = ''
as $$
declare
  v_event record;
  v_host boolean;
  v_enabled boolean;
  v_left timestamptz;
begin
  -- The account first, as private.delete_account, so its deletion waits.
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
  -- Never null: an event run by Sheltüh for an organiser without an account
  -- (owner_user_id null) has no host, and everyone in it is a member.
  v_host := coalesce(v_event.owner_user_id = p_user_id and v_event.organiser_status = 'approved', false);

  select coalesce(c.chat_enabled, p_default_on) and c.locked_at is null into v_enabled
    from private.event_chats c where c.event_id = p_event_id
     for key share;
  if not found then
    v_enabled := p_default_on;
  end if;
  if not v_enabled then
    result := 'chat_off';
    return;
  end if;
  if now() < v_event.starts_at - p_opens_before then
    result := 'not_open';
    return;
  end if;
  if now() >= v_event.ends_at + p_keep_for then
    result := 'ended';
    return;
  end if;

  if not v_host then
    perform 1 from public.profiles p where p.user_id = p_user_id for key share;
    if not found then
      result := 'no_profile';
      return;
    end if;
    if p_needs_ticket
       and not exists (select 1 from private.member_held_tickets(p_user_id, p_email) h where h.event_id = p_event_id) then
      result := 'no_ticket';
      return;
    end if;
  end if;

  select x.public_id, x.left_at into member_public_id, v_left
    from private.event_chat_members x
   where x.event_id = p_event_id and x.user_id = p_user_id
     for no key update;
  if found and v_left is null then
    result := 'joined';
    return;
  end if;

  if not private.take_rate_limit(p_user_id, 'event_chat_joins', p_limit, p_window) then
    result := 'rate_limited';
    member_public_id := null;
    return;
  end if;

  if member_public_id is not null then
    update private.event_chat_members x set left_at = null
     where x.event_id = p_event_id and x.user_id = p_user_id;
  else
    insert into private.event_chats (event_id) values (p_event_id) on conflict (event_id) do nothing;
    -- Read from the top: everything said so far counts as unread.
    insert into private.event_chat_members as x (event_id, user_id, rules_accepted_at)
    values (p_event_id, p_user_id, now())
    on conflict (event_id, user_id) do update set left_at = null
    returning x.public_id into member_public_id;
  end if;
  result := 'joined';
end;
$$;

-- Leaves: their messages stay, and so does the row (its timeout and its
-- chatMemberId). Always allowed. Returns whether they were in it.
create function private.leave_event_chat(p_event_id uuid, p_user_id uuid) returns boolean
language sql
set search_path = ''
as $$
  with left_chat as (
    update private.event_chat_members x set left_at = now()
     where x.event_id = p_event_id and x.user_id = p_user_id and x.left_at is null
    returning 1)
  select exists (select 1 from left_chat);
$$;

-- ---------------------------------------------------------------------------
-- Sending
-- ---------------------------------------------------------------------------

-- p_user_id sends p_body (already cleaned by the API) to p_event_id's chat.
-- p_client_id: the sender's id for this send. p_has_link: the body has a
-- link, refused unless p_member_links or they're the host. Ticket, timing and
-- default as join_event_chat; p_posting_after: how long after the end posting
-- stays open. Limits: p_minute_limit per minute and p_hour_limit per hour per
-- member, p_event_limit per minute per event; the host and admins (p_is_admin)
-- skip the event's, so a busy chat can't drown out the host's announcement
-- (and their messages don't count towards it).
-- Returns (result, new_message_id):
--   'sent'           saved; new_message_id is it
--   'duplicate'      this client_id was sent already: new_message_id is that
--                    one, and nothing was used
--   'not_found'      not in this chat, or the event isn't published
--   'suspended'      the account is suspended
--   'muted'          timed out (muted_until)
--   'no_ticket'      a member who no longer holds a ticket
--   'chat_off'       switched off or locked
--   'posting_closed' before it opens, or after posting closed
--   'link'           a member's message with a link
--   'rate_limited_minute', 'rate_limited_hour'  the member's limits
--   'busy'           the event's limit
create function private.send_event_chat_message(
  p_event_id uuid, p_user_id uuid, p_email text, p_client_id uuid, p_body text, p_has_link boolean,
  p_default_on boolean, p_opens_before interval, p_posting_after interval, p_needs_ticket boolean, p_member_links boolean,
  p_minute_limit integer, p_hour_limit integer, p_event_limit integer, p_is_admin boolean,
  out result text, out new_message_id uuid)
language plpgsql
set search_path = ''
as $$
declare
  v_event record;
  v_host boolean;
  v_muted timestamptz;
  v_chat record;
  v_seq bigint;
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

  -- A retry of a send that was saved: that one, whatever has changed since.
  select m.id into new_message_id
    from private.event_chat_messages m
   where m.event_id = p_event_id and m.sender_id = p_user_id and m.client_id = p_client_id;
  if found then
    result := 'duplicate';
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
  -- Never null: an event run by Sheltüh for an organiser without an account
  -- (owner_user_id null) has no host, and everyone in it is a member.
  v_host := coalesce(v_event.owner_user_id = p_user_id and v_event.organiser_status = 'approved', false);

  -- The membership, key share: it can't be deleted (a profile or account
  -- deletion waits) until this is saved. A leave or a timeout only updates the
  -- row, which key share doesn't block: one racing this send may land just
  -- after the message is saved, and the message stands.
  select x.muted_until into v_muted
    from private.event_chat_members x
   where x.event_id = p_event_id and x.user_id = p_user_id and x.left_at is null
     for key share;
  if not found then
    result := 'not_found';
    return;
  end if;
  if v_muted > now() then
    result := 'muted';
    return;
  end if;
  if not v_host and p_needs_ticket
     and not exists (select 1 from private.member_held_tickets(p_user_id, p_email) h where h.event_id = p_event_id) then
    result := 'no_ticket';
    return;
  end if;

  -- The chat row: held until commit, so numbers are given out (and saved) one at a time.
  select coalesce(c.chat_enabled, p_default_on) and c.locked_at is null as enabled into v_chat
    from private.event_chats c where c.event_id = p_event_id
     for no key update;
  if not found or not v_chat.enabled then
    result := 'chat_off';
    return;
  end if;
  if now() < v_event.starts_at - p_opens_before or now() >= v_event.ends_at + p_posting_after then
    result := 'posting_closed';
    return;
  end if;
  if p_has_link and not v_host and not p_member_links then
    result := 'link';
    return;
  end if;

  -- Allowances last, so a refusal above uses none; one block, so a refusal
  -- here (or a retry's duplicate) rolls back the ones already taken.
  begin
    if not private.take_rate_limit(p_user_id, 'event_chat_messages_minute', p_minute_limit, interval '1 minute') then
      raise exception 'rate_limited_minute' using errcode = 'P0001';
    end if;
    if not private.take_rate_limit(p_user_id, 'event_chat_messages_hour', p_hour_limit, interval '1 hour') then
      raise exception 'rate_limited_hour' using errcode = 'P0001';
    end if;
    if not (v_host or p_is_admin)
       and not private.take_event_rate_limit(p_event_id, 'event_chat_messages', p_event_limit, interval '1 minute') then
      raise exception 'busy' using errcode = 'P0001';
    end if;

    update private.event_chats c set last_seq = c.last_seq + 1, updated_at = now()
     where c.event_id = p_event_id
    returning c.last_seq into v_seq;
    insert into private.event_chat_messages (event_id, seq, sender_id, client_id, body)
    values (p_event_id, v_seq, p_user_id, p_client_id, p_body)
    returning id into new_message_id;
    -- They've read their own message.
    update private.event_chat_members x set last_read_seq = greatest(x.last_read_seq, v_seq)
     where x.event_id = p_event_id and x.user_id = p_user_id;
  exception
    when raise_exception then
      get stacked diagnostics v_error = message_text;
      result := v_error;
      new_message_id := null;
      return;
    when unique_violation then
      -- The same send, saved by a request that got here first.
      select m.id into new_message_id
        from private.event_chat_messages m
       where m.event_id = p_event_id and m.sender_id = p_user_id and m.client_id = p_client_id;
      if not found then
        raise;
      end if;
      result := 'duplicate';
      return;
  end;
  result := 'sent';
end;
$$;

-- ---------------------------------------------------------------------------
-- Moderation
-- ---------------------------------------------------------------------------

-- Whether p_user_id is p_event_id's host: its organiser's account, approved.
create function private.is_event_chat_host(p_event_id uuid, p_user_id uuid) returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.events e join public.organisers o on o.id = e.organiser_id
                  where e.id = p_event_id and o.owner_user_id = p_user_id and o.status = 'approved');
$$;

-- Hides (p_hidden) or shows again a message of p_event_id's chat. p_actor_id
-- is the event's host, or an admin (p_is_admin). Locks only the message (then
-- the host's allowance: p_limit per p_window, bucket 'event_chat_moderation',
-- shared with timeouts; an admin's aren't limited; a no-op uses nothing).
-- Returns (result, hidden_by):
--   'hidden' / 'shown'  done, and logged
--   'unchanged'          it already was
--   'not_found'          no such message in this chat, or the actor isn't its host
--   'hidden_by_sheltuh'  the host can't show one an admin or reports hid
--   'rate_limited'       the host's allowance is used up
create function private.set_event_chat_message_hidden(
  p_event_id uuid, p_message_id uuid, p_actor_id uuid, p_is_admin boolean, p_hidden boolean, p_reason text,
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
  select m.hidden_at, m.hidden_by into v_hidden_at, hidden_by
    from private.event_chat_messages m
   where m.id = p_message_id and m.event_id = p_event_id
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
    update private.event_chat_messages m set hidden_at = now(), hidden_by = set_event_chat_message_hidden.hidden_by
     where m.id = p_message_id;
    insert into private.event_chat_removals (event_id, message_id) values (p_event_id, p_message_id)
    on conflict (event_id, message_id) do update set removed_at = now();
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
    update private.event_chat_messages m set hidden_at = null, hidden_by = null where m.id = p_message_id;
    delete from private.event_chat_removals r where r.event_id = p_event_id and r.message_id = p_message_id;
    hidden_by := null;
    result := 'shown';
  end if;

  insert into private.event_chat_moderation_log (event_id, host_user_id, admin_id, action, message_id, reason)
  values (p_event_id, case when p_is_admin then null else p_actor_id end, case when p_is_admin then p_actor_id end,
          case when p_hidden then 'hide' else 'unhide' end, p_message_id, p_reason);
end;
$$;

-- Times out (p_until in the future) or lets back in (null) the member behind
-- p_member_public_id in p_event_id's chat. p_actor_id: the host, or an admin.
-- The host's allowance as set_event_chat_message_hidden's (the same bucket).
-- Returns (result, muted_until):
--   'muted' / 'unmuted'  done, and logged
--   'not_found'          no such member in this chat, or the actor isn't its host
--   'host'               the host can't be timed out
--   'self'               nor yourself
--   'rate_limited'       the host's allowance is used up
create function private.mute_event_chat_member(
  p_event_id uuid, p_member_public_id uuid, p_actor_id uuid, p_is_admin boolean, p_until timestamptz, p_reason text,
  p_limit integer, p_window interval,
  out result text, out muted_until timestamptz)
language plpgsql
set search_path = ''
as $$
declare
  v_user uuid;
begin
  if not p_is_admin and not private.is_event_chat_host(p_event_id, p_actor_id) then
    result := 'not_found';
    return;
  end if;
  if p_until is not null and p_until <= now() then
    raise exception 'mute_event_chat_member: p_until must be in the future' using errcode = '22023';
  end if;
  select x.user_id into v_user
    from private.event_chat_members x
   where x.event_id = p_event_id and x.public_id = p_member_public_id
     for no key update;
  if not found then
    result := 'not_found';
    return;
  end if;
  if v_user = p_actor_id then
    result := 'self';
    return;
  end if;
  if exists (select 1 from public.events e join public.organisers o on o.id = e.organiser_id
              where e.id = p_event_id and o.owner_user_id = v_user) then
    result := 'host';
    return;
  end if;
  if not p_is_admin and not private.take_rate_limit(p_actor_id, 'event_chat_moderation', p_limit, p_window) then
    result := 'rate_limited';
    return;
  end if;

  update private.event_chat_members x set muted_until = p_until
   where x.event_id = p_event_id and x.user_id = v_user;
  muted_until := p_until;
  result := case when p_until is null then 'unmuted' else 'muted' end;
  insert into private.event_chat_moderation_log (event_id, host_user_id, admin_id, action, member_public_id, reason)
  values (p_event_id, case when p_is_admin then null else p_actor_id end, case when p_is_admin then p_actor_id end,
          case when p_until is null then 'unmute' else 'mute' end, p_member_public_id, p_reason);
end;
$$;

-- The host (or an admin, p_is_admin) switches p_event_id's chat on or off.
-- Any status. The host's changes are limited (p_limit per p_window per
-- account, bucket 'event_chat_settings'); an admin's aren't.
-- Returns (result, enabled, locked):
--   'updated' / 'unchanged'
--   'not_found'    no such event, or not the caller's (organiser not theirs)
--   'not_approved' their organiser isn't approved
--   'external'     tickets sold elsewhere: no chat
--   'locked'       an admin locked it: it can't be turned on
--   'rate_limited'
create function private.set_event_chat_settings(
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
    raise exception 'set_event_chat_settings: p_enabled is missing' using errcode = '22023';
  end if;
  perform 1 from auth.users u where u.id = p_actor_id for key share;
  if not found then
    result := 'not_found';
    return;
  end if;
  -- The organiser (share), then the event (key share), then the chat row.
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
  select c.chat_enabled, c.locked_at into v_current, v_locked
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
  if not p_is_admin and not private.take_rate_limit(p_actor_id, 'event_chat_settings', p_limit, p_window) then
    result := 'rate_limited';
    return;
  end if;

  update private.event_chats c set chat_enabled = p_enabled, updated_at = now() where c.event_id = p_event_id;
  insert into private.event_chat_moderation_log (event_id, host_user_id, admin_id, action)
  values (p_event_id, case when p_is_admin then null else p_actor_id end, case when p_is_admin then p_actor_id end,
          case when p_enabled then 'chat_on' else 'chat_off' end);
  enabled := p_enabled;
  result := 'updated';
end;
$$;

-- An admin locks (switches off, and keeps the host from switching on) or
-- unlocks p_event_id's chat. Unlocking leaves it off: the host turns it on.
-- Returns (result, enabled, locked): 'updated', 'unchanged' or 'not_found'.
create function private.set_event_chat_lock(
  p_event_id uuid, p_admin_id uuid, p_locked boolean, p_reason text,
  out result text, out enabled boolean, out locked boolean)
language plpgsql
set search_path = ''
as $$
declare
  v_locked timestamptz;
begin
  if p_locked is null then
    raise exception 'set_event_chat_lock: p_locked is missing' using errcode = '22023';
  end if;
  perform 1 from public.events e where e.id = p_event_id for key share;
  if not found then
    result := 'not_found';
    return;
  end if;
  insert into private.event_chats (event_id) values (p_event_id) on conflict (event_id) do nothing;
  select c.locked_at, c.chat_enabled into v_locked, enabled
    from private.event_chats c where c.event_id = p_event_id
     for update;
  if (v_locked is not null) = p_locked then
    result := 'unchanged';
    locked := p_locked;
    enabled := coalesce(enabled, false) and not p_locked;
    return;
  end if;
  update private.event_chats c
     set locked_at = case when p_locked then now() end,
         locked_reason = case when p_locked then p_reason end,
         chat_enabled = case when p_locked then false else c.chat_enabled end,
         updated_at = now()
   where c.event_id = p_event_id
  returning c.chat_enabled is true, c.locked_at is not null into enabled, locked;
  insert into private.event_chat_moderation_log (event_id, admin_id, action, reason)
  values (p_event_id, p_admin_id, case when p_locked then 'lock' else 'unlock' end, p_reason);
  result := 'updated';
end;
$$;

-- ---------------------------------------------------------------------------
-- Reports and blocks
-- ---------------------------------------------------------------------------

-- A display name in p_event_id's chat: the host's is their organiser's name,
-- anyone else's their profile's.
create function private.event_chat_display_name(p_event_id uuid, p_user_id uuid) returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select o.display_name from public.events e join public.organisers o on o.id = e.organiser_id
      where e.id = p_event_id and o.owner_user_id = p_user_id),
    (select p.display_name from public.profiles p where p.user_id = p_user_id));
$$;

-- p_reporter_id reports a message in an event chat they're (or were) in,
-- keeping copies of it, of up to p_context messages either side (display
-- names only) and of its sender's display name. One open report per reporter
-- and message: another adds to it (private.add_to_open_report). Once
-- p_auto_hide different members have reported it (reports not dismissed),
-- it's hidden until an admin shows it again. Only reporters who count now:
-- in the chat (not left), not suspended, holding a ticket for the event
-- (p_needs_ticket; by their confirmed email or an accepted transfer; the host
-- needs none) and in it since before the message was sent, so accounts that
-- join to pile on, or leave and get a refund, don't hide anything. Never the
-- host's own messages: those stay up, and their reports stay open in the
-- admin queue like any other.
-- Returns (result, new_report_id, filed_at): 'filed', 'already_open',
-- 'not_found' (no such message, or not in its chat), 'self', 'rate_limited'.
create function private.file_event_chat_report(
  p_reporter_id uuid, p_message_id uuid, p_reason text, p_details text, p_limit integer, p_window interval,
  p_auto_hide integer, p_context integer, p_needs_ticket boolean,
  out result text, out new_report_id uuid, out filed_at timestamptz)
language plpgsql
set search_path = ''
as $$
declare
  v_msg record;
  v_name text;
  v_context jsonb;
begin
  -- Both accounts first, in order, as private.delete_account, so a deletion of either waits.
  perform 1 from auth.users u
   where u.id = p_reporter_id or u.id = (select m.sender_id from private.event_chat_messages m where m.id = p_message_id)
   order by u.id
     for key share;
  select m.event_id, m.seq, m.sender_id, m.body, m.created_at into v_msg
    from private.event_chat_messages m where m.id = p_message_id
     for key share;
  if not found
     or not exists (select 1 from private.event_chat_members x where x.event_id = v_msg.event_id and x.user_id = p_reporter_id) then
    result := 'not_found';
    return;
  end if;
  if v_msg.sender_id = p_reporter_id then
    result := 'self';
    return;
  end if;

  -- Again only when the same report was filed at the same moment, so there's one to add to.
  for attempt in 1..3 loop
    select r.id, r.created_at into new_report_id, filed_at
      from private.user_reports r
     where r.reporter_id = p_reporter_id and r.chat_message_id = p_message_id
       and r.status = 'open' and r.target_type = 'event_message'
       for no key update;
    if found then
      result := private.add_to_open_report(new_report_id, p_reporter_id, p_reason, p_details, p_limit, p_window);
      if result = 'rate_limited' then
        new_report_id := null;
        filed_at := null;
      end if;
      return;
    end if;

    v_name := private.event_chat_display_name(v_msg.event_id, v_msg.sender_id);
    select coalesce(jsonb_agg(jsonb_build_object(
             'from', case when c.sender_id = p_reporter_id then 'reporter'
                          when c.sender_id = v_msg.sender_id then 'reported' else 'other' end,
             'name', private.event_chat_display_name(v_msg.event_id, c.sender_id),
             'body', c.body, 'sentAt', c.created_at) order by c.seq), '[]'::jsonb)
      into v_context
      from (select m.seq, m.sender_id, m.body, m.created_at from private.event_chat_messages m
             where m.event_id = v_msg.event_id and m.seq < v_msg.seq
             order by m.seq desc limit p_context) c;
    v_context := v_context || coalesce((
      select jsonb_agg(jsonb_build_object(
               'from', case when c.sender_id = p_reporter_id then 'reporter'
                            when c.sender_id = v_msg.sender_id then 'reported' else 'other' end,
               'name', private.event_chat_display_name(v_msg.event_id, c.sender_id),
               'body', c.body, 'sentAt', c.created_at) order by c.seq)
        from (select m.seq, m.sender_id, m.body, m.created_at from private.event_chat_messages m
               where m.event_id = v_msg.event_id and m.seq > v_msg.seq
               order by m.seq limit p_context) c), '[]'::jsonb);

    begin
      if not private.take_rate_limit(p_reporter_id, 'user_reports', p_limit, p_window) then
        raise exception 'rate limited' using errcode = 'P0001';
      end if;
      insert into private.user_reports (reporter_id, reported_user_id, target_type, event_id, chat_message_id,
                                        reason, details, reported_display_name, message_body, context)
      values (p_reporter_id, v_msg.sender_id, 'event_message', v_msg.event_id, p_message_id,
              p_reason, p_details, v_name, v_msg.body, v_context)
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
        -- An account deleted mid-call.
        result := 'not_found';
        new_report_id := null;
        filed_at := null;
        return;
    end;

    -- Enough different members who count (above): hidden until an admin looks.
    if not private.is_event_chat_host(v_msg.event_id, v_msg.sender_id)
       and (select count(distinct r.reporter_id)
              from private.user_reports r
              join private.event_chat_members x on x.event_id = v_msg.event_id and x.user_id = r.reporter_id
              join auth.users u on u.id = r.reporter_id
             where r.chat_message_id = p_message_id and r.status <> 'dismissed'
               and x.left_at is null and x.joined_at <= v_msg.created_at
               and not exists (select 1 from private.social_suspensions s where s.user_id = r.reporter_id)
               and (not p_needs_ticket
                    or private.is_event_chat_host(v_msg.event_id, r.reporter_id)
                    or exists (select 1
                                 from private.member_held_tickets(r.reporter_id,
                                        case when u.email_confirmed_at is not null then u.email end) h
                                where h.event_id = v_msg.event_id))) >= p_auto_hide then
      update private.event_chat_messages m set hidden_at = now(), hidden_by = 'reports'
       where m.id = p_message_id and m.hidden_at is null;
      if found then
        insert into private.event_chat_removals (event_id, message_id) values (v_msg.event_id, p_message_id)
        on conflict (event_id, message_id) do update set removed_at = now();
        insert into private.event_chat_moderation_log (event_id, action, message_id)
        values (v_msg.event_id, 'auto_hide', p_message_id);
      end if;
    end if;
    result := 'filed';
    return;
  end loop;
  raise exception 'file_event_chat_report: gave up' using errcode = '40001';
end;
$$;

-- p_blocker_id blocks the member behind p_member_public_id (a chatMemberId)
-- from a chat they're both in. Anything else is 'not_found': not in the same
-- chat, either suspended, or already blocked either way (so a block can't
-- test whether two chatMemberIds are one person). Not that chat's host
-- ('host'): the host moderates it and sees everyone's messages there, blocks
-- or not, so a block would only hide their announcements from the blocker
-- (a member who wants them gone leaves the chat). As private.create_block
-- otherwise. Returns (result, block_id, block_name, block_created_at).
create function private.create_block_by_chat_member(
  p_blocker_id uuid, p_member_public_id uuid, p_limit integer, p_window interval,
  out result text, out block_id uuid, out block_name text, out block_created_at timestamptz)
language plpgsql
set search_path = ''
as $$
declare
  v_target uuid;
  v_event uuid;
begin
  select x.user_id, x.event_id into v_target, v_event
    from private.event_chat_members x
   where x.public_id = p_member_public_id
     and exists (select 1 from private.event_chat_members me where me.event_id = x.event_id and me.user_id = p_blocker_id);
  if not found then
    result := 'not_found';
    return;
  end if;
  if v_target = p_blocker_id then
    result := 'self';
    return;
  end if;
  if private.is_event_chat_host(v_event, v_target) then
    result := 'host';
    return;
  end if;
  if exists (select 1 from private.social_suspensions s where s.user_id in (p_blocker_id, v_target))
     or exists (select 1 from public.user_blocks b
                 where (b.blocker_id = p_blocker_id and b.blocked_id = v_target)
                    or (b.blocker_id = v_target and b.blocked_id = p_blocker_id)) then
    result := 'not_found';
    return;
  end if;

  block_name := private.event_chat_display_name(v_event, v_target);
  begin
    if not private.take_rate_limit(p_blocker_id, 'blocks', p_limit, p_window) then
      raise exception 'rate limited' using errcode = 'P0001';
    end if;
    insert into public.user_blocks as b (blocker_id, blocked_id, blocked_display_name)
    values (p_blocker_id, v_target, block_name)
    on conflict (blocker_id, blocked_id) do update set blocked_display_name = b.blocked_display_name
    returning b.id, b.blocked_display_name, b.created_at into block_id, block_name, block_created_at;
  exception
    when raise_exception then
      result := 'rate_limited';
      block_name := null;
      return;
    when foreign_key_violation then
      result := 'not_found';
      block_name := null;
      return;
  end;
  result := 'blocked';
end;
$$;

-- ---------------------------------------------------------------------------
-- Retention
-- ---------------------------------------------------------------------------

-- Daily (private.retention_jobs, from the next file): every chat whose event ended more
-- than 90 days ago, with its members, messages and removals
-- (lib/event-chat-rules.ts EVENT_MEDIA_KEEP_DAYS: the two must agree;
-- tests/server/event-chat.test.ts holds them together); removals older than
-- 2 days (polls only look back a minute past what they last saw); log
-- entries older than 2 years. Reports keep their copies (chat_message_id is
-- set null). Idempotent.
create function private.purge_event_media(
  out chats_deleted integer, out removals_deleted integer, out log_entries_deleted integer)
language plpgsql
set search_path = ''
as $$
begin
  delete from private.event_chats c
   using public.events e
   where e.id = c.event_id and e.ends_at < now() - interval '90 days';
  get diagnostics chats_deleted = row_count;

  delete from private.event_chat_removals r where r.removed_at < now() - interval '2 days';
  get diagnostics removals_deleted = row_count;

  delete from private.event_chat_moderation_log l where l.created_at < now() - interval '2 years';
  get diagnostics log_entries_deleted = row_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Account deletion
-- ---------------------------------------------------------------------------

-- As in 20270101000000_account_deletion.sql, plus an admin's entries in the
-- chat moderation log (event_chat_moderation_log.admin_id). A host's entries
-- (host_user_id) are the member's own: they don't hold a deletion up.
create or replace function private.account_closed_by_support(p_user_id uuid) returns boolean
language plpgsql
stable
set search_path = ''
as $$
begin
  return
    -- Records about the account that deleting it would remove or loosen.
    exists (select 1 from private.social_suspensions s where s.user_id = p_user_id)
    or exists (select 1 from public.user_blocks b where b.blocked_id = p_user_id)
    or exists (select 1 from private.user_reports r where r.reported_user_id = p_user_id and r.status = 'open')
    or exists (select 1 from public.conversations c
                where (c.user_low = p_user_id or c.user_high = p_user_id)
                  and c.initiator_id = p_user_id and c.status = 'declined')
    -- The account's id where a member of our team is recorded as having acted.
    or exists (select 1 from public.organisers o where o.reviewed_by = p_user_id)
    or exists (select 1 from public.event_moderation_log l where l.actor_id = p_user_id)
    or exists (select 1 from private.organiser_profile_edits e
                where e.actor_id = p_user_id
                  and not exists (select 1 from public.organisers o
                                   where o.id = e.organiser_id and o.owner_user_id = p_user_id))
    or exists (select 1 from private.profile_moderation_log l where l.admin_id = p_user_id)
    or exists (select 1 from private.user_reports r where r.resolved_by = p_user_id)
    or exists (select 1 from private.event_curation c where c.updated_by = p_user_id)
    or exists (select 1 from private.account_invites i
                where p_user_id in (i.invited_by, i.last_sent_by, i.revoked_by))
    or exists (select 1 from private.organiser_invite_links k where p_user_id in (k.created_by, k.cancelled_by))
    or exists (select 1 from private.payment_exceptions x where x.resolved_by = p_user_id)
    or exists (select 1 from private.order_transfers t where t.last_admin_id = p_user_id)
    or exists (select 1 from private.order_detail_exports x where x.actor_id = p_user_id)
    or exists (select 1 from private.order_email_changes c where c.admin_id = p_user_id)
    or exists (select 1 from private.ticket_transfers t where t.cancel_admin_id = p_user_id)
    or exists (select 1 from private.holder_messages m where m.cancelled_by = p_user_id)
    or exists (select 1 from private.host_plan_comps c where p_user_id in (c.granted_by, c.ended_by))
    or exists (select 1 from private.sales_people p where p_user_id in (p.created_by, p.owner_id))
    or exists (select 1 from private.sales_log l where l.created_by = p_user_id)
    or exists (select 1 from private.sales_mailboxes m where m.connected_by = p_user_id)
    -- 20261229000500_sales_pipeline.sql: who moved a lead on, and who marked one "do not contact".
    or exists (select 1 from private.sales_moves v where v.moved_by = p_user_id)
    or exists (select 1 from private.sales_marks k where k.marked_by = p_user_id)
    -- 20270107000000_event_chat.sql: an admin's moderation of an event chat.
    or exists (select 1 from private.event_chat_moderation_log l where l.admin_id = p_user_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function private.event_chat_messages_removed() from public, anon, authenticated;
revoke all on function private.profiles_end_event_chats() from public, anon, authenticated;
revoke all on function private.join_event_chat(uuid, uuid, text, boolean, interval, interval, boolean, integer, interval)
  from public, anon, authenticated;
revoke all on function private.leave_event_chat(uuid, uuid) from public, anon, authenticated;
revoke all on function private.send_event_chat_message(uuid, uuid, text, uuid, text, boolean, boolean, interval, interval,
  boolean, boolean, integer, integer, integer, boolean) from public, anon, authenticated;
revoke all on function private.is_event_chat_host(uuid, uuid) from public, anon, authenticated;
revoke all on function private.set_event_chat_message_hidden(uuid, uuid, uuid, boolean, boolean, text, integer, interval)
  from public, anon, authenticated;
revoke all on function private.mute_event_chat_member(uuid, uuid, uuid, boolean, timestamptz, text, integer, interval)
  from public, anon, authenticated;
revoke all on function private.set_event_chat_settings(uuid, uuid, boolean, boolean, boolean, integer, interval)
  from public, anon, authenticated;
revoke all on function private.set_event_chat_lock(uuid, uuid, boolean, text) from public, anon, authenticated;
revoke all on function private.event_chat_display_name(uuid, uuid) from public, anon, authenticated;
revoke all on function private.file_event_chat_report(uuid, uuid, text, text, integer, interval, integer, integer, boolean)
  from public, anon, authenticated;
revoke all on function private.create_block_by_chat_member(uuid, uuid, integer, interval) from public, anon, authenticated;
revoke all on function private.purge_event_media() from public, anon, authenticated;
revoke all on function private.account_closed_by_support(uuid) from public, anon, authenticated;

reset lock_timeout;
