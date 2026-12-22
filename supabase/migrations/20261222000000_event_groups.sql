-- One card for the same event (docs/architecture.md, "Dates of the same
-- event"): an organiser running one event on several dates or in several
-- places links those events, so lists can show one card and the event page can
-- offer the other dates.
--
--   * private.event_groups: at most one row per event (its primary key), the
--     group it's in. A group has no row of its own: it's the events that share
--     a group_id. Every event stays a full event (its own page, tickets,
--     orders, payouts); the group changes only what's shown.
--     All of a group's events are one organiser's: private.set_event_group is
--     the only writer and checks it, and the public reads join on the same
--     organiser too, so a row written by hand can't link two organisers.
--   * private.set_event_group(event, actor, organiser, event ids, max, limit,
--     window): makes the ids the whole set of the event's other dates. A null
--     organiser means an admin (the handler has checked it): any event, no
--     allowance. Locks: the organiser (share; owned by the actor and approved
--     unless an admin), a transaction advisory lock per organiser (one group
--     change at a time, so two at once can't leave half a group), then the
--     events (key share, in id order, so none is deleted meanwhile). Every id
--     must be that organiser's event. The same set again is 'unchanged'
--     (nothing written, no allowance used). Otherwise: the account's allowance
--     (take_rate_limit 'event_groups', not for an admin), then the event keeps
--     its group or gets a new one; members no longer listed leave; the listed
--     ones join, moving out of any other group; and another group left with
--     one event goes. No ids: the whole group goes. Returns updated,
--     unchanged, not_found, not_approved, too_many, invalid_events or
--     rate_limited.
--     An 'updated' change writes an 'edited' moderation log entry by the actor
--     on every event whose other dates changed (those that joined, stayed or
--     left), with changes.dates {old, new}: that organiser's event ids.
--   * An event given to another organiser (organiser_id changed, by hand in
--     SQL) leaves its group, and a group left with one event goes (trigger
--     events_leave_group_on_organiser_change).
--
-- It writes nothing to public.events: updated_at doesn't move, so an open
-- editor's save isn't refused.
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon or
-- authenticated; the function pins its search_path, isn't security definer
-- and has execute revoked from PUBLIC, anon and authenticated.
--
-- Additive: no existing row changes. The app works without it (nothing is
-- grouped, and saving a group is a 503), so either can go first. Not
-- destructive. Reversible: drop the trigger, both functions and the table (the
-- groups are lost; the events aren't touched).

create table private.event_groups (
  event_id uuid primary key references public.events (id) on delete cascade,
  group_id uuid not null,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
-- The primary key serves the reads by event and the events FK cascade; this
-- one, a group's other events. updated_by needs no index: auth.users rows are
-- deleted only by hand, and this table is at most one row per event.
create index event_groups_group_idx on private.event_groups (group_id);

alter table private.event_groups enable row level security;
revoke all on private.event_groups from public, anon, authenticated;

comment on table private.event_groups is
  'Events that are dates of the same event: those sharing a group_id, all one organiser''s. Written only by private.set_event_group.';

-- The ids of an event's other dates (its group's other events of that organiser), for the log.
create function private.event_other_dates(p_event_id uuid, p_organiser_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(m.event_id order by m.event_id), '[]'::jsonb)
    from private.event_groups g
    join private.event_groups m on m.group_id = g.group_id and m.event_id <> g.event_id
    join public.events e on e.id = m.event_id and e.organiser_id = p_organiser_id
   where g.event_id = p_event_id
$$;

revoke all on function private.event_other_dates(uuid, uuid) from public, anon, authenticated;

create function private.set_event_group(
  p_event_id uuid, p_actor_id uuid, p_organiser_id uuid, p_event_ids uuid[],
  p_max integer, p_limit integer, p_window interval
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_admin boolean := p_organiser_id is null;
  v_organiser uuid := p_organiser_id;
  v_org record;
  v_ids uuid[];
  v_found uuid[];
  v_group uuid;
  v_current uuid[];
  v_left uuid[];
  v_affected uuid[];
  v_before jsonb;
begin
  if p_event_id is null or p_actor_id is null then
    return 'not_found';
  end if;
  if p_event_ids is null or p_max is null or p_limit is null or p_window is null then
    raise exception 'set_event_group: the events or a limit is missing';
  end if;

  if v_admin then
    select e.organiser_id into v_organiser from public.events e where e.id = p_event_id;
    if not found then
      return 'not_found';
    end if;
  end if;

  -- Organiser (share), then events, as set_event_whos_going and release_tickets.
  select o.status::text as status, o.owner_user_id
    into v_org
    from public.organisers o where o.id = v_organiser for share;
  if not found or (not v_admin and v_org.owner_user_id is distinct from p_actor_id) then
    return 'not_found';
  end if;
  if not v_admin and v_org.status <> 'approved' then
    return 'not_approved';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('event_groups:' || v_organiser::text, 0));

  -- The other dates: each once, never the event itself.
  select coalesce(array_agg(distinct x.id order by x.id), '{}') into v_ids
    from unnest(p_event_ids) as x(id) where x.id is distinct from p_event_id;

  select coalesce(array_agg(l.id), '{}') into v_found
    from (select e.id from public.events e
           where e.organiser_id = v_organiser and (e.id = p_event_id or e.id = any(v_ids))
           order by e.id for key share) l;
  if not (p_event_id = any(v_found)) then
    return 'not_found';
  end if;
  if cardinality(v_ids) > p_max then
    return 'too_many';
  end if;
  -- One answer for another organiser's event and one that doesn't exist.
  if cardinality(v_found) <> cardinality(v_ids) + 1 then
    return 'invalid_events';
  end if;

  select g.group_id into v_group from private.event_groups g where g.event_id = p_event_id;
  select coalesce(array_agg(g.event_id order by g.event_id), '{}') into v_current
    from private.event_groups g where g.group_id = v_group and g.event_id <> p_event_id;
  if v_current = v_ids then
    return 'unchanged';
  end if;

  -- Last, so only a change that would happen uses a slot.
  if not v_admin and not private.take_rate_limit(p_actor_id, 'event_groups', p_limit, p_window) then
    return 'rate_limited';
  end if;

  -- For the log: every event this change can touch (the listed ones and everyone grouped with them now), and
  -- each one's other dates before it.
  select coalesce(array_agg(x.id), '{}') into v_affected
    from (select unnest(v_ids || p_event_id) as id
          union
          select m.event_id from private.event_groups g join private.event_groups m on m.group_id = g.group_id
           where g.event_id = any(v_ids || p_event_id)) x;
  select jsonb_object_agg(a.id, private.event_other_dates(a.id, v_organiser)) into v_before
    from unnest(v_affected) as a(id);

  v_group := coalesce(v_group, gen_random_uuid());
  select coalesce(array_agg(distinct g.group_id), '{}') into v_left
    from private.event_groups g where g.event_id = any(v_ids) and g.group_id <> v_group;

  if cardinality(v_ids) = 0 then
    delete from private.event_groups g where g.group_id = v_group;
  else
    delete from private.event_groups g
     where g.group_id = v_group and g.event_id <> p_event_id and not (g.event_id = any(v_ids));
    insert into private.event_groups as g (event_id, group_id, updated_by)
    select x.id, v_group, p_actor_id from unnest(v_ids || p_event_id) as x(id) order by x.id
    on conflict (event_id) do update
       set group_id = excluded.group_id, updated_by = excluded.updated_by, updated_at = now()
     where g.group_id is distinct from excluded.group_id;

    -- A group of one is no group.
    delete from private.event_groups g
     where g.group_id = any(v_left)
       and not exists (select 1 from private.event_groups o where o.group_id = g.group_id and o.event_id <> g.event_id);
  end if;

  insert into public.event_moderation_log (event_id, action, actor_id, details)
  select e.id, 'edited', p_actor_id,
         jsonb_build_object('dates', jsonb_build_object(
           'old', v_before -> e.id::text, 'new', private.event_other_dates(e.id, v_organiser)))
    from public.events e
   where e.id = any(v_affected) and e.organiser_id = v_organiser
     and v_before -> e.id::text is distinct from private.event_other_dates(e.id, v_organiser)
   order by e.id
     for key share of e;
  return 'updated';
end;
$$;

revoke all on function private.set_event_group(uuid, uuid, uuid, uuid[], integer, integer, interval)
  from public, anon, authenticated;

create function private.leave_event_group()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_group uuid;
begin
  delete from private.event_groups g where g.event_id = new.id returning g.group_id into v_group;
  delete from private.event_groups g
   where g.group_id = v_group
     and not exists (select 1 from private.event_groups o where o.group_id = g.group_id and o.event_id <> g.event_id);
  return null;
end;
$$;

revoke all on function private.leave_event_group() from public, anon, authenticated;

create trigger events_leave_group_on_organiser_change
  after update of organiser_id on public.events
  for each row when (old.organiser_id is distinct from new.organiser_id)
  execute function private.leave_event_group();
