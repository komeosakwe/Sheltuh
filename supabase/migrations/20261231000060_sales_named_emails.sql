-- Someone in sales can have more than one email address, each with a short
-- name for who it reaches: CEO, manager, bookings (docs/architecture.md,
-- "Sales tracker", "More than one address").
--
--   * private.sales_people keeps its one main address in `email`, which
--     everything already keys on, and gains `email_label`, its name.
--   * private.sales_person_emails: their other addresses, each with its name
--     and where it was found (Spam Act 2003), in order.
--   * One inbox is one person, across both: a unique index on the other
--     addresses, and a trigger on each table that looks at the other under a
--     lock on the address. A person added with an address someone already has
--     as another is skipped, as one at their main address is.
--   * Do not contact is still per person: it covers every address they have.
--     An address of theirs that asked us to stop marks them; one that asked
--     and was then deleted can't be given to anyone who may be contacted, nor
--     can someone with one be unmarked. When someone marked loses an address,
--     or is deleted, each of their addresses is remembered as the main one is.
--   * private.add_sales_email and private.make_sales_email_main: the writes
--     that take more than one step.
--
-- Needs 20261229000500. Without it, it stops before changing anything and says
-- what to do.
--
-- Access model as everywhere: RLS on, no policies, no grants to anon or
-- authenticated. Additive: one column with a default and a new table, so the
-- live code, which names its columns, carries on, and every person keeps their
-- values. Reversible: put back stop_sales_address and delete_sales_person from
-- 20261229000500, drop the triggers, the new functions, the table and the
-- column (the other addresses and the names are lost).

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('private.sales_moves') is null or to_regprocedure('private.stop_sales_address(text)') is null then
    raise exception 'Nothing was changed. Run 20261229000500_sales_pipeline.sql first, then this again.';
  end if;
end;
$$;

alter table private.sales_people
  add column email_label text not null default '' check (char_length(email_label) <= 60);

create table private.sales_person_emails (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references private.sales_people (id) on delete cascade,
  email text not null check (email <> '' and char_length(email) <= 320 and email = lower(email)),
  label text not null default '' check (char_length(label) <= 60),
  -- Where the address is published, or who introduced us (Spam Act 2003).
  email_source text not null default '' check (char_length(email_source) <= 500),
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index sales_person_emails_inbox_key on private.sales_person_emails (private.email_key(email));
create index sales_person_emails_person_idx on private.sales_person_emails (person_id, position);
alter table private.sales_person_emails enable row level security;
revoke all on table private.sales_person_emails from public, anon, authenticated;

-- The most other addresses one person can have.
create function private.sales_emails_max() returns integer
language sql immutable
set search_path = ''
as $$ select 10 $$;

-- A main address nobody else has as another: a new person with one is
-- skipped, as `on conflict do nothing` skips one at someone's main address;
-- a change to one is refused. Someone with other addresses keeps a main one.
create function private.sales_people_address_free() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.email = '' then
    if tg_op = 'UPDATE' and old.email <> '' and exists (select 1 from private.sales_person_emails e where e.person_id = new.id) then
      raise exception 'Someone with other addresses keeps a main one' using errcode = 'check_violation', constraint = 'sales_people_main_email';
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and private.email_key(new.email) is not distinct from private.email_key(old.email) then
    return new;
  end if;
  -- Held until this is saved: whoever is given the address next sees it.
  perform pg_advisory_xact_lock(hashtextextended('sales address ' || private.email_key(new.email), 0));
  if exists (select 1 from private.sales_person_emails e where private.email_key(e.email) = private.email_key(new.email)) then
    if tg_op = 'INSERT' then
      return null;
    end if;
    raise exception 'Someone in sales already has that address' using errcode = 'unique_violation', constraint = 'sales_person_emails_inbox_key';
  end if;
  return new;
end;
$$;
create trigger sales_people_address_free before insert or update of email on private.sales_people
  for each row execute function private.sales_people_address_free();

-- Another address: nobody's main one, and not one that asked us to stop and
-- was then deleted, unless they're marked do not contact.
create function private.sales_person_emails_rules() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and private.email_key(new.email) is not distinct from private.email_key(old.email) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('sales address ' || private.email_key(new.email), 0));
  if exists (select 1 from private.sales_people p where p.email <> '' and private.email_key(p.email) = private.email_key(new.email)) then
    raise exception 'Someone in sales already has that address' using errcode = 'unique_violation', constraint = 'sales_people_inbox_key';
  end if;
  if exists (select 1 from private.sales_people p where p.id = new.person_id and not p.do_not_contact) then
    -- As private.sales_people_stopped: an address asking just now (private.stop_sales_address) waits for this.
    perform pg_advisory_xact_lock_shared(hashtextextended('sales inbox ' || private.email_key(new.email), 0));
    if exists (select 1 from private.sales_found f where f.stopped and f.address_hash = private.sales_address_hash(new.email)) then
      raise exception 'That address asked us to stop' using errcode = 'check_violation', constraint = 'sales_people_stopped_email';
    end if;
  end if;
  return new;
end;
$$;
create trigger sales_person_emails_rules before insert or update of email on private.sales_person_emails
  for each row execute function private.sales_person_emails_rules();

-- Someone marked do not contact loses an address: it's still one that asked.
-- (Deleting them is private.delete_sales_person, below: by then they're gone.)
create function private.sales_person_emails_gone() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from private.sales_people p where p.id = old.person_id and p.do_not_contact) then
    perform private.keep_sales_address(old.email, true);
  end if;
  return null;
