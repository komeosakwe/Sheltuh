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
--
-- Access model as everywhere: RLS on, no policies, no grants to anon or
-- authenticated. Additive: the live code uses none of it. Existing rows keep
-- their values (mailbox_id and sorting_failed_since null, stopped false).
-- Reversible: drop the two functions, the table and the three columns; stopped addresses are then
-- forgotten.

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

create function private.sales_address_hash(p_email text) returns text
language sql stable
set search_path = ''
as $$
  select encode(sha256(k.key || convert_to(lower(p_email), 'UTF8')), 'hex') from private.sales_hash_key k;
$$;

-- Deletes a person and their history. Their address is kept as a hash only, so
-- that Gmail doesn't offer them again and, if they asked us to stop, so that
-- they can't be added again. Already gone is fine.
create function private.delete_sales_person(p_person_id uuid) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_email text;
  v_stopped boolean;
begin
  delete from private.sales_people where id = p_person_id returning email, do_not_contact into v_email, v_stopped;
  if not found or v_email = '' then
    return;
  end if;
  insert into private.sales_found as f (address_hash, state, stopped)
  values (private.sales_address_hash(v_email), 'done', v_stopped)
  on conflict (address_hash) do update
    set state = 'done', email = '', name = '', org = '', track = null, summary = '', mailbox_id = null,
        stopped = f.stopped or excluded.stopped;
end;
$$;

revoke all on function private.sales_address_hash(text), private.delete_sales_person(uuid) from public, anon, authenticated;
