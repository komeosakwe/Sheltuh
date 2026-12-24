-- Account deletion requests, follow-ups to
-- 20261206000000_account_deletion_requests.sql (docs/architecture.md,
-- "Account deletion requests"; security review of PR #130):
--
--   * private.complete_account_deletion(p_request_id): support's one call to
--     carry out a request, keyed on the request's id from the queue query
--     (docs/supabase-setup.md, "Account deletion requests"). Locks the
--     request (for update), requires it open, takes the account from the row
--     (never a pasted uuid), and refuses an organiser's owner by name
--     ('organiser_owner': organisers.owner_user_id is `on delete restrict`)
--     rather than with a foreign-key error. Otherwise marks the request
--     completed and deletes the auth user in the same transaction, and
--     returns the account's email for support's confirmation email. A
--     foreign key that still refuses (an organiser application made a moment
--     earlier) is 'still_referenced', with nothing changed. Returns
--     'deleted', 'organiser_owner', 'still_referenced', 'not_open' or
--     'not_found', with the email (null for the last two).
--   * private.withdraw_account_deletion(p_user_id): the person's own "Cancel
--     my request" (POST /api/me/account-deletion/cancel): their open request
--     becomes 'withdrawn' (resolved now). 'withdrawn', or 'none' when there
--     was no open one (idempotent).
--   * account_deletion_requests_close_on_user_delete: a BEFORE UPDATE
--     trigger. When an open request's user_id is nulled (the auth.users FK's
--     `set null`, i.e. the account was deleted some other way: the Supabase
--     dashboard, a future admin delete), the request becomes 'completed',
--     resolved now. So no deletion path is blocked by an open request. The
--     account_deletion_requests_open_has_user check stays as the invariant
--     (an open request always names its account); the trigger means the FK
--     never trips it.
--
-- Neither function is security definer; both pin search_path and have
-- execute revoked from PUBLIC, anon and authenticated. Only the API
-- (withdraw) and support in the SQL editor (complete) call them.
--
-- Additive: two functions and a trigger; no table or data changes. Apply it
-- before the app (the cancel route needs withdraw_account_deletion).
-- Reversible: drop trigger account_deletion_requests_close_on_user_delete on
-- private.account_deletion_requests; drop function
-- private.account_deletion_requests_close_on_user_delete(),
-- private.complete_account_deletion(bigint),
-- private.withdraw_account_deletion(uuid).

create function private.account_deletion_requests_close_on_user_delete() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'open' and old.user_id is not null and new.user_id is null then
    new.status := 'completed';
    new.resolved_at := coalesce(new.resolved_at, now());
  end if;
  return new;
end;
$$;

revoke all on function private.account_deletion_requests_close_on_user_delete() from public, anon, authenticated;

create trigger account_deletion_requests_close_on_user_delete
  before update of user_id on private.account_deletion_requests
  for each row execute function private.account_deletion_requests_close_on_user_delete();

create function private.complete_account_deletion(p_request_id bigint, out result text, out email text)
language plpgsql
set search_path = ''
as $$
declare
  v_user uuid;
  v_status text;
begin
  select r.user_id, r.status into v_user, v_status
    from private.account_deletion_requests r
   where r.id = p_request_id
     for update;
  if not found then
    result := 'not_found';
    return;
  end if;
  if v_status <> 'open' then
    result := 'not_open';
    return;
  end if;

  select u.email into complete_account_deletion.email from auth.users u where u.id = v_user;

  if exists (select 1 from public.organisers o where o.owner_user_id = v_user) then
    result := 'organiser_owner';
    return;
  end if;

  begin
    update private.account_deletion_requests r
       set status = 'completed', resolved_at = now()
     where r.id = p_request_id;
    delete from auth.users u where u.id = v_user;
  exception
    when foreign_key_violation then
      -- Both statements are undone (the block's own savepoint): the request stays open.
      result := 'still_referenced';
      return;
  end;
  result := 'deleted';
end;
$$;

revoke all on function private.complete_account_deletion(bigint) from public, anon, authenticated;

create function private.withdraw_account_deletion(p_user_id uuid) returns text
language plpgsql
set search_path = ''
as $$
begin
  if p_user_id is null then
    raise exception 'p_user_id is required';
  end if;
  update private.account_deletion_requests r
     set status = 'withdrawn', resolved_at = now()
   where r.user_id = p_user_id and r.status = 'open';
  return case when found then 'withdrawn' else 'none' end;
end;
$$;

revoke all on function private.withdraw_account_deletion(uuid) from public, anon, authenticated;