end;
$$;
create trigger sales_person_emails_gone after delete on private.sales_person_emails
  for each row execute function private.sales_person_emails_gone();
create trigger sales_person_emails_changed after update of email on private.sales_person_emails
  for each row when (private.email_key(old.email) is distinct from private.email_key(new.email))
  execute function private.sales_person_emails_gone();

-- Unmarking someone: none of their other addresses may be one that asked us to stop.
create function private.sales_people_unmarked() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from private.sales_person_emails e
               join private.sales_found f on f.address_hash = private.sales_address_hash(e.email)
              where e.person_id = new.id and f.stopped) then
    raise exception 'That address asked us to stop' using errcode = 'check_violation', constraint = 'sales_people_stopped_email';
  end if;
  return null;
end;
$$;
create trigger sales_people_unmarked after update of do_not_contact on private.sales_people
  for each row when (old.do_not_contact and not new.do_not_contact)
  execute function private.sales_people_unmarked();

-- Adds another address to someone, last. Null when they're gone. Refused
-- (check_violation) for someone with no main address, or with the most.
create function private.add_sales_email(p_person_id uuid, p_email text, p_label text, p_source text) returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_person private.sales_people;
  v_id uuid;
begin
  select * into v_person from private.sales_people where id = p_person_id for update;
  if not found then
    return null;
  end if;
  if v_person.email = '' then
    raise exception 'Add a main address first' using errcode = 'check_violation', constraint = 'sales_people_main_email';
  end if;
  if (select count(*) from private.sales_person_emails where person_id = p_person_id) >= private.sales_emails_max() then
    raise exception 'They have the most addresses' using errcode = 'check_violation', constraint = 'sales_person_emails_most';
  end if;
  insert into private.sales_person_emails (person_id, email, label, email_source, position)
  values (p_person_id, p_email, p_label, p_source,
          coalesce((select max(position) + 1 from private.sales_person_emails where person_id = p_person_id), 0))
  returning id into v_id;
  return v_id;
end;
$$;

-- Swaps another address with the main one, names and where each was found
-- included. False when either is gone. Not for someone marked do not contact:
-- they aren't written to, and their old main address would be kept as stopped.
-- Neither updated_at nor which emails are read changes: they have the same addresses.
create function private.make_sales_email_main(p_person_id uuid, p_email_id uuid) returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_person private.sales_people;
  v_other private.sales_person_emails;
begin
  select * into v_person from private.sales_people where id = p_person_id for update;
  if not found then
    return false;
  end if;
  if v_person.do_not_contact then
    raise exception 'They asked us not to contact them' using errcode = 'check_violation', constraint = 'sales_people_do_not_contact';
  end if;
  -- Out first, so that neither address is ever two people's.
  delete from private.sales_person_emails where id = p_email_id and person_id = p_person_id returning * into v_other;
  if not found then
    return false;
  end if;
  update private.sales_people set email = v_other.email, email_label = v_other.label, email_source = v_other.email_source
   where id = p_person_id;
  if v_person.email <> '' then
    insert into private.sales_person_emails (id, person_id, email, label, email_source, position, created_at)
    values (v_other.id, p_person_id, v_person.email, v_person.email_label, v_person.email_source, v_other.position, v_other.created_at);
  end if;
  return true;
end;
$$;

-- As in 20261229000500, and an address that's someone's other one marks them too.
create or replace function private.stop_sales_address(p_email text) returns void
language plpgsql
set search_path = ''
as $$
begin
  for i in 1..2 loop
    update private.sales_people set do_not_contact = true, updated_at = now()
     where (email <> '' and private.email_key(email) = private.email_key(p_email))
        or id in (select e.person_id from private.sales_person_emails e where private.email_key(e.email) = private.email_key(p_email));
    if found then
      return;
    end if;
    perform pg_advisory_xact_lock(hashtextextended('sales inbox ' || private.email_key(p_email), 0));
  end loop;
  perform private.keep_sales_address(p_email, true);
end;
$$;

-- As in 20261229000500, and their other addresses are kept as the main one is.
create or replace function private.delete_sales_person(p_person_id uuid) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_person private.sales_people;
  v_others text[];
  v_email text;
begin
  perform 1 from private.sales_found f
    join (select p.email from private.sales_people p where p.id = p_person_id and p.email <> ''
          union all select e.email from private.sales_person_emails e where e.person_id = p_person_id) a
      on f.address_hash = private.sales_address_hash(a.email)
   for update of f;
  select coalesce(array_agg(email), '{}') into v_others from private.sales_person_emails where person_id = p_person_id;
  delete from private.sales_people where id = p_person_id returning * into v_person;
  if not found then
    return;
  end if;
  if v_person.email <> '' then
    perform private.keep_sales_address(v_person.email, v_person.do_not_contact);
  elsif v_person.do_not_contact then
    perform private.keep_stopped_phone(v_person.phone);
  end if;
  foreach v_email in array v_others loop
    perform private.keep_sales_address(v_email, v_person.do_not_contact);
  end loop;
end;
$$;

revoke all on function private.sales_emails_max(), private.sales_people_address_free(), private.sales_person_emails_rules(),
  private.sales_person_emails_gone(), private.sales_people_unmarked(), private.add_sales_email(uuid, text, text, text),
  private.make_sales_email_main(uuid, uuid), private.stop_sales_address(text), private.delete_sales_person(uuid)
  from public, anon, authenticated;
