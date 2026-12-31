-- Extra event photos: up to 6 more photos on an event, beside its one main
-- photo (public.event_images, whose primary key is the event, so it can only
-- ever hold one). Added and removed by admins, on any event, whatever its
-- status, as an admin may already change any event's main photo.
--
--   * private.event_extra_photos: one row per photo, in the order added
--     (`seq`). The bytes are the server's own re-encode (lib/server/event-
--     image.ts: no metadata, at most 2 MB), as the main photo's are. A row's
--     bytes never change, so its id is its version. `description` is the
--     photo's text alternative (optional). Deleted with the event.
--   * Trigger event_extra_photos_touch_event: every write bumps the event's
--     updated_at, through the main photo's own trigger function
--     (private.event_images_touch_event), so an admin's save from an older
--     version of the event is stale (409).
--   * private.admin_add_event_photo / private.admin_remove_event_photo: lock
--     the event row first (for no key update), as every photo writer does,
--     which also makes the limit hold for uploads at once. Logged `edited`
--     with {"extraPhotos": {old, new}}, the number of extra photos.
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon or
-- authenticated; the functions pin search_path and have execute revoked from
-- PUBLIC, anon and authenticated.
--
-- Additive: no existing table, column, function or row changes. Apply it
-- before or after deploying the code: until then no event has extra photos and
-- adding one is a 503 (lib/server/event-extra-photos.ts). Reversible: drop both
-- functions, then the table (destructive: the extra photos are lost).

create table private.event_extra_photos (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  seq bigint generated always as identity,
  content_type text not null
    constraint event_extra_photos_content_type_check check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  data bytea not null constraint event_extra_photos_data_check check (octet_length(data) between 1 and 2097152),
  description text
    constraint event_extra_photos_description_check
    check (char_length(description) between 1 and 100 and description = btrim(description)),
  created_at timestamptz not null default now()
);

-- An event's photos in order (the event reads, the limit, the cascade).
create index event_extra_photos_event_idx on private.event_extra_photos (event_id, seq);

alter table private.event_extra_photos enable row level security;
revoke all on private.event_extra_photos from public, anon, authenticated;

create trigger event_extra_photos_touch_event after insert or update or delete on private.event_extra_photos
  for each row execute function private.event_images_touch_event();

-- 'added'; 'exists' (the same image is already one of the event's extra
-- photos, e.g. a retried upload: nothing written or logged); 'full' (6
-- already); 'not_found' (no such event).
create function private.admin_add_event_photo(
  p_event_id uuid, p_admin_id uuid, p_content_type text, p_data bytea, p_description text
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform 1 from public.events e where e.id = p_event_id for no key update;
  if not found then
    return 'not_found';
  end if;
  if exists (select 1 from private.event_extra_photos p where p.event_id = p_event_id and p.data = p_data) then
    return 'exists';
  end if;
  select count(*) into v_count from private.event_extra_photos p where p.event_id = p_event_id;
  if v_count >= 6 then
    return 'full';
  end if;
  insert into private.event_extra_photos (event_id, content_type, data, description)
  values (p_event_id, p_content_type, p_data, p_description);
  insert into public.event_moderation_log (event_id, action, actor_id, details)
  values (p_event_id, 'edited', p_admin_id,
          jsonb_build_object('extraPhotos', jsonb_build_object('old', v_count, 'new', v_count + 1)));
  return 'added';
end;
$$;

-- 'removed'; 'unchanged' (no such photo on this event: nothing logged);
-- 'not_found' (no such event).
create function private.admin_remove_event_photo(p_event_id uuid, p_admin_id uuid, p_photo_id uuid) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_left integer;
begin
  perform 1 from public.events e where e.id = p_event_id for no key update;
  if not found then
    return 'not_found';
  end if;
  delete from private.event_extra_photos p where p.id = p_photo_id and p.event_id = p_event_id;
  if not found then
    return 'unchanged';
  end if;
  select count(*) into v_left from private.event_extra_photos p where p.event_id = p_event_id;
  insert into public.event_moderation_log (event_id, action, actor_id, details)
  values (p_event_id, 'edited', p_admin_id,
          jsonb_build_object('extraPhotos', jsonb_build_object('old', v_left + 1, 'new', v_left)));
  return 'removed';
end;
$$;

revoke all on function private.admin_add_event_photo(uuid, uuid, text, bytea, text) from public, anon, authenticated;
revoke all on function private.admin_remove_event_photo(uuid, uuid, uuid) from public, anon, authenticated;
