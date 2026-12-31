-- Live edits log a long value as its size and hash (security review of
-- 20261219000300_event_live_edit.sql, 19 Dec 2026).
--
-- private.organiser_edit_live_event logged each changed field's whole old and
-- new value in its 'edited' entry: up to about 4,000 characters of
-- description and 10 KB of sections a side, on every edit (up to 30 a day an
-- event), so a busy event's log grew by megabytes, and every read of the
-- event's log carried it. The event row already holds the newest value, so
-- the log keeps a long value only as a digest that still tells versions apart:
--
--   * private.live_edit_log_value(value jsonb) returns jsonb: the value as is
--     when its JSON text (jsonb's own form, value::text) is at most 1024 bytes
--     in UTF-8 (a SQL null and a JSON null too); otherwise
--     {"omitted": true, "bytes": <that size>, "sha256": "<lowercase hex of
--     those bytes>"}. No logged value of these fields is ever an object (text,
--     a list, or null), so a digest can't be mistaken for one
--     (lib/api/types.ts LoggedValueDigest, LIVE_EDIT_LOG_VALUE_MAX_BYTES,
--     isLoggedValueDigest). 1024 bytes keeps the short fields whole: the
--     category and the age restriction (a code), the line on the ticket (60
--     characters), and usually "Before you go" (5 short rows) and a short
--     description; a long description or sections become about 120 bytes a
--     side, so an entry is at most a few KB whatever was changed. Immutable,
--     pins its search_path, not security definer, execute revoked from
--     PUBLIC, anon and authenticated.
--   * private.organiser_edit_live_event: as in 20261219000300_event_live_edit.sql
--     (same signature, checks, locks, results and allowance), except that the
--     'edited' entry's `details` has each side through live_edit_log_value.
--     Whether anything changed is still judged on the whole values, before
--     the digest, so an edit that only changes text past the first 1024 bytes
--     is still a change (and is logged with two different hashes).
--
-- Only the live edit's own entries: an admin's edit (admin_edit_event) and
-- every other entry are logged as before. Entries already written are not
-- changed (no data change).
--
-- Additive: a new function, and a function redefined with the same
-- signature (create or replace: its grants are kept, revoked again below).
-- Apply it after 20261219000300_event_live_edit.sql; the app needs no
-- change to call it (lib/server/handlers/live-edit.ts reads only `result`
-- and `updated_at`), and reads either form of entry. Not destructive.
-- Reversible: run 20261219000300's organiser_edit_live_event definition
-- again (create or replace), then drop private.live_edit_log_value; digests
-- logged meanwhile stay digests.

create function private.live_edit_log_value(p_value jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
           when p_value is null or octet_length(convert_to(p_value::text, 'UTF8')) <= 1024 then p_value
           else jsonb_build_object(
                  'omitted', true,
                  'bytes', octet_length(convert_to(p_value::text, 'UTF8')),
                  'sha256', encode(sha256(convert_to(p_value::text, 'UTF8')), 'hex'))
         end
$$;

revoke all on function private.live_edit_log_value(jsonb) from public, anon, authenticated;

create or replace function private.organiser_edit_live_event(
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

  -- Old and new, in the API's names (as admin_edit_event logs them); only what changes is logged. Compared
  -- whole here; a long value is shortened only as it's logged (below).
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
  -- Each side as private.live_edit_log_value logs it: a long value as its size and hash (the row holds the new one).
  insert into public.event_moderation_log (event_id, action, actor_id, details)
  select p_event_id, 'edited', p_actor_id,
         jsonb_object_agg(d.key, jsonb_build_object('old', private.live_edit_log_value(d.value -> 'old'),
                                                    'new', private.live_edit_log_value(d.value -> 'new')))
    from jsonb_each(v_details) d;
  result := 'updated';
end;
$$;

revoke all on function private.organiser_edit_live_event(uuid, uuid, uuid, timestamptz, jsonb, integer, interval, integer, interval)
  from public, anon, authenticated;
