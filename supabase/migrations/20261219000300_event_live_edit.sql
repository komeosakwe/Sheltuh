-- Live edits (owner decision, 19 Dec 2026; docs/architecture.md, "Live
-- edits"): an approved organiser changes some of a published event's details
-- while it's on sale, without taking it down and without a new review.
--
--   * private.organiser_edit_live_event(event, organiser, actor,
--     expected_updated_at, fields, limits): the one write behind
--     PATCH /api/events/{id}/live. Only these keys of p_fields, each optional
--     (absent: kept): description, category, beforeYouGo, ticketNote,
--     ageRestriction, sections, in the shapes edit_event_draft reads (null or
--     [] clears the optional ones). Any other key is an error: dates, venue
--     and location, ticket types and prices, the seat map, ticketing mode and
--     link, refund policy, fee policy, title and photo are never changed
--     here, whatever the caller sends.
--     Allowed only when, re-checked under the locks:
--       - the organiser is approved, owned by p_actor_id ('not_found'
--         otherwise; 'not_approved' when not approved) and its events aren't
--         under review (organisers.event_review_required: 'review_required');
--       - the event is the organiser's ('not_found'), published
--         ('not_published') and hasn't ended ('ended');
--       - the latest of its approved / rejected / unpublished log entries is
--         'approved' ('review_required'), the same gate publish_event uses
--         (20261111000000_event_publish_now.sql) to decide an event needs a
--         person;
--       - it is still the version the client read: updated_at equals
--         p_expected_updated_at to the millisecond ('stale', as
--         admin_edit_event), so of two edits of one version only the first
--         is written and the second is refused, not merged;
--       - the age restriction is not made stricter while the event has paid
--         orders, or pending ones that can still be paid
--         (private.event_has_payable_orders): 'age_restriction_tightened', as
--         edit_event_draft and admin_edit_event.
--     Nothing that would change: 'unchanged' (nothing written, no allowance
--     used). Then the account's allowance and the event's (take_rate_limit
--     and take_event_rate_limit, bucket 'live_event_edits': 'rate_limited' /
--     'event_rate_limited'), taken last so a refusal costs nothing, the
--     account's first. Then the update (events_set_updated_at moves
--     updated_at, returned) and one 'edited' log entry by the organiser's
--     account with each changed field's old and new values, in the API's
--     names, as admin_edit_event logs. The status doesn't change: no
--     re-review, no follower or waitlist email (their triggers fire on
--     status and ticket changes, which this never makes).
--   * event_moderation_log_edited_idx (created_at, event_id) where action =
--     'edited': the admin "Recently edited" list (GET /admin/events?status=
--     published&edited=1), edits in the last 14 days by range, without
--     walking every event's log.
--
-- Locks: the organiser (for share), then the event (for no key update), as
-- publish_event, set_event_whos_going and the admin approval's guard, so it
-- can't deadlock with them, and a takedown, suspension or review switch
-- either waits for the edit or is seen by it. Then the rate-limit rows.
--
-- Access model as everywhere else: no new table; RLS stays on everywhere;
-- the new function pins its search_path, isn't security definer and has
-- execute revoked from PUBLIC, anon and authenticated.
--
-- Additive, no data change. The index is built in the migration's
-- transaction (a short write lock on event_moderation_log, a small table).
-- Apply it before the app that calls the function deploys; the previous app
-- never calls it. Not destructive. Reversible: drop the function and the
-- index (edits made meanwhile stay, with their log entries).

create function private.organiser_edit_live_event(
  p_event_id uuid, p_organiser_id uuid, p_actor_id uuid, p_expected_updated_at timestamptz, p_fields jsonb,
  p_limit integer, p_window interval, p_event_limit integer, p_event_window interval,
  out result text, out updated_at timestamptz
)
language plpgsql
set search_path = ''
as $$
declare
  v_org record;
  v_event record;
  v_last_decision public.moderation_action;
  v_unknown text;
  v_description text;
  v_category public.event_category;
  v_before_you_go jsonb;
  v_ticket_note text;
  v_age text;
  v_sections jsonb;
  v_old jsonb;
  v_new jsonb;
  v_details jsonb;
