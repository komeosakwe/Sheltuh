-- The organiser's "Show Who's Going" setting (owner request, Dec 2026;
-- docs/architecture.md, "Who's Going", "The organiser's setting").
--
--   * public.events.whos_going_enabled (20261001000000_whos_going.sql) was an
--     admin-only switch set in SQL. The organiser may now turn their own
--     event's Who's Going off and on again, through
--     private.set_event_whos_going (PUT /api/events/{id}/whos-going).
--   * public.events.whos_going_locked: boolean, not null, default false. An
--     admin's switch-off: the organiser can't turn it back on while it's set.
--     Check events_whos_going_locked_off: never locked and on at once, so a
--     lock always means off and every reader of whos_going_enabled stays the
--     one definition of "on". Backfilled: every event an admin had switched
--     off (whos_going_enabled false; only admins could, until now) is locked,
--     so the organiser can't undo it. The backfill's update moves those
--     events' updated_at (events_set_updated_at): an editor open on one of
--     them at that moment gets the usual 409 on save and reloads.
--   * private.set_event_whos_going(event, organiser, actor, shown, limits):
--     share-locks the organiser (owned by the actor and approved, else
--     not_found / not_approved), then the event (for no key update; not the
--     organiser's: not_found); an external event is 'external' (its Who's
--     Going is always closed); turning it on while locked is 'locked'; asking
--     for what it already is, 'unchanged' (nothing written, no allowance
--     used). Then the account's allowance and the event's
--     (take_rate_limit 'whos_going_settings', take_event_rate_limit
--     'whos_going_settings'), taken last so refusals cost nothing, the
--     account's first; then the update (which moves updated_at) and an
--     'edited' log entry by the organiser's account with
--     changes.whosGoing {old, new} (booleans: shown or not). Returns the
--     result with the event's shown, locked and updated_at after it. Any
--     status, ended events included: it only affects what's shown. Opt-ins
--     are kept while it's off (Who's Going is closed: count 0, empty list,
--     no new opt-ins), so turning it on again restores them.
--
-- Access model as everywhere else: no new table; RLS stays on; the column has
-- no grants of its own; the new function pins its search_path, isn't
-- security definer and has execute revoked from PUBLIC, anon and
-- authenticated.
--
-- Additive. The column has a constant default (no table rewrite); the
-- backfill updates only switched-off events. Apply it before the app that
-- reads the column deploys. The previous app keeps working against it (it
-- never reads the column; admins switching an event off in SQL should now
-- set both columns: docs/supabase-setup.md). Not destructive. Reversible:
-- drop the function, the constraint and the column (switched-off events stay
-- off).

alter table public.events
  add column whos_going_locked boolean not null default false;

update public.events set whos_going_locked = true where not whos_going_enabled;

alter table public.events
  add constraint events_whos_going_locked_off check (not (whos_going_locked and whos_going_enabled));

comment on column public.events.whos_going_locked is
  'An admin switched Who''s Going off for this event: the organiser can''t turn it back on. Always false while whos_going_enabled.';

create function private.set_event_whos_going(
  p_event_id uuid, p_organiser_id uuid, p_actor_id uuid, p_shown boolean,
  p_limit integer, p_window interval, p_event_limit integer, p_event_window interval,
  out result text, out shown boolean, out locked boolean, out updated_at timestamptz
)
language plpgsql
set search_path = ''
as $$
declare
  v_org record;
  v_event record;
begin
  if p_actor_id is null then
    result := 'not_found';
    return;
  end if;
  if p_shown is null or p_limit is null or p_window is null or p_event_limit is null or p_event_window is null then
    raise exception 'set_event_whos_going: a setting or limit is missing';
  end if;

  -- Organiser (share), then event, as set_ticket_lock and release_tickets.
  select o.status::text as status, o.owner_user_id
    into v_org
    from public.organisers o where o.id = p_organiser_id for share;
  if not found or v_org.owner_user_id is distinct from p_actor_id then
    result := 'not_found';
    return;
  end if;
  if v_org.status <> 'approved' then
    result := 'not_approved';
    return;
  end if;

  select e.ticketing_mode, e.whos_going_enabled, e.whos_going_locked, e.updated_at
    into v_event
    from public.events e
   where e.id = p_event_id and e.organiser_id = p_organiser_id
     for no key update;
  if not found then
    result := 'not_found';
    return;
  end if;

  shown := v_event.whos_going_enabled;
  locked := v_event.whos_going_locked;
  updated_at := v_event.updated_at;
  if v_event.ticketing_mode <> 'sheltuh' then
    result := 'external';
    return;
  end if;
  if v_event.whos_going_enabled = p_shown then
    result := 'unchanged';
    return;
  end if;
  if p_shown and v_event.whos_going_locked then
    result := 'locked';
    return;
  end if;

  -- Last, so only a change that would happen uses a slot: the account's first, then the event's.
  if not private.take_rate_limit(p_actor_id, 'whos_going_settings', p_limit, p_window) then
    result := 'rate_limited';
    return;
  end if;
  if not private.take_event_rate_limit(p_event_id, 'whos_going_settings', p_event_limit, p_event_window) then
    result := 'rate_limited';
    return;
  end if;

  -- events_set_updated_at moves updated_at.
  update public.events e set whos_going_enabled = p_shown
   where e.id = p_event_id
  returning e.whos_going_enabled, e.whos_going_locked, e.updated_at into shown, locked, updated_at;
  insert into public.event_moderation_log (event_id, action, actor_id, details)
  values (p_event_id, 'edited', p_actor_id,
          jsonb_build_object('whosGoing', jsonb_build_object('old', not p_shown, 'new', p_shown)));
  result := 'updated';
end;
$$;

revoke all on function private.set_event_whos_going(uuid, uuid, uuid, boolean, integer, interval, integer, interval)
  from public, anon, authenticated;
