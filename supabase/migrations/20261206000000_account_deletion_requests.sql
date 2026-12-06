-- Account deletion requests (docs/architecture.md, "Account deletion
-- requests"): a signed-in person asks for their whole account to be deleted
-- from /account/delete (POST /api/me/account-deletion). The request is only
-- recorded here. Nothing is deleted automatically: support works the open
-- requests by hand (docs/supabase-setup.md, "Account deletion requests").
--
--   * private.account_deletion_requests: one row per request. user_id, when
--     it was made, and its status: `open` (waiting for support), `completed`
--     (the account was deleted) or `withdrawn` (support closed it without
--     deleting, e.g. the person changed their mind). No email, name or free
--     text: support reads the address from auth.users when it works the
--     request.
--   * At most one open request per account (account_deletion_requests_open_key,
--     a partial unique index), so asking twice is the same request.
--   * user_id is `on delete set null`: deleting the account keeps the row,
--     with no user id, as the record that the request was carried out (when
--     and that it was done; nothing about who). An open request can't lose
--     its user id (account_deletion_requests_open_has_user), so deleting an
--     account whose request is still open fails until support marks it
--     completed, in the same transaction as the delete.
--   * private.request_account_deletion(p_user_id) records the request, or
--     returns the open one: 'requested' or 'exists', with its requested_at;
--     'user_unavailable' when the account was deleted mid-call.
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon or
-- authenticated, and the function's execute revoked from PUBLIC. Only the API
-- (lib/server/handlers/account-deletion.ts) and support (SQL editor) use it.
--
-- Additive: a new table and function; nothing existing changes. Apply it
-- before the app that links to /account/delete's request button (the page
-- answers 500 for a signed-in visitor without it).
-- Reversible: drop function private.request_account_deletion(uuid); drop
-- table private.account_deletion_requests. Dropping the table loses the
-- requests, so after launch work the open ones first.

create table private.account_deletion_requests (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete set null,
  status text not null default 'open' check (status in ('open', 'completed', 'withdrawn')),
  requested_at timestamptz not null default now(),
  -- When support completed or withdrew it; null exactly while it's open.
  resolved_at timestamptz,
  constraint account_deletion_requests_resolved_when_closed check ((status = 'open') = (resolved_at is null)),
  constraint account_deletion_requests_open_has_user check (status <> 'open' or user_id is not null)
);

-- One open request per account; also serves the API's lookup of it and the
-- auth.users FK's `set null` for an open row. Closed rows (and the ones a
-- deletion has nulled) are left out.
create unique index account_deletion_requests_open_key on private.account_deletion_requests (user_id)
  where status = 'open';

-- The auth.users FK's `set null` for closed rows (withdrawn ones keep their user).
create index account_deletion_requests_user_idx on private.account_deletion_requests (user_id)
  where user_id is not null and status <> 'open';

-- Support's queue, oldest first.
create index account_deletion_requests_queue_idx on private.account_deletion_requests (requested_at)
  where status = 'open';

alter table private.account_deletion_requests enable row level security;
revoke all on private.account_deletion_requests from public, anon, authenticated;
revoke all on sequence private.account_deletion_requests_id_seq from public, anon, authenticated;

-- Records p_user_id's request to delete their account, once: an open one is
-- returned as it is. ON CONFLICT on the partial unique index makes two
-- concurrent calls one request (the second waits for the first and then finds
-- its row). Returns:
--   'requested'        a new open request, made now
--   'exists'           the account already had one open (its requested_at)
--   'user_unavailable' the account was deleted mid-call (foreign key)
create function private.request_account_deletion(p_user_id uuid, out result text, out requested_at timestamptz)
language plpgsql
set search_path = ''
as $$
begin
  if p_user_id is null then
    raise exception 'p_user_id is required';
  end if;

  insert into private.account_deletion_requests (user_id) values (p_user_id)
  on conflict (user_id) where status = 'open' do nothing
  returning account_deletion_requests.requested_at into request_account_deletion.requested_at;
  if found then
    result := 'requested';
    return;
  end if;

  select r.requested_at into request_account_deletion.requested_at
    from private.account_deletion_requests r
   where r.user_id = p_user_id and r.status = 'open';
  result := 'exists';
exception
  when foreign_key_violation then
    result := 'user_unavailable';
    requested_at := null;
end;
$$;

revoke all on function private.request_account_deletion(uuid) from public, anon, authenticated;