begin
  if p_actor_id is null then
    result := 'not_found';
    return;
  end if;
  if p_expected_updated_at is null or p_fields is null or jsonb_typeof(p_fields) <> 'object'
     or p_limit is null or p_window is null or p_event_limit is null or p_event_window is null then
    raise exception 'organiser_edit_live_event: a version, the fields or a limit is missing';
  end if;
  -- Only what may change live: anything else is the caller's bug, never silently dropped.
  select k into v_unknown from jsonb_object_keys(p_fields) k
   where k not in ('description', 'category', 'beforeYouGo', 'ticketNote', 'ageRestriction', 'sections')
   limit 1;
  if v_unknown is not null then
    raise exception 'organiser_edit_live_event: % can''t be changed live', v_unknown;
  end if;

  -- Organiser (share), then event, as publish_event and set_event_whos_going.
  select o.status::text as status, o.owner_user_id, o.event_review_required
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

  select e.status, e.ends_at, e.updated_at, e.description, e.category, e.before_you_go, e.ticket_note,
         e.age_restriction, e.sections
    into v_event
    from public.events e
   where e.id = p_event_id and e.organiser_id = p_organiser_id
     for no key update;
  if not found then
    result := 'not_found';
    return;
  end if;
  updated_at := v_event.updated_at;
  if v_event.status <> 'published' then
    result := 'not_published';
    return;
  end if;
  if v_event.ends_at <= now() then
    result := 'ended';
    return;
  end if;
  if v_org.event_review_required then
    result := 'review_required';
    return;
  end if;
  -- The latest decision about it (event_moderation_log_event_idx, newest first), as publish_event reads it.
  select l.action into v_last_decision
    from public.event_moderation_log l
   where l.event_id = p_event_id and l.action in ('approved', 'rejected', 'unpublished')
   order by l.id desc
   limit 1;
  if v_last_decision is distinct from 'approved' then
    result := 'review_required';
    return;
  end if;
  if date_trunc('milliseconds', v_event.updated_at) is distinct from date_trunc('milliseconds', p_expected_updated_at) then
    result := 'stale';
    return;
  end if;

  -- As edit_event_draft reads them: sent, as sent (null or [] clears the optional ones); not sent, kept.
  v_description := case when p_fields ? 'description' then p_fields ->> 'description' else v_event.description end;
  v_category := case when p_fields ? 'category' then (p_fields ->> 'category')::public.event_category
                     else v_event.category end;
  v_before_you_go := case when p_fields ? 'beforeYouGo' then private.before_you_go_of(p_fields) else v_event.before_you_go end;
  v_ticket_note := case when p_fields ? 'ticketNote' then nullif(p_fields ->> 'ticketNote', '') else v_event.ticket_note end;
  v_age := case when p_fields ? 'ageRestriction' then p_fields ->> 'ageRestriction' else v_event.age_restriction end;
  v_sections := case when p_fields ? 'sections' then private.event_sections_of(p_fields) else v_event.sections end;

  -- Old and new, in the API's names (as admin_edit_event logs them); only what changes is logged.
  v_old := jsonb_build_object(
    'description', v_event.description,
    'category', v_event.category::text,
    'beforeYouGo', v_event.before_you_go,
    'ticketNote', v_event.ticket_note,
    'ageRestriction', v_event.age_restriction,
    'sections', v_event.sections);
  v_new := jsonb_build_object(
    'description', v_description,
    'category', v_category::text,
    'beforeYouGo', v_before_you_go,
    'ticketNote', v_ticket_note,
    'ageRestriction', v_age,
    'sections', v_sections);
  select coalesce(jsonb_object_agg(k, jsonb_build_object('old', v_old -> k, 'new', v_new -> k)), '{}'::jsonb)
    into v_details
    from jsonb_object_keys(v_new) k
   where (v_old -> k) is distinct from (v_new -> k);
  if v_details = '{}'::jsonb then
    result := 'unchanged';
    return;
  end if;

  if private.age_restriction_rank(v_age) > private.age_restriction_rank(v_event.age_restriction)
     and private.event_has_payable_orders(p_event_id) then
    result := 'age_restriction_tightened';
    return;
  end if;

  -- Last, so only a change that would happen uses a slot: the account's first, then the event's.
  if not private.take_rate_limit(p_actor_id, 'live_event_edits', p_limit, p_window) then
    result := 'rate_limited';
    return;
  end if;
  if not private.take_event_rate_limit(p_event_id, 'live_event_edits', p_event_limit, p_event_window) then
    result := 'event_rate_limited';
    return;
  end if;

  -- events_set_updated_at moves updated_at. Only these columns, whatever else the event has.
  update public.events e set
    description = v_description,
    category = v_category,
    before_you_go = v_before_you_go,
    ticket_note = v_ticket_note,
    age_restriction = v_age,
    sections = v_sections
   where e.id = p_event_id
  returning e.updated_at into updated_at;
  insert into public.event_moderation_log (event_id, action, actor_id, details)
  values (p_event_id, 'edited', p_actor_id, v_details);
  result := 'updated';
end;
$$;

create index event_moderation_log_edited_idx on public.event_moderation_log (created_at, event_id)
  where action = 'edited';

revoke all on function private.organiser_edit_live_event(uuid, uuid, uuid, timestamptz, jsonb, integer, interval, integer, interval)
  from public, anon, authenticated;
