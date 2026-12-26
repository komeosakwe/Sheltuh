-- The sales tracker becomes a pipeline (docs/architecture.md, "Sales
-- tracker"; docs/design/sales-crm.md):
--
--   * A fourth track, `venue`.
--   * private.sales_people gains `step`, the finer column inside Talking (the
--     five stages stay as they are), why someone was closed and when to ask
--     again, who looks after them, and what they're worth.
--   * private.sales_moves: every change of column, when and by whom.
--   * A trigger keeps those true whoever writes: the page, Gmail, or the code
--     that was live before this.
--   * log_sales_mail and sort_sales_reply know about "ask again" and steps.
--
-- Access model as everywhere: RLS on, no policies, no grants to anon or
-- authenticated. Additive: the live code names its columns, so it carries on
-- unchanged. Every person and entry keeps its values; existing people belong
-- to whoever added them, and no past moves are made up. Runs with or without
-- 20261229000400. Reversible: put back the two functions from 20261229000300,
-- drop the trigger, its function, sales_moves and the added columns (what
-- they hold is lost), and the wider track checks once no venue is left.

set local lock_timeout = '5s';

alter table private.sales_targets
  drop constraint sales_targets_track_check,
  add constraint sales_targets_track_check check (track in ('host', 'venue', 'sponsor', 'funding'));
alter table private.sales_found
  drop constraint sales_found_track_check,
  add constraint sales_found_track_check check (track in ('host', 'venue', 'sponsor', 'funding'));

alter table private.sales_people
  drop constraint sales_people_track_check,
  add constraint sales_people_track_check check (track in ('host', 'venue', 'sponsor', 'funding')),
  -- Where in Talking they're up to; '' is Talking itself.
  add column step text not null default '',
  add column close_reason text not null default ''
    check (close_reason in ('', 'no_reply', 'not_now', 'other_provider', 'price', 'no_fit', 'other')),
  add column close_note text not null default '' check (char_length(close_note) <= 200),
  add column ask_again_on date,
  add column phone text not null default '' check (char_length(phone) <= 50),
  add column owner_id uuid references auth.users (id) on delete set null,
  -- Who is making this change: read by the trigger, never kept. One statement
  -- a call (lib/server/db.ts), so it has to travel with the update.
  add column moved_by uuid,
  add column source text not null default '' check (source in ('', 'introduction', 'met', 'cold', 'inbound')),
  add column event_type public.event_category,
  add column event_month text not null default '' check (event_month ~ '^([0-9]{4}-(0[1-9]|1[0-2]))?$'),
  add column expected_tickets integer check (expected_tickets between 0 and 1000000),
  add column ticket_price_cents integer check (ticket_price_cents between 0 and 10000000),
  -- What a venue, sponsor or funder is worth. A host's is worked out from
  -- their tickets and price (lib/sales.ts, personValueCents), never stored.
  add column value_cents integer check (value_cents between 0 and 2000000000),
  add column deadline date,
  -- Their account on Sheltüh.
  add column organiser_id uuid references public.organisers (id) on delete set null,
  add constraint sales_people_step_check check (step = '' or (stage = 'talking' and (track, step) in
    (('host', 'agreed'), ('host', 'listed'), ('venue', 'visit'), ('venue', 'trial'), ('sponsor', 'proposal'), ('funding', 'applied')))),
  -- Someone closed before this has no reason, and none is made up.
  add constraint sales_people_closing_check check (
    (stage = 'closed' or (close_reason = '' and close_note = ''))
    and (close_reason = 'not_now') = (ask_again_on is not null)
    and (close_reason <> 'other' or close_note <> ''));
-- For deleting an account or an organiser.
create index sales_people_owner_idx on private.sales_people (owner_id) where owner_id is not null;
create index sales_people_organiser_idx on private.sales_people (organiser_id) where organiser_id is not null;

-- Before the trigger exists, and without touching updated_at, which Gmail compares with.
update private.sales_people set owner_id = created_by where created_by is not null;

create table private.sales_moves (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references private.sales_people (id) on delete cascade,
  from_track text not null,
  from_stage text not null,
  from_step text not null,
  -- Where to, and for someone closed, why.
  track text not null,
  stage text not null,
  step text not null,
  close_reason text not null,
  close_note text not null,
  -- Null when Gmail did it.
  moved_by uuid references auth.users (id) on delete set null,
  moved_at timestamptz not null default now()
);
create index sales_moves_person_idx on private.sales_moves (person_id, moved_at);
create index sales_moves_moved_by_idx on private.sales_moves (moved_by) where moved_by is not null;
alter table private.sales_moves enable row level security;
revoke all on table private.sales_moves from public, anon, authenticated;

create function private.sales_people_rules() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.owner_id := coalesce(new.owner_id, new.created_by);
  elsif new.owner_id is null and old.owner_id is null and old.stage = 'todo' and new.stage in ('contacted', 'talking', 'won') then
    -- Nobody's person belongs to whoever contacts them first.
    new.owner_id := new.moved_by;
  end if;

  -- What the new column has no place for is cleared, not refused: the older code doesn't know of it.
  if new.stage <> 'talking' or (new.track, new.step) not in
    (('host', 'agreed'), ('host', 'listed'), ('venue', 'visit'), ('venue', 'trial'), ('sponsor', 'proposal'), ('funding', 'applied')) then
    new.step := '';
  end if;
  if new.stage <> 'closed' then
    new.close_reason := '';
    new.close_note := '';
  end if;
  if new.close_reason <> 'not_now' then
    new.ask_again_on := null;
  end if;

  if tg_op = 'UPDATE' and (new.track, new.stage, new.step) is distinct from (old.track, old.stage, old.step) then
    insert into private.sales_moves (person_id, from_track, from_stage, from_step, track, stage, step, close_reason, close_note, moved_by)
    values (new.id, old.track, old.stage, old.step, new.track, new.stage, new.step, new.close_reason, new.close_note, new.moved_by);
  end if;
  -- Or Gmail's next move would be credited to them.
  new.moved_by := null;
  return new;
end;
$$;
revoke all on function private.sales_people_rules() from public, anon, authenticated;

create trigger sales_people_rules before insert or update on private.sales_people
  for each row execute function private.sales_people_rules();

-- As in 20261229000300, and:
--   * our email to someone closed as "not now" opens them again on or after
--     the day they said to ask, and before it leaves them closed, or a
--     thank-you note would lose the reminder;
--   * a move is dated when the email was, not when it was read.
create or replace function private.log_sales_mail(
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
             when v_kind = 'email' and stage = 'closed' and (p_at at time zone 'Australia/Melbourne')::date >= ask_again_on then 'contacted'
             else stage end,
           -- An email since the date was set is what the date was for; an old one read late isn't.
           next_date = case when p_at > v_person.updated_at then null else next_date end,
           next_step = case when p_at > v_person.updated_at then '' else next_step end,
           updated_at = greatest(updated_at, p_at)
     where id = p_person_id;
    -- The move this email just made, if it made one: they're locked, so it's the only one at now().
    update private.sales_moves set moved_at = p_at
     where person_id = p_person_id and moved_at = now() and moved_by is null and p_at < now();
  end if;
  return true;
end;
$$;

-- As in 20261229000300, but an out-of-office reply moves back only someone who
-- was just talking, not someone we've since sent a proposal, say.
create or replace function private.sort_sales_reply(p_entry_id uuid, p_label text, p_summary text) returns boolean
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
     where p.id = v_person_id and p.stage = 'talking' and p.step = ''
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
