-- "I'm going" without a ticket on Sheltüh-ticketed events
-- (docs/architecture.md, "Who's Going").
--
--   * private.set_going gains a form with p_needs_ticket: whether the member
--     must hold a ticket for the event. The app decides, in one place
--     (lib/server/going-ticket-flag.ts), so the rule can go back, and on
--     again, with no migration. Every other check is unchanged and as before:
--     published, Who's Going on, not ended, Sheltüh-ticketed, not suspended,
--     has a profile. With p_needs_ticket false, p_email isn't used.
--   * The three-argument form, which the app called before this, still needs a
--     ticket: it calls the new one with p_needs_ticket true. So the app that
--     is live when this runs keeps its rule until the new one is deployed.
--   * private.trending_day_utility: a Who's Going opt-in counts 8, as a
--     favourite does (it was 15). It no longer shows a ticket, and somebody
--     who does hold one is already counted by their order. Same caps, same
--     signature; scores follow at the next refresh.
--
-- set_going starts from 20261203000000_ticket_transfers.sql,
-- trending_day_utility from 20261023000000_trending.sql.
--
-- Access model as everywhere: search_path pinned, not security definer, no
-- execute for PUBLIC, anon or authenticated. No table is changed or locked.
-- Safe to run again. Reversible: deploy an app that calls the three-argument
-- form, re-create it and trending_day_utility from those files, then drop
-- private.set_going(uuid, uuid, text, boolean).

create or replace function private.set_going(p_event_id uuid, p_user_id uuid, p_email text, p_needs_ticket boolean) returns text
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from public.events
   where id = p_event_id and status = 'published' and whos_going_enabled and ends_at > now()
     and ticketing_mode = 'sheltuh'
     for share;
  if not found then
    return 'event_unavailable';
  end if;

  if exists (select 1 from private.social_suspensions where user_id = p_user_id) then
    return 'suspended';
  end if;

  perform 1 from public.profiles where user_id = p_user_id for share;
  if not found then
    return 'no_profile';
  end if;

  -- Only an explicit false does without a ticket: a null keeps the check.
  if p_needs_ticket is distinct from false
     and not exists (select 1 from private.member_held_tickets(p_user_id, p_email) h where h.event_id = p_event_id) then
    return 'not_eligible';
  end if;

  insert into public.event_attendees (event_id, user_id) values (p_event_id, p_user_id)
  on conflict (event_id, user_id) do nothing;
  return 'going';
end;
$$;

create or replace function private.set_going(p_event_id uuid, p_user_id uuid, p_email text) returns text
language plpgsql
set search_path = ''
as $$
begin
  return private.set_going(p_event_id, p_user_id, p_email, true);
end;
$$;

create or replace function private.trending_day_utility(
  p_views integer, p_flood boolean, p_favourites integer, p_going integer, p_paid_orders integer, p_free_orders integer
) returns double precision
language sql
immutable
set search_path = ''
as $$
  select 6 * ln(1 + case when p_flood then 0 else least(greatest(coalesce(p_views, 0), 0), 300) end)
       + 8 * least(greatest(coalesce(p_favourites, 0), 0), 50)
       + 8 * least(greatest(coalesce(p_going, 0), 0), 50)
       + 25 * least(greatest(coalesce(p_paid_orders, 0), 0), 50)
       + 10 * least(greatest(coalesce(p_free_orders, 0), 0), 50)
$$;

revoke all on function private.set_going(uuid, uuid, text, boolean) from public, anon, authenticated;
revoke all on function private.set_going(uuid, uuid, text) from public, anon, authenticated;
revoke all on function private.trending_day_utility(integer, boolean, integer, integer, integer, integer) from public, anon, authenticated;
