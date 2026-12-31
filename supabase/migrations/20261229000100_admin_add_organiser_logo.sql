-- An admin adds a picture for a host that has none (owner, 25 Dec 2026).
--
-- Hosts add their own (private.put_organiser_logo), and need one to publish.
-- A platform-managed host has no owner account, so nobody could add theirs.
--
--   * private.admin_add_organiser_logo: an approved organiser's first logo,
--     already re-encoded by the API, logged as a `profile_edit` by the admin.
--     It never replaces one that's there: a host's own upload, made at the
--     same moment, is kept.
--
-- Expand only: no table or column changes. Index: none new (organiser_logos is
-- read by its primary key).
-- Reversible: drop function private.admin_add_organiser_logo.

-- Returns 'added', 'has_logo' (one is there already: nothing written),
-- 'not_approved' or 'not_found'.
create function private.admin_add_organiser_logo(p_organiser_id uuid, p_admin_id uuid, p_image bytea, p_thumb bytea) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_status public.organiser_status;
  v_new text;
begin
  select o.status into v_status
    from public.organisers o where o.id = p_organiser_id
     for no key update;
  if not found then
    return 'not_found';
  end if;
  if v_status <> 'approved' then
    return 'not_approved';
  end if;

  insert into private.organiser_logos as l (organiser_id, image, thumb, updated_at)
  values (p_organiser_id, p_image, p_thumb, clock_timestamp())
  on conflict (organiser_id) do nothing
  returning floor(extract(epoch from l.updated_at) * 1000)::bigint::text into v_new;
  if not found then
    return 'has_logo';
  end if;

  update public.organisers set updated_at = now() where id = p_organiser_id;

  insert into private.organiser_profile_edits (organiser_id, kind, actor_id, changed_fields)
  values (p_organiser_id, 'profile_edit', p_admin_id,
          jsonb_build_object('logo', jsonb_build_object('old', null, 'new', v_new)));

  return 'added';
end;
$$;

revoke all on function private.admin_add_organiser_logo(uuid, uuid, bytea, bytea) from public, anon, authenticated;
