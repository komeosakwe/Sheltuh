-- An admin's photo replacement always gets a new version (docs/architecture.md,
-- "Event photo sizes").
--
-- A photo's version is the whole seconds of public.event_images.updated_at:
-- the `v` of its URL and its ETag. A published event's photo is replaced
-- only by an admin (the organiser's upload is for drafts and rejected
-- events), and its sized copies are cached by browsers for a day at that
-- URL. Two replacements within the same second would share a version, so
-- browsers could keep showing copies of the first photo under the second's
-- URL. As scripts/event-image-backfill.ts already does for the photos it
-- re-encodes, a replacement now moves updated_at to now() and always at
-- least a whole second past its old value.
--
--   * private.admin_put_event_image: recreated exactly as in
--     20261115000000_event_image_focus.sql (same six parameters and defaults,
--     the same locks: the event row for no key update, then the image row;
--     the same `edited` log entry), except that a replacement sets
--     updated_at = greatest(now(), updated_at + 1 second). A first photo
--     (an insert) still takes now(). `create or replace` keeps the function's
--     identity and grants; execute is revoked again all the same.
--   * No table, column, index or grant changes.
--
-- Not destructive. Reversible: recreate the function from
-- 20261115000000_event_image_focus.sql (only how far a replacement moves
-- updated_at differs).

create or replace function private.admin_put_event_image(
  p_event_id uuid, p_admin_id uuid, p_content_type text, p_data bytea,
  p_focus_x smallint default null, p_focus_y smallint default null
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_had boolean;
  v_old_x smallint;
  v_old_y smallint;
  v_details jsonb;
begin
  perform 1 from public.events e where e.id = p_event_id for no key update;
  if not found then
    return 'not_found';
  end if;
  select true, i.focus_x, i.focus_y into v_had, v_old_x, v_old_y
    from public.event_images i where i.event_id = p_event_id;
  v_had := coalesce(v_had, false);

  -- A replacement's version moves on by at least a whole second (the header).
  insert into public.event_images as i (event_id, content_type, data, focus_x, focus_y)
  values (p_event_id, p_content_type, p_data, p_focus_x, p_focus_y)
  on conflict (event_id) do update set content_type = excluded.content_type, data = excluded.data,
    focus_x = excluded.focus_x, focus_y = excluded.focus_y,
    updated_at = greatest(now(), i.updated_at + interval '1 second');

  v_details := jsonb_build_object('image', jsonb_build_object('old', case when v_had then 'set' end, 'new', 'set'));
  if v_old_x is distinct from p_focus_x or v_old_y is distinct from p_focus_y then
    v_details := v_details || jsonb_build_object('imageFocus', jsonb_build_object(
      'old', case when v_old_x is not null then jsonb_build_object('x', v_old_x, 'y', v_old_y) end,
      'new', case when p_focus_x is not null then jsonb_build_object('x', p_focus_x, 'y', p_focus_y) end));
  end if;
  insert into public.event_moderation_log (event_id, action, actor_id, details)
  values (p_event_id, 'edited', p_admin_id, v_details);
  return 'updated';
end;
$$;

revoke all on function private.admin_put_event_image(uuid, uuid, text, bytea, smallint, smallint) from public, anon, authenticated;
