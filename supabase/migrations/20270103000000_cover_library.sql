-- Banner library: default cover images admins upload for hosts to pick from
-- (docs/architecture.md, "Organiser profiles", "Banner library").
--
--   * private.cover_library: the banners, each re-encoded by the API exactly as
--     a host's own cover (lib/server/organiser-cover.ts: 2240 x 640 WebP and the
--     1120 x 320 `small`, no metadata), with a name (shown to hosts under it), alt
--     text (required: it describes the image), its place in the list and whether
--     it's hidden from hosts. At most 24.
--   * private.organiser_covers.library_cover_id: which library banner a host's
--     cover was copied from, so the picker can say which one is chosen. Null for
--     an upload. Set null when the banner is deleted.
--   * Picking one COPIES its bytes into private.organiser_covers (copy-on-pick).
--     Serving, caching, moderation and the public profile are unchanged, and
--     deleting or hiding a banner never changes a host's page: hosts that use it
--     keep it until they choose another.
--   * private.add_library_cover, update_library_cover, move_library_cover,
--     delete_library_cover: an admin's edits (the API checks requireAdmin).
--   * private.pick_library_cover: a host sets their cover to a visible banner
--     (approved hosts only, as an upload), logged like an upload.
--   * private.admin_set_library_cover, admin_put_organiser_cover: an admin sets
--     an approved host's cover to any banner (hidden ones included), or to an
--     image they upload, replacing whatever was there, logged as a
--     `profile_edit` by the admin (byStaff), like admin_add_organiser_logo.
--   * private.put_organiser_cover is replaced (same signature) so a host's own
--     upload clears library_cover_id; otherwise unchanged.
--
-- Locks: the organiser row first (for no key update), then the library row
-- (for share), then the cover row, as the other cover writers. The library's
-- own edits lock the table (share row exclusive): it's tiny and admin-only,
-- and that keeps positions and the 24 limit consistent.
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon or
-- authenticated, every new function's execute revoked from PUBLIC and its
-- search_path pinned.
--
-- Index: organiser_covers_library_cover_idx, for the "used by" counts and the
-- set-null on delete.
--
-- Additive: one nullable column; the previous app never reads it, and its
-- put_organiser_cover call keeps working. Reversible: drop the functions below,
-- column private.organiser_covers.library_cover_id, then table
-- private.cover_library (destructive: every banner in the library; hosts keep
-- their copies), and re-run put_organiser_cover from
-- 20261128000000_organiser_covers.sql.

