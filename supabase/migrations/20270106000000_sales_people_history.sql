-- Who added and who deleted people in the sales tracker, and when
-- (docs/architecture.md, "Sales tracker", "Who added and deleted whom"): one
-- row each, never changed or removed.
--
--   * private.sales_people_history: added or deleted, the person's id and
--     track, a keyed hash of their main address (private.sales_address_hash;
--     never the address itself) and the account that did it. Nobody's
--     personal details: the person is gone once deleted, and an account id
--     stays an id once that account is.
--   * A trigger records each person added, by whoever is in created_by,
--     whichever way they were added.
--   * private.delete_sales_person(uuid, uuid): as the one-argument version
--     from 20261231000060, recording the deletion and who did it in the same
--     transaction. The one-argument version now calls it with nobody: the
--     code live before this carries on, and what it deletes is recorded too.
--
-- Read by the owner in the SQL editor only: no API reads it, so the sales role
-- never sees it. No index beyond the key: nothing in the app filters or sorts
-- it, and it grows by one row per person added or deleted.
--
-- Needs 20261231000060. Without it, it stops before changing anything and says
-- what to do.
--
-- Access model as everywhere: RLS on, no policies, no grants to anon or
-- authenticated. Additive: a new table, a trigger that only inserts into it,
-- and a new function; the live code carries on as it was. Reversible: put back
-- delete_sales_person(uuid) from 20261231000060, then drop
-- delete_sales_person(uuid, uuid), the triggers, their functions and the table
-- (what it recorded is lost).

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('private.sales_person_emails') is null or to_regprocedure('private.sales_address_hash(text)') is null then
    raise exception 'Nothing was changed. Run 20261231000060_sales_named_emails.sql first, then this again.';
  end if;
end;
$$;

create table private.sales_people_history (
  id bigint generated always as identity primary key,
  action text not null check (action in ('added', 'deleted')),
  -- No reference: it outlives them.
  person_id uuid not null,
  track text not null check (track in ('host', 'venue', 'sponsor', 'funding')),
  -- private.sales_address_hash of their main address; null when they had none.
  address_hash text check (address_hash ~ '^[0-9a-f]{64}$'),
  -- The account that did it; null when that isn't known (a deletion in the SQL
  -- editor, or by the code from before this). No reference: it outlives them too.
  done_by uuid,
  done_at timestamptz not null default now()
);
alter table private.sales_people_history enable row level security;
revoke all on table private.sales_people_history from public, anon, authenticated;

-- Append-only: a row is never changed or removed.
create function private.sales_people_history_kept() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'The sales tracker''s history is never changed' using errcode = 'insufficient_privilege';
end;
$$;
create trigger sales_people_history_kept before update or delete on private.sales_people_history
  for each row execute function private.sales_people_history_kept();

-- Each person added, by whoever added them. Only ones actually added: one
-- skipped as someone else's inbox never gets here.
create function private.sales_people_added() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into private.sales_people_history (action, person_id, track, address_hash, done_by)
  values ('added', new.id, new.track, case when new.email <> '' then private.sales_address_hash(new.email) end, new.created_by);
  return null;
end;
$$;
create trigger sales_people_added after insert on private.sales_people
  for each row execute function private.sales_people_added();

-- As delete_sales_person(uuid) in 20261231000060, and the deletion is
-- recorded, by p_by, in the same transaction.
create function private.delete_sales_person(p_person_id uuid, p_by uuid) returns void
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
  insert into private.sales_people_history (action, person_id, track, address_hash, done_by)
  values ('deleted', v_person.id, v_person.track,
          case when v_person.email <> '' then private.sales_address_hash(v_person.email) end, p_by);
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

-- The code from before this: the same, by nobody known.
create or replace function private.delete_sales_person(p_person_id uuid) returns void
language plpgsql
set search_path = ''
as $$
begin
  perform private.delete_sales_person(p_person_id, null::uuid);
end;
$$;

revoke all on function private.sales_people_history_kept(), private.sales_people_added(),
  private.delete_sales_person(uuid, uuid), private.delete_sales_person(uuid)
  from public, anon, authenticated;
