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
--   * log_sales_mail and sort_sales_reply know about "ask again" and steps, and
--     put back someone closed whom an automatic reply had opened.
--   * One inbox, however its address is written (private.email_key), is one
--     person: a unique index. And nobody who may be contacted can have the
--     address or phone number of someone who asked us to stop and was deleted,
--     or gave us another: a trigger, checked in the transaction that saves.
--   * The phone number of someone with no email is remembered as an address
--     is: a keyed hash. Anyone with an email is remembered by that alone, as a
--     business's number can be several people's.
--   * private.sales_marks: who marked someone do not contact, or unmarked
--     them, and when.
--
-- Needs 20261229000400. Without it, or when two people share an inbox, it
-- stops before changing anything and says what to do.
--
-- Access model as everywhere: RLS on, no policies, no grants to anon or
-- authenticated. Additive: the live code names its columns, so it carries on;
-- adding a second person at one inbox fails there until the deploy. Every
-- person and entry keeps its values; existing people belong to whoever added
-- them, and no past moves or marks are made up, except that anyone whose
-- address already asked us to stop is marked do not contact, from now.
-- Reversible: put back log_sales_mail and sort_sales_reply from 20261229000300
-- and delete_sales_person from 20261229000400, drop the index, the triggers,
-- the new functions, sales_moves, sales_marks and the added columns (what they
-- hold is lost), and the wider track checks once no venue is left. Phone
-- numbers remembered as stopped stay in sales_found, and do nothing there.

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('private.sales_hash_key') is null or to_regprocedure('private.keep_sales_address(text, boolean)') is null then
    raise exception 'Nothing was changed. Run 20261229000400_sales_mail_privacy.sql first, then this again.';
  end if;
  if exists (select 1 from private.sales_people where email <> '' group by private.email_key(email) having count(*) > 1) then
    raise exception 'Nothing was changed. Some people in sales share one inbox, written differently. Delete one of each, or change its email, keeping any marked do not contact, then run this again. To find them: %',
      'select private.email_key(email) as inbox, array_agg(email order by created_at) as emails from private.sales_people where email <> '''' group by 1 having count(*) > 1;';
  end if;
end;
$$;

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
  -- How they were closed, while a reply Gmail found has them open and nobody
  -- has moved them or set a reminder since: put back if the reply turns out
  -- to be automatic.
  add column reopened_from jsonb check (reopened_from is null or stage = 'talking'),
  add constraint sales_people_step_check check (step = '' or (stage = 'talking' and (track, step) in
    (('host', 'agreed'), ('host', 'listed'), ('venue', 'visit'), ('venue', 'trial'), ('sponsor', 'proposal'), ('funding', 'applied')))),
  -- Someone closed before this has no reason, and none is made up.
  add constraint sales_people_closing_check check (
    (stage = 'closed' or (close_reason = '' and close_note = ''))
    and (close_reason = 'not_now') = (ask_again_on is not null)
    and (close_reason <> 'other' or close_note <> ''));
-- One inbox, one person. sales_people_email_key stays for the code live before this, which names it.
create unique index sales_people_inbox_key on private.sales_people (private.email_key(email)) where email <> '';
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
  -- Null when Gmail did it, and once the admin's account is gone.
  moved_by uuid references auth.users (id) on delete set null,
  -- An admin did it, whether or not their account is still there.
  by_hand boolean not null,
  moved_at timestamptz not null default now()
);
create index sales_moves_person_idx on private.sales_moves (person_id, moved_at);
create index sales_moves_moved_by_idx on private.sales_moves (moved_by) where moved_by is not null;
alter table private.sales_moves enable row level security;
revoke all on table private.sales_moves from public, anon, authenticated;

create table private.sales_marks (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references private.sales_people (id) on delete cascade,
  do_not_contact boolean not null,
  -- Null when their email said so, and once the admin's account is gone.
  marked_by uuid references auth.users (id) on delete set null,
  marked_at timestamptz not null default now()
);
create index sales_marks_person_idx on private.sales_marks (person_id, marked_at);
create index sales_marks_marked_by_idx on private.sales_marks (marked_by) where marked_by is not null;
alter table private.sales_marks enable row level security;
revoke all on table private.sales_marks from public, anon, authenticated;

-- Whoever has an address that asked us to stop is marked, as the trigger below
-- would have had them. By nobody: they asked themselves.
with stopped as (
  update private.sales_people p set do_not_contact = true
   where not p.do_not_contact and p.email <> ''
     and exists (select 1 from private.sales_found f where f.stopped and f.address_hash = private.sales_address_hash(p.email))
  returning p.id
)
insert into private.sales_marks (person_id, do_not_contact) select id, true from stopped;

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
  -- Someone's own change wins over how they were closed before a reply.
  if tg_op = 'UPDATE' and new.reopened_from is not distinct from old.reopened_from
     and (new.track, new.stage, new.step, new.next_step, new.next_date) is distinct from (old.track, old.stage, old.step, old.next_step, old.next_date) then
    new.reopened_from := null;
  end if;

  if tg_op = 'UPDATE' and (new.track, new.stage, new.step) is distinct from (old.track, old.stage, old.step) then
    insert into private.sales_moves (person_id, from_track, from_stage, from_step, track, stage, step, close_reason, close_note, moved_by, by_hand)
    values (new.id, old.track, old.stage, old.step, new.track, new.stage, new.step, new.close_reason, new.close_note, new.moved_by, new.moved_by is not null);
  end if;
  if tg_op = 'UPDATE' and new.do_not_contact <> old.do_not_contact then
    insert into private.sales_marks (person_id, do_not_contact, marked_by) values (new.id, new.do_not_contact, new.moved_by);
  end if;
  -- Or Gmail's next move would be credited to them.
  new.moved_by := null;
  return new;
end;
$$;
revoke all on function private.sales_people_rules() from public, anon, authenticated;

create trigger sales_people_rules before insert or update on private.sales_people
  for each row execute function private.sales_people_rules();

-- A phone number however it's written: its digits, without an extension, with
-- +61 as 0 and a mobile's missing 0 put back. Null without any.
create function private.sales_phone_key(p_phone text) returns text
language sql immutable strict
set search_path = ''
as $$
  select nullif(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
           p_phone, '([0-9)])[\s,]*(ext[a-z]*|x|#)[\s.:]*[0-9]{1,6}\s*$', '\1', 'i'),
           '[^0-9]', '', 'g'),
           '^(0011|00)?610?([0-9]{9})$', '0\2'),
           '^4[0-9]{8}$', '0\&'), '');
$$;

-- Beside the addresses' hashes in private.sales_found, and never one of them.
create function private.sales_phone_hash(p_phone text) returns text
language sql stable
set search_path = ''
as $$
  select encode(sha256(k.key || convert_to('tel:' || private.sales_phone_key(p_phone), 'UTF8')), 'hex') from private.sales_hash_key k;
$$;

create function private.keep_stopped_phone(p_phone text) returns void
language sql
set search_path = ''
as $$
  insert into private.sales_found (address_hash, state, stopped)
  select h.hash, 'done', true from (select private.sales_phone_hash(p_phone) as hash) h where h.hash is not null
  on conflict (address_hash) do update set stopped = true;
$$;

-- As sales_people_address_changed (20261229000400), for the phone number of
-- someone who asked us to stop and had no email.
create function private.sales_people_phone_changed() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform private.keep_stopped_phone(old.phone);
  return null;
end;
$$;
create trigger sales_people_phone_changed after update of phone on private.sales_people
  for each row when ((old.do_not_contact or new.do_not_contact) and old.email = '' and private.sales_phone_key(old.phone) is distinct from private.sales_phone_key(new.phone))
  execute function private.sales_people_phone_changed();

-- As in 20261229000400, and keeps the phone number of someone who asked us to
-- stop and has no email. An offer of them is locked first, as accepting one does.
create or replace function private.delete_sales_person(p_person_id uuid) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_person private.sales_people;
begin
  perform 1 from private.sales_found f join private.sales_people p on f.address_hash = private.sales_address_hash(p.email)
   where p.id = p_person_id and p.email <> '' for update of f;
  delete from private.sales_people where id = p_person_id returning * into v_person;
  if not found then
    return;
  end if;
  if v_person.email <> '' then
    perform private.keep_sales_address(v_person.email, v_person.do_not_contact);
  elsif v_person.do_not_contact then
    perform private.keep_stopped_phone(v_person.phone);
  end if;
end;
$$;

-- Someone who may be contacted has a new address or number, or may be from
-- now: not one that asked us to stop. A number also counts while the one who
-- asked, with no email, is still here. After the unique index has waited for
-- anyone else at that inbox, so what they left behind is seen; the locks do
-- that for a number (private.sales_people_stopped, marking them) and for an
-- address that asks just now (private.stop_sales_address).
create function private.sales_people_stopped() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_all boolean := tg_op = 'INSERT' or old.do_not_contact;
begin
  if new.do_not_contact then
    -- Whoever is being given this number waits until this is saved, then sees it.
    if new.email = '' and new.phone <> '' then
      perform pg_advisory_xact_lock(hashtextextended('sales phone ' || private.sales_phone_key(new.phone), 0));
    end if;
    return null;
  end if;
  if new.email <> '' and (v_all or private.email_key(new.email) is distinct from private.email_key(old.email)) then
    perform pg_advisory_xact_lock_shared(hashtextextended('sales inbox ' || private.email_key(new.email), 0));
    if exists (select 1 from private.sales_found f where f.stopped and f.address_hash = private.sales_address_hash(new.email)) then
      raise exception 'That address asked us to stop' using errcode = 'check_violation', constraint = 'sales_people_stopped_email';
    end if;
  end if;
  if new.phone <> '' and (v_all or private.sales_phone_key(new.phone) is distinct from private.sales_phone_key(old.phone)) then
    perform pg_advisory_xact_lock(hashtextextended('sales phone ' || private.sales_phone_key(new.phone), 0));
    -- Both in one look, so someone being deleted is seen as one or the other.
    if exists (select 1 from private.sales_found f where f.stopped and f.address_hash = private.sales_phone_hash(new.phone))
       or exists (select 1 from private.sales_people p where p.do_not_contact and p.email = '' and p.id <> new.id
                    and private.sales_phone_key(p.phone) = private.sales_phone_key(new.phone)) then
      raise exception 'That phone number asked us to stop' using errcode = 'check_violation', constraint = 'sales_people_stopped_phone';
    end if;
  end if;
  return null;
end;
$$;
create trigger sales_people_stopped after insert or update of email, phone, do_not_contact on private.sales_people
  for each row execute function private.sales_people_stopped();

-- An address asked us to stop, whoever has it by now: they're marked, or it's
-- remembered when nobody does.
create function private.stop_sales_address(p_email text) returns void
language plpgsql
set search_path = ''
as $$
begin
  -- The second time, once anyone being given the address has been saved: until
  -- then nobody has it. No row is held while waiting for them. Remembering it
  -- then waits for an offer of the address that's being accepted, which can be
  -- waiting for this: Postgres ends one of the two, and lib/server/sales-sync.ts
  -- tries this again.
  for i in 1..2 loop
    update private.sales_people set do_not_contact = true, updated_at = now()
     where email <> '' and private.email_key(email) = private.email_key(p_email);
    if found then
      return;
    end if;
    perform pg_advisory_xact_lock(hashtextextended('sales inbox ' || private.email_key(p_email), 0));
  end loop;
  perform private.keep_sales_address(p_email, true);
end;
$$;

revoke all on function private.sales_phone_key(text), private.sales_phone_hash(text), private.keep_stopped_phone(text),
  private.sales_people_phone_changed(), private.delete_sales_person(uuid), private.sales_people_stopped(),
  private.stop_sales_address(text) from public, anon, authenticated;

-- As in 20261229000300, and:
--   * our email to someone closed as "not now" opens them again on or after
--     the day they said to ask, and before it leaves them closed, or a
--     thank-you note would lose the reminder;
--   * a reply opens someone closed straight away, whether or not Claude is
--     there to sort it, and how they were closed is kept until it has;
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
           reopened_from = case
             when v_kind = 'reply' and stage = 'closed' and p_at > v_person.updated_at then
               -- `updated_at` as it would be had they not replied, and `at` as this leaves it.
               jsonb_build_object('since', updated_at, 'updated_at', updated_at, 'at', p_at, 'close_reason', close_reason, 'close_note', close_note,
                                  'ask_again_on', ask_again_on, 'next_step', next_step, 'next_date', next_date)
             when updated_at = (reopened_from ->> 'at')::timestamptz then
               reopened_from || jsonb_build_object('at', greatest(updated_at, p_at), 'updated_at',
                 case when v_kind = 'email' then greatest((reopened_from ->> 'updated_at')::timestamptz, p_at) else (reopened_from ->> 'updated_at')::timestamptz end)
             else reopened_from end,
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

-- As in 20261229000300, but an automatic reply:
--   * moves back only someone who was just talking, not someone we've since
--     sent a proposal, say, and nobody when an admin logged it as a reply;
--   * leaves someone it had opened closed exactly as they were, as if it had
--     never come, unless an admin has moved them or set a reminder since.
create or replace function private.sort_sales_reply(p_entry_id uuid, p_label text, p_summary text) returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_person private.sales_people;
  v_was jsonb;
  v_since timestamptz;
  v_by_hand boolean;
begin
  -- The person first, as log_sales_mail locks them.
  select p.* into v_person from private.sales_people p
    join private.sales_log l on l.person_id = p.id
   where l.id = p_entry_id for update of p;
  update private.sales_log
     set unsorted = false,
         kind = case when p_label = 'automatic' then 'note' else kind end,
         note = case when note <> '' then note else left(p_summary, 300) end
   where id = p_entry_id and unsorted
  returning created_by is not null into v_by_hand;
  if not found then
    return false;
  end if;
  v_was := v_person.reopened_from;
  v_since := (v_was ->> 'since')::timestamptz;

  if p_label <> 'automatic' then
    -- They did write back.
    update private.sales_people
       set reopened_from = null,
           do_not_contact = do_not_contact or p_label = 'stop',
           updated_at = case when p_label = 'stop' then now() else updated_at end
     where id = v_person.id and (p_label = 'stop' or v_was is not null);
  elsif v_by_hand then
    null;
  elsif v_was is null then
    update private.sales_people p set stage = 'contacted', updated_at = now()
     where p.id = v_person.id and p.stage = 'talking' and p.step = ''
       and not exists (select 1 from private.sales_log l
                        where l.person_id = p.id and not l.removed and l.kind in ('reply', 'meeting'));
  elsif exists (select 1 from private.sales_log l
                 where l.person_id = v_person.id and not l.removed and l.kind in ('reply', 'meeting') and l.created_at > v_since) then
    -- Another reply hasn't been sorted yet, or is a real one.
    null;
  elsif exists (select 1 from private.sales_log l
                 where l.person_id = v_person.id and not l.removed and l.kind in ('email', 'call', 'message') and l.created_at > v_since
                   and (l.created_at at time zone 'Australia/Melbourne')::date >= (v_was ->> 'ask_again_on')::date) then
    -- We've since been in touch on or after the day they said, which would have opened them.
    update private.sales_people set stage = 'contacted', updated_at = now() where id = v_person.id;
  else
    update private.sales_people
       set stage = 'closed', close_reason = v_was ->> 'close_reason', close_note = v_was ->> 'close_note',
           ask_again_on = (v_was ->> 'ask_again_on')::date,
           next_step = v_was ->> 'next_step', next_date = (v_was ->> 'next_date')::date,
           -- Or a real reply from before an automatic one, read later, wouldn't open them.
           updated_at = case when updated_at = (v_was ->> 'at')::timestamptz then (v_was ->> 'updated_at')::timestamptz else updated_at end
     where id = v_person.id;
    -- They never moved: neither opening them nor this is in their history.
    delete from private.sales_moves
     where person_id = v_person.id and not by_hand
       and ((from_stage = 'closed' and stage = 'talking' and moved_at > v_since) or (stage = 'closed' and moved_at = now()));
  end if;
  return true;
end;
$$;

revoke all on function private.log_sales_mail(uuid, text, text, uuid, text, timestamptz),
  private.sort_sales_reply(uuid, text, text) from public, anon, authenticated;