create table private.cover_library (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  alt_text text not null check (char_length(alt_text) between 1 and 200),
  -- Always WebP, made by the server, as private.organiser_covers.
  image bytea not null check (octet_length(image) between 1 and 1048576),
  small bytea not null check (octet_length(small) between 1 and 262144),
  position integer not null,
  hidden boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table private.cover_library enable row level security;
revoke all on private.cover_library from public, anon, authenticated;

alter table private.organiser_covers
  add column library_cover_id uuid references private.cover_library (id) on delete set null;

create index organiser_covers_library_cover_idx on private.organiser_covers (library_cover_id)
  where library_cover_id is not null;

-- A host's own upload (as before), now clearing library_cover_id.
create or replace function private.put_organiser_cover(p_owner_user_id uuid, p_image bytea, p_small bytea) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_status public.organiser_status;
  v_old text;
  v_new text;
begin
  select o.id, o.status into v_id, v_status
    from public.organisers o where o.owner_user_id = p_owner_user_id
     for no key update;
  if not found then
    return 'not_found';
  end if;
  if v_status <> 'approved' then
    return 'not_approved';
  end if;

  select floor(extract(epoch from c.updated_at) * 1000)::bigint::text into v_old
    from private.organiser_covers c where c.organiser_id = v_id;

  insert into private.organiser_covers as c (organiser_id, image, small, updated_at, library_cover_id)
  values (v_id, p_image, p_small, clock_timestamp(), null)
  on conflict (organiser_id) do update
     set image = excluded.image,
         small = excluded.small,
         library_cover_id = null,
         updated_at = greatest(excluded.updated_at, c.updated_at + interval '1 millisecond')
  returning floor(extract(epoch from c.updated_at) * 1000)::bigint::text into v_new;

  update public.organisers set updated_at = now() where id = v_id;

  insert into private.organiser_profile_edits (organiser_id, kind, actor_id, changed_fields)
  values (v_id, 'profile_edit', p_owner_user_id,
          jsonb_build_object('cover', jsonb_build_object('old', v_old, 'new', v_new)));

  return 'updated';
end;
$$;

-- Writes an organiser's cover (the organiser row already locked by the caller)
-- and logs it as a `profile_edit` by p_actor_id (old and new versions). Only
-- called by the functions below, never by the API.
create function private.write_organiser_cover(
  p_organiser_id uuid, p_actor_id uuid, p_image bytea, p_small bytea, p_library_id uuid
) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_old text;
  v_new text;
begin
  select floor(extract(epoch from c.updated_at) * 1000)::bigint::text into v_old
    from private.organiser_covers c where c.organiser_id = p_organiser_id;

  insert into private.organiser_covers as c (organiser_id, image, small, updated_at, library_cover_id)
  values (p_organiser_id, p_image, p_small, clock_timestamp(), p_library_id)
  on conflict (organiser_id) do update
     set image = excluded.image,
         small = excluded.small,
         library_cover_id = excluded.library_cover_id,
         updated_at = greatest(excluded.updated_at, c.updated_at + interval '1 millisecond')
  returning floor(extract(epoch from c.updated_at) * 1000)::bigint::text into v_new;

  update public.organisers set updated_at = now() where id = p_organiser_id;

  insert into private.organiser_profile_edits (organiser_id, kind, actor_id, changed_fields)
  values (p_organiser_id, 'profile_edit', p_actor_id,
          jsonb_build_object('cover', jsonb_build_object('old', v_old, 'new', v_new)));
end;
$$;

-- A new banner, last in the list. Returns its id, or null when the library
-- already has 24.
create function private.add_library_cover(
  p_admin_id uuid, p_name text, p_alt_text text, p_image bytea, p_small bytea
) returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
  v_next integer;
  v_id uuid;
begin
  lock table private.cover_library in share row exclusive mode;
  select count(*), coalesce(max(l.position), 0) + 1 into v_count, v_next from private.cover_library l;
  if v_count >= 24 then
    return null;
  end if;
  insert into private.cover_library (name, alt_text, image, small, position, created_by)
  values (p_name, p_alt_text, p_image, p_small, v_next, p_admin_id)
  returning id into v_id;
  return v_id;
end;
$$;

-- A banner's name, alt text and whether it's hidden. False when there's no such banner.
create function private.update_library_cover(p_id uuid, p_name text, p_alt_text text, p_hidden boolean) returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update private.cover_library
     set name = p_name, alt_text = p_alt_text, hidden = p_hidden, updated_at = now()
   where id = p_id;
  return found;
end;
$$;

-- Swaps a banner with the one before it (p_direction -1) or after it (1).
-- Returns 'moved', 'unchanged' (already first or last) or 'not_found'.
create function private.move_library_cover(p_id uuid, p_direction integer) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_pos integer;
  v_other uuid;
  v_other_pos integer;
begin
  if p_direction not in (-1, 1) then
    raise exception 'direction must be -1 or 1';
  end if;
  lock table private.cover_library in share row exclusive mode;
  select l.position into v_pos from private.cover_library l where l.id = p_id;
  if not found then
    return 'not_found';
  end if;
  if p_direction < 0 then
    select l.id, l.position into v_other, v_other_pos from private.cover_library l
     where (l.position, l.id) < (v_pos, p_id) order by l.position desc, l.id desc limit 1;
  else
    select l.id, l.position into v_other, v_other_pos from private.cover_library l
     where (l.position, l.id) > (v_pos, p_id) order by l.position, l.id limit 1;
  end if;
  if v_other is null then
    return 'unchanged';
  end if;
  update private.cover_library set position = v_other_pos, updated_at = now() where id = p_id;
  update private.cover_library set position = v_pos, updated_at = now() where id = v_other;
  return 'moved';
end;
$$;

-- Deletes a banner. Hosts using it keep their copy (library_cover_id is set
-- null). False when there's no such banner.
create function private.delete_library_cover(p_id uuid) returns boolean
language plpgsql
set search_path = ''
as $$
begin
  lock table private.cover_library in share row exclusive mode;
  delete from private.cover_library where id = p_id;
  return found;
end;
$$;

-- The caller's organiser picks a visible banner. Returns:
--   'updated'       copied and logged
--   'unchanged'     it's their cover already: nothing written
--   'no_such_cover' no such banner, or it's hidden
--   'not_approved'  the caller's organiser isn't approved: nothing written
--   'not_found'     the caller has no organiser
create function private.pick_library_cover(p_owner_user_id uuid, p_library_id uuid) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_status public.organiser_status;
  v_image bytea;
  v_small bytea;
begin
  select o.id, o.status into v_id, v_status
    from public.organisers o where o.owner_user_id = p_owner_user_id
     for no key update;
  if not found then
    return 'not_found';
  end if;
  if v_status <> 'approved' then
    return 'not_approved';
  end if;

  select l.image, l.small into v_image, v_small
    from private.cover_library l where l.id = p_library_id and not l.hidden
     for share;
  if not found then
    return 'no_such_cover';
  end if;

  if exists (select 1 from private.organiser_covers c
              where c.organiser_id = v_id and c.library_cover_id = p_library_id) then
    return 'unchanged';
  end if;

  perform private.write_organiser_cover(v_id, p_owner_user_id, v_image, v_small, p_library_id);
  return 'updated';
end;
$$;

-- An admin sets an approved organiser's cover to any banner, hidden included.
-- Returns 'updated', 'unchanged', 'no_such_cover', 'not_approved' or 'not_found'.
create function private.admin_set_library_cover(p_organiser_id uuid, p_admin_id uuid, p_library_id uuid) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_status public.organiser_status;
  v_image bytea;
  v_small bytea;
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

  select l.image, l.small into v_image, v_small
    from private.cover_library l where l.id = p_library_id
     for share;
  if not found then
    return 'no_such_cover';
  end if;

  if exists (select 1 from private.organiser_covers c
              where c.organiser_id = p_organiser_id and c.library_cover_id = p_library_id) then
    return 'unchanged';
  end if;

  perform private.write_organiser_cover(p_organiser_id, p_admin_id, v_image, v_small, p_library_id);
  return 'updated';
end;
$$;

-- An admin uploads an approved organiser's cover (already re-encoded by the
-- API), replacing any. Returns 'updated', 'not_approved' or 'not_found'.
create function private.admin_put_organiser_cover(p_organiser_id uuid, p_admin_id uuid, p_image bytea, p_small bytea) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_status public.organiser_status;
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

  perform private.write_organiser_cover(p_organiser_id, p_admin_id, p_image, p_small, null);
  return 'updated';
end;
$$;

revoke all on function private.put_organiser_cover(uuid, bytea, bytea) from public, anon, authenticated;
revoke all on function private.write_organiser_cover(uuid, uuid, bytea, bytea, uuid) from public, anon, authenticated;
revoke all on function private.add_library_cover(uuid, text, text, bytea, bytea) from public, anon, authenticated;
revoke all on function private.update_library_cover(uuid, text, text, boolean) from public, anon, authenticated;
revoke all on function private.move_library_cover(uuid, integer) from public, anon, authenticated;
revoke all on function private.delete_library_cover(uuid) from public, anon, authenticated;
revoke all on function private.pick_library_cover(uuid, uuid) from public, anon, authenticated;
revoke all on function private.admin_set_library_cover(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function private.admin_put_organiser_cover(uuid, uuid, bytea, bytea) from public, anon, authenticated;
