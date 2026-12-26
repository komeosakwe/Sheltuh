-- The sales tracker reads the team's Gmail (docs/architecture.md, "Sales
-- tracker: Gmail"): emails to and from people in the tracker log themselves,
-- and sales emails to people who aren't in it are offered to an admin.
--
--   * private.sales_mailboxes: a mailbox an admin linked, read-only. Google's
--     refresh token is encrypted by the app (lib/server/sales-mail.ts) before
--     it gets here; the key isn't in the database.
--   * private.sales_mail_checks: up to when each person's emails were read,
--     per mailbox.
--   * private.sales_found: addresses we emailed that aren't in the tracker.
--     Only one offered as sales keeps its address; the rest are a hash, so
--     they aren't looked at again.
--   * private.sales_log gains what ties an entry to its email, and never the
--     email's text: only a one-line summary in `note`.
--
-- Access model as everywhere: RLS on, no policies, no grants to anon or
-- authenticated. Additive: the live code ignores the new columns. Reversible:
-- drop the functions, the three tables and the added columns.

set local lock_timeout = '5s';

create table private.sales_mailboxes (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email) and char_length(email) <= 320),
  refresh_token_encrypted text not null,
  connected_by uuid references auth.users (id) on delete set null,
  connected_at timestamptz not null default now(),
  -- One check at a time: a run holds the mailbox until this passes.
  leased_until timestamptz,
  checked_at timestamptz,
  -- Up to when sent mail was looked through for people who aren't in the tracker.
  searched_at timestamptz,
  -- 'reconnect': Google refused the token. 'failed': the last check didn't finish.
  problem text check (problem in ('reconnect', 'failed'))
);
create index sales_mailboxes_connected_by_idx on private.sales_mailboxes (connected_by) where connected_by is not null;

create table private.sales_mail_checks (
  mailbox_id uuid not null references private.sales_mailboxes (id) on delete cascade,
  person_id uuid not null references private.sales_people (id) on delete cascade,
  -- The address read: a changed one is read from the start.
  email text not null,
  checked_at timestamptz not null,
  primary key (mailbox_id, person_id)
);
create index sales_mail_checks_person_idx on private.sales_mail_checks (person_id);

create table private.sales_found (
  address_hash text primary key check (address_hash ~ '^[0-9a-f]{64}$'),
  state text not null check (state in ('offered', 'done')),
  email text not null default '' check (char_length(email) <= 320 and (state = 'offered') = (email <> '')),
  name text not null default '' check (char_length(name) <= 200),
  org text not null default '' check (char_length(org) <= 200),
  track text check (track in ('host', 'sponsor', 'funding')),
  summary text not null default '' check (char_length(summary) <= 300),
  created_at timestamptz not null default now()
);

