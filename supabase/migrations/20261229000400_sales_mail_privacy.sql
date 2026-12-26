-- The sales tracker forgets people properly (docs/architecture.md, "Sales
-- tracker" and "Sales tracker: Gmail"):
--
--   * private.sales_hash_key: one random key, made here, for recognising an
--     address without keeping it. In the database, so it works with the Gmail
--     link off and doesn't change when a setting does.
--   * private.sales_found gains the mailbox an offer was found in, so that it
--     goes when the mailbox is disconnected, and `stopped`: someone who asked
--     for no more emails and was then deleted. Only the hash is kept.
--   * private.sales_mailboxes gains when Claude stopped being able to sort its
--     emails, which isn't the same as Gmail not being read (`problem`).
--   * private.delete_sales_person: the person, and any offer of them, in one go.
--   * A trigger on private.sales_people: when the address of someone who asked
--     us to stop changes, the old one is remembered as stopped.
--
-- Access model as everywhere: RLS on, no policies, no grants to anon or
-- authenticated. Additive: the live code uses none of it, and works with the
-- trigger. Existing rows keep their values (mailbox_id and
-- sorting_failed_since null, stopped false).
-- Reversible: drop the trigger, the four functions, the table and the three
-- columns; stopped addresses are then forgotten.

set local lock_timeout = '5s';

create table private.sales_hash_key (
  only_one boolean primary key default true check (only_one),
  key bytea not null check (octet_length(key) = 32)
);
insert into private.sales_hash_key (key)
values (sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())));

alter table private.sales_hash_key enable row level security;
revoke all on table private.sales_hash_key from public, anon, authenticated;

alter table private.sales_found
  -- Null once it's done, or its mailbox is gone.
  add column mailbox_id uuid references private.sales_mailboxes (id) on delete set null,
  add column stopped boolean not null default false check (not stopped or state = 'done');
create index sales_found_mailbox_idx on private.sales_found (mailbox_id) where mailbox_id is not null;

-- Null while Claude's part works.
alter table private.sales_mailboxes add column sorting_failed_since timestamptz;

-- By private.email_key, as for free tickets: one hash however someone's Gmail
-- address is written.
create function private.sales_address_hash(p_email text) returns text
language sql stable
set search_path = ''
as $$
  select encode(sha256(k.key || convert_to(private.email_key(p_email), 'UTF8')), 'hex') from private.sales_hash_key k;
$$;

-- Keeps an address as a hash only, so that Gmail doesn't offer it again and,
-- if they asked us to stop, so that it can't be added again.
create function private.keep_sales_address(p_email text, p_stopped boolean) returns void
language sql
set search_path = ''
as $$
  insert into private.sales_found as f (address_hash, state, stopped)
  values (private.sales_address_hash(p_email), 'done', p_stopped)
  on conflict (address_hash) do update
    set state = 'done', email = '', name = '', org = '', track = null, summary = '', mailbox_id = null,
        stopped = f.stopped or excluded.stopped;
$$;

-- Deletes a person and their history, keeping their address as above. Already
-- gone is fine.
create function private.delete_sales_person(p_person_id uuid) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_email text;
  v_stopped boolean;
begin
  delete from private.sales_people where id = p_person_id returning email, do_not_contact into v_email, v_stopped;
  if found and v_email <> '' then
    perform private.keep_sales_address(v_email, v_stopped);
  end if;
end;
$$;

-- Someone who asked us to stop gets another address, or none: the old one is
-- still one that asked. Also when the same change marks them, or says they may
-- be contacted.
create function private.sales_people_address_changed() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform private.keep_sales_address(old.email, true);
  return null;
end;
$$;
create trigger sales_people_address_changed after update of email on private.sales_people
  for each row when ((old.do_not_contact or new.do_not_contact) and old.email <> '' and private.email_key(old.email) is distinct from private.email_key(new.email))
  execute function private.sales_people_address_changed();

revoke all on function private.sales_address_hash(text), private.keep_sales_address(text, boolean),
  private.delete_sales_person(uuid), private.sales_people_address_changed() from public, anon, authenticated;