alter table private.sales_log
  -- The email's own Message-ID, hashed: the same email in two mailboxes is one entry.
  add column mail_key text check (mail_key ~ '^[0-9a-f]{64}$'),
  add column mailbox_id uuid references private.sales_mailboxes (id) on delete set null,
  add column gmail_id text check (gmail_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  -- A reply Claude hasn't sorted yet, and how often it was tried.
  add column unsorted boolean not null default false,
  add column sort_tries integer not null default 0,
  -- Removed by an admin: kept, unseen, so the next check doesn't add it again.
  add column removed boolean not null default false;
create unique index sales_log_mail_key on private.sales_log (person_id, mail_key) where mail_key is not null;
create index sales_log_mailbox_idx on private.sales_log (mailbox_id) where mailbox_id is not null;
create index sales_log_unsorted_idx on private.sales_log (person_id) where unsorted;

alter table private.sales_mailboxes enable row level security;
alter table private.sales_mail_checks enable row level security;
alter table private.sales_found enable row level security;
revoke all on table private.sales_mailboxes, private.sales_mail_checks, private.sales_found from public, anon, authenticated;

-- Logs one email once, and moves the person on as logging it by hand does.
-- p_kind: 'email' (from us), 'reply' (from them), 'auto' (an automatic reply)
-- or 'bounce' (their address doesn't work). An entry an admin already logged
-- by hand for it takes on the email instead of a second one being added.
-- Returns whether anything was added or taken on.
create function private.log_sales_mail(
  p_person_id uuid, p_kind text, p_mail_key text, p_mailbox_id uuid, p_gmail_id text, p_at timestamptz
) returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_person private.sales_people;
  v_kind text := case when p_kind in ('email', 'reply') then p_kind else 'note' end;
  v_by_hand uuid;
begin
  select * into v_person from private.sales_people where id = p_person_id for update;
  if not found or exists (select 1 from private.sales_log where person_id = p_person_id and mail_key = p_mail_key) then
    return false;
  end if;

  if v_kind <> 'note' then
    select l.id into v_by_hand from private.sales_log l
     where l.person_id = p_person_id and l.kind = v_kind and l.mail_key is null and not l.removed
       and l.created_at between p_at - interval '10 minutes' and p_at + interval '2 days'
     order by l.created_at limit 1;
  end if;
  if v_by_hand is not null then
    update private.sales_log
       set mail_key = p_mail_key, mailbox_id = p_mailbox_id, gmail_id = p_gmail_id, created_at = p_at,
           unsorted = v_kind = 'reply' and note = ''
     where id = v_by_hand;
    return true;
  end if;

  insert into private.sales_log (person_id, kind, note, mail_key, mailbox_id, gmail_id, created_at, unsorted)
  values (p_person_id, v_kind,
          case p_kind when 'auto' then 'Automatic reply' when 'bounce' then 'Our email to them bounced' else '' end,
          p_mail_key, p_mailbox_id, p_gmail_id, p_at, v_kind = 'reply');

  if p_kind = 'bounce' then
    -- Only while they still have the address, and nobody has set something else to do.
    update private.sales_people
       set next_step = 'Their email bounced. Find another address',
           next_date = (now() at time zone 'Australia/Melbourne')::date, updated_at = now()
     where id = p_person_id and next_date is null and stage in ('todo', 'contacted') and p_at > now() - interval '14 days';
  elsif v_kind <> 'note' then
    update private.sales_people
       set stage = case
             when v_kind = 'reply' and stage in ('todo', 'contacted') then 'talking'
             -- Someone closed who writes back is someone to answer.
             when v_kind = 'reply' and stage = 'closed' and p_at > v_person.updated_at then 'talking'
             when v_kind = 'email' and stage = 'todo' then 'contacted'
             else stage end,
           -- An email since the date was set is what the date was for; an old one read late isn't.
           next_date = case when p_at > v_person.updated_at then null else next_date end,
           next_step = case when p_at > v_person.updated_at then '' else next_step end,
           updated_at = greatest(updated_at, p_at)
     where id = p_person_id;
  end if;
  return true;
end;
$$;

-- What Claude made of a reply: a one-line summary, and for an automatic reply
-- or a request to stop, what follows from it. An admin's own note is kept.
create function private.sort_sales_reply(p_entry_id uuid, p_label text, p_summary text) returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_person_id uuid;
begin
  -- The person first, as log_sales_mail locks them.
  select p.id into v_person_id from private.sales_people p
    join private.sales_log l on l.person_id = p.id
   where l.id = p_entry_id for update of p;
  update private.sales_log
     set unsorted = false,
         kind = case when p_label = 'automatic' then 'note' else kind end,
         note = case when note <> '' then note else left(p_summary, 300) end
   where id = p_entry_id and unsorted;
  if not found then
    return false;
  end if;
  if p_label = 'automatic' then
    update private.sales_people p set stage = 'contacted', updated_at = now()
     where p.id = v_person_id and p.stage = 'talking'
       and not exists (select 1 from private.sales_log l
                        where l.person_id = p.id and not l.removed and l.kind in ('reply', 'meeting'));
  elsif p_label = 'stop' then
    update private.sales_people set do_not_contact = true, updated_at = now() where id = v_person_id;
  end if;
  return true;
end;
$$;

revoke all on function private.log_sales_mail(uuid, text, text, uuid, text, timestamptz),
  private.sort_sales_reply(uuid, text, text) from public, anon, authenticated;
